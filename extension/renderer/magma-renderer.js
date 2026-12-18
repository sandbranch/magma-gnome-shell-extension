#!@GJS@ -m
/* Magma's renderer: listens to what the computer plays and draws it.
 *
 *     gjs -m magma-renderer.js
 *
 * Started by the extension, which places its window on the desktop. Reads the
 * extension's settings itself, so a new style, colour or output takes effect
 * at once, without a restart.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import Cairo from 'cairo';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk?version=4.0';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gst from 'gi://Gst?version=1.0';
import GstApp from 'gi://GstApp?version=1.0';
import Gtk from 'gi://Gtk?version=4.0';

const RATE = 48000;
const SIZE = 4096;           // samples per FFT: 85 ms, 11.7 Hz a bin
const LOW = 30;              // Hz, the lowest frequency drawn
const HIGH = 16000;          // Hz, the highest
const FLOOR = -80;           // dB that draws as nothing
const RANGE = 65;            // dB from nothing to full height
const GRAVITY = 1.4;         // full heights per second that a level falls
const QUIET = 1e-3;          // below this a level or a sample shows nothing

/* Keeps the last SIZE samples of a PipeWire output, and their spectrum on
 * request. PipeWire lets a client capture what an output plays with no portal
 * and no prompt.
 *
 * The samples are pulled from an appsink on the main loop: appsink's own
 * new-sample signal comes on a streaming thread, where GJS will not run
 * JavaScript. The FFT runs here rather than in GStreamer's spectrum element,
 * whose 1024 values per update each cost a call through GObject
 * introspection. */
class Listener {
    constructor(sink, onSound) {
        Gst.init(null);
        void GstApp;   // loads the typelib that gives appsink its pull methods

        // The extension recognises this stream by its application id, to keep
        // it from lighting the microphone indicator. It must only ever read
        // an output: capture.sink stays on, whatever else changes here.
        const props = ['props', 'stream.capture.sink=true', 'application.id=io.github.sandbranch.Magma'];
        if (sink)
            props.push(`target.object=${sink}`);
        this._pipeline = Gst.parse_launch(
            `pipewiresrc stream-properties="${props.join(',')}" client-name=magma ! ` +
            `audioconvert ! audio/x-raw,format=F32LE,channels=1,rate=${RATE} ! ` +
            'appsink name=out sync=false max-buffers=8 drop=true');
        this._out = this._pipeline.get_by_name('out');

        this._ring = new Float32Array(SIZE);
        this._head = 0;
        this.samples = new Float32Array(SIZE);   // oldest first
        this.db = new Float32Array(SIZE / 2).fill(FLOOR);
        this._re = new Float64Array(SIZE);
        this._im = new Float64Array(SIZE);
        this._window = Float64Array.from({length: SIZE},
            (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1)));
        this._cos = Float64Array.from({length: SIZE / 2}, (_, k) => Math.cos(-2 * Math.PI * k / SIZE));
        this._sin = Float64Array.from({length: SIZE / 2}, (_, k) => Math.sin(-2 * Math.PI * k / SIZE));
        const bits = Math.log2(SIZE);
        this._reverse = Uint32Array.from({length: SIZE}, (_, i) => {
            let r = 0;
            for (let b = 0; b < bits; b++)
                r |= ((i >> b) & 1) << (bits - 1 - b);
            return r;
        });

