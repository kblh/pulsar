import { levelToPosition, ballistics } from './vu-meter.js';

/**
 * The animated background of a module or effect card: thin HUD lines (rings, arcs, bars) in the theme's accent colour.
 * Each kind of card has its own motif; it moves while the card is on and follows the module's output level, and
 * it is blank while the card is muted or off. `update(t, dt, { active, level })` runs every frame.
 */

const RING_LIFE = 0.9; // seconds a drum ring takes to expand and fade
const ATTACK = 0.12; // a rise of the level this big in one frame starts a ring
const MAX_RINGS = 6;
const FRAME = 1 / 30; // the drawing is capped at 30 frames a second: the lines are thin and slow

/** Drum rings: drops the ones that have faded and adds one at `t` when `hit`. Returns the new list (the old one is not changed). */
export function stepRings(rings, t, hit, life = RING_LIFE) {
  const alive = rings.filter((born) => t - born < life);
  if (hit && alive.length < MAX_RINGS) alive.push(t);
  return alive;
}

/** A pseudo-random but smooth value 0..1 for bar `i` at time `t`: bars rise and fall out of step with each other. */
export function barWave(i, t) {
  return 0.5 + 0.25 * Math.sin(t * (1.3 + i * 0.37) + i * 1.7) + 0.25 * Math.sin(t * (0.7 + i * 0.21) + i * 0.9);
}

const TAU = Math.PI * 2;

function arc(ctx, cx, cy, r, from, sweep, alpha, width = 1.5) {
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(cx, cy, r, from, from + sweep);
  ctx.stroke();
}

function ticks(ctx, cx, cy, r, n, rot, alpha) {
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU;
    const len = i % 4 === 0 ? 6 : 3;
    ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * (r + len), cy + Math.sin(a) * (r + len));
  }
  ctx.stroke();
}

function hexagon(ctx, cx, cy, r, rot, alpha) {
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = rot + (i / 6) * TAU;
    ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.stroke();
}

