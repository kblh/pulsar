import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, serializeScene, validateScene, serializeModule, cleanModule, cloneModuleData, MAX_BUSES as SCENE_MAX_BUSES } from '../js/scene.js';
import { MAX_BUSES } from '../js/buses.js';
import { MAX_INSERTS } from '../js/insert-chain.js';
import { createMelodicModule, createRhythmicModule, createDroneModule } from '../js/module.js';
import { createSequence } from '../js/sequence.js';

test('modules have a default name equal to their type', () => {
  assert.equal(createMelodicModule().name, 'melodic');
  assert.equal(createRhythmicModule().name, 'rhythmic');
  assert.equal(createDroneModule().name, 'drone');
});

test('cleanName trims, truncates to 24 and falls back', () => {
  assert.equal(cleanName('  bass  ', 'x'), 'bass');
  assert.equal(cleanName('a'.repeat(10000), 'x'), 'a'.repeat(24));
  for (const bad of ['', '   ', null, undefined, 12, {}]) assert.equal(cleanName(bad, 'fallback'), 'fallback');
  assert.equal(cleanName('<img onerror=x>', 'x'), '<img onerror=x>');
  assert.equal(cleanName('ab' + ' '.repeat(30) + 'cd', 'x'), 'ab');
});

const fakeFx = (id, type, params) => ({ id, type, name: type, params });

function sample() {
  const mel = createMelodicModule();
  const rhy = createRhythmicModule();
  const dro = createDroneModule();
  const effects = [fakeFx('fx3', 'delay', { time: 350, feedback: 0.4, tone: 4000, return: 0.5 }), fakeFx('fx7', 'reverb', { decay: 2.5, damping: 0.5, return: 0.5 })];
  mel.name = 'bass';
  mel.volume = 0.7;
  mel.pan = -0.3;
  mel.sends = [{ fx: 'fx7', level: 0.5 }, { fx: null, level: 0.3 }, { fx: 'fx3', level: 0.9 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }];
  rhy.sends = [{ fx: 'fx99', level: 0.2 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }];
  dro.running = false;
  dro.sends = Array.from({ length: 5 }, (_, i) => i).map(() => ({ fx: null, level: 0.3 })); // attached modules always have five slots
  return { modules: [mel, rhy, dro], effects };
}

test('serializeScene is JSON-stable and maps sends to effect indexes', () => {
  const { modules, effects } = sample();
  const scene = serializeScene({ modules, effects });
  assert.deepEqual(scene, JSON.parse(JSON.stringify(scene)));
  assert.equal(scene.version, 1);
  assert.deepEqual(scene.effects.map((e) => e.type), ['delay', 'reverb']);
  assert.deepEqual(scene.modules.map((m) => m.type), ['melodic', 'rhythmic', 'drone']);
  assert.deepEqual(scene.modules[0].sends.map((s) => s.fx), [1, null, 0, null, null]);
  assert.equal(scene.modules[1].sends[0].fx, null);
  assert.equal(scene.modules[0].name, 'bass');
  assert.equal(scene.modules[0].volume, 0.7);
  assert.equal(scene.modules[0].pan, -0.3);
  assert.equal(scene.modules[2].running, false);
});

test('serializeScene copies params deeply', () => {
  const { modules, effects } = sample();
  const scene = serializeScene({ modules, effects });
  scene.modules[0].params.env.a = 4;
  scene.modules[0].params.pitchConfig.octaves = 9;
  scene.modules[1].params.voices.kick = 'zzz';
  assert.notEqual(modules[0].params.env.a, 4);
  assert.notEqual(modules[0].params.pitchConfig.octaves, 9);
  assert.notEqual(modules[1].params.voices.kick, 'zzz');
});

test('validateScene round-trips a serialized scene unchanged', () => {
  const { modules, effects } = sample();
  const scene = serializeScene({ modules, effects });
  const { scene: out, problems } = validateScene(JSON.parse(JSON.stringify(scene)));
  assert.deepEqual(out, scene);
  assert.deepEqual(problems, []);
});

