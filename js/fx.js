import { hasWorklet } from './worklet.js';
import { peekSeconds } from './slide.js';

const RAMP = 0.02; // seconds; parameter changes never jump
const MAX_TAIL_MS = 20000;

export const FX_DEFAULTS = {
  delay: { time: 350, feedback: 0.4, tone: 4000, return: 0.5, pingpong: 0, sync: 0, division: 2 },
  reverb: { decay: 2.5, damping: 0.5, return: 0.5, width: 1 },
  eq: { low: 0, mid: 0, high: 0, midFreq: 1000, return: 0.5 },
  distortion: { drive: 0.4, shape: 0.3, tone: 5000, return: 0.5 },
  chorus: { rate: 0.8, depth: 0.4, width: 1, return: 0.5, sync: 0, division: 7 },
  vibrato: { speed: 5, peek: 0, depth: 0.5, return: 0.5 },
  tremolo: { speed: 4, peek: 0, depth: 0.6, return: 0.5, pan: 0, sync: 0, division: 2 },
  bitcrusher: { bits: 8, rate: 4, return: 0.5 },
};

export const FX_RANGES = {
  delay: { time: [10, 2000], feedback: [0, 0.9], tone: [200, 12000], return: [0, 1], pingpong: [0, 1], sync: [0, 1], division: [0, 7] },
  reverb: { decay: [0.3, 10], damping: [0, 1], return: [0, 1], width: [0, 1] },
  eq: { low: [-12, 12], mid: [-12, 12], high: [-12, 12], midFreq: [200, 5000], return: [0, 1] },
  distortion: { drive: [0, 1], shape: [0, 1], tone: [500, 12000], return: [0, 1] },
  chorus: { rate: [0.05, 5], depth: [0, 1], width: [0, 1], return: [0, 1], sync: [0, 1], division: [0, 7] },
  vibrato: { speed: [0.5, 12], peek: [0, 1], depth: [0, 1], return: [0, 1] },
  tremolo: { speed: [0.5, 20], peek: [0, 1], depth: [0, 1], return: [0, 1], pan: [0, 1], sync: [0, 1], division: [0, 7] },
  bitcrusher: { bits: [1, 16], rate: [1, 32], return: [0, 1] },
};

/** The accepted value for a parameter, or null when the key or value is unusable. */
export function clampFxParam(type, key, value) {
  const range = FX_RANGES[type]?.[key];
  if (!range) return null;
  if (value === null || typeof value === 'boolean' || (typeof value === 'string' && value.trim() === '')) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(range[1], Math.max(range[0], n));
}

function accept(type, params) {
  const p = { ...FX_DEFAULTS[type] };
  for (const k of Object.keys(p)) {
    const v = clampFxParam(type, k, params?.[k]);
    if (v !== null) p[k] = v;
  }
  return p;
}

/**
 * The worst-case gain of the delay's feedback loop (the lowpass in the loop peaks at or below 1, see the Q test).
 * The straight and the crossed feedback together always carry `feedback`, so ping-pong cannot make the loop unstable.
 */
export function delayLoopGain({ feedback, pingpong }) {
  const fb = clampFxParam('delay', 'feedback', feedback) ?? 0;
  const pp = clampFxParam('delay', 'pingpong', pingpong) ?? 0;
  return fb * (1 - pp + pp);
}

// Delays that follow the global tempo: while `sync` is on their time is an note division (default an eighth) at the global BPM.
const syncedFx = new Set();
let fxBpm = 120;
/** The note divisions a synced delay can take, shortest first: name and length in beats. */
export const DELAY_DIVISIONS = [
  { name: '1/16', beats: 0.25 }, { name: '1/8T', beats: 1 / 3 }, { name: '1/8', beats: 0.5 }, { name: '1/4T', beats: 2 / 3 },
  { name: '1/8.', beats: 0.75 }, { name: '1/4', beats: 1 }, { name: '1/4.', beats: 1.5 }, { name: '1/2', beats: 2 },
];
/** The delay time (ms) of a note division (an index into DELAY_DIVISIONS, default 1/8) at `bpm`, kept inside the delay's range. */
export const syncedDelayMs = (bpm, division = 2) => {
  const d = DELAY_DIVISIONS[Math.round(division)] ?? DELAY_DIVISIONS[2];
  return Math.min(2000, Math.max(10, (60000 / bpm) * d.beats));
};
/** The speed (Hz) of an LFO that runs one cycle per note division at `bpm`, kept inside `range`. */
export const syncedSpeedHz = (bpm, division, [lo, hi]) => {
  const d = DELAY_DIVISIONS[Math.round(division)] ?? DELAY_DIVISIONS[2];
  return Math.min(hi, Math.max(lo, bpm / 60 / d.beats));
};
/** Tells the effects the global tempo; delays with `sync` on retime themselves. */
export function setFxTempo(bpm) {
  if (!Number.isFinite(bpm) || bpm <= 0) return;
  fxBpm = bpm;
  for (const f of syncedFx) f.retime();
}

