import { validateScene } from './scene.js';

const KEY = 'pulsar.draft';
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * The scene being worked on, kept in a Storage-like object so a reload loses nothing.
 * Nothing throws: load() gives a validated scene or null, save() / clear() return whether the write worked.
 */
export function createDraftStore(storage) {
  let last = null; // the text written last, so an unchanged scene is not written again
  return {
    load() {
      if (!storage) return null;
      try {
        const data = JSON.parse(storage.getItem(KEY));
        if (!isObj(data) || data.version !== 1 || !isObj(data.scene)) return null;
        return validateScene(data.scene).scene;
      } catch {
        return null;
      }
    },
    /** `scene` is a serialized scene, or null for an empty setup (the draft is then removed). */
    save(scene) {
      if (!storage) return false;
      try {
        if (!scene) {
          last = null;
          storage.removeItem(KEY);
          return true;
        }
        const text = JSON.stringify({ version: 1, scene });
        if (text === last) return true;
        storage.setItem(KEY, text);
        last = text;
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      return this.save(null);
    },
  };
}
