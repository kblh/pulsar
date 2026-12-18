import test from 'node:test';
import assert from 'node:assert/strict';
import { stripState, faderFraction, stripsSig, moveTarget, addInsert } from '../js/mixer-ui.js';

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

function fakeChain() {
  const chain = { items: [], disposed: false, added: [], add(type) { this.added.push(type); this.items.push({ type }); } };
  return chain;
}

test('an insert is added once the audio is up', async () => {
  const chain = fakeChain();
  const said = [];
  const ok = await addInsert({ engine: { resume: async () => {}, ready: Promise.resolve() }, chain, type: 'eq', say: (m) => said.push(m) });
  assert.equal(ok, true);
  assert.deepEqual(chain.added, ['eq']);
  assert.deepEqual(said, []);
});

test('a bus deleted while the audio was starting gets no insert, and nothing is said', async () => {
  const chain = fakeChain();
  const said = [];
  let go;
  const engine = { resume: () => new Promise((r) => { go = r; }), ready: Promise.resolve() };
  const pending = addInsert({ engine, chain, type: 'eq', say: (m) => said.push(m) });
  chain.disposed = true; // the bus was removed meanwhile
  go();
  assert.equal(await pending, false);
  assert.deepEqual(chain.added, []);
  assert.deepEqual(said, []);
});

test('a failed resume is reported, not thrown', async () => {
  const chain = fakeChain();
  const said = [];
  const engine = { resume: () => Promise.reject(new Error('no audio')), ready: Promise.resolve() };
  assert.equal(await addInsert({ engine, chain, type: 'eq', say: (m) => said.push(m) }), false);
  assert.deepEqual(chain.added, []);
  assert.equal(said.length, 1);
});

test('a full chain says so and an add that throws is reported', async () => {
  const engine = { resume: async () => {}, ready: Promise.resolve() };
  const full = fakeChain();
  full.items.length = 6;
  const said = [];
  assert.equal(await addInsert({ engine, chain: full, type: 'eq', say: (m) => said.push(m) }), false);
  const broken = { ...fakeChain(), add() { throw new Error('x'); } };
  assert.equal(await addInsert({ engine, chain: broken, type: 'eq', say: (m) => said.push(m) }), false);
  assert.equal(said.length, 2);
});
