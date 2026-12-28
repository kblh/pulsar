import test from 'node:test';
import assert from 'node:assert/strict';
import { stepRings, barWave } from '../js/card-viz.js';

test('stepRings adds a ring on a hit and drops the ones that have faded', () => {
  assert.deepEqual(stepRings([], 1, true), [1]);
  assert.deepEqual(stepRings([1], 1.5, false), [1]);
  assert.deepEqual(stepRings([1], 2.5, false), [], 'older than its life');
  assert.deepEqual(stepRings([1], 2.5, true), [2.5]);
});

test('stepRings keeps a few rings at most and leaves its input alone', () => {
  const full = [1, 1.01, 1.02, 1.03, 1.04, 1.05];
  assert.equal(stepRings(full, 1.1, true).length, 6);
  const rings = [1];
  stepRings(rings, 1.1, true);
  assert.deepEqual(rings, [1]);
});

test('barWave stays within 0..1 and differs from bar to bar', () => {
  for (let i = 0; i < 20; i++) for (let t = 0; t < 30; t += 0.7) {
    const v = barWave(i, t);
    assert.ok(v >= 0 && v <= 1, `${i} ${t} ${v}`);
  }
  assert.notEqual(barWave(1, 2), barWave(2, 2));
});
