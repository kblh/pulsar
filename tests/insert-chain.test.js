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
