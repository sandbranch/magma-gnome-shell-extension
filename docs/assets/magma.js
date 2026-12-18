/* Magma's analysis and drawing, ported from the extension's renderer to a
 * canvas: the same FFT, the same levels spaced in pitch, the same gravity,
 * the same five styles with the same proportions. What it draws here is what
 * Magma draws on a desktop.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

export const SIZE = 4096;    // samples per FFT
const LOW = 30;              // Hz, the lowest frequency drawn
const HIGH = 16000;          // Hz, the highest
const FLOOR = -80;           // dB that draws as nothing
const RANGE = 65;            // dB from nothing to full height
const GRAVITY = 1.4;         // full heights per second that a level falls

export const PALETTES = {
    magma: ['#7b2382', '#e0506b', '#fdc47d'],
    ocean: ['#1c3f8c', '#2a9db5', '#b8f2e6'],
    forest: ['#1e4d2b', '#5c9e31', '#e3e88a'],
    ice: ['#3a4a8c', '#8aa4e8', '#ffffff'],
    mono: ['#5e5c64', '#c0bfbc', '#ffffff'],
};

export class Spectrum {
    constructor() {
        this.samples = new Float32Array(SIZE);
        this.db = new Float32Array(SIZE / 2).fill(FLOOR);
        this.rate = 48000;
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
    }

    // After `samples` (oldest first) has been filled.
    analyse() {
        const {_re: re, _im: im} = this;
        for (let i = 0; i < SIZE; i++) {
            re[this._reverse[i]] = this.samples[i] * this._window[i];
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
        const full = (SIZE / 4) ** 2;
        for (let k = 0; k < SIZE / 2; k++)
            this.db[k] = Math.max(FLOOR, 10 * Math.log10((re[k] * re[k] + im[k] * im[k]) / full + 1e-12));
    }
}

function levels(db, rate, count, out) {
    const bins = db.length, binHz = rate / 2 / bins;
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

function curve(path, points, closed) {
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const n = points.length;
    if (closed) {
        path.moveTo(...mid(points[n - 1], points[0]));
        for (let i = 0; i < n; i++)
            path.quadraticCurveTo(...points[i], ...mid(points[i], points[(i + 1) % n]));
        path.closePath();
    } else {
        path.lineTo(...points[0]);
        for (let i = 1; i < n - 1; i++)
            path.quadraticCurveTo(...points[i], ...mid(points[i], points[i + 1]));
        path.lineTo(...points[n - 1]);
    }
}

// Soft ends: over the outer SOFT of the root line at each end, heights ease
// down to nothing along a smoothstep, instead of stopping at a wall. `at` runs
// 0 to 1 along the line.
const SOFT = 0.15;
function softEnd(at) {
    const t = Math.min(1, Math.min(at, 1 - at) / SOFT);
    return t * t * (3 - 2 * t);
}

/* One canvas, drawn in one style. `settings` holds what Magma's preferences
 * hold: style, colors, direction, pinned, softEnds, height, width, rootX, rootY (the
 * middle of the root line of bars and graph), x, y, scale. */
