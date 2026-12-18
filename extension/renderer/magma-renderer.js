#!@GJS@ -m
/* Magma's renderer: listens to what the computer plays and draws it.
 *
 *     gjs -m magma-renderer.js [bars|radial] [PIPEWIRE-SINK]
 *
 * Started by the extension, which places its window on the desktop. With no
 * sink named, or an empty name, it listens to the default output.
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
import Gtk from 'gi://Gtk?version=4.0';

const [style = 'bars', sink] = ARGV;

const RATE = 48000;
const BINS = 1024;           // linear spectrum bins, 23.4 Hz each
const LOW = 30;              // Hz, the lowest frequency drawn
const HIGH = 16000;          // Hz, the highest
const FLOOR = -80;           // dB that draws as nothing
const RANGE = 65;            // dB from nothing to full height
const GRAVITY = 1.4;         // full heights per second that a bar falls

/* Listens to a PipeWire sink and keeps its latest spectrum in dB. PipeWire
 * lets a client capture what a sink plays with no portal and no prompt. */
class Listener {
    constructor(onSound) {
        Gst.init(null);
        // The extension recognises this stream by its application id, to keep
        // it from lighting the microphone indicator. It must only ever read
        // an output: capture.sink stays on, whatever else changes here.
        const props = ['props', 'stream.capture.sink=true', 'application.id=io.github.sandbranch.Magma'];
        if (sink)
            props.push(`target.object=${sink}`);
        this.db = new Float32Array(BINS).fill(FLOOR);
        this._pipeline = Gst.parse_launch(
            `pipewiresrc stream-properties="${props.join(',')}" client-name=magma ! ` +
            `audioconvert ! audio/x-raw,format=F32LE,channels=1,rate=${RATE} ! ` +
            `spectrum bands=${BINS} interval=16666667 threshold=${FLOOR} ! ` +
            'fakesink sync=false');
        const bus = this._pipeline.get_bus();
        bus.add_signal_watch();
        bus.connect('message::element', (_bus, message) => {
            const structure = message.get_structure();
            if (structure?.get_name() !== 'spectrum')
                return;
            // get_value() cannot convert a GstValueList; get_list() can.
            const [, magnitude] = structure.get_list('magnitude');
            let loud = false;
            for (let i = 0; i < BINS; i++) {
                this.db[i] = magnitude.get_nth(i);
                loud ||= this.db[i] > FLOOR;
            }
            if (loud)
                onSound();
        });
        this._pipeline.set_state(Gst.State.PLAYING);
    }

    stop() {
        this._pipeline.set_state(Gst.State.NULL);
    }
}

/* Reads `count` levels, 0 to 1, from the spectrum into `out`, spaced evenly
 * in pitch from LOW to HIGH. Each level is a triangle-weighted average of the
 * bins one and a half bars either side, so neighbours blend into a contour
 * rather than flicker apart; at the bass end, where a bar is narrower than a
 * bin, it is interpolated between bins instead. */
function sample(db, count, out) {
    const binHz = RATE / 2 / BINS;
    const span = Math.log(HIGH / LOW);
    const at = x => LOW * Math.exp(span * x / count) / binHz;
    for (let i = 0; i < count; i++) {
        const centre = at(i + 0.5), from = at(i - 1), to = at(i + 2);
        let value;
        if (to - from < 2) {
            const k = Math.min(Math.floor(centre), BINS - 2), t = centre - k;
            value = db[k] * (1 - t) + db[k + 1] * t;
        } else {
            let sum = 0, weight = 0;
            for (let k = Math.ceil(from); k <= Math.min(to, BINS - 1); k++) {
                const w = 1 - Math.abs(k - centre) / (k < centre ? centre - from : to - centre);
                sum += db[k] * w;
                weight += w;
            }
            value = sum / weight;
        }
        out[i] = Math.min(1, Math.max(0, (value - FLOOR) / RANGE));
    }
}

const rgba = hex => {
    const color = new Gdk.RGBA();
    color.parse(hex);
    return color;
};

// Magma's colours, from the root of a bar to its tip.
const STOPS = [[0, '#7b2382'], [0.45, '#e0506b'], [1, '#fdc47d']].map(([offset, hex]) =>
    new Gsk.ColorStop({offset, color: rgba(hex)}));

const point = (x, y) => new Graphene.Point({x, y});
const rect = (x, y, width, height) =>
    new Graphene.Rect({origin: point(x, y), size: new Graphene.Size({width, height})});

