import test from 'node:test';
import assert from 'node:assert/strict';
import { playNote, createDroneVoice, waveGain, WAVE_GAIN } from '../js/synth.js';
import { stubCtx } from './helpers/stub-ctx.js';

const kinds = (ctx, kind) => ctx.nodes.filter((n) => n.kind === kind);
const firstValue = (param) => param.calls.find((c) => c[0] === 'value')?.[1];
const lastTarget = (param) => param.calls.filter((c) => c[0] === 'target').at(-1);
const SINE = { wave: 'sine', level: 1, octave: 0, detune: 0 };
const SQUARE = { wave: 'square', level: 1, octave: 0, detune: 0 };
const NOTE = { freq: 440, time: 1, duration: 0.5, oscs: [SINE] };
const levelOf = (ctx, osc) => kinds(ctx, 'gain').find((g) => osc.connections.includes(g));

test('a note with one oscillator is built as it always was: the oscillator through a level into the envelope', () => {
  const ctx = stubCtx();
  const dest = {};
  playNote(ctx, dest, NOTE);
  const oscs = kinds(ctx, 'osc');
  const gains = kinds(ctx, 'gain');
  assert.equal(oscs.length, 1);
  assert.equal(gains.length, 2);
  const envelope = gains.find((g) => g.connections.includes(dest));
  assert.ok(levelOf(ctx, oscs[0]).connections.includes(envelope));
  assert.deepEqual(oscs[0].starts, [1]);
  assert.equal(oscs[0].frequency.calls[0][1], 440);
});

test('a note plays each oscillator with a level, at its octave and detune, into one envelope; a level of 0 is left out', () => {
  const ctx = stubCtx();
  const dest = {};
  playNote(ctx, dest, { ...NOTE, oscs: [SINE, { wave: 'square', level: 1, octave: 1, detune: 20 }, { wave: 'sawtooth', level: 0, octave: 0, detune: 0 }] });
  const oscs = kinds(ctx, 'osc');
  assert.equal(oscs.length, 2);
  assert.deepEqual(oscs.map((o) => o.type), ['sine', 'square']);
  assert.equal(firstValue(oscs[1].frequency), 880);
  assert.equal(firstValue(oscs[1].detune), 20);
  assert.equal(kinds(ctx, 'gain').filter((g) => g.connections.includes(dest)).length, 1, 'one envelope');
  assert.equal(kinds(ctx, 'gain').length, 3);
});

test('the levels add up to 1 and each carries its wave gain: more oscillators are not louder', () => {
  const ctx = stubCtx();
  playNote(ctx, {}, { ...NOTE, oscs: [{ ...SINE, level: 0.5 }, { ...SQUARE, level: 0.5 }, { ...SINE, level: 0 }] });
  const [a, b] = kinds(ctx, 'osc').map((o) => firstValue(levelOf(ctx, o).gain));
  assert.ok(Math.abs(a - 0.5 * waveGain('sine')) < 1e-12);
  assert.ok(Math.abs(b - 0.5 * waveGain('square')) < 1e-12);
  const ctx2 = stubCtx();
  playNote(ctx2, {}, { ...NOTE, oscs: [{ ...SQUARE, level: 0.2 }] });
  assert.ok(Math.abs(firstValue(levelOf(ctx2, kinds(ctx2, 'osc')[0]).gain) - waveGain('square')) < 1e-12, 'a lone quiet oscillator is not quieter');
});

test('the detune of a note is kept in range and everything is cleaned up when the note ends', () => {
  const ctx = stubCtx();
  playNote(ctx, {}, { ...NOTE, oscs: [{ ...SINE, detune: 1e9 }, { ...SQUARE, detune: NaN }, { ...SINE, detune: 12.6 }] });
  assert.deepEqual(kinds(ctx, 'osc').map((o) => firstValue(o.detune)), [50, 0, 13]);
  kinds(ctx, 'osc')[0].onended();
  assert.ok(ctx.nodes.every((n) => n.disconnected > 0));
});

test('a note without any sounding oscillator does not throw and frees its envelope', () => {
  const ctx = stubCtx();
  playNote(ctx, {}, { ...NOTE, oscs: [{ ...SINE, level: 0 }] });
  assert.equal(kinds(ctx, 'osc').length, 0);
  assert.equal(kinds(ctx, 'gain')[0].disconnected, 1);
  playNote(stubCtx(), {}, { ...NOTE, oscs: undefined });
});

