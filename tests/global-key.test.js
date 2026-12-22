import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanKey, createKey, effectiveConfig, effectiveRootNote, DEFAULT_KEY } from '../js/global-key.js';
import { createMelodicModule, createDroneModule, createSynthModule } from '../js/module.js';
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

test('while the key is on it overrides the pool, the module keeps its own root and scale', () => {
  const k = { ...key };
  const own = createMelodicModule({ pitchConfig: { mode: 'scale', root: 'C', scale: 'pentatonicMinor' } });
  const before = [...own.pool];
  own.key = k;
  own.refreshKey();
  assert.notDeepEqual(own.pool, before);
  assert.equal(own.params.pitchConfig.root, 'C');
  assert.equal(own.params.pitchConfig.scale, 'pentatonicMinor');
  k.on = false;
  own.refreshKey();
  assert.deepEqual(own.pool, before);
});

test('a synth plays its pads in the key, a drone moves its base tone, both keep their own params', () => {
  const k = { ...key };
  const synth = createSynthModule();
  const c = synth.padNote(0);
  synth.key = k;
  assert.equal(synth.padNote(0) % 12, 2); // D
  assert.notEqual(synth.padNote(0), c);
  assert.equal(synth.params.pitchConfig.root, 'C');
  const drone = createDroneModule();
  drone.key = k;
  drone.refreshKey();
  assert.deepEqual(drone.state.sounding()[0], 38); // D2
  assert.equal(drone.params.rootNote, 'C2');
  k.on = false;
  drone.refreshKey();
  assert.equal(drone.state.sounding()[0], 36);
});

test('effectiveConfig leaves a notes-mode config and an off key alone', () => {
  const notes = { mode: 'notes', root: 'C', notes: 'C4 E4', octaves: 1 };
  assert.equal(effectiveConfig(notes, key), notes);
  const sc = { mode: 'scale', root: 'C', scale: 'major' };
  assert.equal(effectiveConfig(sc, { ...key, on: false }), sc);
  assert.deepEqual(effectiveConfig(sc, key), { mode: 'scale', root: 'D', scale: 'hijaz' });
  assert.equal(effectiveRootNote('C3', key), 'D3');
  assert.equal(effectiveRootNote('C3', { ...key, on: false }), 'C3');
});

test('a scene remembers the key only while it is on', () => {
  const base = { modules: [createMelodicModule()], effects: [] };
  assert.equal(serializeScene({ ...base, key: { ...key, on: false } }).key, undefined);
  const data = serializeScene({ ...base, key });
  assert.deepEqual(data.key, key);
  assert.deepEqual(validateScene(JSON.parse(JSON.stringify(data))).scene.key, key);
});