export function createDelay(ctx, params) {
  const p = accept('delay', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const delay = ctx.createDelay(2);
  const timeMs = () => (p.sync >= 0.5 ? syncedDelayMs(fxBpm, p.division) : p.time);
  delay.delayTime.value = timeMs() / 1000;
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.Q.value = -3; // dB: the default (+1 dB) peaks above 1 and, inside the feedback loop, makes it unstable
  tone.frequency.value = p.tone;
  const feedback = ctx.createGain(); // the straight feedback path
  feedback.gain.value = p.feedback * (1 - p.pingpong);
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  // Ping-pong: the input is also summed to mono into the left channel only, and a second feedback path swaps the
  // channels, so the echoes alternate left and right. At 0 only the straight paths carry signal.
  const straightIn = ctx.createGain();
  straightIn.gain.value = 1 - p.pingpong;
  const ppIn = ctx.createGain();
  ppIn.gain.value = p.pingpong;
  const toLeft = ctx.createChannelMerger(2);
  const swapIn = ctx.createChannelSplitter(2);
  const swapOut = ctx.createChannelMerger(2);
  const cross = ctx.createGain(); // the crossed feedback path
  cross.gain.value = p.feedback * p.pingpong;
  input.connect(straightIn);
  straightIn.connect(delay);
  input.connect(toLeft);
  toLeft.connect(ppIn);
  ppIn.connect(delay);
  delay.connect(tone);
  tone.connect(ret);
  tone.connect(feedback);
  feedback.connect(delay);
  tone.connect(swapIn);
  swapIn.connect(swapOut, 0, 1);
  swapIn.connect(swapOut, 1, 0);
  swapOut.connect(cross);
  cross.connect(delay);

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  const applyMix = () => {
    ramp(feedback.gain, p.feedback * (1 - p.pingpong));
    ramp(cross.gain, p.feedback * p.pingpong);
    ramp(straightIn.gain, 1 - p.pingpong);
    ramp(ppIn.gain, p.pingpong);
  };
  let enabled = true;
  const tailMs = () =>
    p.feedback <= 0 ? timeMs() : Math.min(MAX_TAIL_MS, (timeMs() * Math.log(0.001)) / Math.log(p.feedback));
  const self = {
    retime: () => ramp(delay.delayTime, timeMs() / 1000),
  };
  if (p.sync >= 0.5) syncedFx.add(self);

  return {
    type: 'delay',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    /** Bypass: mutes the return only, so sends keep flowing and nothing clicks on the way back. */
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('delay', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'time' || key === 'sync' || key === 'division') {
        if (p.sync >= 0.5) syncedFx.add(self); else syncedFx.delete(self);
        self.retime();
      }
      else if (key === 'feedback' || key === 'pingpong') applyMix();
      else if (key === 'tone') ramp(tone.frequency, v);
      else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, tailMs() / 4000),
    disconnect() {
      syncedFx.delete(self);
      for (const n of [input, straightIn, ppIn, toLeft, delay, tone, feedback, swapIn, swapOut, cross, ret]) n.disconnect();
    },
  };
}

