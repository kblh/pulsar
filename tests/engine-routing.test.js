import test from 'node:test';
import assert from 'node:assert/strict';
import { stubCtx } from './helpers/stub-ctx.js';

globalThis.Worker = class { postMessage() {} terminate() {} };
globalThis.AudioContext = class {
  constructor() {
    const c = stubCtx();
    const destination = { kind: 'destination' };
    Object.assign(this, c, {
      destination,
      createDynamicsCompressor: () => {
        const node = { kind: 'compressor', threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connections: [],
          connect(x) { node.connections.push(x); return x; } };
        c.nodes.push(node);
        return node;
      },
    });
  }
};
const { createEngine } = await import('../js/engine.js');

let nextId = 1;
const fakeModule = () => ({
  id: `m${nextId++}`, type: 'drone', running: false,
  start() { this.running = true; }, stop() { this.running = false; }, tick() {}, dispose() {},
});
const lastTarget = (param) => param.calls.filter((c) => c[0] === 'target').at(-1)?.[1];
const muteOf = (m) => m.out.connections[0].connections[0].connections[0].connections[0]; // out -> volume -> pan -> group mute -> mute
const silent = (m) => lastTarget(muteOf(m).gain) === 0;
const audible = (m) => { const v = lastTarget(muteOf(m).gain); return v === undefined || v === 1; };
const masterIn = (engine) => muteOf(engine.modules[0]).connections[0].connections[0]; // mute -> direct -> masterIn

function setup(t, n = 2) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = createEngine();
  const ms = Array.from({ length: n }, () => { const m = fakeModule(); engine.addModule(m); return m; });
  return { engine, ms };
}

test('master graph: modules and effects feed masterIn -> master gain 0.8 -> limiter -> trim -> destination', (t) => {
  const { engine } = setup(t, 1);
  const input = masterIn(engine);
  const fx = engine.addEffect('delay');
  assert.ok(fx.output.connections.includes(input));
  const [gain] = input.connections; // empty master chain: a plain connection
  assert.equal(gain.kind, 'gain');
  assert.deepEqual(gain.gain.calls[0], ['value', 0.8]);
  const limiter = gain.connections.find((n) => n.kind === 'compressor');
  assert.ok(limiter);
  const [trim] = limiter.connections;
  assert.ok(trim.connections.includes(engine.ctx.destination));
  assert.equal(engine.masterBus.volume, 0.8);
  assert.equal(engine.masterLevel(), 0); // no analyser in the stub
});

test('setMasterVolume clamps and ramps the master gain', (t) => {
  const { engine } = setup(t, 1);
  const [gain] = masterIn(engine).connections;
  engine.setMasterVolume(2);
  assert.equal(engine.masterBus.volume, 1);
  assert.equal(lastTarget(gain.gain), 1);
  engine.masterBus.setVolume(0.5);
  assert.equal(engine.masterBus.volume, 0.5);
  assert.equal(lastTarget(gain.gain), 0.5);
});

test('a master insert sits between masterIn and the master gain', (t) => {
  const { engine } = setup(t, 1);
  const input = masterIn(engine);
  const [gain] = input.connections;
  engine.masterBus.chain.add('delay');
  assert.ok(!input.connections.includes(gain));
  assert.equal(engine.masterBus.chain.items.length, 1);
});

test('buses: add, set, rename, level and their output goes to masterIn', (t) => {
  const { engine } = setup(t, 1);
  const bus = engine.addBus('drums');
  assert.deepEqual(engine.buses, [bus]);
  assert.equal(bus.name, 'drums');
  engine.setBusVolume(bus, 0.5);
  engine.setBusPan(bus, -0.5);
  engine.setBusMute(bus, true);
  engine.renameBus(bus, 'perc');
  assert.deepEqual([bus.volume, bus.pan, bus.muted, bus.name], [0.5, -0.5, true, 'perc']);
  assert.equal(engine.busLevel(bus), 0);
  const reachesMaster = (node, depth = 0) => depth < 8 && node.connections?.some((n) => n === masterIn(engine) || reachesMaster(n, depth + 1));
  assert.ok(reachesMaster(bus.input));
});

