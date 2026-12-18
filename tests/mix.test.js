import test from 'node:test';
import assert from 'node:assert/strict';
import { clampVolume, clampPan, connectMix, MODULE_GAIN } from '../js/mix.js';

function stubCtx() {
  const time = { t: 1 };
  const mk = (name) => {
    const calls = [];
    const param = { calls, setTargetAtTime: (...a) => calls.push(['target', ...a]), set value(v) { calls.push(['value', v]); } };
    const node = { name, gain: param, pan: param, connections: [], disconnected: 0,
      connect(x) { node.connections.push(x); return x; }, disconnect() { node.disconnected++; } };
    return node;
  };
  return { get currentTime() { return time.t; }, createGain: () => mk('gain'), createStereoPanner: () => mk('pan') };
}

test('clamps', () => {
  assert.equal(clampVolume(2), 1);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume(NaN), 1);
  assert.equal(clampVolume('0.5'), 0.5);
  assert.equal(clampPan(5), 1);
  assert.equal(clampPan(-5), -1);
  assert.equal(clampPan(NaN), 0);
});

test('connectMix wires out -> volume -> pan -> group mute -> mute -> direct -> destination', () => {
  const ctx = stubCtx();
  const out = { connections: [], connect(x) { out.connections.push(x); return x; } };
  const dest = { name: 'master' };
  const mix = connectMix(ctx, out, dest);
  const vol = out.connections[0];
  assert.equal(vol.name, 'gain');
  const pan = vol.connections[0];
  assert.equal(pan.name, 'pan');
  const groupMute = pan.connections[0];
  assert.equal(groupMute.name, 'gain');
  const mute = groupMute.connections[0];
  assert.equal(mute.name, 'gain');
  const direct = mute.connections[0];
  assert.equal(direct.name, 'gain');
  assert.equal(direct.connections[0], dest);
  assert.ok(mix);
});

test('setVolume and setPan clamp and ramp instead of jumping', () => {
  const ctx = stubCtx();
  const out = { connect: (x) => x };
  let vol, pan;
  const dest = {};
  const origGain = ctx.createGain, origPan = ctx.createStereoPanner;
  ctx.createGain = () => { const g = origGain(); vol ??= g; return g; };
  ctx.createStereoPanner = () => (pan = origPan());
  const mix = connectMix(ctx, out, dest);
  mix.setVolume(5);
  mix.setPan(-9);
  assert.deepEqual(vol.gain.calls.at(-1).slice(0, 2), ['target', MODULE_GAIN]);
  assert.deepEqual(pan.pan.calls.at(-1).slice(0, 2), ['target', -1]);
  for (const c of [...vol.gain.calls, ...pan.pan.calls]) assert.ok(c[0] === 'target' || c[0] === 'value');
});

test('disconnect disconnects all nodes', () => {
  const ctx = stubCtx();
  let vol, pan, mute;
  const og = ctx.createGain, op = ctx.createStereoPanner;
  ctx.createGain = () => { const g = og(); if (vol) mute ??= g; else vol = g; return g; };
  ctx.createStereoPanner = () => (pan = op());
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  mix.disconnect();
  assert.equal(vol.disconnected, 1);
  assert.equal(pan.disconnected, 1);
  assert.equal(mute.disconnected, 1);
});

import { stubCtx as richCtx } from './helpers/stub-ctx.js';
import { clampLevel } from '../js/mix.js';

test('clampLevel defaults to silence for bad input', () => {
  assert.equal(clampLevel(2), 1);
  assert.equal(clampLevel(-1), 0);
  assert.equal(clampLevel(NaN), 0);
  assert.equal(clampLevel('0.5'), 0.5);
});

