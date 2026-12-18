const RAMP = 0.02; // seconds; keeps slider moves free of zipper noise
/** Voices are built with headroom (peaks around 0.5), so a module at full volume sat near -27 dB on the meter: this lifts it (+9.5 dB). */
export const MODULE_GAIN = 3;

export function clampVolume(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

export function clampPan(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0;
}

/** Send levels: unusable input means silence (unlike volume, which defaults to full). */
export function clampLevel(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

/** RMS of an analyser's current time-domain frame, 0..1; `buf` is a reusable Float32Array of its fftSize. */
export function rmsOf(analyser, buf) {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.sqrt(sum / buf.length);
}

const ROUTE_RETIRE_MS = 150; // long enough for the old output's ramp to reach silence

/**
 * Wires `out` -> volume -> pan -> group mute -> mute -> direct -> `destination`; changes are ramped, never jumps.
 * `route(dest)` moves the direct output; `setGroupMute(on)` is the mute of the bus the module plays into (it silences the sends too).
 */
export function connectMix(ctx, out, destination) {
  const volume = ctx.createGain();
  const pan = ctx.createStereoPanner();
  const groupMute = ctx.createGain();
  const mute = ctx.createGain();
  volume.gain.value = MODULE_GAIN;
  pan.pan.value = 0;
  mute.gain.value = 1;
  groupMute.gain.value = 1;
  out.connect(volume).connect(pan).connect(groupMute).connect(mute);
  let direct = ctx.createGain();
  direct.gain.value = 1;
  mute.connect(direct).connect(destination);
  let routedTo = destination;
  // a meter tap after mute: what the module really adds to the mix
  const meter = ctx.createAnalyser ? ctx.createAnalyser() : null;
  let buf = null;
  if (meter) {
    meter.fftSize = 512;
    mute.connect(meter);
    buf = new Float32Array(meter.fftSize);
  }
  const sends = new Set();
  return {
    /** RMS of the signal after volume, pan and mute, 0..1 (0 without an analyser). */
    level() {
      if (!meter) return 0;
      return rmsOf(meter, buf);
    },
    setVolume: (v) => volume.gain.setTargetAtTime(clampVolume(v) * MODULE_GAIN, ctx.currentTime, RAMP),
    setPan: (v) => pan.pan.setTargetAtTime(clampPan(v), ctx.currentTime, RAMP),
    /** Ramps the mute gain: silence the module without touching its volume. */
    setMute: (on) => mute.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, RAMP),
    /** Silences the module (its sends too) while the bus it plays into is muted; apart from the module's own mute. */
    setGroupMute: (on) => groupMute.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, RAMP),
    /** Moves the direct output to `dest`: the new path fades in while the old one fades out, so nothing clicks or doubles. */
    route(dest) {
      if (dest === routedTo) return;
      routedTo = dest;
      const old = direct;
      direct = ctx.createGain();
      direct.gain.value = 0;
      mute.connect(direct).connect(dest);
      direct.gain.setTargetAtTime(1, ctx.currentTime, RAMP);
      old.gain.setTargetAtTime(0, ctx.currentTime, RAMP);
      setTimeout(() => {
        try { mute.disconnect(old); } catch { /* already gone */ }
        old.disconnect();
      }, ROUTE_RETIRE_MS);
    },
    /** Taps the signal after mute into `dest`; starts silent. */
    send(dest) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      mute.connect(gain);
      gain.connect(dest);
      const s = {
        setLevel: (v) => gain.gain.setTargetAtTime(clampLevel(v), ctx.currentTime, RAMP),
        disconnect() {
          if (!sends.delete(s)) return; // already gone; a second disconnect(dest) throws in real Web Audio
          mute.disconnect(gain);
          gain.disconnect();
        },
      };
      sends.add(s);
      return s;
    },
    disconnect() {
      for (const s of [...sends]) s.disconnect();
      volume.disconnect();
      pan.disconnect();
      groupMute.disconnect();
      mute.disconnect();
      direct.disconnect();
      meter?.disconnect();
    },
  };
}
