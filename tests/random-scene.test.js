import test from 'node:test';
import assert from 'node:assert/strict';
import { randomScene } from '../js/random-scene.js';
import { validateScene } from '../js/scene.js';
import { mulberry32 } from '../js/rng.js';

test('random scenes are valid and within the asked size', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { scene, problems } = validateScene(randomScene(mulberry32(seed)));
    assert.deepEqual(problems, [], `seed ${seed}`);
    const n = (t) => scene.modules.filter((m) => m.type === t).length;
    assert.ok(n('melodic') >= 2 && n('melodic') <= 3);
    assert.ok(n('rhythmic') >= 1 && n('rhythmic') <= 2);
    assert.ok(scene.effects.length >= 3 && scene.effects.length <= 5);
    assert.equal(new Set(scene.effects.map((e) => e.type)).size, scene.effects.length);
    assert.ok(scene.effects.some((e) => e.type === 'reverb'));
    assert.ok(scene.modules.every((m) => m.sends.some((s) => s.fx !== null)));
  }
});

test('no bitcrusher without the worklet; scenes differ between seeds', () => {
  for (let seed = 1; seed <= 100; seed++) {
    assert.ok(!randomScene(mulberry32(seed), { worklet: false }).effects.some((e) => e.type === 'bitcrusher'));
  }
  assert.notDeepEqual(randomScene(mulberry32(1)), randomScene(mulberry32(2)));
});