test('validateScene rejects non-scenes', () => {
  for (const bad of [null, undefined, 'x', 5, [], {}, { version: 2, modules: [{ type: 'drone' }] }, { version: 1 }, { version: 1, modules: [], effects: [] }]) {
    const r = validateScene(bad);
    assert.equal(r.scene, null, JSON.stringify(bad));
    assert.ok(r.problems.length > 0);
  }
});

const mod = (extra = {}) => ({ type: 'melodic', name: 'm', params: {}, volume: 1, pan: 0, running: true, sends: [], ...extra });

test('validateScene drops unknown types and says so', () => {
  const { scene, problems } = validateScene({
    version: 1,
    effects: [{ type: 'flanger', params: {} }, { type: 'delay', params: {} }],
    modules: [mod({ type: 'banjo' }), mod()],
  });
  assert.equal(scene.effects.length, 1);
  assert.equal(scene.modules.length, 1);
  assert.equal(problems.length, 2);
});

test('validateScene clamps or drops bad parameter values', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [{ type: 'delay', params: { feedback: 7, time: 'abc', bogus: 1 } }],
    modules: [
      mod({
        volume: 9, pan: NaN,
        params: {
          bpm: 'abc', swing: 99, wave: 'evil', rhythm: 5, evolution: 'sideways', hax: 1,
          env: { a: 99, d: -1, s: 5, r: 'x' },
          pitchConfig: { mode: 'weird', root: 'H', scale: 'nope', octaves: 1e9, notes: 'x'.repeat(1000) },
        },
      }),
      mod({ type: 'rhythmic', params: { voices: { kick: 'x...', snare: 7, hat: null, tom: 'x' } } }),
      mod({ type: 'drone', params: { rootNote: 'C2'.repeat(20), rate: Infinity, fade: 5 } }),
    ],
  });
  assert.deepEqual(scene.effects[0].params, { feedback: 0.9 });
  const p = scene.modules[0].params;
  assert.equal('bpm' in p, false);
  assert.equal(p.swing, 99); // numbers pass through; setParam clamps them on load
  assert.equal('wave' in p, false);
  assert.equal('rhythm' in p, false);
  assert.equal('evolution' in p, false);
  assert.equal('hax' in p, false);
  assert.deepEqual(p.env, { a: 5, d: 0, s: 1, r: 0.15 });
  assert.equal(p.pitchConfig.octaves, 4);
  assert.equal(p.pitchConfig.mode, 'scale');
  assert.equal('root' in p.pitchConfig, false);
  assert.equal('scale' in p.pitchConfig, false);
  assert.equal(p.pitchConfig.notes.length, 200);
  assert.equal(scene.modules[0].volume, 1);
  assert.equal(scene.modules[0].pan, 0);
  assert.deepEqual(scene.modules[1].params.voices, { kick: 'x...' });
  const d = scene.modules[2].params;
  assert.equal(d.rootNote.length, 8);
  assert.equal('rate' in d, false);
  assert.equal(d.fade, 5);
});

test('validateScene limits sends to five and remaps indexes after dropped effects', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [{ type: 'flanger', params: {} }, { type: 'delay', params: {} }, { type: 'reverb', params: {} }],
    modules: [
      mod({ sends: [{ fx: 0, level: 0.5 }, { fx: 1, level: 2 }, { fx: 2, level: 0.1 }, { fx: 2, level: 0.1 }, { fx: 2, level: 0.1 }, { fx: 0, level: 0.9 }] }),
      mod({ sends: [{ fx: 99, level: 0.5 }] }),
    ],
  });
  assert.equal(scene.effects.length, 2);
  assert.deepEqual(scene.modules[0].sends, [{ fx: null, level: 0.5 }, { fx: 0, level: 1 }, { fx: 1, level: 0.1 }, { fx: 1, level: 0.1 }, { fx: 1, level: 0.1 }]);
  assert.deepEqual(scene.modules[1].sends, [{ fx: null, level: 0.5 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }, { fx: null, level: 0.3 }]);
});

