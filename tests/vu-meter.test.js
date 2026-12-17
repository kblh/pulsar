import test from 'node:test';
import assert from 'node:assert/strict';
import { levelToPosition, ballistics } from '../js/vu-meter.js';

test('silence rests the needle, overload pins it, full scale sits at the red zone', () => {
  assert.equal(levelToPosition(0), 0);
  assert.equal(levelToPosition(NaN), 0);
  assert.equal(levelToPosition(2), 1); // +6 dB is past the end of the dial
  const full = levelToPosition(1); // full scale is 0 dB, where the red zone starts
  assert.ok(full > 0.9 && full < 1);
  assert.ok(levelToPosition(0.1) < levelToPosition(0.3));
});

test('the needle rises faster than it falls and never overshoots', () => {
  const up = ballistics(0, 1, 0.1);
  const down = 1 - ballistics(1, 0, 0.1);
  assert.ok(up > down);
  assert.ok(up < 1 && ballistics(0.5, 0.5, 1) === 0.5);
});