// Algorithmic reverb (Freeverb): parallel feedback combs into series allpasses, one chain per channel. A convolver with
// a decaying-noise impulse sounded similar but cost 9% (decay 2.5 s) to 37% (10 s) of real time on a desktop, 70% while
// a rebuild had two running, which on a phone ends in dropouts that sound like crackle. This costs about 4% whatever the
// decay, and every parameter is a plain ramped AudioParam: no rebuild, no crossfade, no impulse built on the main thread.
const REVERB_COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]; // delay lengths in samples at 44.1 kHz
const REVERB_ALLPASS = [556, 441, 341, 225];
const REVERB_SPREAD = 23; // samples: the right channel's delays are longer by this, which decorrelates the channels
const REVERB_RATE = 44100;
const REVERB_ALLPASS_GAIN = 0.5;
const REVERB_SMOOTH = 0.1; // seconds (time constant) for decay and damping moves
const REVERB_LEVEL = 0.068; // input scale: keeps the wet level near the old convolver's at the defaults
const REVERB_REF_DECAY = FX_DEFAULTS.reverb.decay;

/** Cutoff of the lowpass in each comb's loop: 12 kHz at damping 0 down to 1.5 kHz at 1. */
export const reverbDampHz = (damping) => 12000 * (1500 / 12000) ** damping;
/** Feedback of a comb with a loop of `delay` seconds so that it falls 60 dB in `decay` seconds. */
export const reverbCombFeedback = (delay, decay) => 10 ** ((-3 * delay) / decay);
/** The energy a comb stores grows with the decay time; this keeps the wet level the same at every decay. */
const reverbInputGain = (decay) => REVERB_LEVEL * Math.sqrt(REVERB_REF_DECAY / decay);

export function createReverb(ctx, params) {
  const p = accept('reverb', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  const nodes = [input, ret];
  const own = (n) => {
    nodes.push(n);
    return n;
  };
  const send = own(ctx.createGain());
  send.channelCount = 1;
  send.channelCountMode = 'explicit'; // the reverb takes the sum of both channels, like Freeverb
  send.gain.value = reverbInputGain(p.decay);
  input.connect(send);
  const combs = [];
  const delayLine = (seconds) => {
    const d = own(ctx.createDelay(0.1));
    d.delayTime.value = seconds;
    return d;
  };
  // w[n] = x[n] + g w[n-D]; y[n] = -g w[n] + w[n-D]
  const allpass = (from, seconds) => {
    const w = own(ctx.createGain());
    const dl = delayLine(seconds);
    const back = own(ctx.createGain());
    back.gain.value = REVERB_ALLPASS_GAIN;
    const front = own(ctx.createGain());
    front.gain.value = 0 - REVERB_ALLPASS_GAIN;
    const out = own(ctx.createGain());
    from.connect(w);
    w.connect(dl);
    dl.connect(back);
    back.connect(w);
    w.connect(front);
    front.connect(out);
    dl.connect(out);
    return out;
  };
  // Width: the two channels go through panners; +-1 keeps them apart, 0 centres both (mono).
  const pans = [0 - p.width, p.width].map((pan) => {
    const node = own(ctx.createStereoPanner());
    node.pan.value = pan;
    node.connect(ret);
    return node;
  });
  pans.forEach((panner, side) => {
    const sum = own(ctx.createGain());
    for (const len of REVERB_COMBS) {
      const seconds = (len + side * REVERB_SPREAD) / REVERB_RATE;
      const dl = delayLine(seconds);
      const damp = own(ctx.createBiquadFilter());
      damp.type = 'lowpass';
      damp.Q.value = -3; // dB: like the delay's tone filter, never above 1 inside a feedback loop
      damp.frequency.value = reverbDampHz(p.damping);
      const fb = own(ctx.createGain());
      fb.gain.value = reverbCombFeedback(seconds, p.decay);
      send.connect(dl);
      dl.connect(damp);
      damp.connect(fb);
      fb.connect(dl);
      damp.connect(sum);
      combs.push({ damp, fb, seconds });
    }
    let chain = sum;
    for (const len of REVERB_ALLPASS) chain = allpass(chain, (len + side * REVERB_SPREAD) / REVERB_RATE);
    chain.connect(panner);
  });
  const [panL, panR] = pans;
  const ramp = (param, v, tau = REVERB_SMOOTH) => param.setTargetAtTime(v, ctx.currentTime, tau);
  let enabled = true;

  return {
    type: 'reverb',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0, RAMP);
    },
    setParam(key, value) {
      const v = clampFxParam('reverb', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'return') {
        if (enabled) ramp(ret.gain, v, RAMP);
      } else if (key === 'width') {
        ramp(panL.pan, 0 - v, RAMP);
        ramp(panR.pan, v, RAMP);
      } else if (key === 'decay') {
        for (const c of combs) ramp(c.fb.gain, reverbCombFeedback(c.seconds, v));
        ramp(send.gain, reverbInputGain(v));
      } else if (key === 'damping') {
        for (const c of combs) ramp(c.damp.frequency, reverbDampHz(v));
      }
    },
    tailMs: () => p.decay * 1000,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, p.decay / 4),
    disconnect() {
      for (const n of nodes) n.disconnect();
    },
  };
}