const Visualiser = GObject.registerClass(
class Visualiser extends Gtk.Widget {
    _init(listener) {
        super._init({hexpand: true, vexpand: true});
        this._listener = listener;
        this._target = new Float32Array(0);
        this._shown = new Float32Array(0);
        this._tick = 0;
    }

    /* Frames are drawn only while there is something to show: in silence,
     * once every bar has fallen, the frame clock is let go until the listener
     * hears something again. */
    wake() {
        if (this._tick)
            return;
        this._last = 0;
        this._tick = this.add_tick_callback((_widget, clock) => {
            const moving = this._fall(clock.get_frame_time());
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

    /* A bar jumps up to a louder level at once, and falls back under gravity,
     * so a beat lands sharply and decays smoothly between the spectrum
     * updates, which come at PipeWire's pace, not the screen's. */
    _fall(now) {
        const dt = this._last ? (now - this._last) / 1e6 : 0;
        this._last = now;
        sample(this._listener.db, this._shown.length, this._target);
        let moving = false;
        for (let i = 0; i < this._shown.length; i++) {
            this._shown[i] = Math.max(this._target[i], this._shown[i] - GRAVITY * dt);
            // Averaging bins all at the floor can leave 1e-16, not 0.
            moving ||= this._shown[i] > 1e-3;
        }
        return moving || this._shown.length === 0;
    }

    vfunc_snapshot(snapshot) {
        if (style === 'radial')
            this._radial(snapshot);
        else
            this._bars(snapshot);
    }

    /* Every bar goes into one path, filled with one gradient laid over the
     * whole area, so a colour belongs to a height on the screen, not to a
     * fraction of each bar, and GTK draws a single node rather than one per
     * bar (213 gradient nodes cost the renderer about 19% CPU). */
    _fill(snapshot, builder, rule, gradient) {
        const path = builder.to_path();
        if (path.is_empty())
            return;
        snapshot.push_fill(path, rule);
        gradient();
        snapshot.pop();
    }

    // A row of thin bars along the bottom of the screen.
    _bars(snapshot) {
        const width = this.get_width(), height = this.get_height();
        const pitch = 6, bar = 5;
        this._resize(Math.floor(width / pitch));
        const left = (width - this._shown.length * pitch) / 2;
        const tall = height * 0.45;
        const builder = new Gsk.PathBuilder();
        this._shown.forEach((level, i) => {
            const h = level * tall;
            if (h >= 1)
                builder.add_rect(rect(left + i * pitch, height - h, bar, h));
        });
        this._fill(snapshot, builder, Gsk.FillRule.WINDING, () => snapshot.append_linear_gradient(
            rect(0, height - tall, width, tall), point(0, height), point(0, height - tall), STOPS));
    }

    // A ring of bars around the middle of the screen, bass at the bottom and
    // treble at the top, mirrored left and right.
    _radial(snapshot) {
        const width = this.get_width(), height = this.get_height();
        const cx = width / 2, cy = height / 2;
        const radius = Math.min(width, height) * 0.16;
        const tall = Math.min(width, height) * 0.22;
        const half = 80, bar = 4;
        this._resize(half);
        const builder = new Gsk.PathBuilder();
        builder.add_circle(point(cx, cy), radius - 2);
        builder.add_circle(point(cx, cy), radius - 4);   // with even-odd, a 2 px ring
        for (const side of [1, -1]) {
            this._shown.forEach((level, i) => {
                const h = Math.max(1, level * tall);
                // Straight down, turned towards the top as i climbs.
                const angle = side * Math.PI * (i + 0.5) / half;
                const dx = -Math.sin(angle), dy = Math.cos(angle);  // outwards
                const nx = -dy * bar / 2, ny = dx * bar / 2;        // across
                const x0 = cx + dx * radius, y0 = cy + dy * radius;
                const x1 = x0 + dx * h, y1 = y0 + dy * h;
                builder.move_to(x0 - nx, y0 - ny);
                builder.line_to(x1 - nx, y1 - ny);
                builder.line_to(x1 + nx, y1 + ny);
                builder.line_to(x0 + nx, y0 + ny);
                builder.close();
            });
        }
        const r = radius + tall;
        this._fill(snapshot, builder, Gsk.FillRule.EVEN_ODD, () => snapshot.append_radial_gradient(
            rect(cx - r, cy - r, 2 * r, 2 * r), point(cx, cy), r, r,
            radius / r, 1, STOPS));
    }
});

// Not unique: a renderer restarted with a new style must not hand itself over
// to the one still exiting.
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

    let visualiser;
    listener = new Listener(() => visualiser.wake());
    visualiser = new Visualiser(listener);
    const window = new Gtk.Window({application: app, title: 'Magma', decorated: false});
    window.set_child(visualiser);
    // Clicks go through to whatever is under the visualiser: desktop icons,
    // or the shell's own background menu.
    window.connect('realize', () => window.get_surface().set_input_region(new Cairo.Region()));
    window.present();
});
app.connect('shutdown', () => listener?.stop());
app.run([]);
