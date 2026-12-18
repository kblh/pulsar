import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouting, BUS_SLOTS } from '../js/sends.js';
import { createBuses } from '../js/buses.js';
import { connectMix } from '../js/mix.js';
import { stubCtx } from './helpers/stub-ctx.js';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = stubCtx();
  const master = ctx.createGain();
  const routing = createRouting(ctx, master);
  let nextId = 1;
  const addModule = () => {
    const m = { id: nextId++ };
    const mix = connectMix(ctx, { connect: (x) => x }, master);
    const direct = ctx.nodes.filter((n) => n.kind === 'gain').at(-1); // the direct output gain (created after the mute node)
    const pan = ctx.nodes.filter((n) => n.kind === 'gain').at(-2); // the mute node the sends hang off
    routing.attach(m, mix);
    return { m, pan, direct, sendGains: () => pan.connections.filter((n) => n !== direct) };
  };
  return { ctx, master, routing, addModule };
}
const targets = (g) => g.gain.calls.filter((c) => c[0] === 'target');

test('attach gives five empty slots with level 0.3', (t) => {
  const { addModule } = setup(t);
  const { m } = addModule();
  assert.deepEqual(m.sends, Array.from({ length: 5 }, (_, i) => i).map(() => ({ fx: null, level: 0.3 })));
});

test('addEffect connects the output to master and numbers effects', (t) => {
  const { routing, master } = setup(t);
  const fx = routing.addEffect('delay');
  assert.equal(fx.id, 'fx1');
  assert.equal(fx.type, 'delay');
  assert.ok(fx.output.connections.includes(master));
  assert.deepEqual(routing.effects, [fx]);
  assert.throws(() => routing.addEffect('flanger'));
});

