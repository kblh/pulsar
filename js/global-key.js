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

/** The pitch config a module plays with: while the key is on, a scale-mode config takes the key's root and scale (the module's own values stay as they were). */
export function effectiveConfig(pc, key) {
  return key?.on === true && pc?.mode === 'scale' ? { ...pc, root: key.root, scale: key.scale } : pc;
}

/** The drone's base tone while the key is on: the key's root in the tone's own octave. */
export function effectiveRootNote(rootNote, key) {
  const cur = splitRoot(rootNote);
  return key?.on === true && cur ? joinRoot(key.root, cur.octave) : rootNote;
}
