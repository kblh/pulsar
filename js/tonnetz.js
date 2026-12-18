/**
 * The tonnetz: notes as circles on a triangular lattice, a triad as the triangle between three of them. A fifth lies
 * between circles side by side, a minor third up to the right and a major third up to the left (down). Pressing a circle
 * plays that note, pressing a triangle plays its chord: the upward triangles are minor, the downward ones major.
 * Rows alternate half a step sideways (the bottom row is the shifted one); `r` counts up from the bottom row, `c` from the left.
 * The rows from the top, with the root C: D♭ A♭ E♭ B♭ / F C G D / D A E B / F♯ C♯ G♯ D♯.
 */
export const ROWS = 4;
export const COLS = 4;
const NS = 'http://www.w3.org/2000/svg';

/** MIDI note of the circle at row `r`, column `c`: 7 semitones along a row, 3 up to the right; `root` is the C in the second row from the top. */
export function tonnetzNote(root, r, c) {
  const q = c - Math.ceil(r / 2);
  return Math.min(127, Math.max(0, root - 6 + 7 * q + 3 * r));
}

/** Every circle and every triangle of the lattice; a triangle lists its three circles (row, column) and is 'minor' or 'major'. */
export function tonnetzCells() {
  const nodes = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) nodes.push({ id: `n${r}.${c}`, r, c });
  const triangles = [];
  for (let r = 0; r < ROWS - 1; r++) {
    const shifted = r % 2 === 0; // this row sits half a step to the right of the one above it
    for (let c = 0; c < COLS - 1; c++) {
      // up: two circles side by side with the one above between them (a minor triad from the left one)
      triangles.push({ id: `t${r}.${c}u`, kind: 'minor', verts: [[r, c], [r + 1, shifted ? c + 1 : c], [r, c + 1]] });
      // down: two circles side by side with the one below between them (a major triad from the left one)
      triangles.push({ id: `t${r}.${c}d`, kind: 'major', verts: [[r + 1, c], [r, shifted ? c : c + 1], [r + 1, c + 1]] });
    }
  }
  return { nodes, triangles };
}

/** The notes of a triangle, lowest first. */
export function chordNotes(root, tri) {
  return tri.verts.map(([r, c]) => tonnetzNote(root, r, c)).sort((a, b) => a - b);
}

const el = (tag, attrs = {}) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};

/**
 * The playable tonnetz. `root()` gives the MIDI note of the bottom left circle, `name(midi)` its text. `onDown(id, midis)` and
 * `onUp(id)` bracket a press (a finger, the mouse, Enter or Space); a finger sliding to another circle or triangle calls
 * `onSlide(from, to, midis)` when given (a legato glide), else `onUp` and `onDown`. Every pointer plays on its own, so several
 * fingers play together.
 */
