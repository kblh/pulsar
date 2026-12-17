const MIN_DB = -42;
const MAX_DB = 3;
const ATTACK = 0.12; // seconds the bar takes to rise
const RELEASE = 0.4;

/** An RMS level (0..1) as a bar position 0..1 on a dB scale. */
export function levelToPosition(level) {
  if (!(level > 0)) return 0;
  const db = 20 * Math.log10(level);
  return Math.min(1, Math.max(0, (db - MIN_DB) / (MAX_DB - MIN_DB)));
}

/** Moves `pos` towards `target` over `dt` seconds: fast up, slower down. */
export function ballistics(pos, target, dt) {
  const tau = target > pos ? ATTACK : RELEASE;
  return pos + (target - pos) * (1 - Math.exp(-dt / tau));
}

const LEDS = 16;

/** A bar of LEDs like the level meter of a mixer: lit in the theme's accent colour. `update(level, dt)` lights them. */
export function createVuMeter() {
  const node = document.createElement('span');
  node.className = 'led-meter';
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', 'level');
  const leds = Array.from({ length: LEDS }, () => {
    const led = document.createElement('i');
    led.className = 'led';
    node.append(led);
    return led;
  });
  let pos = 0;
  let lit = 0;
  return {
    node,
    update(level, dt = 1 / 60) {
      pos = ballistics(pos, levelToPosition(level), dt);
      const n = Math.round(pos * LEDS);
      if (n === lit) return;
      lit = n;
      leds.forEach((led, i) => led.classList.toggle('on', i < n));
    },
  };
}
