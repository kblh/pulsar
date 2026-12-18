import test from 'node:test';
import assert from 'node:assert/strict';
import { createInsertChain, MAX_INSERTS } from '../js/insert-chain.js';
import { stubCtx } from './helpers/stub-ctx.js';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = stubCtx();
  const input = ctx.createGain();
  const output = ctx.createGain();
  const chain = createInsertChain(ctx, input, output);
  return { ctx, input, output, chain, settle: () => t.mock.timers.tick(100) };
}
const stageOf = (input, i = 0) => input.connections[i];

test('an empty chain is a plain connection with no extra node', (t) => {
  const { input, output } = setup(t);
  assert.deepEqual(input.connections, [output]);
});

test('an insert is a stage: dry in -> out plus in -> fx -> out', (t) => {
  const { input, output, chain } = setup(t);
  const it = chain.add('eq');
  assert.equal(it.id, 'i1');
  assert.equal(it.type, 'eq');
  assert.equal(it.enabled, true);
  assert.equal(input.connections.includes(output), false);
  assert.equal(input.connections.length, 1);
  const inG = stageOf(input);
  assert.ok(inG.connections.includes(it.fx.input));
  const outG = inG.connections.find((n) => n !== it.fx.input);
  assert.ok(outG, 'dry path in -> out');
  assert.ok(it.fx.output.connections.includes(outG));
  assert.deepEqual(outG.connections, [output]);
});