test('serializeScene records modules stopped by [stop all] as running', () => {
  const { modules, effects } = sample(); // the drone has running = false
  const byTransport = new Set([modules[2]]);
  const scene = serializeScene({ modules, effects, stoppedByTransport: (m) => byTransport.has(m) });
  assert.equal(scene.modules[2].running, true);
  const byHand = serializeScene({ modules, effects, stoppedByTransport: () => false });
  assert.equal(byHand.modules[2].running, false);
  assert.equal(serializeScene({ modules, effects }).modules[2].running, false); // option is optional
});

test('validateScene caps modules and effects per scene and says so', () => {
  const modules = Array.from({ length: 200 }, () => mod({ type: 'drone' }));
  const effects = Array.from({ length: 100 }, () => ({ type: 'delay', params: {} }));
  modules[0].sends = [{ fx: 50, level: 0.5 }, { fx: 3, level: 0.5 }];
  const { scene, problems } = validateScene({ version: 1, effects, modules });
  assert.equal(scene.modules.length, 64);
  assert.equal(scene.effects.length, 32);
  assert.equal(scene.modules[0].sends[0].fx, null); // that effect was cut
  assert.equal(scene.modules[0].sends[1].fx, 3);
  assert.equal(problems.filter((p) => /modules/.test(p)).length, 1);
  assert.equal(problems.filter((p) => /effects/.test(p)).length, 1);
});

test('validateScene limits pattern string lengths', () => {
  const { scene } = validateScene({
    version: 1,
    modules: [mod({ params: { rhythm: 'x'.repeat(1000) } }), mod({ type: 'rhythmic', params: { voices: { kick: '.'.repeat(1000) } } })],
  });
  assert.equal(scene.modules[0].params.rhythm.length, 64);
  assert.equal(scene.modules[1].params.voices.kick.length, 64);
});

test('scene keeps the bypass state of effects and reads old scenes as enabled', () => {
  const { modules, effects } = sample();
  effects[1].enabled = false;
  const scene = serializeScene({ modules, effects });
  assert.deepEqual(scene.effects.map((e) => e.enabled), [true, false]);
  const back = validateScene(JSON.parse(JSON.stringify(scene))).scene;
  assert.deepEqual(back.effects.map((e) => e.enabled), [true, false]);
  const old = validateScene({ version: 1, effects: [{ type: 'delay', params: {} }], modules: [] }).scene;
  assert.equal(old.effects[0].enabled, true);
  for (const bad of ['no', 0, null, 1, {}]) {
    const s = validateScene({ version: 1, effects: [{ type: 'delay', enabled: bad, params: {} }], modules: [] }).scene;
    assert.equal(s.effects[0].enabled, true, String(bad));
  }
});

test('validateScene clamps ping-pong and width and keeps in-range values', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [{ type: 'delay', params: { pingpong: 9 } }, { type: 'reverb', params: { width: -3 } }, { type: 'delay', params: { pingpong: 0.35 } }],
    modules: [],
  });
  assert.equal(scene.effects[0].params.pingpong, 1);
  assert.equal(scene.effects[1].params.width, 0);
  assert.equal(scene.effects[2].params.pingpong, 0.35);
});

test('an equalizer round-trips through a scene and out-of-range bands are clamped', () => {
  const { modules, effects } = sample();
  effects.push({ id: 'fx9', type: 'eq', name: 'tone', enabled: false, params: { low: 6, mid: -3, high: 2, midFreq: 2500, return: 0.4 } });
  const scene = serializeScene({ modules, effects });
  const back = validateScene(JSON.parse(JSON.stringify(scene))).scene;
  const eq = back.effects.find((e) => e.type === 'eq');
  assert.deepEqual(eq.params, { low: 6, mid: -3, high: 2, midFreq: 2500, return: 0.4 });
  assert.equal(eq.enabled, false);
  assert.equal(eq.name, 'tone');
  const wild = validateScene({ version: 1, effects: [{ type: 'eq', params: { low: 99, high: -99, midFreq: 1 } }], modules: [] }).scene;
  assert.deepEqual(wild.effects[0].params, { low: 12, high: -12, midFreq: 200 });
});

