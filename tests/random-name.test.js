import test from 'node:test';
import assert from 'node:assert/strict';
import { randomName } from '../js/scenes-ui.js';
import { cleanName } from '../js/scene.js';

test('randomName gives one or two lowercase English words that fit the name limit', () => {
  for (let i = 0; i < 500; i++) {
    const n = randomName();
    assert.match(n, /^[a-z]+( [a-z]+)?$/);
    assert.ok(n.length <= 24);
    assert.equal(cleanName(n), n);
  }
});

test('randomName is deterministic for a given rng and covers both shapes', () => {
  assert.equal(randomName(() => 0), 'moon');
  assert.equal(randomName(() => 0.2), 'quiet storm');
  assert.equal(randomName(() => 0.1).split(' ').length, 1);
  assert.equal(randomName(() => 0.5).split(' ').length, 2);
});