test('two inserts are linked out1 -> in2', (t) => {
  const { input, output, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('chorus');
  settle();
  const in1 = stageOf(input);
  const out1 = in1.connections.find((n) => n !== a.fx.input);
  const in2 = out1.connections[0];
  assert.ok(in2.connections.includes(b.fx.input));
  const out2 = in2.connections.find((n) => n !== b.fx.input);
  assert.deepEqual(out2.connections, [output]);
  assert.deepEqual(out1.connections, [in2]);
});

test('move swaps the order and relinks after the ramp-down', (t) => {
  const { input, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('chorus');
  settle();
  chain.move(0, 1);
  assert.deepEqual(chain.items.map((i) => i.id), [b.id, a.id]);
  settle();
  assert.ok(stageOf(input).connections.includes(b.fx.input));
});

test('removing the last insert restores the direct connection', (t) => {
  const { input, output, chain, settle } = setup(t);
  const a = chain.add('eq');
  chain.remove(a.id);
  settle();
  assert.deepEqual(input.connections, [output]);
  assert.equal(chain.items.length, 0);
});

test('setEnabled bypasses the effect and is saved; params are written through', (t) => {
  const { chain } = setup(t);
  const a = chain.add('delay');
  chain.setEnabled(a.id, false);
  assert.equal(a.enabled, false);
  assert.equal(chain.toData()[0].enabled, false);
  chain.setParam(a.id, 'time', 500);
  assert.equal(a.fx.params.time, 500);
});

test('the 7th insert throws, and so does an unknown type', (t) => {
  const { chain } = setup(t);
  assert.throws(() => chain.add('nope'));
  for (let i = 0; i < MAX_INSERTS; i++) chain.add('eq');
  assert.throws(() => chain.add('eq'));
});

test('toData is a deep copy', (t) => {
  const { chain } = setup(t);
  chain.add('eq', { low: 3 });
  const d = chain.toData();
  assert.equal(d[0].type, 'eq');
  assert.equal(d[0].params.low, 3);
  d[0].params.low = -5;
  assert.equal(chain.toData()[0].params.low, 3);
});

// The stage of an item: the gain whose connections include the item's own output.
const outOf = (ctx, item) => ctx.nodes.find((n) => n.kind === 'gain' && item.fx.output.connections.includes(n));
// Timers set from inside a mocked tick only run on the next tick, so the tail timers need a second one.
const drain = (t) => { t.mock.timers.tick(100); t.mock.timers.tick(30000); };
const totalConnections = (ctx) => ctx.nodes.reduce((n, x) => n + x.connections.length, 0);

test('removing the last insert keeps the dry path unbroken and lets the tail fade before the stage is dropped', (t) => {
  const { ctx, input, output, chain } = setup(t);
  const a = chain.add('reverb'); // 2.5 s tail
  const outG = outOf(ctx, a);
  assert.deepEqual(outG.connections, [output]);
  chain.remove(a.id);
  assert.deepEqual(input.connections, [output], 'dry goes straight through at once');
  assert.deepEqual(outG.connections, [output], 'the wet tail still reaches the output');
  t.mock.timers.tick(a.fx.tailMs() - 10);
  assert.deepEqual(outG.connections, [output], 'still fading');
  t.mock.timers.tick(200);
  assert.deepEqual(outG.connections, [], 'dropped after the tail');
  assert.deepEqual(input.connections, [output]);
});

test('removing a middle insert relinks the neighbours after the gate', (t) => {
  const { ctx, input, output, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('chorus');
  const c = chain.add('tremolo');
  settle();
  chain.remove(b.id);
  settle();
  assert.deepEqual(chain.items.map((i) => i.id), [a.id, c.id]);
  const outA = outOf(ctx, a);
  const outC = outOf(ctx, c);
  assert.equal(outA.connections.length, 1);
  assert.ok(outA.connections[0].connections.includes(c.fx.input), 'a -> c');
  assert.deepEqual(outC.connections, [output]);
  assert.ok(stageOf(input).connections.includes(a.fx.input));
});

test('rapid moves inside the relink window rebuild once, from the latest order', (t) => {
  const { ctx, input, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('chorus');
  const c = chain.add('tremolo');
  settle();
  const before = input.disconnected;
  chain.move(0, 2); // b c a
  t.mock.timers.tick(10);
  chain.move(0, 1); // c b a
  settle();
  assert.equal(input.disconnected - before, 1, 'one rewire');
  assert.deepEqual(chain.items.map((i) => i.id), [c.id, b.id, a.id]);
  assert.ok(stageOf(input).connections.includes(c.fx.input));
  assert.ok(outOf(ctx, c).connections[0].connections.includes(b.fx.input));
  assert.ok(outOf(ctx, b).connections[0].connections.includes(a.fx.input));
});

test('dispose goes straight to input -> output and drops the stages only after the tails', (t) => {
  const { ctx, input, output, chain } = setup(t);
  const a = chain.add('reverb');
  const outG = outOf(ctx, a);
  chain.dispose();
  assert.equal(chain.disposed, true);
  assert.equal(chain.items.length, 0);
  assert.deepEqual(input.connections, [output]);
  assert.deepEqual(outG.connections, [output], 'tail still audible');
  t.mock.timers.tick(a.fx.tailMs() + 200);
  assert.deepEqual(outG.connections, []);
  assert.deepEqual(a.fx.output.connections, []);
});

test('many adds, moves and removes leave no stray connection or stage', (t) => {
  const { ctx, input, output, chain, settle } = setup(t);
  const types = ['eq', 'chorus', 'tremolo', 'delay', 'distortion'];
  for (let round = 0; round < 3; round++) {
    const ids = types.map((ty) => chain.add(ty).id);
    chain.move(0, 4);
    chain.move(3, 1);
    t.mock.timers.tick(10);
    chain.remove(ids[2]);
    chain.move(1, 0);
    settle();
    chain.remove(ids[0]);
    chain.move(0, 2);
    t.mock.timers.tick(5);
    for (const it of [...chain.items]) chain.remove(it.id);
    drain(t);
  }
  assert.deepEqual(input.connections, [output]);
  assert.equal(totalConnections(ctx), 1, 'only input -> output is left');

  // With inserts left, the wiring matches a fresh chain built with the same order.
  chain.add('eq'); chain.add('chorus'); chain.add('delay');
  chain.move(2, 0);
  drain(t);
  const freshCtx = stubCtx();
  const fresh = createInsertChain(freshCtx, freshCtx.createGain(), freshCtx.createGain());
  for (const ty of chain.items.map((i) => i.type)) fresh.add(ty);
  drain(t);
  assert.equal(totalConnections(ctx), totalConnections(freshCtx));
});

test('emptying the chain while a gate is pending ramps the stages back up before the dry path moves', (t) => {
  const { ctx, input, output, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('reverb');
  settle();
  const outA = outOf(ctx, a);
  chain.remove(a.id); // gate: stage outputs ramp to 0
  assert.deepEqual(outA.gain.calls.at(-1).slice(0, 2), ['target', 0]);
  t.mock.timers.tick(10); // partly ramped
  chain.remove(b.id); // now empty
  assert.deepEqual(outA.gain.calls.at(-1).slice(0, 2), ['target', 1], 'the gate is undone, not jumped over');
  assert.equal(input.connections.includes(output), false, 'dry still runs through the stages while they come back up');
  t.mock.timers.tick(50);
  assert.deepEqual(input.connections, [output]);
  const outB = outOf(ctx, b);
  assert.deepEqual(outB.connections, [output], 'the reverb tail still fades out');
  t.mock.timers.tick(b.fx.tailMs() + 200);
  assert.equal(totalConnections(ctx), 1);
});

test('a stage added right after the chain was emptied inside a gate comes in with a ramp, not a jump', (t) => {
  const { ctx, chain, settle } = setup(t);
  const a = chain.add('eq');
  const b = chain.add('reverb');
  settle();
  chain.remove(a.id); // gate
  chain.remove(b.id); // empty while the gate is pending
  const c = chain.add('delay'); // within the window: the scene-load pattern
  settle();
  const outC = outOf(ctx, c);
  assert.deepEqual(outC.gain.calls[0], ['value', 0], 'a fresh stage starts silent');
  assert.deepEqual(outC.gain.calls.at(-1).slice(0, 2), ['target', 1], 'and ramps up');
});