test('validateScene accepts a bitcrusher and clamps its parameters', () => {
  const { scene } = validateScene({ version: 1, effects: [{ type: 'bitcrusher', enabled: false, params: { bits: 99, rate: 0, return: 0.3, hax: 1 } }], modules: [] });
  assert.equal(scene.effects[0].type, 'bitcrusher');
  assert.deepEqual(scene.effects[0].params, { bits: 16, rate: 1, return: 0.3 });
  assert.equal(scene.effects[0].enabled, false);
});

const oscModule = (type, params) => ({ type, name: type, params, volume: 1, pan: 0, running: true, sends: [] });

test('validateScene keeps the oscillators of melodic and drone modules and clamps them', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [],
    modules: [
      oscModule('melodic', { oscs: [{ wave: 'sine', level: 0.5 }, { wave: 'square', level: 1, octave: -1, detune: -12 }, { wave: 'evil', level: 9, octave: 9, detune: 1e9 }] }),
      oscModule('drone', { oscs: [{ wave: 5, level: 'abc', detune: NaN }, null] }),
    ],
  });
  assert.deepEqual(scene.modules[0].params.oscs, [
    { wave: 'sine', level: 0.5, octave: 0, detune: 0 },
    { wave: 'square', level: 1, octave: -1, detune: -12 },
    { wave: 'square', level: 1, octave: 2, detune: 50 },
  ]);
  assert.deepEqual(scene.modules[1].params.oscs, [
    { wave: 'sine', level: 1, octave: 0, detune: 0 },
    { wave: 'sawtooth', level: 0, octave: 0, detune: 7 },
    { wave: 'square', level: 0, octave: -1, detune: 0 },
  ]);
});

test('validateScene turns the older wave, wave2, mix and detune into oscillators', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [],
    modules: [oscModule('melodic', { wave: 'sine', wave2: 'square', mix: 0.4, detune: -12 }), oscModule('drone', { wave2: 'evil', mix: 9, detune: 1e9 })],
  });
  assert.deepEqual(scene.modules[0].params.oscs.map((o) => [o.wave, o.level, o.detune]), [['sine', 0.6, 0], ['square', 0.4, -12], ['square', 0, 0]]);
  assert.deepEqual(scene.modules[1].params.oscs.map((o) => [o.wave, o.level, o.detune]), [['sine', 0, 0], ['sawtooth', 1, 50], ['square', 0, 0]]);
});

test('validateScene drops oscillator keys on a rhythmic module and takes a scene without them as it is', () => {
  const { scene } = validateScene({
    version: 1,
    effects: [],
    modules: [oscModule('rhythmic', { bpm: 100, wave2: 'square', mix: 0.5, detune: 5, oscs: [] }), oscModule('melodic', { bpm: 100 }), oscModule('drone', {})],
  });
  for (const i of [0, 1, 2]) for (const k of ['wave', 'wave2', 'mix', 'detune', 'oscs']) assert.ok(!(k in scene.modules[i].params), `module ${i} ${k}`);
});

const hostOf = (modules) => ({ ids: () => modules.map((m) => m.id), isRunning: () => false, setRunning() {} });
const seqScene = (sequence, mods = ['melodic', 'rhythmic', 'drone']) => ({
  version: 1,
  effects: [],
  modules: mods.map((type) => ({ type, name: type, params: {}, volume: 1, pan: 0, running: true, sends: [] })),
  sequence,
});

test('serializeScene writes the sequence with module positions instead of ids and leaves the key out without one', () => {
  const { modules, effects } = sample();
  const seq = createSequence({ name: 'song', loop: true, parts: [{ name: 'a', duration: 12, modules: [modules[2].id, modules[0].id] }, { duration: 40, modules: [modules[1].id] }] }, hostOf(modules));
  const scene = serializeScene({ modules, effects, sequence: seq });
  assert.deepEqual(scene.sequence, { name: 'song', loop: true, unit: 'sec', parts: [{ name: 'a', duration: 12, modules: [2, 0] }, { name: 'part 2', duration: 40, modules: [1] }] });
  assert.deepEqual(scene, JSON.parse(JSON.stringify(scene)));
  assert.ok(!('sequence' in serializeScene({ modules, effects })));
  seq.parts[0].modules.push(99999); // a module that is not in the scene is left out
  assert.deepEqual(serializeScene({ modules, effects, sequence: seq }).sequence.parts[0].modules, [2, 0]);
});

