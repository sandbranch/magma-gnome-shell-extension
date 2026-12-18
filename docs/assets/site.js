/* The page around the drawing: where the samples come from (the loop, a
 * file, the microphone), the preferences window, the tiles and the films.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

import {Drawing, PALETTES, SIZE, Spectrum} from './magma.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const spectrum = new Spectrum();

// ---- Sound ----

/* The drawing reads SIZE samples ending at the playhead. For the loop and
 * for files the samples come from the decoded buffer, so the drawing runs
 * with the sound off too; for the microphone they come from an analyser. */
const sound = {
    kind: 'loop',
    buffer: null,          // AudioBuffer, for playing
    mono: new Float32Array(SIZE),
    rate: 48000,
    context: null,
    node: null,            // what is playing, when the sound is on
    analyser: null,
    stream: null,
    audible: false,
    startedAt: 0,          // context time at offset 0, while audible
    clockStart: performance.now(),
};

function mix(buffer) {
    const mono = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < mono.length; i++)
            mono[i] += data[i] / buffer.numberOfChannels;
    }
    return mono;
}

function context() {
    sound.context ??= new AudioContext({latencyHint: 'playback'});
    return sound.context;
}

function position() {
    if (sound.audible) {
        const c = sound.context;
        return c.currentTime - sound.startedAt - (c.outputLatency || c.baseLatency || 0);
    }
    return (performance.now() - sound.clockStart) / 1000;
}

function fill() {
    spectrum.rate = sound.rate;
    if (sound.kind === 'mic') {
        if (sound.analyser)
            sound.analyser.getFloatTimeDomainData(spectrum.samples);
        return;
    }
    const data = sound.mono, n = data.length;
    const end = Math.floor(position() * sound.rate);
    for (let i = 0; i < SIZE; i++)
        spectrum.samples[i] = data[(((end - SIZE + i) % n) + n) % n];
}

function stopSource() {
    sound.node?.stop();
    sound.node = null;
}

async function startSource(offset) {
    const c = context();
    await c.resume();
    stopSource();
    const node = c.createBufferSource();
    node.buffer = sound.buffer;
    node.loop = true;
    node.connect(c.destination);
    node.start(0, offset % sound.buffer.duration);
    sound.node = node;
    sound.startedAt = c.currentTime - offset % sound.buffer.duration;
}

async function setAudible(on) {
    if (!sound.buffer && sound.kind !== 'mic')
        return;
    const at = position();
    if (on) {
        await startSource(at);
        sound.audible = true;
    } else {
        stopSource();
        sound.audible = false;
        sound.clockStart = performance.now() - at * 1000;
    }
    show();
}

function dropMicrophone() {
    sound.stream?.getTracks().forEach(track => track.stop());
    sound.stream = sound.analyser = null;
}

async function useBuffer(kind, buffer) {
    dropMicrophone();
    const wasAudible = sound.audible;
    stopSource();
    sound.audible = false;
    sound.kind = kind;
    sound.buffer = buffer;
    sound.mono = mix(buffer);
    sound.rate = buffer.sampleRate;
    sound.clockStart = performance.now();
    if (wasAudible || kind === 'file')
        await setAudible(true);
    show();
}

// The loop is made in tools/loop from oscillators and noise. Decoding it
// offline starts no audio, so the browser has nothing to block.
let loopBuffer = null;
const loopReady = fetch('assets/media/loop.mp3')
    .then(response => response.arrayBuffer())
    .then(data => new OfflineAudioContext(2, 1, 48000).decodeAudioData(data))
    .then(buffer => {
    loopBuffer = buffer;
    if (sound.kind === 'loop')
        useBuffer('loop', buffer);
    if (reduced)
        setTimeout(() => drawOnce(), 50);
});

async function useMicrophone() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({audio: {
            echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        }});
        stopSource();
        sound.audible = false;
        const c = context();
        await c.resume();
        const analyser = c.createAnalyser();
        analyser.fftSize = SIZE;
        c.createMediaStreamSource(stream).connect(analyser);
        Object.assign(sound, {kind: 'mic', stream, analyser, rate: c.sampleRate});
    } catch {
        note('The browser did not give this page the microphone, so the drawing stays on the loop.');
        return;
    }
    show();
}

