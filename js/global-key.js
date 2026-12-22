import { SCALES } from './scales.js';
import { ROOTS } from './options.js';
import { splitRoot, joinRoot } from './hud.js';

export const DEFAULT_KEY = Object.freeze({ on: false, root: 'C', scale: 'pentatonicMinor' });

/** The global key from untrusted data: `on` only for a real `true`, a root and a scale only if they are known ones. */
export function cleanKey(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_KEY };
  return {
    on: raw.on === true,
    root: ROOTS.includes(raw.root) ? raw.root : DEFAULT_KEY.root,
    scale: typeof raw.scale === 'string' && Object.hasOwn(SCALES, raw.scale) ? raw.scale : DEFAULT_KEY.scale,
  };
}

/** The global key as one stable object (`state`) that is changed in place. */
export function createKey(initial) {
  const state = cleanKey(initial);
  return {
    state,
    set(partial) {
      Object.assign(state, cleanKey({ ...state, ...partial }));
    },
  };
}

/**
 * Moves a melodic, synth or drone module into the key: a module in scale mode takes the root and the scale, one in notes mode
 * keeps its notes; a drone's base tone follows the root in its own octave. Anything else is left alone.
 */
export function applyKey(m, key) {
  const pc = m.params?.pitchConfig;
  if (!key?.on || !pc || !['melodic', 'synth', 'drone'].includes(m.type)) return;
  if (pc.mode === 'scale' && (pc.root !== key.root || pc.scale !== key.scale)) m.setParam('pitchConfig', { ...pc, root: key.root, scale: key.scale });
  if (m.type === 'drone') {
    const cur = splitRoot(m.params.rootNote);
    if (cur && cur.root !== key.root) m.setParam('rootNote', joinRoot(key.root, cur.octave));
  }
}
