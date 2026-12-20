const KEY_FIELDS = ['mode', 'root', 'scale', 'notes']; // the key and scale; octave settings stay the new module's own
const last = (modules, pred) => [...modules].reverse().find(pred);

/**
 * Overrides for a module that is being added, taken from the modules already there: the key and scale of the latest
 * module that plays pitches, the rhythm of the latest module of the same kind, and the drone's root note in that key.
 */
export function inheritedParams(type, modules) {
  const out = {};
  if (type === 'melodic' || type === 'synth' || type === 'drone') {
    const src = last(modules, (m) => m.params?.pitchConfig);
    if (src) {
      const pc = Object.fromEntries(KEY_FIELDS.filter((k) => src.params.pitchConfig[k] !== undefined).map((k) => [k, src.params.pitchConfig[k]]));
      out.pitchConfig = type === 'synth' ? { ...pc, octaves: 1 } : type === 'drone' ? { ...pc, octaves: 2 } : pc; // the defaults of the module's own octaves
      if (type === 'drone' && typeof pc.root === 'string') out.rootNote = `${pc.root}2`;
    }
  }
  if (type === 'melodic') {
    const src = last(modules, (m) => m.type === 'melodic' && typeof m.params.rhythm === 'string');
    if (src) out.rhythm = src.params.rhythm;
  }
  if (type === 'rhythmic') {
    const src = last(modules, (m) => m.type === 'rhythmic' && m.params.voices);
    if (src) {
      out.voices = { ...src.params.voices };
      out.rotation = { ...src.params.rotation };
    }
  }
  return out;
}