test('setSend selects an effect and ramps the level', (t) => {
  const { routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const fx = routing.addEffect('delay');
  routing.setSend(m, 0, { fx: fx.id });
  const [g] = sendGains();
  assert.ok(g.connections.includes(fx.input));
  assert.equal(m.sends[0].fx, fx.id);
  assert.deepEqual(targets(g).at(-1).slice(0, 2), ['target', 0.3]);
  routing.setSend(m, 0, { level: 2 });
  assert.equal(m.sends[0].level, 1);
  assert.deepEqual(targets(g).at(-1).slice(0, 2), ['target', 1]);
  assert.equal(g.gain.calls.filter((c) => c[0] === 'value').length, 1);
});

test('setSend level-only change keeps the target and creates nothing', (t) => {
  const { ctx, routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const fx = routing.addEffect('reverb');
  routing.setSend(m, 1, { fx: fx.id });
  const count = ctx.nodes.length;
  routing.setSend(m, 1, { level: 0.6 });
  assert.equal(ctx.nodes.length, count);
  assert.equal(sendGains().length, 1);
  assert.deepEqual(targets(sendGains()[0]).at(-1).slice(0, 2), ['target', 0.6]);
});

test('retargeting fades the old send to 0, disconnects it later and starts a new one from 0', (t) => {
  const { routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const a = routing.addEffect('delay');
  const b = routing.addEffect('reverb');
  routing.setSend(m, 0, { fx: a.id });
  const [old] = sendGains();
  routing.setSend(m, 0, { fx: b.id });
  assert.deepEqual(targets(old).at(-1).slice(0, 2), ['target', 0]);
  assert.equal(old.disconnected, 0);
  const fresh = sendGains().at(-1);
  assert.notEqual(fresh, old);
  assert.ok(fresh.connections.includes(b.input));
  assert.deepEqual(fresh.gain.calls[0], ['value', 0]);
  t.mock.timers.tick(300);
  assert.ok(old.disconnected >= 1);
  assert.equal(fresh.disconnected, 0);
});

test('two slots of one module can target the same effect', (t) => {
  const { routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const fx = routing.addEffect('delay');
  routing.setSend(m, 0, { fx: fx.id });
  routing.setSend(m, 2, { fx: fx.id, level: 0.8 });
  const gains = sendGains();
  assert.equal(gains.length, 2);
  for (const g of gains) assert.ok(g.connections.includes(fx.input));
});

test('slot index outside 0..4 and unknown fx id are ignored', (t) => {
  const { ctx, routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const fx = routing.addEffect('delay');
  const count = ctx.nodes.length;
  for (const slot of [5, -1, 1.5, NaN, undefined]) routing.setSend(m, slot, { fx: fx.id });
  routing.setSend(m, 0, { fx: 'fx99' });
  assert.equal(ctx.nodes.length, count);
  assert.equal(sendGains().length, 0);
  assert.equal(m.sends[0].fx, null);
});

test('removeEffect resets slots in every module and lets the tail ring out', (t) => {
  const { routing, addModule } = setup(t);
  const one = addModule();
  const two = addModule();
  const fx = routing.addEffect('delay');
  routing.setSend(one.m, 0, { fx: fx.id });
  routing.setSend(two.m, 2, { fx: fx.id });
  const gains = [one.sendGains()[0], two.sendGains()[0]];
  let disposed = 0;
  let disconnected = 0;
  const realDispose = fx.dispose;
  const realDisconnect = fx.disconnect;
  fx.dispose = () => { disposed++; realDispose(); };
  fx.disconnect = () => { disconnected++; realDisconnect(); };
  routing.removeEffect(fx.id);
  assert.deepEqual(routing.effects, []);
  assert.equal(one.m.sends[0].fx, null);
  assert.equal(two.m.sends[2].fx, null);
  for (const g of gains) assert.deepEqual(targets(g).at(-1).slice(0, 2), ['target', 0]);
  assert.equal(disposed, 1);
  t.mock.timers.tick(fx.tailMs());
  assert.equal(disconnected, 0);
  t.mock.timers.tick(101);
  assert.equal(disconnected, 1);
  routing.removeEffect(fx.id);
  t.mock.timers.tick(100000);
  assert.equal(disposed, 1);
});

test('effect ids are never reused', (t) => {
  const { routing } = setup(t);
  const first = routing.addEffect('delay');
  routing.removeEffect(first.id);
  assert.equal(routing.addEffect('delay').id, 'fx2');
});

test('detach disconnects the module sends and forgets the module', (t) => {
  const { ctx, routing, addModule } = setup(t);
  const { m, sendGains } = addModule();
  const fx = routing.addEffect('reverb');
  routing.setSend(m, 0, { fx: fx.id });
  const [g] = sendGains();
  routing.detach(m);
  assert.ok(g.disconnected >= 1);
  const count = ctx.nodes.length;
  routing.setSend(m, 1, { fx: fx.id });
  routing.removeEffect(fx.id);
  assert.equal(ctx.nodes.length, count);
});

test('addEffect passes params to the effect and names it after its type', (t) => {
  const { routing } = setup(t);
  const fx = routing.addEffect('delay', { time: 900 });
  assert.equal(fx.params.time, 900);
  assert.equal(fx.name, 'delay');
  assert.equal(routing.addEffect('delay', { feedback: 7 }).params.feedback, 0.9);
});

test('setFxEnabled passes the bypass to the effect, and a bypassed effect still disconnects after removal', (t) => {
  const { routing } = setup(t);
  const fx = routing.addEffect('delay');
  routing.setFxEnabled(fx, false);
  assert.equal(fx.enabled, false);
  let disconnected = 0;
  const realDisconnect = fx.disconnect;
  fx.disconnect = () => { disconnected++; realDisconnect(); };
  routing.removeEffect(fx.id);
  t.mock.timers.tick(fx.tailMs() + 101);
  assert.equal(disconnected, 1);
});

test('addEffect creates an equalizer wired to the master', (t) => {
  const { routing, master } = setup(t);
  const fx = routing.addEffect('eq');
  assert.equal(fx.type, 'eq');
  assert.equal(fx.name, 'eq');
  assert.ok(fx.output.connections.includes(master));
});

test('addEffect for a bitcrusher without the worklet throws and leaves no effect behind', (t) => {
  const { routing } = setup(t);
  assert.throws(() => routing.addEffect('bitcrusher'), /worklet/i);
  assert.deepEqual(routing.effects, []);
  assert.equal(routing.addEffect('delay').id, 'fx1'); // the failed attempt did not use an id
});

// --- bus sends and send reorder ---

function busSetup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = stubCtx();
  const master = ctx.createGain();
  const buses = createBuses(ctx, master);
  const routing = createRouting(ctx, master, buses);
  const addModule = () => {
    const m = { id: Math.random() };
    const mix = connectMix(ctx, { connect: (x) => x }, master);
    const direct = ctx.nodes.filter((n) => n.kind === 'gain').at(-1);
    const mute = ctx.nodes.filter((n) => n.kind === 'gain').at(-2);
    routing.attach(m, mix);
    return { m, mute, direct, mix, taps: () => mute.connections.filter((n) => n !== direct) };
  };
  return { ctx, master, buses, routing, addModule };
}

test('BUS_SLOTS is 3 and attach gives three empty bus sends at level 0', (t) => {
  const { addModule } = busSetup(t);
  const { m } = addModule();
  assert.equal(BUS_SLOTS, 3);
  assert.deepEqual(m.busSends, [{ bus: null, level: 0 }, { bus: null, level: 0 }, { bus: null, level: 0 }]);
});

test('setBusSend taps the mix into the bus input at level 0 and ramps the level', (t) => {
  const { routing, buses, addModule } = busSetup(t);
  const { m, taps } = addModule();
  const bus = buses.add();
  routing.setBusSend(m, 1, { bus: bus.id });
  const [g] = taps();
  assert.ok(g.connections.includes(bus.input));
  assert.equal(m.busSends[1].bus, bus.id);
  assert.deepEqual(targets(g).at(-1).slice(0, 2), ['target', 0]);
  routing.setBusSend(m, 1, { level: 0.7 });
  assert.equal(m.busSends[1].level, 0.7);
  assert.deepEqual(targets(g).at(-1).slice(0, 2), ['target', 0.7]);
  assert.equal(taps().length, 1);
});

test('setBusSend ignores bad slots and unknown buses', (t) => {
  const { ctx, routing, buses, addModule } = busSetup(t);
  const { m, taps } = addModule();
  const bus = buses.add();
  const count = ctx.nodes.length;
  for (const slot of [3, -1, 0.5, NaN, undefined]) routing.setBusSend(m, slot, { bus: bus.id });
  routing.setBusSend(m, 0, { bus: 'b99' });
  assert.equal(ctx.nodes.length, count);
  assert.equal(taps().length, 0);
  assert.equal(m.busSends[0].bus, null);
});

test('changing or clearing the bus retires the old bus send', (t) => {
  const { routing, buses, addModule } = busSetup(t);
  const { m, taps } = addModule();
  const a = buses.add();
  const b = buses.add();
  routing.setBusSend(m, 0, { bus: a.id, level: 0.5 });
  const [old] = taps();
  routing.setBusSend(m, 0, { bus: b.id });
  assert.deepEqual(targets(old).at(-1).slice(0, 2), ['target', 0]);
  assert.equal(old.disconnected, 0);
  const fresh = taps().at(-1);
  assert.ok(fresh.connections.includes(b.input));
  assert.deepEqual(targets(fresh).at(-1).slice(0, 2), ['target', 0.5]);
  routing.setBusSend(m, 0, { bus: null });
  assert.deepEqual(targets(fresh).at(-1).slice(0, 2), ['target', 0]);
  t.mock.timers.tick(300);
  assert.ok(old.disconnected >= 1);
  assert.ok(fresh.disconnected >= 1);
  assert.equal(m.busSends[0].bus, null);
});

test('clearBus resets every module bus send pointing at the bus', (t) => {
  const { routing, buses, addModule } = busSetup(t);
  const one = addModule();
  const two = addModule();
  const a = buses.add();
  const b = buses.add();
  routing.setBusSend(one.m, 0, { bus: a.id, level: 1 });
  routing.setBusSend(two.m, 2, { bus: a.id, level: 1 });
  routing.setBusSend(two.m, 1, { bus: b.id, level: 1 });
  routing.clearBus(a.id);
  assert.equal(one.m.busSends[0].bus, null);
  assert.equal(two.m.busSends[2].bus, null);
  assert.equal(two.m.busSends[1].bus, b.id);
});

test('detach also disconnects the bus sends', (t) => {
  const { routing, buses, addModule } = busSetup(t);
  const { m, taps } = addModule();
  const bus = buses.add();
  routing.setBusSend(m, 0, { bus: bus.id });
  const [g] = taps();
  routing.detach(m);
  assert.ok(g.disconnected >= 1);
});

test('moveSend swaps slot data and the active sends follow without a new node', (t) => {
  const { ctx, routing, addModule } = busSetup(t);
  const { m, taps } = addModule();
  const d = routing.addEffect('delay');
  const r = routing.addEffect('reverb');
  routing.setSend(m, 0, { fx: d.id, level: 0.2 });
  routing.setSend(m, 2, { fx: r.id, level: 0.9 });
  const [gd, gr] = taps();
  const count = ctx.nodes.length;
  routing.moveSend(m, 0, 2);
  assert.deepEqual(m.sends[0], { fx: r.id, level: 0.9 });
  assert.deepEqual(m.sends[2], { fx: d.id, level: 0.2 });
  assert.equal(ctx.nodes.length, count);
  assert.equal(gd.disconnected + gr.disconnected, 0);
  // the active gains now belong to the new slots: a level change on slot 0 moves the reverb send
  routing.setSend(m, 0, { level: 0.4 });
  assert.deepEqual(targets(gr).at(-1).slice(0, 2), ['target', 0.4]);
  routing.setSend(m, 2, { fx: null });
  assert.deepEqual(targets(gd).at(-1).slice(0, 2), ['target', 0]);
  assert.deepEqual(targets(gr).at(-1).slice(0, 2), ['target', 0.4]);
});

test('moveSend ignores invalid indexes', (t) => {
  const { routing, addModule } = busSetup(t);
  const { m } = addModule();
  const d = routing.addEffect('delay');
  routing.setSend(m, 0, { fx: d.id });
  const before = JSON.stringify(m.sends);
  for (const [a, b] of [[0, 5], [-1, 0], [0.5, 1], [0, NaN], [undefined, 1]]) routing.moveSend(m, a, b);
  assert.equal(JSON.stringify(m.sends), before);
});

test('busOptions lists a dash and one option per bus; busSig changes with ids and names', async () => {
  const { busOptions, busSig } = await import('../js/sends.js');
  const buses = [{ id: 'b1', name: 'drums' }, { id: 'b2', name: 'verb' }];
  assert.deepEqual(busOptions(buses), [{ value: '', text: '—' }, { value: 'b1', text: 'drums' }, { value: 'b2', text: 'verb' }]);
  assert.deepEqual(busOptions([]), [{ value: '', text: '—' }]);
  const a = busSig(buses);
  assert.notEqual(a, busSig([buses[0], { id: 'b2', name: 'room' }]));
  assert.notEqual(a, busSig([buses[0]]));
  assert.equal(a, busSig(buses.map((b) => ({ ...b }))));
});

test('setOutput routes the direct output to a bus and back; an unknown bus means the master', (t) => {
  const { routing, buses, master, addModule } = busSetup(t);
  const { m, mute, direct } = addModule();
  assert.equal(m.output, null);
  const bus = buses.add();
  routing.setOutput(m, bus.id);
  assert.equal(m.output, bus.id);
  const toBus = mute.connections.find((n) => n !== direct && n.connections.includes(bus.input));
  assert.ok(toBus, 'a new direct gain feeds the bus input');
  routing.setOutput(m, 'nope');
  assert.equal(m.output, null);
  assert.ok(mute.connections.some((n) => n.connections.includes(master) && n !== direct));
});

test('removing a bus sends its modules back to the master', (t) => {
  const { routing, buses, addModule } = busSetup(t);
  const { m } = addModule();
  const bus = buses.add();
  routing.setOutput(m, bus.id);
  routing.clearBus(bus.id);
  assert.equal(m.output, null);
});
