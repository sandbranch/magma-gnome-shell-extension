/* The drawing: five styles, each from the listener's levels or samples.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';

import {SIZE, QUIET, levels} from './listener.js';

const GRAVITY = 1.4;         // full heights per second that a level falls
const HOLD = 2;              // seconds of silence before hide-when-silent fades out
const FADE = 0.5;            // seconds the fade takes

// Soft ends: over the outer SOFT of the root line at each end, heights ease
// down to nothing along a smoothstep, instead of stopping at a wall. `at` runs
// 0 to 1 along the line.
const SOFT = 0.15;
function softEnd(at) {
    const t = Math.min(1, Math.min(at, 1 - at) / SOFT);
    return t * t * (3 - 2 * t);
}

const point = (x, y) => new Graphene.Point({x, y});
const rect = (x, y, width, height) =>
    new Graphene.Rect({origin: point(x, y), size: new Graphene.Size({width, height})});
const stop = (offset, color) => new Gsk.ColorStop({offset, color});

// A smooth curve through `points`, [x, y] pairs: each point is a control point
// and the curve passes through the midpoints between them.
function curve(builder, points, closed) {
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const n = points.length;
    if (closed) {
        builder.move_to(...mid(points[n - 1], points[0]));
        for (let i = 0; i < n; i++)
            builder.quad_to(...points[i], ...mid(points[i], points[(i + 1) % n]));
        builder.close();
    } else {
        builder.line_to(...points[0]);
        for (let i = 1; i < n - 1; i++)
            builder.quad_to(...points[i], ...mid(points[i], points[i + 1]));
        builder.line_to(...points[n - 1]);
    }
}

function stroke(width) {
    const s = new Gsk.Stroke(width);
    s.set_line_join(Gsk.LineJoin.ROUND);
    s.set_line_cap(Gsk.LineCap.ROUND);
    return s;
}

export const Visualiser = GObject.registerClass(
class Visualiser extends Gtk.Widget {
    constructor(settings) {
        super({hexpand: true, vexpand: true});
        this._settings = settings;
        this._target = new Float32Array(0);
        this._shown = new Float32Array(0);
        this._tick = 0;
        this._colors();
        settings.connect('changed::colors', () => {
            this._colors();
            this.queue_draw();
        });
        settings.connect('changed::style', () => this.wake());
        settings.connect('changed::hide-when-silent', () => {
            this._heard = 0;
            this.queue_draw();
            this.wake();
        });
        for (const key of ['direction', 'pinned', 'soft-ends', 'height', 'width', 'root-x', 'root-y', 'position-x', 'position-y', 'scale'])
            settings.connect(`changed::${key}`, () => this.queue_draw());
    }

    set listener(listener) {
        this._listener = listener;
        this.wake();
    }

    // The colours from the root of a bar to its tip, and the same mirrored
    // about a centre line for the wave.
    _colors() {
        const [base, middle, tip] = this._settings.get_strv('colors').map(hex => {
            const color = new Gdk.RGBA();
            return color.parse(hex) ? color : null;
        });
        if (!base || !middle || !tip)
            return;
        this._tip = tip;
        this._stops = [stop(0, base), stop(0.45, middle), stop(1, tip)];
        this._mirrored = [stop(0, tip), stop(0.3, middle), stop(0.5, base),
            stop(0.7, middle), stop(1, tip)];
    }

    /* Frames are drawn only while there is something to show: in silence,
     * once everything has settled, the frame clock is let go until the
     * listener hears something again. */
    wake() {
        if (this._tick || !this._listener)
            return;
        this._last = 0;
        this._tick = this.add_tick_callback((_widget, clock) => {
            const now = clock.get_frame_time();
            const moving = this._advance(now);
            if (moving || !this._heard)
                this._heard = now;
            this._opacity = this._fade(now);
            this.queue_draw();
            // With hide-when-silent, frames go on until the fade is over.
            if (moving || this._opacity > 0 && this._opacity < 1 ||
                    this._opacity === 1 && this._settings.get_boolean('hide-when-silent'))
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    // 1 while sound plays, then with hide-when-silent 0 after HOLD and FADE
    // seconds of silence.
    _fade(now) {
        if (!this._settings.get_boolean('hide-when-silent'))
            return 1;
        const quiet = (now - this._heard) / 1e6 - HOLD;
        return Math.min(1, Math.max(0, 1 - quiet / FADE));
    }

    _resize(count) {
        if (this._shown.length !== count) {
            this._target = new Float32Array(count);
            this._shown = new Float32Array(count);
        }
    }

    /* A level jumps up to a louder value at once, and falls back under
     * gravity, so a beat lands sharply and decays smoothly. True while
     * anything is still showing. */
    _advance(now) {
        const dt = this._last ? (now - this._last) / 1e6 : 0;
        this._last = now;
        this._listener.analyse();
        if (this._settings.get_string('style') === 'wave')
            return this._listener.samples.some(value => Math.abs(value) > QUIET);
        levels(this._listener.db, this._shown.length, this._target);
        let moving = false;
        for (let i = 0; i < this._shown.length; i++) {
            this._shown[i] = Math.max(this._target[i], this._shown[i] - GRAVITY * dt);
            moving ||= this._shown[i] > QUIET;
        }
        return moving || this._shown.length === 0;
    }

    vfunc_snapshot(snapshot) {
        if (!this._listener || !this._stops)
            return;
        const opacity = this._opacity ?? 1;
        if (opacity <= 0 && this._settings.get_boolean('hide-when-silent'))
            return;
        const width = this.get_width(), height = this.get_height();
        const draw = {
            bars: this._bars, graph: this._graph, wave: this._wave,
            radial: this._radial, circle: this._circle,
        }[this._settings.get_string('style')];
        if (opacity < 1)
            snapshot.push_opacity(opacity);
        draw.call(this, snapshot, width, height);
        if (opacity < 1)
            snapshot.pop();
    }

    /* Bars and graph grow from a root line, placed anywhere on the screen
     * by its middle (root-x, root-y), or pinned to the edge they grow away
     * from, and growing up, down, left or right.
     * They draw as if growing up from y = 0, along x from `from` to
     * `from + span`, at most `tall` high; the snapshot is turned so that this
     * lands where it should. Going left or right, the bass is at the bottom. */
    _rooted(snapshot, width, height, draw) {
        const s = this._settings, direction = s.get_string('direction');
        const side = direction === 'left' || direction === 'right';
        const span = (side ? height : width) * s.get_double('width');
        const tall = (side ? width : height) * s.get_double('height');
        snapshot.save();
        let x = s.get_double('root-x'), y = s.get_double('root-y');
        if (s.get_boolean('pinned')) {
            if (side)
                x = direction === 'right' ? 0 : 1;
            else
                y = direction === 'down' ? 0 : 1;
        }
        snapshot.translate(point(x * width, y * height));
        if (direction === 'down') {
            snapshot.scale(1, -1);
        } else if (direction === 'right') {
            snapshot.rotate(90);
            snapshot.scale(-1, 1);
        } else if (direction === 'left') {
            snapshot.rotate(-90);
        }
        draw(-span / 2, span, tall);
        snapshot.restore();
    }

    // The centre of radial and circle, and the size they scale by.
    _centre(width, height) {
        const s = this._settings;
        return [s.get_double('position-x') * width, s.get_double('position-y') * height,
            Math.min(width, height) * s.get_double('scale')];
    }

    /* Everything a style draws goes into one path, painted with one gradient
     * laid over the whole area, so a colour belongs to a height (or distance)
     * on the screen, not to a fraction of each bar, and GTK draws a few nodes
     * rather than one per bar (213 gradient nodes cost about 19% CPU). */
    _paint(snapshot, path, how, gradient) {
        if (path.is_empty())
            return;
        if (how instanceof Gsk.Stroke)
            snapshot.push_stroke(path, how);
        else
            snapshot.push_fill(path, how);
        gradient();
        snapshot.pop();
    }

    // Root colour at y = 0, tip colour at y = -tall.
    _upwards(snapshot, left, span, tall) {
        return () => snapshot.append_linear_gradient(rect(left, -tall, span, tall),
            point(0, 0), point(0, -tall), this._stops);
    }

    _outwards(snapshot, cx, cy, from, to) {
        return () => snapshot.append_radial_gradient(rect(cx - to, cy - to, 2 * to, 2 * to),
            point(cx, cy), to, to, from / to, 1, this._stops);
    }

    // A row of thin bars growing from their root line.
    _bars(snapshot, width, height) {
        const pitch = 6, bar = 5;
        this._rooted(snapshot, width, height, (from, span, tall) => {
            this._resize(Math.floor(span / pitch));
            const left = from + (span - this._shown.length * pitch) / 2;
            const builder = new Gsk.PathBuilder();
            const soft = this._settings.get_boolean('soft-ends'), n = this._shown.length;
            this._shown.forEach((level, i) => {
                const h = level * tall * (soft ? softEnd((i + 0.5) / n) : 1);
                if (h >= 1)
                    builder.add_rect(rect(left + i * pitch, -h, bar, h));
            });
            this._paint(snapshot, builder.to_path(), Gsk.FillRule.WINDING,
                this._upwards(snapshot, from, span, tall));
        });
    }

    // The spectrum as a filled hillside along its root line, outlined in the tip
    // colour.
    _graph(snapshot, width, height) {
        const step = 10;
        this._rooted(snapshot, width, height, (from, span, tall) => {
            this._resize(Math.floor(span / step) + 1);
            if (!this._shown.some(level => level > QUIET))
                return;
            const soft = this._settings.get_boolean('soft-ends'), last = this._shown.length - 1;
            const points = Array.from(this._shown, (level, i) =>
                [from + i * span / last, -level * tall * (soft ? softEnd(i / last) : 1)]);
            const area = new Gsk.PathBuilder();
            area.move_to(from, 0);
            curve(area, points, false);
            area.line_to(from + span, 0);
            area.close();
            const outline = new Gsk.PathBuilder();
            outline.move_to(...points[0]);
            curve(outline, points, false);
            this._paint(snapshot, area.to_path(), Gsk.FillRule.WINDING,
                this._upwards(snapshot, from, span, tall));
            snapshot.append_stroke(outline.to_path(), stroke(2), this._tip);
        });
    }

    // The sound wave itself, across the screen. It starts at a rising zero
    // crossing, so a steady tone stands still instead of scrolling.
    _wave(snapshot, width, height) {
        const samples = this._listener.samples, span = SIZE / 4;   // 21 ms
        let start = SIZE - span;
        for (let i = SIZE - span; i > SIZE - 2 * span; i--) {
            if (samples[i - 1] < 0 && samples[i] >= 0) {
                start = i;
                break;
            }
        }
        // At the default height of 0.45 a full-scale wave swings 30% of the
        // screen either way.
        const amplitude = height * this._settings.get_double('height') * 2 / 3;
        const middle = height * this._settings.get_double('position-y');
        const count = Math.min(span, Math.floor(width / 3));
        const points = Array.from({length: count}, (_, i) =>
            [i * width / (count - 1), middle - samples[start + Math.floor(i * span / count)] * amplitude]);
        const builder = new Gsk.PathBuilder();
        builder.move_to(...points[0]);
        curve(builder, points, false);
        this._paint(snapshot, builder.to_path(), stroke(2.5), () =>
            snapshot.append_linear_gradient(rect(0, middle - amplitude, width, 2 * amplitude),
                point(0, middle - amplitude), point(0, middle + amplitude), this._mirrored));
    }

    // Points around a circle, bass at the bottom and treble at the top,
    // mirrored left and right, going once round: [level, outward x, outward y].
    _around(half) {
        this._resize(half);
        const result = [];
        for (const side of [1, -1]) {
            for (let i = 0; i < half; i++) {
                const n = side > 0 ? i : half - 1 - i;
                const angle = side * Math.PI * (n + 0.5) / half;
                result.push([this._shown[n], -Math.sin(angle), Math.cos(angle)]);
            }
        }
        return result;
    }

    // A ring of bars pointing outwards.
    _radial(snapshot, width, height) {
        const [cx, cy, size] = this._centre(width, height);
        const radius = size * 0.16, tall = size * 0.22;
        const bar = 4;
        const builder = new Gsk.PathBuilder();
        builder.add_circle(point(cx, cy), radius - 2);
        builder.add_circle(point(cx, cy), radius - 4);   // with even-odd, a 2 px ring
        for (const [level, dx, dy] of this._around(80)) {
            const h = Math.max(1, level * tall);
            const nx = -dy * bar / 2, ny = dx * bar / 2;        // across the bar
            const x0 = cx + dx * radius, y0 = cy + dy * radius;
            const x1 = x0 + dx * h, y1 = y0 + dy * h;
            builder.move_to(x0 - nx, y0 - ny);
            builder.line_to(x1 - nx, y1 - ny);
            builder.line_to(x1 + nx, y1 + ny);
            builder.line_to(x0 + nx, y0 + ny);
            builder.close();
        }
        this._paint(snapshot, builder.to_path(), Gsk.FillRule.EVEN_ODD,
            this._outwards(snapshot, cx, cy, radius, radius + tall));
    }

    // A circle whose outline swells with the sound.
    _circle(snapshot, width, height) {
        const [cx, cy, size] = this._centre(width, height);
        const radius = size * 0.18, tall = size * 0.18;
        const points = this._around(90).map(([level, dx, dy]) =>
            [cx + dx * (radius + level * tall), cy + dy * (radius + level * tall)]);
        const builder = new Gsk.PathBuilder();
        curve(builder, points, true);
        this._paint(snapshot, builder.to_path(), stroke(3),
            this._outwards(snapshot, cx, cy, radius, radius + tall));
    }
});