const EQ_LOW_HZ = 200;
const EQ_HIGH_HZ = 4000;
const EQ_TAIL_MS = 100;

/** Three bands in a row: low shelf, a peaking mid you can tune, high shelf. Biquads treat each channel alone, so L/R stay apart. */
export function createEq(ctx, params) {
  const p = accept('eq', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const band = (type, freq, gainDb, q) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.gain.value = gainDb;
    if (q !== undefined) f.Q.value = q;
    return f;
  };
  const low = band('lowshelf', EQ_LOW_HZ, p.low);
  const mid = band('peaking', p.midFreq, p.mid, 1);
  const high = band('highshelf', EQ_HIGH_HZ, p.high);
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  input.connect(low);
  low.connect(mid);
  mid.connect(high);
  high.connect(ret);

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  let enabled = true;
  return {
    type: 'eq',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('eq', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'low') ramp(low.gain, v);
      else if (key === 'mid') ramp(mid.gain, v);
      else if (key === 'high') ramp(high.gain, v);
      else if (key === 'midFreq') ramp(mid.frequency, v);
      else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => EQ_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, EQ_TAIL_MS / 4000),
    disconnect() {
      for (const n of [input, low, mid, high, ret]) n.disconnect();
    },
  };
}

const CHORUS_BASE = 0.014; // seconds: the middle of the swing; a chorus is a short delay whose time wobbles
const CHORUS_SWING = 0.006; // seconds: how far depth 1 moves the delay either way (the pitch wobble follows from it)
const CHORUS_TAIL_MS = 100;

/** The right channel's swing relative to the left's: width 1 moves it the opposite way (wide), 0 the same way (mono). */
export const chorusRightSwing = (width) => 1 - 2 * width;

/**
 * Chorus: the mono sum goes into two short delays, one per channel, whose times are moved by one slow sine LFO, the
 * right one by the mirror image of the left. Wet only: as a send effect it adds the thickening copy to the dry signal.
 */
export function createChorus(ctx, params) {
  const p = accept('chorus', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const send = ctx.createGain();
  send.channelCount = 1;
  send.channelCountMode = 'explicit'; // both delays take the sum of the channels
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  const rateOf = () => (p.sync >= 0.5 ? syncedSpeedHz(fxBpm, p.division, FX_RANGES.chorus.rate) : p.rate);
  lfo.frequency.value = rateOf();
  const self = { retime: () => lfo.frequency.setTargetAtTime(rateOf(), ctx.currentTime, RAMP) };
  if (p.sync >= 0.5) syncedFx.add(self);
  const swingL = ctx.createGain();
  swingL.gain.value = p.depth * CHORUS_SWING;
  const swingR = ctx.createGain();
  swingR.gain.value = p.depth * CHORUS_SWING * chorusRightSwing(p.width);
  const merger = ctx.createChannelMerger(2);
  const lines = [swingL, swingR].map((swing, side) => {
    const d = ctx.createDelay(0.05);
    d.delayTime.value = CHORUS_BASE;
    send.connect(d);
    lfo.connect(swing);
    swing.connect(d.delayTime);
    d.connect(merger, 0, side);
    return d;
  });
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  input.connect(send);
  merger.connect(ret);
  lfo.start();

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  const applySwing = () => {
    ramp(swingL.gain, p.depth * CHORUS_SWING);
    ramp(swingR.gain, p.depth * CHORUS_SWING * chorusRightSwing(p.width));
  };
  let enabled = true;
  return {
    type: 'chorus',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('chorus', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'rate' || key === 'sync' || key === 'division') {
        if (key === 'sync') { if (p.sync >= 0.5) syncedFx.add(self); else syncedFx.delete(self); }
        self.retime();
      }
      else if (key === 'depth' || key === 'width') applySwing();
      else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => CHORUS_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, CHORUS_TAIL_MS / 4000),
    disconnect() {
      lfo.stop();
      syncedFx.delete(self);
      for (const n of [input, send, lfo, swingL, swingR, ...lines, merger, ret]) n.disconnect();
    },
  };
}

