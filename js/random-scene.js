import { SCALES } from './scales.js';
import { ROOTS, WAVES } from './options.js';
import { FX_DEFAULTS, FX_RANGES } from './fx.js';
import { DRUM_SOUNDS } from './synth.js';
import { RHYTHM_PRESETS } from './rhythm.js';

const FX_POOL = ['delay', 'chorus', 'eq', 'tremolo', 'vibrato', 'distortion', 'bitcrusher'];
// scales that sound good whatever the notes of a random melody are
const SCALE_POOL = ['pentatonicMinor', 'pentatonicMajor', 'minor', 'dorian', 'mixolydian', 'lydian', 'major', 'harmonicMinor'];

const between = (rng, lo, hi) => lo + rng() * (hi - lo);
const int = (rng, lo, hi) => Math.floor(between(rng, lo, hi + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const chance = (rng, p) => rng() < p;
const round = (n, digits = 2) => Number(n.toFixed(digits));
const shuffle = (rng, arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** A random value of an effect parameter, inside the range and, for the ones that can hurt, inside a safe part of it. */
function fxParams(rng, type) {
  const params = {};
  const tame = { delay: { feedback: [0.2, 0.6] }, reverb: { decay: [1, 6] }, distortion: { drive: [0.1, 0.5] }, bitcrusher: { bits: [5, 10], rate: [2, 8] }, tremolo: { depth: [0.2, 0.7] }, vibrato: { depth: [0.1, 0.5] }, eq: { low: [-6, 6], mid: [-6, 6], high: [-6, 6] } };
  for (const [key, range] of Object.entries(FX_RANGES[type])) {
    const [lo, hi] = tame[type]?.[key] ?? range;
    const v = key === 'return' ? between(rng, 0.3, 0.7) : between(rng, lo, hi);
    params[key] = type === 'bitcrusher' && key !== 'return' ? Math.round(v) : round(v, 3);
  }
  if (type === 'delay') params.pingpong = chance(rng, 0.5) ? 1 : 0;
  return params;
}

function melodicRhythm(rng) {
  const hits = int(rng, 3, 8);
  const steps = Array(16).fill('.');
  steps[0] = 'x';
  for (const i of shuffle(rng, [...Array(15).keys()].map((n) => n + 1)).slice(0, hits - 1)) steps[i] = 'x';
  return steps.join('');
}

function oscs(rng) {
  const first = { wave: pick(rng, WAVES), level: 1, octave: 0, detune: 0 };
  const second = chance(rng, 0.7)
    ? { wave: pick(rng, WAVES), level: round(between(rng, 0.2, 0.7)), octave: pick(rng, [-1, 0, 0, 1]), detune: int(rng, -15, 15) }
    : { wave: 'sine', level: 0, octave: 0, detune: 0 };
  return [first, second, { wave: 'square', level: 0, octave: -1, detune: 0 }];
}

function melodic(rng, index, pitch) {
  const bass = index === 0;
  return {
    type: 'melodic',
    name: bass ? 'bass' : index === 1 ? 'lead' : 'pad',
    params: {
      swing: round(between(rng, 0, 0.3)),
      randomize: int(rng, 2, 7),
      rhythmMod: int(rng, 0, 4),
      randOctaves: bass ? 0 : int(rng, 0, 2),
      density: int(rng, 3, 8),
      densityMod: int(rng, 1, 4),
      velocity: round(between(rng, 0.6, 1)),
      evolution: pick(rng, ['drift', 'walk']),
      rhythm: melodicRhythm(rng),
      pitchConfig: { mode: 'scale', root: pitch.root, scale: pitch.scale, octaves: int(rng, 1, 3), octave: bass ? -1 : index === 1 ? 0 : pick(rng, [0, 1]) },
      oscs: oscs(rng),
      env: { a: round(between(rng, 0.005, bass ? 0.05 : 0.4), 3), d: round(between(rng, 0.05, 0.4), 3), s: round(between(rng, 0.2, 0.8)), r: round(between(rng, 0.1, 1.2)) },
    },
    volume: round(between(rng, 0.55, 0.85)),
    pan: round(bass ? 0 : between(rng, -0.6, 0.6)),
  };
}

function drums(rng, index) {
  const kick = pick(rng, [RHYTHM_PRESETS.fourOnFloor, RHYTHM_PRESETS.sparse, 'x..x..x...x..x..', 'x.....x.x.......']);
  const snare = pick(rng, ['....x.......x...', '....x.......x..x', '............x...', '....x..x....x...']);
  const hat = pick(rng, [RHYTHM_PRESETS.offbeat, 'x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', 'x..x..x.x..x..x.']);
  return {
    type: 'rhythmic',
    name: index === 0 ? 'drums' : 'perc',
    params: {
      swing: round(between(rng, 0, 0.4)),
      rhythmMod: int(rng, 0, 3),
      voices: { kick, snare, hat },
      sounds: Object.fromEntries(Object.entries(DRUM_SOUNDS).map(([d, list]) => [d, int(rng, 0, list.length - 1)])),
      mute: { kick: false, snare: false, hat: false },
    },
    volume: round(between(rng, 0.7, 0.95)),
    pan: round(between(rng, -0.3, 0.3)),
  };
}

/**
 * A scene as plain data (for validateScene): 2-3 melodic modules and 1-2 drum modules in one key, 3-5 different effects
 * (always a reverb), every module sent to a few of them, a shared tempo. `worklet` allows the bitcrusher.
 */
export function randomScene(rng = Math.random, { worklet = true } = {}) {
  const pitch = { root: pick(rng, ROOTS), scale: pick(rng, SCALE_POOL) };
  const types = ['reverb', ...shuffle(rng, FX_POOL.filter((t) => worklet || t !== 'bitcrusher')).slice(0, int(rng, 2, 4))];
  const effects = types.map((type) => ({ type, name: type, enabled: true, params: { ...FX_DEFAULTS[type], ...fxParams(rng, type) } }));
  const modules = [
    ...Array.from({ length: int(rng, 2, 3) }, (_, i) => melodic(rng, i, pitch)),
    ...Array.from({ length: int(rng, 1, 2) }, (_, i) => drums(rng, i)),
  ];
  for (const m of modules) {
    const picks = shuffle(rng, effects.map((_, i) => i)).slice(0, int(rng, 1, 3));
    // most modules also get the reverb (effect 0)
    if (chance(rng, 0.7) && !picks.includes(0)) picks[0] = 0;
    m.sends = picks.map((fx) => ({ fx, level: round(between(rng, 0.15, m.type === 'rhythmic' ? 0.4 : 0.6)) }));
    m.running = true;
  }
  return { version: 1, tempo: { on: true, bpm: int(rng, 80, 130) }, effects, modules };
}