export class Drawing {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.settings = settings;
        this._ctx = canvas.getContext('2d');
        this._target = new Float32Array(0);
        this._shown = new Float32Array(0);
        new ResizeObserver(() => this._fit()).observe(canvas);
        this._fit();
    }

    _fit() {
        const ratio = window.devicePixelRatio || 1;
        this.width = this.canvas.clientWidth;
        this.height = this.canvas.clientHeight;
        this.canvas.width = Math.round(this.width * ratio);
        this.canvas.height = Math.round(this.height * ratio);
        this._ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    _resize(count) {
        if (this._shown.length !== count) {
            this._target = new Float32Array(count);
            this._shown = new Float32Array(count);
        }
    }

    frame(spectrum, dt) {
        const {width, height} = this, ctx = this._ctx, s = this.settings;
        ctx.clearRect(0, 0, width, height);
        const count = {
            bars: Math.floor(this._count(width, height) / 6), graph: Math.floor(this._count(width, height) / 10) + 1,
            radial: 80, circle: 90, wave: 0,
        }[s.style];
        this._resize(count);
        levels(spectrum.db, spectrum.rate, count, this._target);
        for (let i = 0; i < count; i++)
            this._shown[i] = Math.max(this._target[i], this._shown[i] - GRAVITY * dt);
        const [base, middle, tip] = s.colors;
        this._stops = [[0, base], [0.45, middle], [1, tip]];
        this._mirrored = [[0, tip], [0.3, middle], [0.5, base], [0.7, middle], [1, tip]];
        this[`_${s.style}`](ctx, width, height, spectrum);
    }

    _gradient(gradient, stops) {
        for (const [offset, color] of stops)
            gradient.addColorStop(offset, color);
        return gradient;
    }

    /* Bars and graph grow from a root line, placed anywhere by its middle
     * (rootX, rootY), or pinned to the edge they grow away from, and growing up, down, left or right. They draw as if
     * growing up from y = 0, along x from `from` to `from + span`, at most
     * `tall` high; the canvas is turned so that this lands where it should.
     * Going left or right, the bass is at the bottom. */
    _rooted(ctx, width, height, draw) {
        const s = this.settings, direction = s.direction ?? 'up';
        const side = direction === 'left' || direction === 'right';
        const span = (side ? height : width) * (s.width ?? 1);
        const tall = (side ? width : height) * s.height;
        ctx.save();
        let x = s.rootX ?? 0.5, y = s.rootY ?? 1;
        if (s.pinned ?? true) {
            if (side)
                x = direction === 'right' ? 0 : 1;
            else
                y = direction === 'down' ? 0 : 1;
        }
        ctx.translate(x * width, y * height);
        if (direction === 'down') {
            ctx.scale(1, -1);
        } else if (direction === 'right') {
            ctx.rotate(Math.PI / 2);
            ctx.scale(-1, 1);
        } else if (direction === 'left') {
            ctx.rotate(-Math.PI / 2);
        }
        draw(-span / 2, span, tall);
        ctx.restore();
    }

    // How many levels bars and graph have, from the length of their root line.
    _count(width, height) {
        const s = this.settings, side = s.direction === 'left' || s.direction === 'right';
        return (side ? height : width) * (s.width ?? 1);
    }

    _centre(width, height) {
        const s = this.settings;
        return [s.x * width, s.y * height, Math.min(width, height) * s.scale];
    }

    _bars(ctx, width, height) {
        const pitch = 6, bar = 5;
        this._rooted(ctx, width, height, (from, span, tall) => {
            const left = from + (span - this._shown.length * pitch) / 2;
            const path = new Path2D();
            const soft = this.settings.softEnds ?? true, n = this._shown.length;
            this._shown.forEach((level, i) => {
                const h = level * tall * (soft ? softEnd((i + 0.5) / n) : 1);
                if (h >= 1)
                    path.rect(left + i * pitch, -h, bar, h);
            });
            ctx.fillStyle = this._gradient(ctx.createLinearGradient(0, 0, 0, -tall), this._stops);
            ctx.fill(path);
        });
    }

    _graph(ctx, width, height) {
        const n = this._shown.length;
        this._rooted(ctx, width, height, (from, span, tall) => {
            const soft = this.settings.softEnds ?? true;
            const points = Array.from(this._shown, (level, i) =>
                [from + i * span / (n - 1), -level * tall * (soft ? softEnd(i / (n - 1)) : 1)]);
            const area = new Path2D();
            area.moveTo(from, 0);
            curve(area, points, false);
            area.lineTo(from + span, 0);
            area.closePath();
            const outline = new Path2D();
            outline.moveTo(...points[0]);
            curve(outline, points, false);
            ctx.fillStyle = this._gradient(ctx.createLinearGradient(0, 0, 0, -tall), this._stops);
            ctx.fill(area);
            ctx.strokeStyle = this.settings.colors[2];
            ctx.lineWidth = 2;
            ctx.lineJoin = ctx.lineCap = 'round';
            ctx.stroke(outline);
        });
    }

    _wave(ctx, width, height, spectrum) {
        const samples = spectrum.samples, span = SIZE / 4;
        let start = SIZE - span;
        for (let i = SIZE - span; i > SIZE - 2 * span; i--) {
            if (samples[i - 1] < 0 && samples[i] >= 0) {
                start = i;
                break;
            }
        }
        const amplitude = height * this.settings.height * 2 / 3;
        const middle = height * this.settings.y;
        const count = Math.min(span, Math.floor(width / 3));
        const points = Array.from({length: count}, (_, i) =>
            [i * width / (count - 1), middle - samples[start + Math.floor(i * span / count)] * amplitude]);
        const path = new Path2D();
        path.moveTo(...points[0]);
        curve(path, points, false);
        ctx.strokeStyle = this._gradient(
            ctx.createLinearGradient(0, middle - amplitude, 0, middle + amplitude), this._mirrored);
        ctx.lineWidth = 2.5;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.stroke(path);
    }

    _around(half) {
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

    _radial(ctx, width, height) {
        const [cx, cy, size] = this._centre(width, height);
        const radius = size * 0.16, tall = size * 0.22, bar = 4;
        const path = new Path2D();
        path.arc(cx, cy, radius - 2, 0, 2 * Math.PI);
        path.closePath();
        path.moveTo(cx + radius - 4, cy);
        path.arc(cx, cy, radius - 4, 0, 2 * Math.PI);
        path.closePath();
        for (const [level, dx, dy] of this._around(80)) {
            const h = Math.max(1, level * tall);
            const nx = -dy * bar / 2, ny = dx * bar / 2;
            const x0 = cx + dx * radius, y0 = cy + dy * radius;
            const x1 = x0 + dx * h, y1 = y0 + dy * h;
            path.moveTo(x0 - nx, y0 - ny);
            path.lineTo(x1 - nx, y1 - ny);
            path.lineTo(x1 + nx, y1 + ny);
            path.lineTo(x0 + nx, y0 + ny);
            path.closePath();
        }
        ctx.fillStyle = this._gradient(
            ctx.createRadialGradient(cx, cy, radius, cx, cy, radius + tall), this._stops);
        ctx.fill(path, 'evenodd');
    }

    _circle(ctx, width, height) {
        const [cx, cy, size] = this._centre(width, height);
        const radius = size * 0.18, tall = size * 0.18;
        const points = this._around(90).map(([level, dx, dy]) =>
            [cx + dx * (radius + level * tall), cy + dy * (radius + level * tall)]);
        const path = new Path2D();
        curve(path, points, true);
        ctx.strokeStyle = this._gradient(
            ctx.createRadialGradient(cx, cy, radius, cx, cy, radius + tall), this._stops);
        ctx.lineWidth = 3;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.stroke(path);
    }
}
