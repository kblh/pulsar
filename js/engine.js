import { createClock } from './clock.js';
import { createTransport } from './transport.js';
import { connectMix, clampVolume, clampPan, rmsOf } from './mix.js';
import { createRouting } from './sends.js';
import { createBuses } from './buses.js';
import { createInsertChain } from './insert-chain.js';
import { loadWorklet, hasWorklet } from './worklet.js';
import { createSequence } from './sequence.js';
import { setFxTempo } from './fx.js';
import { createTempo, STEPS_PER_BAR, stepDuration } from './timing.js';
import { createKey } from './global-key.js';

const RAMP = 0.02; // seconds, as in mix.js

export function createEngine() {
  const ctx = new AudioContext();
  const ready = loadWorklet(ctx).then(() => {}); // never rejects: without the worklet only the bitcrusher is missing
  // Everything (modules, effects, buses) sums into masterIn; masterIn -> master inserts -> master gain -> limiter.
  const masterIn = ctx.createGain();
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const masterChain = createInsertChain(ctx, masterIn, master); // empty: a plain masterIn -> master connection
  let masterVolume = 0.8;
  // A safety net, not a sound: nothing changes below the threshold; above it the sum of modules and effects is held
  // under full scale instead of clipping (which crackles).
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  // A DynamicsCompressor adds make-up gain of its own (+1.7 dB with these settings, measured on a sine): trimmed away so
  // that a signal under the threshold is exactly as loud as without the limiter.
  const trim = ctx.createGain();
  trim.gain.value = 0.82;
  master.connect(limiter).connect(trim).connect(ctx.destination);
  // The limiter can be switched off: a parallel plain path takes over (both ramped, so the switch does not click).
  const bypass = ctx.createGain();
  bypass.gain.value = 0;
  master.connect(bypass).connect(ctx.destination);
  let limiterOn = true;
  const setLimiter = (on) => {
    limiterOn = on !== false;
    trim.gain.setTargetAtTime(limiterOn ? 0.82 : 0, ctx.currentTime, RAMP);
    bypass.gain.setTargetAtTime(limiterOn ? 0 : 1, ctx.currentTime, RAMP);
  };
  const masterMeter = ctx.createAnalyser ? ctx.createAnalyser() : null; // a tap after the master gain
  let masterBuf = null;
  if (masterMeter) {
    masterMeter.fftSize = 512;
    master.connect(masterMeter);
    masterBuf = new Float32Array(masterMeter.fftSize);
  }
  let masterMuted = false; // not saved with a scene: it is a monitoring switch, not part of the sound
  const applyMaster = () => master.gain.setTargetAtTime(masterMuted ? 0 : masterVolume, ctx.currentTime, RAMP);
  const setMasterVolume = (v) => {
    masterVolume = clampVolume(v);
    applyMaster();
  };
  const masterBus = {
    get volume() { return masterVolume; },
    get muted() { return masterMuted; },
    setMuted(on) {
      masterMuted = !!on;
      applyMaster();
    },
    chain: masterChain,
    setVolume: setMasterVolume,
    get limiter() { return limiterOn; },
    setLimiter,
  };
  const modules = [];
  const tempo = createTempo();
  const key = createKey();
  const transport = createTransport();
  const mixes = new Map();
  const buses = createBuses(ctx, masterIn);
  const routing = createRouting(ctx, masterIn, buses);
  // Solo acts on modules and buses. Something is heard through a solo when it is soloed itself, when its bus is, or (a bus)
  // when one of its modules is. Everything else is silenced while any solo is on; an own mute always wins.
  const anySolo = () => modules.some((m) => m.solo) || buses.list.some((b) => b.solo);
  const soloPlays = (x) => {
    if (x.solo) return true;
    if (x.output !== undefined) return !!x.output && buses.get(x.output)?.solo === true; // a module: through its bus
    return modules.some((m) => m.output === x.id && m.solo); // a bus: through a soloed module in it
  };
  const busSilent = (bus) => bus.muted || (anySolo() && !soloPlays(bus));
  const applyMutes = () => {
    const solo = anySolo();
    for (const bus of buses.list) buses.silence(bus, busSilent(bus));
    for (const m of modules) {
      const mix = mixes.get(m.id);
      mix?.setMute(m.muted || (solo && !soloPlays(m)));
      const bus = m.output ? buses.get(m.output) : null;
      mix?.setGroupMute(bus ? busSilent(bus) : false); // the sends follow the bus the module plays into
    }
  };
  let sequence = null; // the song structure, at most one
  const clock = createClock(() => {
    for (const m of modules) m.tick(ctx, m.out, ctx.currentTime, tempo.state);
    sequence?.tick(ctx.currentTime);
  });
  // The clock runs while there is anything to tick: a module or the sequence.
  let clockOn = false;
  const syncClock = () => {
    const need = modules.length > 0 || sequence !== null;
    if (need && !clockOn) clock.start();
    else if (!need && clockOn) clock.stop();
    clockOn = need;
  };
  /** Starts or stops a module on the sequence's behalf; like a hand-made toggle it is no longer the transport's to restart. */
  const setRunning = (m, on) => {
    if (m.type !== 'synth') { // modules never stop, they keep their place in the bar; they are only unmuted or muted
      m.muted = !on;
      applyMutes();
    } else if (on && !m.running) m.start();
    else if (!on && m.running) m.stop();
    transport.manual(m.id);
  };
  /** What the user hears as "on": a module is on while it is not muted (it keeps ticking), the synth while it is the active one. */
  const playing = (m) => (m.type === 'synth' ? m.running : m.muted !== true);
  const host = {
    barSeconds: () => STEPS_PER_BAR * stepDuration(tempo.state.bpm), // a bar of the global tempo
    ids: () => modules.map((m) => m.id),
    isRunning: (id) => { const m = modules.find((x) => x.id === id); return m ? playing(m) : false; },
    setRunning: (id, on) => {
      const m = modules.find((x) => x.id === id);
      if (m) setRunning(m, on);
    },
  };

  return {
    ctx,
    modules,
    ready,
    hasWorklet: () => hasWorklet(ctx),
    get sequence() { return sequence; },
    /** The global tempo ({ on, bpm }); modules play at it while `on`. */
    tempo: tempo.state,
    setTempo: (partial) => {
      tempo.set(partial);
      setFxTempo(tempo.state.bpm); // delays with sync on follow it
    },
    /** The global key ({ on, root, scale }); pitched modules play in it while `on`. */
    key: key.state,
    setKey: (partial) => {
      key.set(partial);
      for (const m of modules) m.refreshKey?.(); // the modules keep their own settings; the key only overrides them while on
    },
    setRunning,
    isPlaying: playing,
    /** Stops a module outright, without muting it: [play all] starts it again. A synth is just switched off. */
    haltModule(m) {
      if (m.type === 'synth') return setRunning(m, false);
      if (m.running) m.stop();
    },
    addSequence(data) {
      if (sequence) throw new Error('there is already a sequence');
      sequence = createSequence(data ?? {}, host);
      transport.register(sequence);
      syncClock();
      return sequence;
    },
    removeSequence() {
      if (!sequence) return;
      sequence.stop();
      transport.unregister(sequence.id);
      sequence = null;
      syncClock();
    },
    effects: routing.effects,
    addEffect: routing.addEffect,
    setFxParam: routing.setFxParam,
    setFxEnabled: routing.setFxEnabled,
    removeEffect: routing.removeEffect,
    setSend: routing.setSend,
    setBusSend: routing.setBusSend,
    /** Swaps two effect send slots of a module (cosmetic: the sends are parallel). */
    moveSend: routing.moveSend,
    buses: buses.list,
    addBus: (name) => buses.add(name),
    removeBus(id) {
      routing.clearBus(id);
      buses.remove(id);
      applyMutes(); // a soloed bus that goes away lifts its solo
    },
    setBusVolume: (bus, v) => buses.setVolume(bus, v),
    setBusPan: (bus, v) => buses.setPan(bus, v),
    setBusMute(bus, on) {
      buses.setMute(bus, on);
      applyMutes();
    },
    setBusSolo(bus, on) {
      bus.solo = !!on;
      applyMutes();
    },
    /** True when the module or bus is heard because of a solo (itself, its bus or one of its modules); used to dim the rest. */
    soloPlays,
    anySolo,
    setOutput(m, busId) {
      routing.setOutput(m, busId);
      applyMutes();
    },
    renameBus: (bus, name) => buses.rename(bus, name),
    busLevel: (bus) => buses.level(bus),
    masterBus,
    setMasterVolume,
    /** RMS after the master gain (before the limiter), 0..1 (0 without an analyser). */
    masterLevel: () => (masterMeter ? rmsOf(masterMeter, masterBuf) : 0),
    setMuted(m, on) {
      m.muted = !!on;
      applyMutes();
    },
    setSolo(m, on) {
      m.solo = !!on;
      applyMutes();
    },
    stopAll: () => transport.stopAll(),
    playAll: () => transport.playAll(),
    isStopped: () => transport.isStopped(),
    stoppedByTransport: (m) => transport.stoppedByUs(m.id),
    anyRunning: () => transport.anyRunning(),
    hasModules: () => modules.some((m) => m.type !== 'synth'), // what [play all] / [stop all] act on
    /** Hand-made start/stop from the UI. */
    toggle(m) {
      if (modules.includes(m)) return setRunning(m, !playing(m));
      if (m.running) m.stop(); else m.start(); // the sequence
      transport.manual(m.id);
    },
    resume: () => (ctx.state === 'running' ? Promise.resolve() : ctx.resume()),
    addModule(m) {
      m.key = key.state;
      m.refreshKey?.();
      if (m.type === 'synth') {
        // Only one synth is active (the one the keyboard plays): a new one waits when another is, and starting one stops the rest.
        if (modules.some((x) => x.type === 'synth' && x.running)) m.stop();
        const start = m.start;
        m.start = () => {
          for (const x of modules) if (x !== m && x.type === 'synth' && x.running) x.stop();
          start();
        };
      }
      m.out = ctx.createGain();
      m.out.gain.value = m.outLevel ?? 0.4;
      m.volume = 1;
      m.pan = 0;
      m.muted = m.muted === true;
      m.solo = false; // solo is not saved
      const mix = connectMix(ctx, m.out, masterIn);
      mixes.set(m.id, mix);
      routing.attach(m, mix);
      m.attach?.(ctx, m.out); // a module played by hand (the synth) schedules nothing itself
      modules.push(m);
      applyMutes();
      if (m.type !== 'synth') transport.register(m); // the synth is an instrument: [stop all] leaves it playable
      syncClock();
    },
    setVolume(m, v) {
      m.volume = clampVolume(v);
      mixes.get(m.id)?.setVolume(m.volume);
    },
    /** Output level of a module (RMS after volume and pan), 0..1. */
    level: (m) => mixes.get(m.id)?.level() ?? 0,
    setPan(m, v) {
      m.pan = clampPan(v);
      mixes.get(m.id)?.setPan(m.pan);
    },
    removeModule(id) {
      const i = modules.findIndex((m) => m.id === id);
      if (i < 0) return;
      transport.unregister(id);
      sequence?.forgetModule(id);
      const m = modules[i];
      m.dispose();
      modules.splice(i, 1);
      applyMutes();
      const mix = mixes.get(id);
      mixes.delete(id);
      const delay = m.disposeDelay ? m.disposeDelay() : 0;
      const free = () => {
        routing.detach(m);
        mix?.disconnect();
      };
      if (delay) setTimeout(free, delay + 100); else free();
      syncClock();
    },
  };
}
