const RAMP = 0.02; // seconds; keeps slider moves free of zipper noise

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

/** Wires `out` -> volume -> pan -> `destination`; changes are ramped, never jumps. */
export function connectMix(ctx, out, destination) {
  const volume = ctx.createGain();
  const pan = ctx.createStereoPanner();
  volume.gain.value = 1;
  pan.pan.value = 0;
  out.connect(volume).connect(pan).connect(destination);
  // a meter tap after pan: what the module really adds to the mix
  const meter = ctx.createAnalyser ? ctx.createAnalyser() : null;
  let buf = null;
  if (meter) {
    meter.fftSize = 512;
    pan.connect(meter);
    buf = new Float32Array(meter.fftSize);
  }
  const sends = new Set();
  return {
    /** RMS of the signal after volume and pan, 0..1 (0 without an analyser). */
    level() {
      if (!meter) return 0;
      meter.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      return Math.sqrt(sum / buf.length);
    },
    setVolume: (v) => volume.gain.setTargetAtTime(clampVolume(v), ctx.currentTime, RAMP),
    setPan: (v) => pan.pan.setTargetAtTime(clampPan(v), ctx.currentTime, RAMP),
    /** Taps the signal after pan into `dest`; starts silent. */
    send(dest) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      pan.connect(gain);
      gain.connect(dest);
      const s = {
        setLevel: (v) => gain.gain.setTargetAtTime(clampLevel(v), ctx.currentTime, RAMP),
        disconnect() {
          if (!sends.delete(s)) return; // already gone; a second disconnect(dest) throws in real Web Audio
          pan.disconnect(gain);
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
      meter?.disconnect();
    },
  };
}