export { peekSeconds };

/**
 * `peek`: after a note starts the speed falls from the set value to 0 in `peekSeconds`, and stays there until the next
 * note (see slide.js). It needs the worklet; without it the speed simply holds. The worklet's output is the LFO's
 * frequency, so the LFO's own value is 0. Returns the `speed`/`peek` applier and the nodes to disconnect.
 */
function createSpeedSlide(ctx, input, lfo, p, speedOf = () => p.speed) {
  const hold = () => {
    lfo.frequency.value = speedOf();
    return { apply: () => lfo.frequency.setTargetAtTime(speedOf(), ctx.currentTime, RAMP), stop() {}, nodes: [] };
  };
  if (!hasWorklet(ctx)) return hold();
  let node;
  try {
    node = new AudioWorkletNode(ctx, 'pulsar-slide', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers', // a stereo input is mixed down
      parameterData: { speed: speedOf(), peek: p.peek },
    });
  } catch {
    return hold(); // an older cached worklet module without this processor: the effect still works, only `peek` does not
  }
  lfo.frequency.value = 0;
  input.connect(node);
  node.connect(lfo.frequency);
  return {
    apply() {
      node.parameters.get('speed').setTargetAtTime(speedOf(), ctx.currentTime, RAMP);
      node.parameters.get('peek').setTargetAtTime(p.peek, ctx.currentTime, RAMP);
    },
    stop: () => node.port.postMessage('stop'),
    nodes: [node],
  };
}

const VIBRATO_PITCH = 0.12; // the pitch deviation at depth 1, as a ratio either way (about two semitones)
const VIBRATO_MARGIN = 0.002; // seconds the delay never gets below
const VIBRATO_MAX_SWING = (0.05 - VIBRATO_MARGIN) / 2; // seconds: base + swing must fit the 0.05 s delay line (only a slow, deep setting is held back by it)

/**
 * How far (seconds) the delay moves either way. A delay moved by a sine of frequency f bends the pitch by
 * swing * 2 * pi * f, so the swing is the wanted deviation divided by 2 * pi * speed: then `speed` changes only how fast
 * the pitch wobbles, not how far.
 */
export const vibratoSwing = (speed, depth) => Math.min(VIBRATO_MAX_SWING, (depth * VIBRATO_PITCH) / (2 * Math.PI * speed));
/** The middle of the swing: far enough from zero that the delay time never gets there. */
export const vibratoBase = (speed, depth) => vibratoSwing(speed, depth) + VIBRATO_MARGIN;
const VIBRATO_TAIL_MS = 100;

/**
 * Vibrato: a short delay whose time is moved by a sine LFO, so the pitch wobbles up and down. Each channel keeps its
 * own signal (stereo stays stereo). Wet only: as a send it mixes the wobbling copy under the dry sound, so `return`
 * near 1 and the module's dry level low give the classic effect.
 */
export function createVibrato(ctx, params) {
  const p = accept('vibrato', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const delay = ctx.createDelay(0.05);
  delay.delayTime.value = vibratoBase(p.speed, p.depth);
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  const swing = ctx.createGain();
  swing.gain.value = vibratoSwing(p.speed, p.depth);
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  input.connect(delay);
  lfo.connect(swing);
  swing.connect(delay.delayTime);
  delay.connect(ret);
  const slide = createSpeedSlide(ctx, input, lfo, p);
  lfo.start();

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  let enabled = true;
  return {
    type: 'vibrato',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('vibrato', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'speed' || key === 'peek') slide.apply();
      if (key === 'speed' || key === 'depth') {
        ramp(swing.gain, vibratoSwing(p.speed, p.depth));
        ramp(delay.delayTime, vibratoBase(p.speed, p.depth));
      } else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => VIBRATO_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, VIBRATO_TAIL_MS / 4000),
    disconnect() {
      lfo.stop();
      slide.stop();
      for (const n of [input, delay, lfo, swing, ret, ...slide.nodes]) n.disconnect();
    },
  };
}