test("waveGain: sine is the loudest and keeps today's level, all gains are in (0, 1]", () => {
  assert.equal(waveGain('sine'), 1);
  for (const w of ['sine', 'triangle', 'sawtooth', 'square']) {
    assert.ok(WAVE_GAIN[w] > 0 && WAVE_GAIN[w] <= 1, w);
    assert.equal(waveGain(w), WAVE_GAIN[w]);
  }
  assert.ok(waveGain('square') < waveGain('sine'));
  assert.equal(waveGain('x'), 1);
  assert.equal(waveGain(undefined), 1);
});

test("a single note's envelope peak stays 0.6 whatever the wave: the wave gain sits in the level of the oscillator", () => {
  const ctx = stubCtx();
  playNote(ctx, {}, { ...NOTE, oscs: [SQUARE] });
  const envelope = kinds(ctx, 'gain').find((g) => g.gain.calls.some((c) => c[0] === 'linear'));
  assert.equal(envelope.gain.calls.find((c) => c[0] === 'linear')[1], 0.6);
});

const DRONE = { freq: 110, peak: 0.5, fade: 4 };

test('a drone voice builds an oscillator for each one with a level, at its octave and detune, and fades in', () => {
  const ctx = stubCtx();
  createDroneVoice(ctx, {}, { ...DRONE, oscs: [SINE, { ...SQUARE, octave: -1, detune: 7 }, { ...SINE, level: 0 }] });
  const oscs = kinds(ctx, 'osc');
  assert.deepEqual(oscs.map((o) => o.type), ['sine', 'square']);
  assert.equal(firstValue(oscs[1].frequency), 55);
  assert.equal(firstValue(oscs[1].detune), 7);
  const main = kinds(ctx, 'gain')[0];
  assert.equal(firstValue(main.gain), 0);
  assert.equal(lastTarget(main.gain)[1], 0.5);
  assert.ok(oscs.every((o) => o.starts.length === 1));
});

test('setOscs moves the levels (a share of the sum, times the wave gain) and the detune with ramps, never a jump', () => {
  const ctx = stubCtx();
  const v = createDroneVoice(ctx, {}, { ...DRONE, oscs: [SINE, { ...SQUARE, level: 0.5 }, { ...SINE, level: 0 }] });
  const [a, b] = kinds(ctx, 'osc');
  v.setOscs([SINE, { ...SQUARE, level: 1, detune: 20 }, { ...SINE, level: 0 }]);
  assert.ok(Math.abs(lastTarget(levelOf(ctx, a).gain)[1] - 0.5 * waveGain('sine')) < 1e-12);
  assert.ok(Math.abs(lastTarget(levelOf(ctx, b).gain)[1] - 0.5 * waveGain('square')) < 1e-12);
  assert.equal(lastTarget(b.detune)[1], 20);
  v.setOscs([SINE, { ...SQUARE, detune: 1e9 }, SINE]);
  assert.equal(lastTarget(b.detune)[1], 50);
  assert.equal(kinds(ctx, 'osc').length, 2, 'no oscillator is added');
});

test('release stops and frees every oscillator, kill does so at once; both only once', () => {
  const ctx = stubCtx();
  const v = createDroneVoice(ctx, {}, { ...DRONE, oscs: [SINE, SQUARE, { ...SINE, level: 0 }] });
  let done = 0;
  v.release(2, () => { done++; });
  const oscs = kinds(ctx, 'osc');
  assert.ok(oscs.every((o) => o.stops.length === 1 && o.stops[0] === ctx.currentTime + 4));
  v.release(2, () => { done++; });
  v.kill();
  assert.ok(oscs.every((o) => o.stops.length === 1));
  oscs[0].onended();
  assert.equal(done, 1);
  assert.ok(ctx.nodes.every((n) => n.disconnected > 0));
  const k = stubCtx();
  const v2 = createDroneVoice(k, {}, { ...DRONE, oscs: [SINE, SQUARE, SINE] });
  v2.kill();
  assert.ok(kinds(k, 'osc').every((o) => o.stops.length === 1 && o.stops[0] === k.currentTime));
});

test('setPeak ramps the voice gain', () => {
  const ctx = stubCtx();
  const v = createDroneVoice(ctx, {}, { ...DRONE, oscs: [SINE, { ...SINE, level: 0 }, { ...SINE, level: 0 }] });
  v.setPeak(0.2);
  assert.equal(lastTarget(kinds(ctx, 'gain')[0].gain)[1], 0.2);
});
