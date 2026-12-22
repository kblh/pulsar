export const DEFAULT_ENV = { a: 0.01, d: 0.1, s: 0.5, r: 0.15 };

const noiseBuffers = new WeakMap();

function noiseBuffer(ctx) {
  let buf = noiseBuffers.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buf);
  }
  return buf;
}

const MIX_RAMP = 0.05; // seconds: moving mix or detune on a sounding voice never jumps

const finite = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v));

/**
 * Square and saw sound louder than sine at the same peak (more harmonics in the range the ear is most sensitive to),
 * so each wave is scaled down to match; sine keeps its level and nothing ever gets louder than it was.
 * A-weighted energy of C4 at equal gain, relative to sine: triangle -1.5 dB, saw +1.2 dB, square +4.7 dB. These gains sit
 * a little below that match (-0.9, -2.5, -6 dB) because bright waves count for more at louder levels. Tune by ear here.
 */
export const WAVE_GAIN = { sine: 1, triangle: 0.9, sawtooth: 0.75, square: 0.5 };

/** The level factor of a wave; an unknown wave is left alone. */
export function waveGain(wave) {
  return typeof wave === 'string' && Object.hasOwn(WAVE_GAIN, wave) ? WAVE_GAIN[wave] : 1;
}

/** Detune of an oscillator in cents, a whole number within +-50; unusable input means none. */
function detuneOf(detune) {
  return finite(detune) ? Math.min(50, Math.max(-50, Math.round(Number(detune)))) : 0;
}

function disconnectOnEnd(source, ...nodes) {
  source.onended = () => nodes.forEach((n) => n.disconnect());
}

/** The three-oscillator sound of the melodic module and the drone, and of the live synth: `{ wave, level, octave, detune }` each. */
const activeOscs = (oscs) => (Array.isArray(oscs) ? oscs.filter((o) => o && o.level > 0) : []);
/** The gain of an oscillator: its share of the levels (the sum stays 1, more oscillators are not louder) times its wave's gain. */
const oscGain = (o, total) => (o.level / total) * waveGain(o.wave);
const levelsTotal = (oscs) => oscs.reduce((sum, o) => sum + o.level, 0) || 1;
const octaveFactor = (o) => Math.pow(2, o.octave ?? 0);

/** One note of the melodic module: the oscillators (a level of 0 is off) through one ADSR envelope. */
export function playNote(ctx, dest, { freq, time, duration, oscs, env = DEFAULT_ENV, velocity = 1 }) {
  const { a, d, s, r } = env;
  const active = activeOscs(oscs);
  const total = levelsTotal(active);
  const gain = ctx.createGain();
  const end = time + Math.max(duration, a + d);
  const peak = 0.6 * Math.min(1, Math.max(0, velocity));
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, peak), time + a);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, peak * s), time + a + d);
  gain.gain.setValueAtTime(Math.max(0.0001, peak * s), end);
  gain.gain.linearRampToValueAtTime(0.0001, end + r);
  gain.connect(dest);
  const nodes = [gain];
  active.forEach((o) => {
    const osc = ctx.createOscillator();
    const level = ctx.createGain();
    osc.type = o.wave;
    osc.frequency.value = freq * octaveFactor(o);
    osc.detune.value = detuneOf(o.detune);
    level.gain.value = oscGain(o, total);
    osc.connect(level).connect(gain);
    osc.start(time);
    osc.stop(end + r + 0.02);
    nodes.push(osc, level);
  });
  const sources = nodes.filter((n) => n.frequency);
  if (sources.length) sources[0].onended = () => nodes.forEach((n) => n.disconnect());
  else gain.disconnect();
}

/** The sounds of each drum; the first of each is the original one, a saved module without a choice keeps it. */
export const DRUM_SOUNDS = {
  kick: ['classic', 'deep', 'punchy'],
  snare: ['classic', 'tight', 'rimshot', 'gray'],
  hat: ['closed', 'open', 'ride', 'click'],
};

/** Noise through a filter into a decaying gain: the building block of the snares and hats. */
function noiseHit(ctx, dest, time, { type, freq, q = 1, peak, length }) {
  const noise = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  noise.buffer = noiseBuffer(ctx);
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  gain.gain.setValueAtTime(peak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + length);
  noise.connect(filter).connect(gain).connect(dest);
  noise.start(time);
  noise.stop(time + length + 0.01);
  disconnectOnEnd(noise, noise, filter, gain);
}