const TREMOLO_TAIL_MS = 100;

/** The gain a tremolo swings around, and how far either way: depth 0 holds 1, depth 1 swings between 0 and 1. */
export const tremoloCentre = (depth) => 1 - depth / 2;
export const tremoloSwing = (depth) => depth / 2;

/**
 * Tremolo: the level is moved by a sine LFO (amplitude modulation). The LFO adds to the gain's own value, so the gain
 * stays between 0 and 1 and never inverts the signal. Both channels share one LFO. Wet only, like the other send effects.
 */
export function createTremolo(ctx, params) {
  const p = accept('tremolo', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const amp = ctx.createGain();
  amp.gain.value = tremoloCentre(p.depth);
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  const swing = ctx.createGain();
  swing.gain.value = tremoloSwing(p.depth);
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  // Auto-pan: the same LFO also swings a stereo panner; `pan` is how far (0 = centred, a plain tremolo).
  const panner = ctx.createStereoPanner();
  const panSwing = ctx.createGain();
  panSwing.gain.value = p.pan;
  input.connect(amp);
  lfo.connect(swing);
  swing.connect(amp.gain);
  lfo.connect(panSwing);
  panSwing.connect(panner.pan);
  amp.connect(panner);
  panner.connect(ret);
  const speedOf = () => (p.sync >= 0.5 ? syncedSpeedHz(fxBpm, p.division, FX_RANGES.tremolo.speed) : p.speed);
  const slide = createSpeedSlide(ctx, input, lfo, p, speedOf);
  const self = { retime: () => slide.apply() };
  if (p.sync >= 0.5) syncedFx.add(self);
  lfo.start();

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  let enabled = true;
  return {
    type: 'tremolo',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('tremolo', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'speed' || key === 'peek' || key === 'sync' || key === 'division') {
        if (key === 'sync') { if (p.sync >= 0.5) syncedFx.add(self); else syncedFx.delete(self); }
        slide.apply();
      } else if (key === 'pan') ramp(panSwing.gain, v);
      else if (key === 'depth') {
        ramp(amp.gain, tremoloCentre(v));
        ramp(swing.gain, tremoloSwing(v));
      } else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => TREMOLO_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, TREMOLO_TAIL_MS / 4000),
    disconnect() {
      lfo.stop();
      slide.stop();
      syncedFx.delete(self);
      for (const n of [input, amp, lfo, swing, panner, panSwing, ret, ...slide.nodes]) n.disconnect();
    },
  };
}

const DIST_TAIL_MS = 100;
const DIST_CURVE_POINTS = 2048;
const DIST_MAX_DB = 36; // gain in front of the shaper at drive 1; a hotter signal only gets clamped by the curve ends

const DIST_SLOPE = 2.5; // both curves rise this steeply around 0 and are flat from about 0.4 (soft: rounded, hard: a knee)
const DIST_REF = 0.2; // a typical signal level in this app: the make-up gain keeps this level as loud as it came in

/** The gain in front of the shaper: 1 (clean) at drive 0 up to +36 dB at drive 1. */
export const distortionPreGain = (drive) => 10 ** ((drive * DIST_MAX_DB) / 20);
/** Make-up gain after the shaper: a hotter drive saturates harder, so it needs less; a signal of `DIST_REF` stays as loud as it was. */
export const distortionPostGain = (drive) =>
  DIST_REF / (Math.tanh(DIST_SLOPE * Math.min(1, distortionPreGain(drive) * DIST_REF)) / Math.tanh(DIST_SLOPE));

/** Transfer curves over -1..1 (the shaper clamps beyond): `soft` is a tanh (tube-like overdrive), `hard` clips flat (fuzz). */
export function distortionCurve(kind) {
  const curve = new Float32Array(DIST_CURVE_POINTS);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = kind === 'hard' ? Math.max(-1, Math.min(1, x * DIST_SLOPE)) : Math.tanh(DIST_SLOPE * x) / Math.tanh(DIST_SLOPE);
  }
  return curve;
}