test('setBusSend on the engine taps the module into the bus; removeBus clears it everywhere', (t) => {
  const { engine, ms: [a, b] } = setup(t);
  const bus = engine.addBus();
  engine.setBusSend(a, 0, { bus: bus.id, level: 0.6 });
  engine.setBusSend(b, 2, { bus: bus.id, level: 0.6 });
  const tap = muteOf(a).connections.find((n) => n.connections?.includes(bus.input));
  assert.ok(tap);
  assert.equal(lastTarget(tap.gain), 0.6);
  engine.removeBus(bus.id);
  assert.equal(a.busSends[0].bus, null);
  assert.equal(b.busSends[2].bus, null);
  assert.equal(lastTarget(tap.gain), 0);
  assert.deepEqual(engine.buses, []);
});

test('moveSend on the engine swaps effect send slots', (t) => {
  const { engine, ms: [a] } = setup(t, 1);
  const fx = engine.addEffect('delay');
  engine.setSend(a, 0, { fx: fx.id, level: 0.5 });
  engine.moveSend(a, 0, 2);
  assert.deepEqual(a.sends[0], { fx: null, level: 0.3 });
  assert.deepEqual(a.sends[2], { fx: fx.id, level: 0.5 });
});

test('modules start unmuted and unsoloed', (t) => {
  const { ms: [a] } = setup(t, 1);
  assert.equal(a.muted, false);
  assert.equal(a.solo, false);
});

test('mute: a muted module is silent, the others are not', (t) => {
  const { engine, ms: [a, b] } = setup(t);
  engine.setMuted(a, true);
  assert.equal(a.muted, true);
  assert.ok(silent(a));
  assert.ok(audible(b));
  engine.setMuted(a, false);
  assert.ok(audible(a));
});

test('solo: soloing A silences B; mute wins over solo; un-solo restores the saved mute', (t) => {
  const { engine, ms: [a, b, c] } = setup(t, 3);
  engine.setMuted(c, true);
  engine.setSolo(a, true);
  assert.equal(a.solo, true);
  assert.ok(audible(a));
  assert.ok(silent(b));
  assert.ok(silent(c));
  engine.setMuted(a, true); // muted + solo: silent
  assert.ok(silent(a));
  engine.setMuted(a, false);
  engine.setSolo(a, false);
  assert.ok(audible(a));
  assert.ok(audible(b));
  assert.ok(silent(c)); // its own mute stays
  assert.equal(c.muted, true);
});

test('a module added while a solo is active is muted; removing the soloed module lifts the solo', (t) => {
  const { engine, ms: [a, b] } = setup(t);
  engine.setSolo(a, true);
  const late = fakeModule();
  engine.addModule(late);
  assert.ok(silent(late));
  assert.ok(silent(b));
  engine.removeModule(a.id);
  assert.ok(audible(b));
  assert.ok(audible(late));
});

test('the limiter can be switched off: its path ramps to 0 and a plain path to 1, and back', (t) => {
  const { engine } = setup(t, 1);
  const [gain] = masterIn(engine).connections;
  const limiter = gain.connections.find((n) => n.kind === 'compressor');
  const [trim] = limiter.connections;
  const bypass = gain.connections.find((n) => n.kind === 'gain');
  assert.equal(engine.masterBus.limiter, true);
  engine.masterBus.setLimiter(false);
  assert.equal(engine.masterBus.limiter, false);
  assert.equal(lastTarget(trim.gain), 0);
  assert.equal(lastTarget(bypass.gain), 1);
  assert.ok(bypass.connections.includes(engine.ctx.destination));
  engine.masterBus.setLimiter(true);
  assert.equal(lastTarget(trim.gain), 0.82);
  assert.equal(lastTarget(bypass.gain), 0);
});