// ---- Settings, the preferences window ----

const settings = {
    style: 'bars', colors: [...PALETTES.magma], direction: 'up', pinned: true, softEnds: true,
    height: 0.55, width: 1, rootX: 0.5, rootY: 1, x: 0.5, y: 0.62, scale: 1,
};

// Which position rows each style uses, as in Magma's preferences.
const POSITION = {
    direction: ['bars', 'graph'],
    pinned: ['bars', 'graph'],
    softEnds: ['bars', 'graph'],
    height: ['bars', 'graph', 'wave'],
    width: ['bars', 'graph'],
    rootX: ['bars', 'graph'],
    rootY: ['bars', 'graph'],
    x: ['radial', 'circle'],
    y: ['radial', 'circle', 'wave'],
    scale: ['radial', 'circle'],
};

// The screen edge each direction grows away from, as in Magma's preferences.
const STANDS_ON = {up: ['rootY', 1], down: ['rootY', 0], right: ['rootX', 0], left: ['rootX', 1]};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const palettes = $('#palettes');
for (const [name, colors] of Object.entries(PALETTES)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.palette = name;
    button.title = name[0].toUpperCase() + name.slice(1);
    button.setAttribute('aria-label', button.title);
    button.style.background = `linear-gradient(to top, ${colors[0]}, ${colors[1]} 45%, ${colors[2]})`;
    palettes.append(button);
}

function note(text) {
    $('#sound-note').textContent = text;
}

function show() {
    for (const b of $$('[data-style]'))
        b.setAttribute('aria-pressed', b.dataset.style === settings.style);
    for (const b of $$('[data-direction]'))
        b.setAttribute('aria-pressed', b.dataset.direction === settings.direction);
    for (const [key, styles] of Object.entries(POSITION))
        $(`.row[data-key="${key}"]`).hidden = !styles.includes(settings.style);
    // Pinned, the coordinate away from the edge is not used.
    if (settings.pinned)
        $(`.row[data-key="${STANDS_ON[settings.direction][0]}"]`).hidden = true;
    $('#pinned').checked = settings.pinned;
    $('#soft-ends').checked = settings.softEnds;
    for (const input of $$('[data-setting]'))
        input.value = settings[input.dataset.setting];
    for (const b of $$('[data-palette]'))
        b.setAttribute('aria-pressed', PALETTES[b.dataset.palette].join() === settings.colors.join());
    for (const input of $$('[data-color]'))
        input.value = settings.colors[input.dataset.color];
    for (const b of $$('[data-sound]'))
        b.setAttribute('aria-pressed', b.dataset.sound === sound.kind);

    const hear = $('#hear');
    hear.hidden = sound.kind === 'mic';
    hear.textContent = sound.audible ? 'Sound on' : 'Sound off';
    hear.setAttribute('aria-pressed', sound.audible);
    note({
        loop: sound.audible
            ? 'Playing the sixteen-bar loop made for this page.'
            : 'The drawing follows a sixteen-bar loop made for this page, with the sound off. Turn it on to hear it.',
        file: 'Playing your file. It stays on your computer: nothing is uploaded.',
        mic: 'Listening to your microphone. Nothing is recorded or sent anywhere; Magma itself only ever listens to an output.',
    }[sound.kind]);
}