const MOTIFS = {
  /** Bars like a spectrum, rising with the notes. */
  melodic(ctx, w, h, t, p) {
    const n = Math.max(8, Math.floor(w / 14));
    const gap = w / n;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = gap * (i + 0.5);
      const bar = h * 0.8 * (0.06 + p * barWave(i, t));
      ctx.moveTo(x, h - 4);
      ctx.lineTo(x, h - 4 - bar);
    }
    ctx.globalAlpha = 0.18 + 0.5 * p;
    ctx.stroke();
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 3);
    ctx.lineTo(w, h - 3);
    ctx.stroke();
  },
  /** A dial of ticks, and a ring that expands from the centre at every hit. */
  rhythmic(ctx, w, h, t, p, state) {
    const cx = w * 0.82;
    const cy = h * 0.5;
    const r = Math.min(h * 0.6, w * 0.3);
    ticks(ctx, cx, cy, r * 0.62, 28, t * 0.25, 0.25 + 0.3 * p);
    arc(ctx, cx, cy, r * 0.5, 0, TAU, 0.15 + 0.3 * p, 1);
    for (const born of state.rings) {
      const age = (t - born) / RING_LIFE;
      arc(ctx, cx, cy, r * (0.3 + age * 1.6), 0, TAU, 0.8 * (1 - age), 1.5);
    }
  },
  /** Slow rotating arcs, longer and brighter the louder it is. */
  drone(ctx, w, h, t, p) {
    const cx = w * 0.82;
    const cy = h * 0.5;
    const r = Math.min(h * 0.6, w * 0.3);
    for (let i = 0; i < 3; i++) {
      const dir = i % 2 ? -1 : 1;
      arc(ctx, cx, cy, r * (0.45 + 0.28 * i), t * dir * (0.3 + 0.2 * i), 1.1 + p * 2.6, 0.22 + 0.6 * p, 1.5);
    }
    ctx.setLineDash([2, 6]);
    arc(ctx, cx, cy, r * 1.25, 0, TAU, 0.15, 1);
    ctx.setLineDash([]);
  },
  /** Mirrored bars around a centre line, like a level scope: they swell with the bus's level. */
  bus(ctx, w, h, t, p) {
    const n = Math.max(8, Math.floor(w / 14));
    const gap = w / n;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.18 + 0.5 * p;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = gap * (i + 0.5);
      const half = h * 0.4 * (0.05 + p * barWave(i, t));
      ctx.moveTo(x, h * 0.5 - half);
      ctx.lineTo(x, h * 0.5 + half);
    }
    ctx.stroke();
  },
  /** A wave that scrolls across the card, taller the louder the synth plays. */
  synth(ctx, w, h, t, p) {
    ctx.lineWidth = 1.5;
    for (let layer = 0; layer < 2; layer++) {
      ctx.globalAlpha = (layer ? 0.2 : 0.35) + 0.4 * p;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 3) {
        const y = h * 0.5 + Math.sin(x * (0.035 + layer * 0.02) + t * (2 - layer * 3)) * h * (0.06 + 0.3 * p) * (layer ? 0.6 : 1);
        ctx[x ? 'lineTo' : 'moveTo'](x, y);
      }
      ctx.stroke();
    }
  },
  /** The parts of a sequence as a timeline with a playhead moving through the current one. */
  sequence(ctx, w, h, t, p, state) {
    const { parts = 0, index = 0, progress = 0 } = state.extra ?? {};
    const n = Math.max(1, parts);
    const seg = w / n;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      ctx.moveTo(i * seg, h * 0.15);
      ctx.lineTo(i * seg, h * 0.85);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillRect(index * seg, h * 0.15, seg * Math.min(1, progress), h * 0.7);
    const x = (index + Math.min(1, progress)) * seg;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, h * 0.1);
    ctx.lineTo(x, h * 0.9);
    ctx.stroke();
  },
  /** An effect that is on: a turning hexagon in a ring (the default, and what an effect without a motif of its own gets). */
  effect(ctx, w, h, t, p) {
    const cx = w / 2;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.38;
    hexagon(ctx, cx, cy, r, t * 0.4, 0.5);
    hexagon(ctx, cx, cy, r * 0.62, -t * 0.6, 0.35 + 0.2 * p);
    arc(ctx, cx, cy, r * 1.2, t * 0.5, 1.6, 0.35, 1.5);
    arc(ctx, cx, cy, r * 1.2, t * 0.5 + Math.PI, 1.0, 0.25, 1.5);
  },
  /** Echoes: a hexagon repeated to the right, each fainter and smaller than the last, and the row marches on. */
  'effect:delay'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.2;
    const step = r * 0.9;
    const phase = (t * 0.6) % 1;
    for (let i = 0; i < 4; i++) {
      const k = i + phase;
      hexagon(ctx, w * 0.3 + k * step, h * 0.5, r * (1 - k * 0.15), 0, Math.max(0, 0.75 - k * 0.2));
    }
  },
  /** A tail: hexagons spreading outward from the centre and fading away. */
  'effect:reverb'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.55;
    for (let i = 0; i < 4; i++) {
      const k = (t * 0.3 + i / 4) % 1;
      hexagon(ctx, w / 2, h * 0.5, r * (0.1 + k * 0.9), k * 0.8, (1 - k) * 0.7);
    }
  },
  /** Bands: bars rising and falling inside a hexagon. */
  'effect:eq'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.4;
    const cy = h * 0.5;
    hexagon(ctx, w / 2, cy, r, Math.PI / 6, 0.4);
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const x = w / 2 + (i - 2) * r * 0.32;
      const half = r * 0.55 * (0.2 + 0.8 * barWave(i, t));
      ctx.moveTo(x, cy + half);
      ctx.lineTo(x, cy - half);
    }
    ctx.stroke();
  },
  /** Voices: three hexagons turning a hair apart, so they drift in and out of step. */
  'effect:chorus'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.36;
    for (let i = 0; i < 3; i++) hexagon(ctx, w / 2, h * 0.5, r * (1 - i * 0.04), t * (0.35 + i * 0.07) + i * 0.2, 0.5 - i * 0.08);
  },
  /** Pitch wobble: a hexagon whose corners swing in and out. */
  'effect:vibrato'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.38;
    for (let layer = 0; layer < 2; layer++) {
      ctx.globalAlpha = layer ? 0.3 : 0.6;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * TAU + layer * 0.5;
        const rr = r * (layer ? 0.7 : 1) * (1 + 0.14 * Math.sin(t * 5 + i * 1.6 + layer));
        ctx[i ? 'lineTo' : 'moveTo'](w / 2 + Math.cos(a) * rr, h * 0.5 + Math.sin(a) * rr);
      }
      ctx.stroke();
    }
  },
  /** Level pulse: a hexagon that swells and fades in time, a second one the other way round. */
  'effect:tremolo'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.38;
    const s = 0.5 + 0.5 * Math.sin(t * 5);
    hexagon(ctx, w / 2, h * 0.5, r * (0.7 + 0.3 * s), 0, 0.2 + 0.6 * s);
    hexagon(ctx, w / 2, h * 0.5, r * (1 - 0.3 * s), Math.PI / 6, 0.2 + 0.4 * (1 - s));
  },
  /** Clipping: a wave squashed flat on top and bottom, in a hexagon. */
  'effect:distortion'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.4;
    const cy = h * 0.5;
    hexagon(ctx, w / 2, cy, r, Math.PI / 6, 0.4);
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = -r * 0.85; x <= r * 0.85; x += 2) {
      const y = Math.max(-1, Math.min(1, 2.6 * Math.sin(x * 0.12 - t * 4))) * r * 0.4;
      ctx[x > -r * 0.85 ? 'lineTo' : 'moveTo'](w / 2 + x, cy - y);
    }
    ctx.stroke();
  },
  /** Bit crushing: the same wave drawn in coarse steps, in a hexagon. */
  'effect:bitcrusher'(ctx, w, h, t) {
    const r = Math.min(w, h) * 0.4;
    const cy = h * 0.5;
    hexagon(ctx, w / 2, cy, r, Math.PI / 6, 0.4);
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const cell = r * 0.2;
    let first = true;
    for (let x = -r * 0.85; x < r * 0.85; x += cell) {
      const y = Math.round(Math.sin(x * 0.09 - t * 3) * 3) / 3 * r * 0.4;
      ctx[first ? 'moveTo' : 'lineTo'](w / 2 + x, cy - y);
      ctx.lineTo(w / 2 + x + cell, cy - y);
      first = false;
    }
    ctx.stroke();
  },
};