test('send taps after mute, starts silent and ramps its level', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, { name: 'master' });
  const mute = ctx.nodes.filter((n) => n.kind === 'gain')[2];
  const dest = { name: 'fx' };
  const send = mix.send(dest);
  const gain = mute.connections.at(-1);
  assert.equal(gain.kind, 'gain');
  assert.ok(gain.connections.includes(dest));
  assert.deepEqual(gain.gain.calls, [['value', 0]]);
  send.setLevel(5);
  assert.deepEqual(gain.gain.calls.at(-1).slice(0, 2), ['target', 1]);
  send.setLevel(NaN);
  assert.deepEqual(gain.gain.calls.at(-1).slice(0, 2), ['target', 0]);
  assert.equal(gain.gain.calls.filter((c) => c[0] === 'value').length, 1);
  send.disconnect();
  assert.equal(gain.disconnected, 1);
});

test('mix.disconnect disconnects sends too', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  mix.send({});
  mix.send({});
  const sendGains = ctx.nodes.filter((n) => n.kind === 'gain').slice(4); // volume, group mute, mute, direct come first
  mix.disconnect();
  assert.equal(sendGains.length, 2);
  for (const g of sendGains) assert.ok(g.disconnected >= 1);
});

test('disconnecting a send twice is safe (real Web Audio throws on a second disconnect(dest))', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  const pan = ctx.nodes.filter((n) => n.kind === 'gain')[2]; // the mute node the sends hang off
  const connected = new Set();
  pan.connect = (x) => { connected.add(x); return x; };
  pan.disconnect = (x) => {
    if (x && !connected.delete(x)) throw new Error('InvalidAccessError');
  };
  const send = mix.send({});
  send.disconnect();
  assert.doesNotThrow(() => send.disconnect());
  const again = mix.send({});
  again.disconnect();
  assert.doesNotThrow(() => mix.disconnect());
});

test('setMute ramps the mute gain to 0 and 1', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  const mute = ctx.nodes.filter((n) => n.kind === 'gain')[2];
  mix.setMute(true);
  assert.deepEqual(mute.gain.calls.at(-1).slice(0, 2), ['target', 0]);
  mix.setMute(false);
  assert.deepEqual(mute.gain.calls.at(-1).slice(0, 2), ['target', 1]);
});

test('a send gain hangs off mute, not pan', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  const pan = ctx.nodes.find((n) => n.kind === 'pan');
  const mute = ctx.nodes.filter((n) => n.kind === 'gain')[2];
  const gain = (mix.send({}), mute.connections.at(-1));
  assert.ok(gain && gain !== pan);
  assert.ok(!pan.connections.includes(gain));
});

test('route moves the direct output: the new path fades in, the old one fades out and is disconnected later', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = richCtx();
  const master = { name: 'master' };
  const bus = { name: 'bus' };
  const mix = connectMix(ctx, { connect: (x) => x }, master);
  const [, , mute, oldDirect] = ctx.nodes.filter((n) => n.kind === 'gain');
  mix.route(master); // the same destination: nothing happens
  assert.equal(ctx.nodes.filter((n) => n.kind === 'gain').length, 4);
  mix.route(bus);
  const newDirect = ctx.nodes.filter((n) => n.kind === 'gain').at(-1);
  assert.ok(newDirect.connections.includes(bus));
  assert.deepEqual(newDirect.gain.calls, [['value', 0], ['target', 1, 1, 0.02]]);
  assert.deepEqual(oldDirect.gain.calls.at(-1), ['target', 0, 1, 0.02]);
  assert.ok(mute.connections.includes(oldDirect), 'still connected while it fades');
  t.mock.timers.tick(200);
  assert.ok(!mute.connections.includes(oldDirect));
  assert.ok(oldDirect.disconnected >= 1);
  mix.disconnect();
  assert.ok(newDirect.disconnected >= 1);
});

test('setGroupMute silences the module and its sends before the sends tap off', () => {
  const ctx = richCtx();
  const mix = connectMix(ctx, { connect: (x) => x }, {});
  const [, groupMute, mute] = ctx.nodes.filter((n) => n.kind === 'gain');
  mix.setGroupMute(true);
  assert.deepEqual(groupMute.gain.calls.at(-1).slice(0, 2), ['target', 0]);
  mix.setGroupMute(false);
  assert.deepEqual(groupMute.gain.calls.at(-1).slice(0, 2), ['target', 1]);
  assert.ok(groupMute.connections.includes(mute), 'the group mute sits before the mute node the sends hang off');
});
