import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanKey, createKey, applyKey, DEFAULT_KEY } from '../js/global-key.js';
import { createMelodicModule, createDroneModule, createSynthModule, createRhythmicModule } from '../js/module.js';
import { serializeScene, validateScene } from '../js/scene.js';

const key = { on: true, root: 'D', scale: 'hijaz' };

test('cleanKey keeps only known roots and scales and a real true', () => {
  assert.deepEqual(cleanKey(null), { ...DEFAULT_KEY });
  assert.deepEqual(cleanKey({ on: 'yes', root: 'H', scale: 'nope' }), { ...DEFAULT_KEY });
  assert.deepEqual(cleanKey(key), key);
});

test('createKey changes its state in place', () => {
  const k = createKey();
  const s = k.state;
  k.set({ on: true, root: 'F' });
  assert.equal(s.on, true);
  assert.equal(s.root, 'F');
});

test('applyKey puts melodic, synth and drone modules into the key, only while it is on', () => {
  const mods = [createMelodicModule(), createSynthModule(), createDroneModule()];
  for (const m of mods) applyKey(m, { ...key, on: false });
  assert.equal(mods[0].params.pitchConfig.root, 'C');
  for (const m of mods) applyKey(m, key);
  for (const m of mods) {
    assert.equal(m.params.pitchConfig.root, 'D');
    assert.equal(m.params.pitchConfig.scale, 'hijaz');
  }
  assert.equal(mods[2].params.rootNote, 'D2');
});

test('a module in notes mode keeps its notes, a rhythmic module is left alone', () => {
  const m = createSynthModule({ pitchConfig: { mode: 'notes', root: 'C', notes: 'C4 E4', octaves: 1 } });
  applyKey(m, key);
  assert.equal(m.params.pitchConfig.mode, 'notes');
  assert.equal(m.params.pitchConfig.scale, undefined);
  assert.doesNotThrow(() => applyKey(createRhythmicModule(), key));
});

test('a scene remembers the key only while it is on', () => {
  const base = { modules: [createMelodicModule()], effects: [] };
  assert.equal(serializeScene({ ...base, key: { ...key, on: false } }).key, undefined);
  const data = serializeScene({ ...base, key });
  assert.deepEqual(data.key, key);
  assert.deepEqual(validateScene(JSON.parse(JSON.stringify(data))).scene.key, key);
});