/**
 * Overdrive to distortion: gain -> two waveshapers side by side, soft and hard, crossfaded by `shape` -> make-up gain
 * -> tone lowpass -> return. A waveshaper's curve cannot be changed without a jump, hence two fixed curves and
 * ramped gains: every parameter moves smoothly.
 */
export function createDistortion(ctx, params) {
  const p = accept('distortion', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const pre = ctx.createGain();
  pre.gain.value = distortionPreGain(p.drive);
  const shaper = (kind, level) => {
    const w = ctx.createWaveShaper();
    w.curve = distortionCurve(kind);
    w.oversample = '2x'; // the clipped edges would alias into harsh noise
    const g = ctx.createGain();
    g.gain.value = level;
    pre.connect(w);
    w.connect(g);
    return { w, g };
  };
  const soft = shaper('soft', 1 - p.shape);
  const hard = shaper('hard', p.shape);
  const post = ctx.createGain();
  post.gain.value = distortionPostGain(p.drive);
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = p.tone;
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  input.connect(pre);
  soft.g.connect(post);
  hard.g.connect(post);
  post.connect(tone);
  tone.connect(ret);

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  let enabled = true;
  return {
    type: 'distortion',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('distortion', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'drive') {
        ramp(pre.gain, distortionPreGain(v));
        ramp(post.gain, distortionPostGain(v));
      } else if (key === 'shape') {
        ramp(soft.g.gain, 1 - v);
        ramp(hard.g.gain, v);
      } else if (key === 'tone') ramp(tone.frequency, v);
      else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => DIST_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, DIST_TAIL_MS / 4000),
    disconnect() {
      for (const n of [input, pre, soft.w, soft.g, hard.w, hard.g, post, tone, ret]) n.disconnect();
    },
  };
}

const CRUSHER_TAIL_MS = 50;

/** Types that cannot be built without the AudioWorklet module (the UI hides them, scene load skips them). */
export const FX_NEEDS_WORKLET = ['bitcrusher'];

/** Lower bit depth and sample rate on an AudioWorklet; throws when the worklet did not load. */
export function createBitcrusher(ctx, params) {
  if (!hasWorklet(ctx)) throw new Error('bitcrusher needs AudioWorklet');
  const p = accept('bitcrusher', params);
  const input = ctx.createGain();
  input.gain.value = 1;
  const node = new AudioWorkletNode(ctx, 'pulsar-bitcrusher', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    parameterData: { bits: p.bits, rate: p.rate },
  });
  const ret = ctx.createGain();
  ret.gain.value = p.return;
  input.connect(node);
  node.connect(ret);

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, RAMP);
  let enabled = true;
  return {
    type: 'bitcrusher',
    params: p,
    input,
    output: ret,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = Boolean(on);
      ramp(ret.gain, enabled ? p.return : 0);
    },
    setParam(key, value) {
      const v = clampFxParam('bitcrusher', key, value);
      if (v === null) return;
      p[key] = v;
      if (key === 'bits' || key === 'rate') ramp(node.parameters.get(key), v);
      else if (key === 'return' && enabled) ramp(ret.gain, v);
    },
    tailMs: () => CRUSHER_TAIL_MS,
    dispose: () => ret.gain.setTargetAtTime(0, ctx.currentTime, CRUSHER_TAIL_MS / 4000),
    disconnect() {
      for (const n of [input, node, ret]) n.disconnect();
      node.port.postMessage('stop');
    },
  };
}

const MAKERS = { delay: createDelay, reverb: createReverb, eq: createEq, chorus: createChorus, vibrato: createVibrato, tremolo: createTremolo, distortion: createDistortion, bitcrusher: createBitcrusher };

/** Every effect type the app knows, in menu order. Defaults, ranges and factories above are keyed by these. */
export const FX_TYPES = Object.keys(MAKERS);

export function createEffect(ctx, type, params) {
  const make = MAKERS[type];
  if (!make) throw new Error(`unknown effect: ${type}`);
  return make(ctx, params);
}
