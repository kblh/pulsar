import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuses, MAX_BUSES } from '../js/buses.js';
import { stubCtx } from './helpers/stub-ctx.js';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = stubCtx();
  const masterIn = ctx.createGain();
  const buses = createBuses(ctx, masterIn);
  return { ctx, masterIn, buses };
}

test('add auto-names A then B and reuses a freed letter', (t) => {
  const { buses } = setup(t);
  const a = buses.add();
  const b = buses.add();
  assert.equal(a.id, 'b1');
  assert.equal(a.name, 'bus A');
  assert.equal(b.name, 'bus B');
  buses.remove(a.id);
  assert.equal(buses.add().name, 'bus A');
  assert.equal(buses.add('drums').name, 'drums');
});

test('the 9th add throws', (t) => {
  const { buses } = setup(t);
  for (let i = 0; i < MAX_BUSES; i++) buses.add();
  assert.throws(() => buses.add(), /too many buses/);
  assert.equal(buses.list.length, 8);
});

test('graph ends mute -> masterIn and starts at the bus input', (t) => {
  const { masterIn, buses } = setup(t);
  const bus = buses.add();
  assert.equal(bus.volume, 1);
  assert.equal(bus.pan, 0);
  assert.equal(bus.muted, false);
  assert.equal(bus.input.kind, 'gain');
  assert.equal(buses.get('b1'), bus);
  // input -> (empty chain) -> volume -> pan -> mute -> masterIn
  const volume = bus.input.connections[0];
  const pan = volume.connections[0];
  const m = pan.connections[0];
  assert.equal(pan.kind, 'pan');
  assert.ok(m.connections.includes(masterIn));
});

test('setVolume, setPan, setMute clamp and ramp', (t) => {
  const { buses } = setup(t);
  const bus = buses.add();
  const volume = bus.input.connections[0];
  const pan = volume.connections[0];
  const mute = pan.connections[0];
  buses.setVolume(bus, 5);
  buses.setPan(bus, -9);
  buses.setMute(bus, true);
  assert.equal(bus.volume, 1);
  assert.equal(bus.pan, -1);
  assert.equal(bus.muted, true);
  assert.equal(volume.gain.calls.at(-1)[0], 'target');
  assert.equal(volume.gain.calls.at(-1)[1], 1);
  assert.equal(pan.pan.calls.at(-1)[1], -1);
  assert.equal(mute.gain.calls.at(-1)[1], 0);
  buses.setVolume(bus, 0.5);
  assert.equal(bus.volume, 0.5);
  buses.setMute(bus, false);
  assert.equal(mute.gain.calls.at(-1)[1], 1);
});

test('rename changes the name', (t) => {
  const { buses } = setup(t);
  const bus = buses.add();
  buses.rename(bus, 'fx bus');
  assert.equal(bus.name, 'fx bus');
});

test('remove drops it from the list and disconnects after the timer', (t) => {
  const { masterIn, buses } = setup(t);
  const bus = buses.add();
  const volume = bus.input.connections[0];
  const pan = volume.connections[0];
  const mute = pan.connections[0];
  buses.remove(bus.id);
  assert.equal(buses.list.length, 0);
  assert.equal(buses.get(bus.id), undefined);
  assert.equal(mute.gain.calls.at(-1)[1], 0);
  assert.ok(mute.connections.includes(masterIn));
  t.mock.timers.tick(150);
  assert.equal(mute.connections.includes(masterIn), false);
  assert.ok(volume.disconnected > 0);
});

test('level() is 0 with a ctx without analyser', (t) => {
  const { buses } = setup(t);
  assert.equal(buses.level(buses.add()), 0);
});