/** A pitched hit: an oscillator that glides from `from` to `to` hertz while it fades. */
function toneHit(ctx, dest, time, { type = 'sine', from, to = from, peak, length }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, time);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, time + length);
  gain.gain.setValueAtTime(peak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + length);
  osc.connect(gain).connect(dest);
  osc.start(time);
  osc.stop(time + length + 0.02);
  disconnectOnEnd(osc, osc, gain);
}

/**
 * A short burst of gray noise: white noise bent by the inverse of the ear's loudness curve (lows and highs up, the
 * 3-4 kHz dip) so that it sounds even in every band, a dry technical crack.
 */
function grayBurst(ctx, dest, time, { peak, length }) {
  const noise = ctx.createBufferSource();
  const low = ctx.createBiquadFilter();
  const dip = ctx.createBiquadFilter();
  const high = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  noise.buffer = noiseBuffer(ctx);
  low.type = 'lowshelf';
  low.frequency.value = 200;
  low.gain.value = 14;
  dip.type = 'peaking';
  dip.frequency.value = 3500;
  dip.Q.value = 0.8;
  dip.gain.value = -10;
  high.type = 'highshelf';
  high.frequency.value = 9000;
  high.gain.value = 12;
  gain.gain.setValueAtTime(peak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + length);
  noise.connect(low).connect(dip).connect(high).connect(gain).connect(dest);
  noise.start(time);
  noise.stop(time + length + 0.01);
  disconnectOnEnd(noise, noise, low, dip, high, gain);
}

const DRUM_VOICES = {
  kick: [
    (ctx, dest, t) => toneHit(ctx, dest, t, { from: 150, to: 45, peak: 0.9, length: 0.3 }),
    (ctx, dest, t) => toneHit(ctx, dest, t, { from: 90, to: 38, peak: 0.9, length: 0.55 }),
    (ctx, dest, t) => {
      toneHit(ctx, dest, t, { type: 'triangle', from: 190, to: 55, peak: 0.9, length: 0.16 });
      noiseHit(ctx, dest, t, { type: 'highpass', freq: 1500, peak: 0.3, length: 0.03 });
    },
  ],
  snare: [
    (ctx, dest, t) => {
      noiseHit(ctx, dest, t, { type: 'allpass', freq: 1000, peak: 0.5, length: 0.18 });
      toneHit(ctx, dest, t, { type: 'triangle', from: 180, peak: 0.4, length: 0.1 });
    },
    (ctx, dest, t) => noiseHit(ctx, dest, t, { type: 'bandpass', freq: 2200, q: 1.5, peak: 0.7, length: 0.09 }),
    (ctx, dest, t) => {
      toneHit(ctx, dest, t, { type: 'square', from: 420, to: 210, peak: 0.35, length: 0.05 });
      noiseHit(ctx, dest, t, { type: 'highpass', freq: 1800, peak: 0.4, length: 0.08 });
    },
    (ctx, dest, t) => grayBurst(ctx, dest, t, { peak: 0.6, length: 0.07 }),
  ],
  hat: [
    (ctx, dest, t) => noiseHit(ctx, dest, t, { type: 'highpass', freq: 7000, peak: 0.3, length: 0.05 }),
    (ctx, dest, t) => noiseHit(ctx, dest, t, { type: 'highpass', freq: 6000, peak: 0.3, length: 0.3 }),
    (ctx, dest, t) => {
      for (const freq of [440, 587, 659, 784, 988]) toneHit(ctx, dest, t, { from: freq, peak: 0.05, length: 0.2 });
      noiseHit(ctx, dest, t, { type: 'highpass', freq: 7000, peak: 0.12, length: 0.2 });
    },
    // a click: a few milliseconds of high noise and a tick of a high tone
    (ctx, dest, t) => {
      noiseHit(ctx, dest, t, { type: 'highpass', freq: 5000, peak: 0.45, length: 0.012 });
      toneHit(ctx, dest, t, { type: 'square', from: 3200, to: 1800, peak: 0.08, length: 0.008 });
    },
  ],
};

/** One drum hit; `sound` is an index into DRUM_SOUNDS[kind], anything unusable plays the first one. */
export function playDrum(ctx, dest, { kind, sound = 0, time }) {
  const voices = DRUM_VOICES[kind] ?? DRUM_VOICES.hat;
  (voices[sound] ?? voices[0])(ctx, dest, time);
}

/**
 * A sustained voice of up to three oscillators (those with a level of 0 are left out) whose level only ever changes by
 * exponential ramps (setTargetAtTime) — never a jump. Starts silent and fades in. Which oscillators sound, their wave and octave
 * are fixed per voice (the module crossfades to a new voice for those); `setOscs` moves the levels and detune of the ones it has.
 */