test('validateScene keeps and cleans the sequence', () => {
  const { scene } = validateScene(seqScene({
    name: 'x'.repeat(100),
    loop: 'yes',
    parts: [
      { name: 'y'.repeat(100), duration: 'abc', modules: [0, 0, 2, 7, 'a', 1.5, null, -1] },
      { duration: 0, modules: 'nope' },
      { duration: 9999 },
      'junk',
      null,
    ],
  }));
  assert.equal(scene.sequence.name.length, 24);
  assert.equal(scene.sequence.loop, false);
  assert.equal(scene.sequence.parts.length, 5);
  assert.equal(scene.sequence.parts[0].name.length, 24);
  assert.equal(scene.sequence.parts[0].duration, 30);
  assert.deepEqual(scene.sequence.parts[0].modules, [0, 2]);
  assert.deepEqual([scene.sequence.parts[1].duration, scene.sequence.parts[1].modules], [1, []]);
  assert.equal(scene.sequence.parts[2].duration, 600);
  assert.equal(scene.sequence.parts[3].name, 'part 4');
  const wide = validateScene(seqScene({ parts: Array.from({ length: 50 }, () => ({ duration: 5 })) })).scene;
  assert.equal(wide.sequence.parts.length, 32);
  const huge = validateScene(seqScene({ parts: new Array(1e6).fill({ duration: 5 }) })).scene;
  assert.equal(huge.sequence.parts.length, 32);
});

test('validateScene renumbers sequence members after an invalid module was dropped and removes references to it', () => {
  const { scene, problems } = validateScene(seqScene({ parts: [{ modules: [0, 1, 2] }, { modules: [1] }] }, ['melodic', 'banjo', 'drone']));
  assert.equal(scene.modules.length, 2);
  assert.deepEqual(scene.sequence.parts.map((p) => p.modules), [[0, 1], []]);
  assert.ok(problems.length > 0);
});

test('validateScene omits an unusable sequence, reports it and takes scenes without one as before', () => {
  for (const bad of [5, null, [], 'x', true, { parts: 'x' }, { parts: {} }, {}]) {
    const { scene } = validateScene(seqScene(bad));
    assert.ok(!('sequence' in scene), JSON.stringify(bad));
  }
  const { problems } = validateScene(seqScene({ parts: 'x' }));
  assert.ok(problems.some((p) => /sequence/.test(p)));
  const plain = validateScene({ version: 1, effects: [], modules: [{ type: 'drone', params: {} }] });
  assert.ok(!('sequence' in plain.scene));
  assert.deepEqual(plain.problems, []);
});

test('a __proto__ key in a sequence changes nothing', () => {
  const evil = JSON.parse('{"name":"s","__proto__":{"polluted":1},"parts":[{"name":"p","duration":5,"modules":[0],"__proto__":{"x":1}}]}');
  const { scene } = validateScene(seqScene(evil));
  assert.equal(({}).polluted, undefined);
  assert.equal(scene.sequence.parts[0].x, undefined);
});

test('the sequence round-trips through serialisation and validation', () => {
  const { modules, effects } = sample();
  const seq = createSequence({ name: 'song', loop: true, parts: [{ name: 'a', duration: 12, modules: [modules[0].id, modules[2].id] }, { name: 'b', duration: 40, modules: [modules[1].id] }] }, hostOf(modules));
  const back = validateScene(JSON.parse(JSON.stringify(serializeScene({ modules, effects, sequence: seq })))).scene;
  assert.deepEqual(back.sequence, { name: 'song', loop: true, unit: 'sec', parts: [{ name: 'a', duration: 12, modules: [0, 2] }, { name: 'b', duration: 40, modules: [1] }] });
});

test('the global tempo is saved only when given', () => {
  assert.deepEqual(serializeScene({ modules: [], effects: [], tempo: { on: true, bpm: 140 } }).tempo, { on: true, bpm: 140 });
  assert.ok(!('tempo' in serializeScene({ modules: [], effects: [] })));
});

