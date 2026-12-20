import test from 'node:test';
import assert from 'node:assert/strict';
import { inheritedParams } from '../js/inherit.js';
import { createMelodicModule, createRhythmicModule, createDroneModule, createSynthModule } from '../js/module.js';

const pc = { mode: 'scale', root: 'D', scale: 'hijaz' };

test('nothing is inherited when there are no modules', () => {
  assert.deepEqual(inheritedParams('melodic', []), {});
});

test('a new module takes the key and scale of the latest module and the rhythm of the latest melodic one', () => {
  const a = createMelodicModule({ pitchConfig: pc, rhythm: 'x..x..x.x..x..x.' });
  const mods = [createSynthModule({ pitchConfig: { ...pc, root: 'F', scale: 'tezeta' } }), a];
  const o = inheritedParams('melodic', mods);
  assert.equal(o.pitchConfig.root, 'D');
  assert.equal(o.pitchConfig.scale, 'hijaz');
  assert.equal(o.rhythm, 'x..x..x.x..x..x.');
  const m = createMelodicModule(o);
  assert.equal(m.params.pitchConfig.scale, 'hijaz');
  assert.equal(m.params.rhythm, 'x..x..x.x..x..x.');
});

test('synth and drone keep their own octaves, the drone root follows the key', () => {
  const mods = [createMelodicModule({ pitchConfig: pc })];
  assert.equal(createSynthModule(inheritedParams('synth', mods)).params.pitchConfig.octaves, 1);
  const d = createDroneModule(inheritedParams('drone', mods));
  assert.equal(d.params.rootNote, 'D2');
  assert.equal(d.params.pitchConfig.scale, 'hijaz');
});

test('a rhythmic module takes the voices of the latest rhythmic one', () => {
  const r = createRhythmicModule({ voices: { kick: 'x.......', snare: '....x...', hat: 'xxxxxxxx' } });
  const o = inheritedParams('rhythmic', [r, createMelodicModule()]);
  assert.equal(createRhythmicModule(o).params.voices.kick, 'x.......');
  assert.deepEqual(inheritedParams('rhythmic', [createMelodicModule()]), {});
});