export function createDroneVoice(ctx, dest, { freq, oscs, peak, fade }) {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  const t = ctx.currentTime;
  const total = levelsTotal(oscs);
  const sources = oscs.flatMap((o, index) => (o.level > 0 ? [o] : []).map(() => {
    const osc = ctx.createOscillator();
    const level = ctx.createGain();
    osc.type = o.wave;
    osc.frequency.value = freq * octaveFactor(o);
    osc.detune.value = detuneOf(o.detune);
    level.gain.value = oscGain(o, total);
    osc.connect(level).connect(gain);
    osc.start(t);
    return { osc, level, index };
  }));
  gain.connect(dest);
  gain.gain.setTargetAtTime(peak, t, fade / 4);
  let released = false;
  const free = () => {
    gain.disconnect();
    for (const { osc, level } of sources) {
      osc.disconnect();
      level.disconnect();
    }
  };
  const stopAll = (when) => {
    sources.forEach(({ osc }, i) => {
      if (i === 0) osc.onended = free;
      osc.stop(when);
    });
  };
  return {
    setPeak(p) {
      gain.gain.setTargetAtTime(p, ctx.currentTime, fade / 4);
    },
    /** Moves the levels and detune of the voice (also one that is fading out). */
    setOscs(next) {
      const now = ctx.currentTime;
      const sum = levelsTotal(next);
      sources.forEach(({ osc, level, index }) => {
        const o = next[index];
        if (!o) return;
        level.gain.setTargetAtTime(oscGain({ ...o, wave: osc.type }, sum), now, MIX_RAMP);
        osc.detune.setTargetAtTime(detuneOf(o.detune), now, MIX_RAMP);
      });
    },
    /** Stops immediately; only for voices that are already silent. */
    kill() {
      if (released) return;
      released = true;
      stopAll(ctx.currentTime);
    },
    release(f, onDone) {
      if (released) return;
      released = true;
      const now = ctx.currentTime;
      gain.gain.setTargetAtTime(0, now, f / 4);
      sources.forEach(({ osc }, i) => {
        if (i === 0) {
          osc.onended = () => {
            free();
            onDone?.();
          };
        }
        osc.stop(now + f * 2);
      });
    },
  };
}

/**
 * A held note for live playing: up to three oscillators (`{ wave, level, octave, detune }`, a level of 0 is off) through
 * one ADSR envelope. It sounds until `release()`; the release time comes from `env.r`. `glideTo(freq, seconds)`
 * moves the held note to another pitch smoothly, without a new attack. Returns `{ release, glideTo, kill }`.
 */
export function startVoice(ctx, dest, { freq, oscs, env = DEFAULT_ENV, peak = 0.5 }) {
  const { a, d, s, r } = env;
  const time = ctx.currentTime;
  const gain = ctx.createGain();
  const active = oscs.filter((o) => o.level > 0);
  const total = active.reduce((sum, o) => sum + o.level, 0) || 1;
  const nodes = [gain];
  const sources = active.map((o) => {
    const osc = ctx.createOscillator();
    const level = ctx.createGain();
    osc.type = o.wave;
    osc.frequency.value = freq * Math.pow(2, o.octave ?? 0);
    osc.detune.value = detuneOf(o.detune);
    level.gain.value = (o.level / total) * waveGain(o.wave); // the sum of the levels stays 1: more oscillators are not louder
    osc.connect(level).connect(gain);
    osc.start(time);
    nodes.push(osc, level);
    return osc;
  });
  const top = peak;
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(top, time + Math.max(0.003, a));
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, top * s), time + Math.max(0.003, a) + d);
  gain.connect(dest);
  let done = false;
  const free = () => nodes.forEach((n) => n.disconnect());
  if (sources.length) sources[0].onended = free;
  else free();
  return {
    glideTo(next, seconds) {
      if (done) return;
      const now = ctx.currentTime;
      active.forEach((o, i) => {
        const f = sources[i].frequency;
        f.cancelScheduledValues(now);
        f.setValueAtTime(f.value, now);
        f.exponentialRampToValueAtTime(next * Math.pow(2, o.octave ?? 0), now + Math.max(0.005, seconds));
      });
    },
    release() {
      if (done) return;
      done = true;
      const now = ctx.currentTime;
      const tail = Math.max(0.03, r);
      const at = gain.gain.value; // where the envelope is now, so a release in the attack does not jump
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, at), now);
      gain.gain.setTargetAtTime(0, now, tail / 4);
      for (const o of sources) o.stop(now + tail * 1.6 + 0.05);
    },
    kill() {
      if (done) return;
      done = true;
      const now = ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.01);
      for (const o of sources) o.stop(now + 0.08);
    },
  };
}