export function createTonnetz({ root, name, onDown, onUp, onSlide, ariaLabel = 'tonnetz' }) {
  const U = 62; // distance between neighbouring circles in a row
  const H = U * Math.sqrt(3) / 2; // height of a row
  const R = 23; // radius of a circle (a 46 px target)
  const PAD = R + 4;
  const width = COLS * U + 2 * PAD;
  const height = (ROWS - 1) * H + 2 * PAD;
  const pos = (r, c) => [PAD + (c + 0.5 * ((r + 1) % 2)) * U, PAD + (ROWS - 1 - r) * H];
  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, class: 'tonnetz', role: 'group', 'aria-label': ariaLabel });
  svg.style.touchAction = 'none';
  const { nodes, triangles } = tonnetzCells();
  // a chord is named after its first (left) circle: the root of the minor and of the major triad alike
  const chordName = (tri) => `${name(tonnetzNote(root(), ...tri.verts[0])).replace(/-?\d+$/, '')}${tri.kind === 'minor' ? 'm' : ''}`;
  const parts = new Map(); // id -> { g, midis(), label() , text? }
  const held = new Map(); // id -> pointer id or 'key'
  const under = new Map(); // pointer id -> the id it is playing

  const make = (id, className, shape, midis, label, text) => {
    const g = el('g', { class: className, role: 'button', tabindex: 0, 'data-id': id });
    g.append(shape);
    if (text) g.append(text);
    svg.append(g);
    const part = { g, midis, label, text };
    parts.set(id, part);
    return part;
  };
  for (const tri of triangles) {
    const pts = tri.verts.map(([r, c]) => pos(r, c).join(',')).join(' ');
    make(tri.id, `tn-tri ${tri.kind}`, el('polygon', { points: pts }), () => chordNotes(root(), tri), () => `${chordName(tri)} chord`);
  }
  for (const { id, r, c } of nodes) {
    const [x, y] = pos(r, c);
    const text = el('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    make(id, 'tn-node', el('circle', { cx: x, cy: y, r: R }), () => [tonnetzNote(root(), r, c)], () => `note ${name(tonnetzNote(root(), r, c))}`, text);
  }
  // circles above triangles, whatever the order they were made in
  for (const { id } of nodes) svg.append(parts.get(id).g);

  const press = (id, by) => {
    if (held.has(id)) return;
    held.set(id, by);
    parts.get(id).g.classList.add('down');
    onDown?.(id, parts.get(id).midis());
  };
  const lift = (id) => {
    if (!held.delete(id)) return;
    parts.get(id).g.classList.remove('down');
    onUp?.(id);
  };
  const at = (e) => {
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-id]');
    return t && svg.contains(t) ? t.dataset.id : null;
  };
  const moveTo = (pid, id) => {
    const prev = under.get(pid);
    if (prev === id) return;
    if (onSlide && prev !== undefined && id !== null && !held.has(id)) {
      under.set(pid, id);
      held.delete(prev);
      parts.get(prev).g.classList.remove('down');
      held.set(id, pid);
      parts.get(id).g.classList.add('down');
      onSlide(prev, id, parts.get(id).midis());
      return;
    }
    if (prev !== undefined) lift(prev);
    if (id === null) under.delete(pid);
    else {
      under.set(pid, id);
      press(id, pid);
    }
  };
  svg.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const id = at(e);
    if (id === null) return;
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch { /* not an active pointer (synthetic event) */ }
    moveTo(e.pointerId, id);
  });
  svg.addEventListener('pointermove', (e) => {
    if (under.has(e.pointerId)) moveTo(e.pointerId, at(e));
  });
  const end = (e) => moveTo(e.pointerId, null);
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('lostpointercapture', end);
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('keydown', (e) => {
    const id = e.target?.dataset?.id;
    if (!id || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    if (!e.repeat) press(id, 'key');
  });
  svg.addEventListener('keyup', (e) => {
    const id = e.target?.dataset?.id;
    if (id && (e.key === 'Enter' || e.key === ' ') && held.get(id) === 'key') lift(id);
  });
  svg.addEventListener('focusout', (e) => {
    const id = e.target?.dataset?.id;
    if (id && held.get(id) === 'key') lift(id);
  });

  const shown = new Map();
  const rootClass = () => ((root() % 12) + 12) % 12;
  return {
    node: svg,
    /** Repaints the note names (and which circles are the root and the fifth) after the scale, root or octave changed. */
    setLabels() {
      const r0 = rootClass();
      for (const { id, r, c } of nodes) {
        const note = tonnetzNote(root(), r, c);
        const key = `${note}|${r0}`;
        if (shown.get(id) === key) continue;
        shown.set(id, key);
        const p = parts.get(id);
        p.text.textContent = name(note);
        p.g.setAttribute('aria-label', p.label());
        const diff = (((note - root()) % 12) + 12) % 12;
        if (diff === 0) p.g.dataset.role = 'root';
        else if (diff === 7) p.g.dataset.role = 'fifth';
        else delete p.g.dataset.role;
      }
      for (const tri of triangles) parts.get(tri.id).g.setAttribute('aria-label', parts.get(tri.id).label());
    },
    /** Lifts everything that is held (the module stopped). */
    releaseAll() {
      for (const id of [...held.keys()]) lift(id);
    },
  };
}