        this._pull = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            if (this._take())
                onSound();
            return GLib.SOURCE_CONTINUE;
        });
        this._pipeline.set_state(Gst.State.PLAYING);
    }

    stop() {
        GLib.source_remove(this._pull);
        this._pipeline.set_state(Gst.State.NULL);
    }

    // Moves whatever has arrived into the ring; true if any of it is audible.
    _take() {
        let loud = false, sample;
        while ((sample = this._out.try_pull_sample(0))) {
            const buffer = sample.get_buffer();
            const [ok, map] = buffer.map(Gst.MapFlags.READ);
            if (!ok)
                continue;
            const data = new Float32Array(map.data.buffer, map.data.byteOffset, map.data.byteLength / 4);
            for (const value of data) {
                this._ring[this._head] = value;
                this._head = (this._head + 1) % SIZE;
                loud ||= Math.abs(value) > QUIET;
            }
            buffer.unmap(map);
        }
        return loud;
    }

    // Fills `samples` and `db` from the ring.
    analyse() {
        const {_re: re, _im: im, _ring: ring, _head: head} = this;
        for (let i = 0; i < SIZE; i++) {
            const value = ring[(head + i) % SIZE];
            this.samples[i] = value;
            re[this._reverse[i]] = value * this._window[i];
            im[this._reverse[i]] = 0;
        }
        for (let size = 2; size <= SIZE; size *= 2) {
            const half = size / 2, stride = SIZE / size;
            for (let start = 0; start < SIZE; start += size) {
                for (let k = 0; k < half; k++) {
                    const wr = this._cos[k * stride], wi = this._sin[k * stride];
                    const a = start + k, b = a + half;
                    const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
        }
        // A full-scale sine under the Hann window peaks at SIZE / 4: 0 dB.
        const full = (SIZE / 4) ** 2;
        for (let k = 0; k < SIZE / 2; k++)
            this.db[k] = Math.max(FLOOR, 10 * Math.log10((re[k] * re[k] + im[k] * im[k]) / full + 1e-12));
    }
}

/* Reads `count` levels, 0 to 1, from the spectrum into `out`, spaced evenly
 * in pitch from LOW to HIGH. Each level is a triangle-weighted average of the
 * bins one and a half steps either side, so neighbours blend into a contour
 * rather than flicker apart; at the bass end, where a step is narrower than a
 * bin, it is interpolated between bins instead. */
function levels(db, count, out) {
    const bins = db.length, binHz = RATE / 2 / bins;
    const span = Math.log(HIGH / LOW);
    const at = x => LOW * Math.exp(span * x / count) / binHz;
    for (let i = 0; i < count; i++) {
        const centre = at(i + 0.5), from = at(i - 1), to = at(i + 2);
        let value;
        if (to - from < 2) {
            const k = Math.min(Math.floor(centre), bins - 2), t = centre - k;
            value = db[k] * (1 - t) + db[k + 1] * t;
        } else {
            let sum = 0, weight = 0;
            for (let k = Math.ceil(from); k <= Math.min(to, bins - 1); k++) {
                const w = 1 - Math.abs(k - centre) / (k < centre ? centre - from : to - centre);
                sum += db[k] * w;
                weight += w;
            }
            value = sum / weight;
        }
        out[i] = Math.min(1, Math.max(0, (value - FLOOR) / RANGE));
    }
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

const Visualiser = GObject.registerClass(
class Visualiser extends Gtk.Widget {
    _init(settings) {
        super._init({hexpand: true, vexpand: true});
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
        for (const key of ['edge', 'height', 'position-x', 'position-y', 'scale'])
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
            const moving = this._advance(clock.get_frame_time());
            this.queue_draw();
            if (moving)
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            return GLib.SOURCE_REMOVE;
        });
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
        const width = this.get_width(), height = this.get_height();
        const draw = {
            bars: this._bars, graph: this._graph, wave: this._wave,
            radial: this._radial, circle: this._circle,
        }[this._settings.get_string('style')] ?? this._bars;
        draw.call(this, snapshot, width, height);
    }

    // A style that stands on an edge draws as if on the bottom one; for the
    // top edge it is drawn upside down.
    _onEdge(snapshot, height, draw) {
        const top = this._settings.get_string('edge') === 'top';
        if (top) {
            snapshot.save();
            snapshot.translate(point(0, height));
            snapshot.scale(1, -1);
        }
        draw();
        if (top)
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

    _upwards(snapshot, width, height, tall) {
        return () => snapshot.append_linear_gradient(rect(0, height - tall, width, tall),
            point(0, height), point(0, height - tall), this._stops);
    }

    _outwards(snapshot, cx, cy, from, to) {
        return () => snapshot.append_radial_gradient(rect(cx - to, cy - to, 2 * to, 2 * to),
            point(cx, cy), to, to, from / to, 1, this._stops);
    }

    // A row of thin bars along the bottom of the screen.
    _bars(snapshot, width, height) {
        const pitch = 6, bar = 5, tall = height * this._settings.get_double('height');
        this._resize(Math.floor(width / pitch));
        const left = (width - this._shown.length * pitch) / 2;
        const builder = new Gsk.PathBuilder();
        this._shown.forEach((level, i) => {
            const h = level * tall;
            if (h >= 1)
                builder.add_rect(rect(left + i * pitch, height - h, bar, h));
        });
        this._onEdge(snapshot, height, () => this._paint(snapshot, builder.to_path(),
            Gsk.FillRule.WINDING, this._upwards(snapshot, width, height, tall)));
    }

    // The spectrum as a filled hillside along the bottom, edged in the tip
    // colour.
    _graph(snapshot, width, height) {
        const step = 10, tall = height * this._settings.get_double('height');
        this._resize(Math.floor(width / step) + 1);
        if (!this._shown.some(level => level > QUIET))
            return;
        const points = Array.from(this._shown, (level, i) =>
            [i * width / (this._shown.length - 1), height - level * tall]);
        const area = new Gsk.PathBuilder();
        area.move_to(0, height);
        curve(area, points, false);
        area.line_to(width, height);
        area.close();
        const edge = new Gsk.PathBuilder();
        edge.move_to(...points[0]);
        curve(edge, points, false);
        this._onEdge(snapshot, height, () => {
            this._paint(snapshot, area.to_path(), Gsk.FillRule.WINDING,
                this._upwards(snapshot, width, height, tall));
            snapshot.append_stroke(edge.to_path(), stroke(2), this._tip);
        });
    }

    // The sound wave itself across the middle of the screen. It starts at a
    // rising zero crossing, so a steady tone stands still instead of
    // scrolling.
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

    // A ring of bars around the middle of the screen.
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

// The extension's settings, from the schema shipped beside this script.
function settings() {
    const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    const source = Gio.SettingsSchemaSource.new_from_directory(
        GLib.build_filenamev([here, '..', 'schemas']), Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({
        settings_schema: source.lookup('org.gnome.shell.extensions.magma', false),
    });
}

// Not unique: a renderer being restarted must not hand itself over to the one
// still exiting.
const app = new Gtk.Application({
    application_id: 'io.github.sandbranch.Magma',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
let listener;
app.connect('activate', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string('window { background: transparent; }');
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

    const config = settings();
    const visualiser = new Visualiser(config);
    const listen = () => {
        listener?.stop();
        listener = new Listener(config.get_string('sink'), () => visualiser.wake());
        visualiser.listener = listener;
    };
    config.connect('changed::sink', listen);
    listen();

    const window = new Gtk.Window({application: app, title: 'Magma', decorated: false});
    window.set_child(visualiser);
    // Clicks go through to whatever is under the visualiser: desktop icons,
    // or the shell's own background menu.
    window.connect('realize', () => window.get_surface().set_input_region(new Cairo.Region()));
    window.present();
});
app.connect('shutdown', () => listener?.stop());
app.run([]);