const busMute = (bus) => bus.input.connections[0].connections[0].connections[0]; // input -> volume -> pan -> mute
const groupMuteOf = (m) => m.out.connections[0].connections[0].connections[0]; // out -> volume -> pan -> group mute
const busSilent = (bus) => lastTarget(busMute(bus).gain) === 0;
const busAudible = (bus) => { const v = lastTarget(busMute(bus).gain); return v === undefined || v === 1; };

test('bus solo: the soloed bus and its modules are heard, everything else is silenced; module solo keeps its bus', (t) => {
  const { engine, ms: [a, b, c] } = setup(t, 3);
  const drums = engine.addBus('drums');
  const other = engine.addBus('other');
  engine.setOutput(a, drums.id);
  engine.setOutput(b, other.id);
  engine.setBusSolo(drums, true);
  assert.ok(audible(a) && busAudible(drums));
  assert.ok(silent(b) && silent(c) && busSilent(other));
  assert.equal(lastTarget(groupMuteOf(b).gain), 0, 'the sends of a silenced module go through its silenced bus');
  assert.equal(engine.soloPlays(a), true);
  assert.equal(engine.soloPlays(other), false);
  engine.setBusSolo(drums, false);
  engine.setSolo(b, true); // a soloed module in a bus: the bus stays open, the other modules and buses close
  assert.ok(audible(b) && busAudible(other));
  assert.ok(silent(a) && busSilent(drums) && silent(c));
  engine.setBusMute(other, true); // mute wins over a solo
  assert.ok(busSilent(other));
  engine.setBusMute(other, false);
  engine.setSolo(b, false);
  assert.ok(audible(a) && audible(c) && busAudible(drums) && busAudible(other));
});

test('removing a soloed bus lifts its solo and sends its modules back to the master', (t) => {
  const { engine, ms: [a, b] } = setup(t);
  const bus = engine.addBus();
  engine.setOutput(a, bus.id);
  engine.setBusSolo(bus, true);
  assert.ok(silent(b));
  engine.removeBus(bus.id);
  assert.equal(a.output, null);
  assert.ok(audible(a) && audible(b));
});

test('a bus mute silences the modules playing into it, sends included; moving in or out follows the bus', (t) => {
  const { engine, ms: [a, b] } = setup(t);
  const bus = engine.addBus();
  engine.setOutput(a, bus.id);
  engine.setBusMute(bus, true);
  assert.equal(lastTarget(groupMuteOf(a).gain), 0);
  assert.notEqual(lastTarget(groupMuteOf(b).gain), 0, 'a module on the master is not affected');
  engine.setOutput(b, bus.id); // moved into a muted bus: silenced at once
  assert.equal(lastTarget(groupMuteOf(b).gain), 0);
  engine.setOutput(b, null);
  assert.equal(lastTarget(groupMuteOf(b).gain), 1);
  engine.setBusMute(bus, false);
  assert.equal(lastTarget(groupMuteOf(a).gain), 1);
});

test('the card toggle only mutes and unmutes a module, [stop all] is what stops it', (t) => {
  const { engine, ms } = setup(t, 2);
  const [a, b] = ms;
  a.running = true; b.running = true;
  engine.toggle(a);
  assert.equal(a.running, true, 'it keeps ticking');
  assert.equal(engine.isPlaying(a), false);
  assert.ok(silent(a));
  engine.toggle(a);
  assert.equal(engine.isPlaying(a), true);
  engine.stopAll(); // only this one really stops them
  assert.ok(ms.every((m) => !m.running));
  engine.playAll();
  assert.ok(ms.every((m) => m.running && engine.isPlaying(m)));
});

test('the master can be muted without losing its volume', (t) => {
  const { engine } = setup(t, 1);
  engine.setMasterVolume(0.6);
  engine.masterBus.setMuted(true);
  assert.equal(engine.masterBus.muted, true);
  assert.equal(engine.masterBus.volume, 0.6);
  engine.setMasterVolume(0.7); // moving the fader while muted must not unmute
  assert.equal(engine.masterBus.muted, true);
  engine.masterBus.setMuted(false);
  assert.equal(engine.masterBus.volume, 0.7);
});
