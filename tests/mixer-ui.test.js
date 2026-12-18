import test from 'node:test';
import assert from 'node:assert/strict';
import { stripState, faderFraction, stripsSig, moveTarget } from '../js/mixer-ui.js';

test('a muted strip is muted, never dimmed, solo or not', () => {
  assert.deepEqual(stripState({ muted: true, solo: false }, false), { muted: true, dimmed: false });
  assert.deepEqual(stripState({ muted: true, solo: false }, true), { muted: true, dimmed: false });
  assert.deepEqual(stripState({ muted: true, solo: true }, true), { muted: true, dimmed: false });
});

test('a strip silenced by another solo is dimmed; a soloed one or one without any solo is not', () => {
  assert.deepEqual(stripState({ muted: false, solo: false }, true), { muted: false, dimmed: true });
  assert.deepEqual(stripState({ muted: false, solo: true }, true), { muted: false, dimmed: false });
  assert.deepEqual(stripState({ muted: false, solo: false }, false), { muted: false, dimmed: false });
});

test('a bus (no solo field) is never dimmed by a module solo', () => {
  assert.deepEqual(stripState({ muted: false }, true, { soloSafe: true }), { muted: false, dimmed: false });
  assert.deepEqual(stripState({ muted: true }, true, { soloSafe: true }), { muted: true, dimmed: false });
});

test('the fader: top is full, bottom is silence, outside clamps', () => {
  const rect = { top: 100, height: 200 };
  assert.equal(faderFraction(100, rect), 1);
  assert.equal(faderFraction(300, rect), 0);
  assert.equal(faderFraction(200, rect), 0.5);
  assert.equal(faderFraction(50, rect), 1);
  assert.equal(faderFraction(400, rect), 0);
  assert.equal(faderFraction(150, { top: 0, height: 0 }), 0);
});

test('the strip signature changes when modules or buses come, go or move, not when a value changes', () => {
  const a = stripsSig([{ id: 'm1' }, { id: 'm2' }], [{ id: 'b1' }]);
  assert.equal(a, stripsSig([{ id: 'm1', volume: 0.2 }, { id: 'm2' }], [{ id: 'b1', muted: true }]));
  assert.notEqual(a, stripsSig([{ id: 'm1' }], [{ id: 'b1' }]));
  assert.notEqual(a, stripsSig([{ id: 'm1' }, { id: 'm2' }], []));
  assert.notEqual(a, stripsSig([{ id: 'm2' }, { id: 'm1' }], [{ id: 'b1' }]));
  assert.notEqual(stripsSig([{ id: 'b1' }], []), stripsSig([], [{ id: 'b1' }]));
});

test('an insert moves one place up or down, never past either end', () => {
  assert.equal(moveTarget(1, -1, 3), 0);
  assert.equal(moveTarget(1, 1, 3), 2);
  assert.equal(moveTarget(0, -1, 3), null);
  assert.equal(moveTarget(2, 1, 3), null);
});