test('validateScene cleans the tempo and leaves it out when there is none', () => {
  const v = (tempo) => validateScene({ version: 1, effects: [], modules: [mod()], ...(tempo === undefined ? {} : { tempo }) }).scene;
  assert.deepEqual(v({ on: true, bpm: 5000 }).tempo, { on: true, bpm: 300 });
  assert.deepEqual(v({ on: 'yes', bpm: 'x' }).tempo, { on: false, bpm: 120 });
  assert.ok(!('tempo' in v('x')));
  assert.ok(!('tempo' in v(null)));
  assert.ok(!('tempo' in v()));
});

test('a rhythmic module saves and cleans mute and an emptied lane', () => {
  const m = createRhythmicModule({ voices: { snare: '................' }, mute: { hat: true } });
  const data = serializeModule(m);
  assert.deepEqual(data.params.mute, { kick: false, snare: false, hat: true });
  const cleaned = cleanModule(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(cleaned.params.mute, { kick: false, snare: false, hat: true });
  assert.equal(cleaned.params.voices.snare, '................');
});

test('mute from untrusted data: only true counts, missing means none', () => {
  const base = { type: 'rhythmic', name: 'r', params: {}, volume: 1, pan: 0, running: true, sends: [] };
  assert.equal(cleanModule(base).params.mute, undefined);
  assert.deepEqual(cleanModule({ ...base, params: { mute: { kick: 'true', snare: 1, hat: true } } }).params.mute, { kick: false, snare: false, hat: true });
  assert.equal(cleanModule({ ...base, params: { mute: [true] } }).params.mute, undefined);
});

// --- routing: buses, master, bus sends and mute ---

const fakeChain = (items = []) => ({ items, toData: () => items.map((i) => ({ type: i.type, name: i.name, enabled: i.enabled, params: { ...i.params } })) });
const fakeBus = (id, name, extra = {}) => ({ id, name, volume: 1, pan: 0, muted: false, chain: fakeChain(), ...extra });

function routed() {
  const { modules, effects } = sample();
  const buses = [
    fakeBus('b1', 'drums'),
    fakeBus('b4', 'verb bus', { volume: 0.6, pan: 0.25, muted: true, chain: fakeChain([{ type: 'reverb', name: 'hall', enabled: false, params: { decay: 4, damping: 0.5, return: 0.5 } }]) }),
  ];
  const master = { volume: 0.5, chain: fakeChain([{ type: 'delay', name: 'delay', enabled: true, params: { time: 350, feedback: 0.4, tone: 4000, return: 0.5 } }]) };
  modules[0].busSends = [{ bus: 'b4', level: 0.4 }, { bus: null, level: 0 }, { bus: 'gone', level: 0.2 }];
  modules[0].muted = true;
  modules[1].busSends = [{ bus: null, level: 0 }, { bus: null, level: 0 }, { bus: null, level: 0 }];
  modules[1].muted = false;
  return { modules, effects, buses, master };
}

test('scene.js MAX_BUSES matches buses.js', () => {
  assert.equal(SCENE_MAX_BUSES, MAX_BUSES);
});

test('serializeScene saves buses, the master and per module bus sends and mute', () => {
  const scene = serializeScene(routed());
  assert.deepEqual(scene.buses, [
    { name: 'drums', volume: 1, pan: 0, muted: false, effects: [] },
    { name: 'verb bus', volume: 0.6, pan: 0.25, muted: true, effects: [{ type: 'reverb', name: 'hall', enabled: false, params: { decay: 4, damping: 0.5, return: 0.5 } }] },
  ]);
  assert.deepEqual(scene.master, { volume: 0.5, effects: [{ type: 'delay', name: 'delay', enabled: true, params: { time: 350, feedback: 0.4, tone: 4000, return: 0.5 } }] });
  assert.deepEqual(scene.modules[0].busSends, [{ bus: 1, level: 0.4 }, { bus: null, level: 0 }, { bus: null, level: 0.2 }]);
  assert.equal(scene.modules[0].muted, true);
  assert.ok(!('busSends' in scene.modules[1]) && !('muted' in scene.modules[1]), 'empty bus sends and no mute are left out');
  assert.ok(!('busSends' in scene.modules[2]) && !('muted' in scene.modules[2]));
});

test('routing round-trips through serialisation and validation', () => {
  const scene = serializeScene(routed());
  const { scene: out, problems } = validateScene(JSON.parse(JSON.stringify(scene)));
  assert.deepEqual(problems, []);
  assert.deepEqual(out, scene);
});

test('a scene without routing serializes exactly as before', () => {
  const { modules, effects } = sample();
  const before = JSON.stringify(serializeScene({ modules, effects }));
  for (const m of modules) { m.busSends = [{ bus: null, level: 0 }, { bus: null, level: 0 }, { bus: null, level: 0 }]; m.muted = false; }
  const after = serializeScene({ modules, effects, buses: [], master: { volume: 0.8, chain: fakeChain() } });
  assert.equal(JSON.stringify(after), before);
  assert.ok(!('buses' in after) && !('master' in after));
});

test('a scene without routing validates without buses, master, bus sends or mute', () => {
  const { scene } = validateScene({ version: 1, effects: [], modules: [mod()] });
  assert.ok(!('buses' in scene) && !('master' in scene));
  assert.ok(!('busSends' in scene.modules[0]) && !('muted' in scene.modules[0]));
  const plain = validateScene({ version: 1, effects: [], modules: [mod()], master: { volume: 0.8, effects: [] }, buses: [] }).scene;
  assert.ok(!('buses' in plain) && !('master' in plain), 'a default master and no buses are the same as none');
});

test('validateScene cleans garbage routing without throwing', () => {
  for (const buses of ['x', 5, null, {}, [null, 'x', 7]]) {
    assert.doesNotThrow(() => validateScene({ version: 1, effects: [], modules: [mod()], buses, master: buses }));
  }
  const many = Array.from({ length: 50 }, (_, i) => ({ name: `b${i}`, volume: NaN, pan: 9, muted: 'yes', effects: Array.from({ length: 20 }, () => ({ type: 'delay', params: { time: NaN } })) }));
  const { scene, problems } = validateScene({
    version: 1, effects: [], buses: many,
    master: { volume: 7, effects: [{ type: 'nope' }, ...Array.from({ length: 20 }, () => ({ type: 'reverb' }))] },
    modules: [mod({ busSends: [{ bus: 99, level: NaN }, { bus: 1, level: 7 }, { bus: -1, level: 0.5 }, { bus: 0, level: 0.5 }], muted: 'yes' }), mod({ busSends: 'x', muted: true })],
  });
  assert.equal(scene.buses.length, SCENE_MAX_BUSES);
  assert.ok(problems.some((p) => p.includes(`${SCENE_MAX_BUSES} buses`)), problems.join('; '));
  for (const b of scene.buses) {
    assert.equal(b.effects.length, MAX_INSERTS);
    assert.equal(b.volume, 1);
    assert.equal(b.pan, 1);
    assert.equal(b.muted, false);
  }
  assert.ok(problems.some((p) => p.includes(`${MAX_INSERTS} inserts`)));
  assert.equal(scene.master.volume, 1);
  assert.equal(scene.master.effects.length, MAX_INSERTS);
  assert.ok(scene.master.effects.every((e) => e.type === 'reverb'));
  assert.ok(problems.some((p) => p.includes('master') && p.includes('unknown type')));
  assert.deepEqual(scene.modules[0].busSends, [{ bus: null, level: 0 }, { bus: 1, level: 1 }, { bus: null, level: 0.5 }]);
  assert.equal(scene.modules[0].muted, undefined, 'only true mutes');
  assert.ok(!('busSends' in scene.modules[1]));
  assert.equal(scene.modules[1].muted, true);
});

test('validateScene drops broken buses and moves bus sends to their new positions', () => {
  const { scene, problems } = validateScene({
    version: 1, effects: [],
    buses: ['junk', { name: 'a' }, { name: '' }],
    modules: [mod({ busSends: [{ bus: 0, level: 0.5 }, { bus: 1, level: 0.5 }, { bus: 2, level: 0.5 }] })],
  });
  assert.deepEqual(scene.buses.map((b) => b.name), ['a', 'bus B']);
  assert.ok(problems.some((p) => p.startsWith('bus 1')));
  assert.deepEqual(scene.modules[0].busSends.map((s) => s.bus), [null, 0, 1]);
});

test('a scene with only buses and a master is still empty', () => {
  const r = validateScene({ version: 1, effects: [], modules: [], buses: [{ name: 'a' }], master: { volume: 0.5 } });
  assert.equal(r.scene, null);
});

test('cleanModule cleans bus sends and mute', () => {
  const c = cleanModule({ type: 'drone', busSends: [{ bus: 3, level: 0.2 }, { bus: 0, level: 0.7 }], muted: true }, new Map(), new Map([[3, 0]]));
  assert.deepEqual(c.busSends, [{ bus: 0, level: 0.2 }, { bus: null, level: 0.7 }, { bus: null, level: 0 }]);
  assert.equal(c.muted, true);
  const plain = cleanModule({ type: 'drone', busSends: [{ bus: 0, level: 0.7 }] });
  assert.deepEqual(plain.busSends, [{ bus: null, level: 0.7 }, { bus: null, level: 0 }, { bus: null, level: 0 }], 'without a bus remap every bus send is empty');
});

test('cloneModuleData keeps effect and bus sends by position, drops mute and renames', async () => {
  const { cloneModuleData, addModuleFromData } = await import('../js/scene.js');
  const m = createMelodicModule();
  m.sends = [{ fx: 'f2', level: 0.4 }, { fx: null, level: 0 }];
  m.busSends = [{ bus: 'b2', level: 0.5 }, { bus: null, level: 0 }, { bus: null, level: 0 }];
  m.muted = true;
  const effects = [{ id: 'f1' }, { id: 'f2' }];
  const buses = [{ id: 'b1' }, { id: 'b2' }];
  const data = cloneModuleData(m, { effects, buses });
  assert.equal(data.sends[0].fx, 1);
  assert.deepEqual(data.busSends[0], { bus: 1, level: 0.5 });
  assert.equal(data.busSends[1].bus, null);
  assert.ok(!data.muted);
  assert.match(data.name, /copy$/);
  void addModuleFromData;
});

test('a master with the limiter off is saved, validated and kept; the default limiter is not written', () => {
  const on = serializeScene({ ...routed(), master: { volume: 0.8, limiter: true, chain: fakeChain() } });
  assert.ok(!('master' in on));
  const off = serializeScene({ ...routed(), master: { volume: 0.8, limiter: false, chain: fakeChain() } });
  assert.deepEqual(off.master, { volume: 0.8, effects: [], limiter: false });
  const back = validateScene({ version: 1, effects: [], modules: [mod()], master: { limiter: false } }).scene;
  assert.equal(back.master.limiter, false);
});

test('output: written as the bus position only when set, read back with the bus remap, missing bus -> master, kept by a clone', () => {
  const buses = [{ id: 'b1', name: 'a', volume: 1, pan: 0, muted: false, chain: { toData: () => [] } }, { id: 'b2', name: 'b', volume: 1, pan: 0, muted: false, chain: { toData: () => [] } }];
  const mk = (output) => ({ type: 'drone', name: 'd', params: {}, volume: 1, pan: 0, running: true, sends: [], busSends: [], output });
  const modules = [mk('b2'), mk(null), mk('gone')];
  const scene = serializeScene({ modules, effects: [], buses });
  assert.equal(scene.modules[0].output, 1);
  assert.ok(!('output' in scene.modules[1]) && !('output' in scene.modules[2]));
  assert.equal(cloneModuleData(modules[0], { buses }).output, 1);
  assert.equal(cleanModule({ type: 'drone', output: 3 }, new Map(), new Map([[3, 0]])).output, 0);
  assert.ok(!('output' in cleanModule({ type: 'drone', output: 3 })), 'without a bus remap the master');
  const back = validateScene({ version: 1, buses: [{ name: 'a' }], modules: [{ type: 'drone', output: 0 }, { type: 'drone', output: 5 }, { type: 'drone' }] }).scene;
  assert.deepEqual(back.modules.map((m) => m.output), [0, undefined, undefined]);
});