/** A canvas for a card behind its content. `kind` is 'melodic', 'rhythmic', 'drone', 'synth', 'bus', 'sequence', 'effect' or 'effect:<type>' (a motif per effect type). */
export function createCardViz(kind) {
  const motif = MOTIFS[kind] ?? (kind.startsWith('effect') ? MOTIFS.effect : MOTIFS.drone);
  const node = document.createElement('canvas');
  node.className = 'card-viz';
  node.setAttribute('aria-hidden', 'true');
  const ctx = node.getContext('2d');
  const state = { rings: [] };
  let w = 0;
  let h = 0;
  let pos = 0;
  let acc = 0;
  let visible = true;
  let blank = false;
  let color = '#5eeeff';
  let colorAge = Infinity;

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(([e]) => {
      const r = e.contentRect;
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      w = r.width;
      h = r.height;
      node.width = Math.max(1, Math.round(w * dpr));
      node.height = Math.max(1, Math.round(h * dpr));
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      blank = false;
      acc = FRAME;
    }).observe(node);
  }
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(node);
  }

  return {
    node,
    update(t, dt, { active, level = 0, ...extra }) {
      state.extra = extra;
      if (!ctx || !visible || !w || !h) return;
      if (!active) {
        if (!blank) { ctx.clearRect(0, 0, w, h); blank = true; }
        pos = 0;
        state.rings = [];
        return;
      }
      const fx = kind.startsWith('effect');
      const flat = fx || kind === 'sequence'; // no level to follow
      const target = flat ? 0.5 : levelToPosition(level);
      const before = pos;
      pos = ballistics(pos, target, dt);
      state.rings = stepRings(state.rings, t, pos - before > ATTACK * 0.25 && target > pos);
      acc += dt;
      if (acc < FRAME) return;
      acc = 0;
      blank = false;
      if ((colorAge += 1) > 120) {
        colorAge = 0;
        color = getComputedStyle(node).getPropertyValue('--accent').trim() || color;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      motif(ctx, w, h, t, fx ? 0.5 + 0.3 * Math.sin(t * 2) : flat ? 0.5 : pos, state);
      ctx.globalAlpha = 1;
    },
  };
}