$('#styles-control').addEventListener('click', event => {
    const style = event.target.dataset?.style;
    if (style) {
        settings.style = style;
        show();
    }
});
// A new direction always starts from its edge, keeping its width, as in
// Magma's preferences; turning between up/down and left/right also centres
// the line along its new edge.
$('#direction-control').addEventListener('click', event => {
    const direction = event.target.dataset?.direction;
    if (!direction || direction === settings.direction)
        return;
    const [oldKey] = STANDS_ON[settings.direction];
    const [key, value] = STANDS_ON[direction];
    if (key !== oldKey)
        settings[oldKey] = 0.5;
    settings[key] = value;
    settings.direction = direction;
    show();
});
$('#soft-ends').addEventListener('change', event => {
    settings.softEnds = event.target.checked;
});
$('#pinned').addEventListener('change', event => {
    settings.pinned = event.target.checked;
    const [key, value] = STANDS_ON[settings.direction];
    settings[key] = value;
    show();
});
// Each slider snaps onto its mark (Magma's default) when dragged close, as in
// Magma's preferences.
for (const input of $$('[data-setting]')) {
    input.addEventListener('input', () => {
        let value = Number(input.value);
        const mark = Number(input.dataset.mark);
        if (Math.abs(value - mark) < (input.max - input.min) * 0.02)
            input.value = value = mark;
        settings[input.dataset.setting] = value;
    });
}
palettes.addEventListener('click', event => {
    const name = event.target.dataset?.palette;
    if (name) {
        settings.colors = [...PALETTES[name]];
        show();
    }
});
for (const input of $$('[data-color]')) {
    input.addEventListener('input', () => {
        settings.colors[input.dataset.color] = input.value;
        show();
    });
}
$('#hear').addEventListener('click', () => setAudible(!sound.audible));
$('#sound-control').addEventListener('click', async event => {
    const kind = event.target.dataset?.sound;
    if (kind === 'loop') {
        await loopReady;
        await useBuffer('loop', loopBuffer);
    } else if (kind === 'file') {
        $('#file').click();
    } else if (kind === 'mic') {
        await useMicrophone();
    }
});
$('#file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file)
        return;
    try {
        const buffer = await context().decodeAudioData(await file.arrayBuffer());
        await useBuffer('file', buffer);
    } catch {
        note(`The browser could not read ${file.name} as audio.`);
    }
});

// ---- Drawings ----

const stage = new Drawing($('#stage'), settings);
const tiles = $$('.tile canvas').map((canvas, i) => {
    const style = canvas.parentElement.dataset.tile;
    const colors = [PALETTES.magma, PALETTES.ocean, PALETTES.ice, PALETTES.forest, PALETTES.mono][i];
    return new Drawing(canvas, {
        style, colors: [...colors], direction: 'up', pinned: true,
        height: style === 'wave' ? 0.9 : 0.6, x: 0.5, y: 0.5, scale: 1.25,
    });
});
for (const button of $$('[data-tile]')) {
    button.addEventListener('click', () => {
        settings.style = button.dataset.tile;
        show();
        $('#try').scrollIntoView({behavior: reduced ? 'auto' : 'smooth'});
    });
}

// Only what is on screen is drawn.
const visible = new Set();
const watch = new IntersectionObserver(entries => {
    for (const entry of entries)
        entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target);
});
for (const drawing of [stage, ...tiles])
    watch.observe(drawing.canvas);
const drawings = [stage, ...tiles];

let last = 0, running = !reduced;
function tick(now) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    fill();
    spectrum.analyse();
    for (const drawing of drawings) {
        if (visible.has(drawing.canvas))
            drawing.frame(spectrum, dt);
    }
    if (running)
        requestAnimationFrame(tick);
}

// With reduced motion the page shows one still frame, from the loop's
// busiest stretch, and moves only once the sound is turned on.
function drawOnce() {
    sound.clockStart = performance.now() - loopBuffer.duration * 0.4 * 1000;
    fill();
    spectrum.analyse();
    for (const drawing of drawings) {
        for (let i = 0; i < 3; i++)
            drawing.frame(spectrum, 0);
    }
}
if (reduced) {
    $('#hear').addEventListener('click', () => {
        if (!running) {
            running = true;
            requestAnimationFrame(tick);
        }
    });
} else {
    requestAnimationFrame(tick);
}

// ---- Films and copy buttons ----

const films = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
        if (isIntersecting && !reduced)
            target.play().catch(() => {});
        else
            target.pause();
    }
}, {threshold: 0.25});
for (const video of $$('.films video')) {
    films.observe(video);
    if (reduced)
        video.controls = true;
}

for (const button of $$('[data-copy]')) {
    button.addEventListener('click', async () => {
        await navigator.clipboard.writeText(button.previousElementSibling.textContent);
        button.textContent = 'Copied';
        setTimeout(() => (button.textContent = 'Copy'), 1600);
    });
}

show();
