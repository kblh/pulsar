import { clampVolume, clampPan, rmsOf } from './mix.js';
import { createInsertChain } from './insert-chain.js';
import { cleanName } from './scene.js';

export const MAX_BUSES = 8;
const RETIRE_MS = 150; // long enough for the mute ramp to reach silence
const RAMP = 0.02; // seconds

/** Buses are full channels: input -> insert chain -> volume -> pan -> mute -> (meter tap, masterIn). */
export function createBuses(ctx, masterIn) {
  const list = [];
  const parts = new Map(); // bus id -> { volume, pan, mute, meter, buf }
  let counter = 0;

  const nextName = () => {
    for (let i = 0; i < 26; i++) {
      const name = `bus ${String.fromCharCode(65 + i)}`;
      if (!list.some((b) => b.name === name)) return name;
    }
    return `bus ${counter + 1}`;
  };

  return {
    list,
    get: (id) => list.find((b) => b.id === id),
    add(name) {
      if (list.length >= MAX_BUSES) throw new Error('too many buses');
      const input = ctx.createGain();
      const volume = ctx.createGain();
      const pan = ctx.createStereoPanner();
      const mute = ctx.createGain();
      volume.gain.value = 1;
      pan.pan.value = 0;
      mute.gain.value = 1;
      const chain = createInsertChain(ctx, input, volume);
      volume.connect(pan).connect(mute).connect(masterIn);
      const meter = ctx.createAnalyser ? ctx.createAnalyser() : null;
      let buf = null;
      if (meter) {
        meter.fftSize = 512;
        mute.connect(meter);
        buf = new Float32Array(meter.fftSize);
      }
      const bus = { id: `b${++counter}`, name: cleanName(name, nextName()), volume: 1, pan: 0, muted: false, solo: false, input, chain }; // solo is not saved
      parts.set(bus.id, { volume, pan, mute, meter, buf });
      list.push(bus);
      return bus;
    },
    remove(id) {
      const i = list.findIndex((b) => b.id === id);
      if (i < 0) return;
      const [bus] = list.splice(i, 1);
      const p = parts.get(id);
      parts.delete(id);
      p.mute.gain.setTargetAtTime(0, ctx.currentTime, RAMP);
      bus.chain.dispose();
      setTimeout(() => {
        bus.input.disconnect();
        p.volume.disconnect();
        p.pan.disconnect();
        p.mute.disconnect();
        p.meter?.disconnect();
      }, RETIRE_MS);
    },
    setVolume(bus, v) {
      bus.volume = clampVolume(v);
      parts.get(bus.id)?.volume.gain.setTargetAtTime(bus.volume, ctx.currentTime, RAMP);
    },
    setPan(bus, v) {
      bus.pan = clampPan(v);
      parts.get(bus.id)?.pan.pan.setTargetAtTime(bus.pan, ctx.currentTime, RAMP);
    },
    setMute(bus, on) {
      bus.muted = !!on;
      parts.get(bus.id)?.mute.gain.setTargetAtTime(bus.muted ? 0 : 1, ctx.currentTime, RAMP);
    },
    /** The gain that really silences the bus: its own mute, or a solo elsewhere (the engine decides). */
    silence(bus, on) {
      parts.get(bus.id)?.mute.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, RAMP);
    },
    rename(bus, name) {
      bus.name = cleanName(name, bus.name);
    },
    /** RMS after volume, pan and mute, 0..1 (0 without an analyser). */
    level(bus) {
      const p = parts.get(bus.id);
      return p?.meter ? rmsOf(p.meter, p.buf) : 0;
    },
  };
}
