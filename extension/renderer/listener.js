/* What the computer plays: its last samples, and their spectrum.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import GLib from 'gi://GLib';
import Gst from 'gi://Gst?version=1.0';
import GstApp from 'gi://GstApp?version=1.0';

const RATE = 48000;
export const SIZE = 4096;    // samples per FFT: 85 ms, 11.7 Hz a bin
const LOW = 30;              // Hz, the lowest frequency drawn
const HIGH = 16000;          // Hz, the highest
const FLOOR = -80;           // dB that draws as nothing
const RANGE = 65;            // dB from nothing to full height
export const QUIET = 1e-3;   // below this a level or a sample shows nothing

/* Keeps the last SIZE samples of a PipeWire output, and their spectrum on
 * request. PipeWire lets a client capture what an output plays with no portal
 * and no prompt.
 *
 * The samples are pulled from an appsink on the main loop: appsink's own
 * new-sample signal comes on a streaming thread, where GJS will not run
 * JavaScript. The FFT runs here rather than in GStreamer's spectrum element,
 * whose 1024 values per update each cost a call through GObject
 * introspection. */
export class Listener {
    constructor(sink, applicationId, onSound) {
        Gst.init(null);
        void GstApp;   // loads the typelib that gives appsink its pull methods

        // The extension recognises this stream by its application id, to keep
        // it from lighting the microphone indicator. It must only ever read
        // an output: capture.sink stays on, whatever else changes here.
        const props = ['props', 'stream.capture.sink=true', `application.id=${applicationId}`];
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

    // True if anything that arrived is audible.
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
export function levels(db, count, out) {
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
