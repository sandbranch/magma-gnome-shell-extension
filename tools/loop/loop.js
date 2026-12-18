/* The page's music: sixteen bars at 112 beats a minute in A minor, made from
 * oscillators and noise, rendered in the browser. No recording, so nothing
 * to download and no licence to carry. Four bars of pad and arpeggio, eight
 * with drums and bass, two of breakdown, two to finish.
 *
 * Copyright 2026 David
 * SPDX-License-Identifier: GPL-3.0-or-later */

const BPM = 112;
const BEAT = 60 / BPM;
const BAR = 4 * BEAT;
const BARS = 16;

const midi = note => 440 * 2 ** ((note - 69) / 12);

// One chord a bar: root for the bass, three notes for the pad.
const CHORDS = [
    {root: 45, notes: [57, 60, 64]},   // A minor
    {root: 41, notes: [53, 57, 60]},   // F
    {root: 48, notes: [55, 60, 64]},   // C
    {root: 43, notes: [55, 59, 62]},   // G
];

export const LENGTH = BARS * BAR;

export async function renderLoop(rate = 48000) {
    const ctx = new OfflineAudioContext(2, Math.ceil(LENGTH * rate), rate);
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -14;
    out.ratio.value = 3;
    const level = ctx.createGain();
    level.gain.value = 0.6;
    out.connect(level).connect(ctx.destination);

    const noise = ctx.createBuffer(1, rate, rate);
    const white = noise.getChannelData(0);
    for (let i = 0; i < white.length; i++)
        white[i] = Math.random() * 2 - 1;

    // A dotted-eighth echo for the arpeggio.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = BEAT * 0.75;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.35;
    const wet = ctx.createGain();
    wet.gain.value = 0.4;
    echo.connect(feedback).connect(echo);
    echo.connect(wet).connect(out);

    const envelope = (node, t, peak, attack, decay) => {
        node.gain.setValueAtTime(0.0001, t);
        node.gain.exponentialRampToValueAtTime(peak, t + attack);
        node.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    };

    const kick = t => {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.frequency.setValueAtTime(150, t);
        osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
        envelope(gain, t, 0.9, 0.003, 0.35);
        osc.connect(gain).connect(out);
        osc.start(t);
        osc.stop(t + 0.4);
    };

    const hiss = (t, type, frequency, peak, decay) => {
        const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        src.buffer = noise;
        filter.type = type;
        filter.frequency.value = frequency;
        envelope(gain, t, peak, 0.002, decay);
        src.connect(filter).connect(gain).connect(out);
        src.start(t, Math.random() * 0.5);
        src.stop(t + decay + 0.05);
    };

    const snare = t => {
        hiss(t, 'bandpass', 1800, 0.5, 0.18);
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = 190;
        envelope(gain, t, 0.3, 0.002, 0.08);
        osc.connect(gain).connect(out);
        osc.start(t);
        osc.stop(t + 0.12);
    };

    const bass = (t, note, length) => {
        const osc = ctx.createOscillator(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = midi(note);
        filter.type = 'lowpass';
        filter.Q.value = 4;
        filter.frequency.setValueAtTime(900, t);
        filter.frequency.exponentialRampToValueAtTime(220, t + length);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.32, t + 0.01);
        gain.gain.setValueAtTime(0.32, t + length * 0.8);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
        osc.connect(filter).connect(gain).connect(out);
        osc.start(t);
        osc.stop(t + length + 0.01);
    };

    const pad = (t, notes, length) => {
        const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        filter.type = 'lowpass';
        filter.frequency.value = 1400;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.05, t + 0.4);
        gain.gain.setValueAtTime(0.05, t + length - 0.2);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
        filter.connect(gain).connect(out);
        for (const note of notes) {
            for (const cents of [-7, 7]) {
                const osc = ctx.createOscillator();
                osc.type = 'sawtooth';
                osc.frequency.value = midi(note);
                osc.detune.value = cents;
                osc.connect(filter);
                osc.start(t);
                osc.stop(t + length);
            }
        }
    };

    const pluck = (t, note) => {
        const osc = ctx.createOscillator(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.value = midi(note);
        filter.type = 'lowpass';
        filter.frequency.value = 2600;
        envelope(gain, t, 0.07, 0.004, 0.2);
        osc.connect(filter).connect(gain);
        gain.connect(out);
        gain.connect(echo);
        osc.start(t);
        osc.stop(t + 0.25);
    };

    for (let bar = 0; bar < BARS; bar++) {
        const t0 = bar * BAR, chord = CHORDS[bar % 4];
        const drums = bar >= 4 && bar < 12 || bar >= 14;
        const breakdown = bar === 12 || bar === 13;
        pad(t0, chord.notes, BAR);

        const arp = [...chord.notes, chord.notes[0] + 12, chord.notes[2] + 12, chord.notes[1] + 12];
        for (let step = 0; step < 16; step++) {
            if (!breakdown || step % 4 === 0)
                pluck(t0 + step * BEAT / 4, arp[(step * 5) % arp.length] + 12);
        }

        if (bar >= 2 && !breakdown) {
            for (let eighth = 0; eighth < 8; eighth++)
                hiss(t0 + eighth * BEAT / 2, 'highpass', 7000, eighth % 2 ? 0.12 : 0.07, eighth === 7 ? 0.2 : 0.04);
        }
        if (drums) {
            for (let beat = 0; beat < 4; beat++)
                kick(t0 + beat * BEAT);
            snare(t0 + BEAT);
            snare(t0 + 3 * BEAT);
            if (bar === 11 || bar === 15) {
                for (let step = 12; step < 16; step++)
                    snare(t0 + step * BEAT / 4);
            }
            for (let eighth = 0; eighth < 8; eighth++)
                bass(t0 + eighth * BEAT / 2, chord.root + (eighth === 6 ? 12 : 0), BEAT / 2 - 0.02);
        }
        if (breakdown)
            bass(t0, chord.root, BAR - 0.05);
    }
    return ctx.startRendering();
}
