import { clampFxParam, FX_TYPES } from './fx.js';
import { clampVolume, clampPan, clampLevel } from './mix.js';
import { SLOTS, BUS_SLOTS } from './sends.js';
import { MAX_INSERTS } from './insert-chain.js';
import { SCALES } from './scales.js';
import { DEFAULT_ENV } from './synth.js';
import { ROOTS } from './options.js';
import { createMelodicModule, createRhythmicModule, createDroneModule, createSynthModule, cleanOscs, moduleOscs, cleanSounds, cleanRotation } from './module.js';
import { cleanDuration, cleanUnit, MAX_PARTS } from './sequence.js';
import { cleanTempo, DEFAULT_TEMPO } from './timing.js';
import { cleanKey, DEFAULT_KEY } from './global-key.js';

export const NAME_MAX = 24;
const MODULE_TYPES = ['melodic', 'rhythmic', 'drone', 'synth'];
export const MAX_MODULES = 64;
export const MAX_EFFECTS = 32;
const MAX_PATTERN = 64;
export const DEFAULT_SEND_LEVEL = 0.3;
/** Same as MAX_BUSES in buses.js (a test keeps them equal); not imported, as buses.js imports this file. */
export const MAX_BUSES = 8;
const DEFAULT_MASTER_VOLUME = 0.8;
const NUMBER_KEYS = { melodic: ['bpm', 'swing', 'randomize', 'rhythmMod', 'randOctaves', 'density', 'densityMod', 'velocity'], rhythmic: ['bpm', 'swing', 'rhythmMod'], drone: ['rate', 'maxExtra', 'fade'], synth: ['glide'] };

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const clone = (x) => JSON.parse(JSON.stringify(x));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A user-given name: trimmed, at most NAME_MAX characters, or the fallback. */
export function cleanName(value, fallback) {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, NAME_MAX).trim() || fallback;
}

/** One module as plain data, without its sends (those point at effects of the scene). */
export function serializeModule(m, stoppedByTransport = () => false) {
  return {
    type: m.type,
    name: m.name ?? m.type,
    params: clone(m.params),
    volume: m.volume ?? 1,
    pan: m.pan ?? 0,
    running: m.type === 'synth' ? m.running : m.muted !== true, // [stop all] stops the modules for a while, it is not part of the scene
  };
}

/** A module as data for a copy in the same engine: sends point at effects and buses by position; no mute. */
export function cloneModuleData(m, { effects = [], buses = [], stoppedByTransport = () => false } = {}) {
  const fxIndex = new Map(effects.map((fx, i) => [fx.id, i]));
  const busIndex = new Map(buses.map((b, i) => [b.id, i]));
  return {
    ...serializeModule(m, stoppedByTransport),
    name: cleanName(`${m.name ?? m.type} copy`, m.type),
    sends: (m.sends ?? []).map((s) => ({ fx: fxIndex.has(s.fx) ? fxIndex.get(s.fx) : null, level: s.level })),
    busSends: (m.busSends ?? []).map((s) => ({ bus: busIndex.has(s.bus) ? busIndex.get(s.bus) : null, level: s.level })),
    ...(busIndex.has(m.output) ? { output: busIndex.get(m.output) } : {}),
  };
}

const emptyBusSend = (s) => s.bus === null && s.level === 0;
const insertsOf = (chain) => (chain?.toData ? clone(chain.toData()) : []);

/**
 * Plain-data snapshot of what the user set up (not the evolved state). `stoppedByTransport(m)` marks modules only [stop all] stopped.
 * Routing (buses, the master, bus sends, mute) is written only when it differs from the defaults, so a scene without it reads as before.
 */
export function serializeScene({ modules, effects, stoppedByTransport = () => false, sequence = null, tempo = null, key = null, buses = [], master = null }) {
  const index = new Map(effects.map((fx, i) => [fx.id, i]));
  const busIndex = new Map((buses ?? []).map((b, i) => [b.id, i]));
  const position = new Map(modules.map((m, i) => [m.id, i]));
  const seq = sequence?.toData();
  const masterVolume = master?.volume ?? DEFAULT_MASTER_VOLUME;
  const masterInserts = insertsOf(master?.chain);
  const limiterOff = master?.limiter === false;
  return {
    version: 1,
    ...(tempo ? { tempo: cleanTempo(tempo) } : {}),
    ...(key?.on ? { key: cleanKey(key) } : {}), // written only while it is on, so a scene without it reads as before
    effects: effects.map((fx) => ({ type: fx.type, name: fx.name ?? fx.type, enabled: fx.enabled !== false, params: clone(fx.params) })),
    ...(buses?.length
      ? { buses: buses.map((b) => ({ name: b.name, volume: b.volume ?? 1, pan: b.pan ?? 0, muted: b.muted === true, effects: insertsOf(b.chain) })) }
      : {}),
    ...(masterVolume !== DEFAULT_MASTER_VOLUME || masterInserts.length || limiterOff ? { master: { volume: masterVolume, effects: masterInserts, ...(limiterOff ? { limiter: false } : {}) } } : {}),
    modules: modules.map((m) => {
      const busSends = (m.busSends ?? []).map((s) => ({ bus: busIndex.has(s.bus) ? busIndex.get(s.bus) : null, level: s.level ?? 0 }));
      return {
        ...serializeModule(m, stoppedByTransport),
        sends: (m.sends ?? []).map((s) => ({ fx: index.has(s.fx) ? index.get(s.fx) : null, level: s.level })),
        ...(busSends.every(emptyBusSend) ? {} : { busSends }),
        ...(busIndex.has(m.output) ? { output: busIndex.get(m.output) } : {}),
        ...(m.muted === true ? { muted: true } : {}),
      };
    }),
    // Members are saved as positions in `modules`, so the scene does not depend on module ids.
    ...(seq
      ? {
        sequence: {
          name: seq.name,
          loop: seq.loop,
          unit: seq.unit,
          parts: seq.parts.map((p) => ({ name: p.name, duration: p.duration, modules: p.modules.filter((id) => position.has(id)).map((id) => position.get(id)) })),
        },
      }
      : {}),
  };
}

/** A sequence from untrusted data: `remap` turns saved module positions into positions in the cleaned scene. Null when unusable. */
function cleanSequence(raw, remap, problems) {
  if (!isObj(raw) || !Array.isArray(raw.parts)) {
    problems.push('sequence: nothing usable in it');
    return null;
  }
  if (raw.parts.length > MAX_PARTS) problems.push(`sequence: only the first ${MAX_PARTS} parts are used`);
  const unit = cleanUnit(raw.unit);
  const parts = raw.parts.slice(0, MAX_PARTS).map((p, i) => {
    const o = isObj(p) ? p : {};
    const members = [];
    if (Array.isArray(o.modules)) {
      for (const x of o.modules.slice(0, MAX_MODULES * 2)) {
        if (Number.isInteger(x) && remap.has(x) && !members.includes(remap.get(x))) members.push(remap.get(x));
      }
    }
    return { name: cleanName(o.name, `part ${i + 1}`), duration: cleanDuration(o.duration, unit), modules: members };
  });
  return { name: cleanName(raw.name, 'sequence'), loop: raw.loop === true, unit, parts };
}

function cleanPitchConfig(c) {
  if (!isObj(c)) return undefined;
  const out = { mode: c.mode === 'notes' ? 'notes' : 'scale' };
  if (ROOTS.includes(c.root)) out.root = c.root;
  if (Object.hasOwn(SCALES, c.scale)) out.scale = c.scale;
  if (isNum(c.octaves)) out.octaves = clamp(Math.round(c.octaves), 1, 4);
  if (isNum(c.octave)) out.octave = clamp(Math.round(c.octave), -3, 3);
  if (typeof c.notes === 'string') out.notes = c.notes.slice(0, 200);
  return out;
}

function cleanEnv(e) {
  if (!isObj(e)) return undefined;
  const env = { ...DEFAULT_ENV };
  for (const k of ['a', 'd', 'r']) if (isNum(e[k])) env[k] = clamp(e[k], 0, 5);
  if (isNum(e.s)) env.s = clamp(e.s, 0, 1);
  return env;
}

function cleanModuleParams(type, p) {
  const out = {};
  if (!isObj(p)) return out;
  for (const k of NUMBER_KEYS[type]) if (isNum(p[k])) out[k] = p[k];
  if ((p.evolution === 'drift' || p.evolution === 'walk') && type !== 'drone' && type !== 'synth') out.evolution = p.evolution;
  if (type !== 'rhythmic') {
    const pc = cleanPitchConfig(p.pitchConfig);
    if (pc) out.pitchConfig = pc;
    // A melodic module or a drone has the three oscillators (an older scene: `wave`, `wave2`, `mix`, `detune`); a scene without any
    // of those keeps the module's defaults.
    if (type !== 'synth' && ['oscs', 'wave', 'wave2', 'mix', 'detune'].some((k) => k in p)) out.oscs = moduleOscs(p, type === 'drone' ? 'sine' : 'triangle');
  }
  if (type === 'synth') {
    if (Array.isArray(p.oscs)) out.oscs = cleanOscs(p.oscs);
    if (isNum(p.octave)) out.octave = clamp(Math.round(p.octave), -2, 2);
    const env = cleanEnv(p.env);
    if (env) out.env = env;
  }
  if (type === 'melodic') {
    if (typeof p.rhythm === 'string') out.rhythm = p.rhythm.slice(0, MAX_PATTERN);
    const env = cleanEnv(p.env);
    if (env) out.env = env;
  }
  if (type === 'rhythmic' && isObj(p.voices)) {
    const voices = {};
    for (const d of ['kick', 'snare', 'hat']) if (typeof p.voices[d] === 'string') voices[d] = p.voices[d].slice(0, MAX_PATTERN);
    if (Object.keys(voices).length) out.voices = voices;
  }
  if (type === 'rhythmic' && isObj(p.sounds)) out.sounds = cleanSounds(p.sounds);
  if (type === 'rhythmic' && isObj(p.rotation)) out.rotation = cleanRotation(p.rotation, out.voices);
  if (type === 'rhythmic' && isObj(p.mute)) {
    out.mute = Object.fromEntries(['kick', 'snare', 'hat'].map((d) => [d, p.mute[d] === true]));
  }
  if (type === 'drone' && typeof p.rootNote === 'string') out.rootNote = p.rootNote.slice(0, 8);
  return out;
}

/**
 * One module from untrusted data, or null when it is not an object or of an unknown type.
 * `fxRemap` / `busRemap` turn saved effect / bus positions into positions of the scene being built; without one every such send
 * is empty. `busSends` and `muted` are left out when they are the defaults (all bus sends empty, not muted), as serializeScene does.
 */
export function cleanModule(m, fxRemap = new Map(), busRemap = new Map()) {
  if (!isObj(m) || !MODULE_TYPES.includes(m.type)) return null;
  const given = Array.isArray(m.sends) ? m.sends.slice(0, SLOTS) : [];
  const sends = Array.from({ length: SLOTS }, (_, s) => {
    const x = isObj(given[s]) ? given[s] : {};
    return {
      fx: Number.isInteger(x.fx) && fxRemap.has(x.fx) ? fxRemap.get(x.fx) : null,
      level: isNum(x.level) ? clampLevel(x.level) : DEFAULT_SEND_LEVEL,
    };
  });
  const givenBus = Array.isArray(m.busSends) ? m.busSends.slice(0, BUS_SLOTS) : [];
  const busSends = Array.from({ length: BUS_SLOTS }, (_, s) => {
    const x = isObj(givenBus[s]) ? givenBus[s] : {};
    return {
      bus: Number.isInteger(x.bus) && busRemap.has(x.bus) ? busRemap.get(x.bus) : null,
      level: isNum(x.level) ? clampLevel(x.level) : 0,
    };
  });
  return {
    type: m.type,
    name: cleanName(m.name, m.type),
    params: cleanModuleParams(m.type, m.params),
    volume: isNum(m.volume) ? clampVolume(m.volume) : 1,
    pan: isNum(m.pan) ? clampPan(m.pan) : 0,
    running: typeof m.running === 'boolean' ? m.running : true,
    sends,
    ...(busSends.every(emptyBusSend) ? {} : { busSends }),
    ...(Number.isInteger(m.output) && busRemap.has(m.output) ? { output: busRemap.get(m.output) } : {}), // the master when missing
    ...(m.muted === true ? { muted: true } : {}),
  };
}

/** One effect (scene effect or insert) from untrusted data, or null when it is not an object of a known type. */
function cleanEffect(e) {
  if (!isObj(e) || !FX_TYPES.includes(e.type)) return null;
  const params = {};
  if (isObj(e.params)) {
    for (const [k, v] of Object.entries(e.params)) {
      const n = clampFxParam(e.type, k, v);
      if (n !== null) params[k] = n;
    }
  }
  return { type: e.type, name: cleanName(e.name, e.type), enabled: typeof e.enabled === 'boolean' ? e.enabled : true, params };
}

/** An insert chain from untrusted data: at most MAX_INSERTS effects of known types; `where` names it in `problems`. */
function cleanInserts(raw, where, problems) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (const [i, e] of raw.entries()) {
    if (out.length >= MAX_INSERTS) {
      problems.push(`${where}: only the first ${MAX_INSERTS} inserts are used`);
      break;
    }
    const clean = cleanEffect(e);
    if (clean) out.push(clean);
    else problems.push(`${where} insert ${i + 1}: unknown type`);
  }
  return out;
}

/** Normalizes untrusted scene data; unusable parts are dropped and reported in `problems`. */
export function validateScene(data) {
  const problems = [];
  if (!isObj(data) || data.version !== 1) return { scene: null, problems: ['not a version 1 scene'] };

  const remap = new Map(); // old effect index -> new index
  const effects = [];
  let effectsCapped = false;
  (Array.isArray(data.effects) ? data.effects : []).forEach((e, i) => {
    if (effects.length >= MAX_EFFECTS) {
      if (!effectsCapped) problems.push(`only the first ${MAX_EFFECTS} effects are used`);
      effectsCapped = true;
      return;
    }
    const clean = cleanEffect(e);
    if (!clean) {
      problems.push(`effect ${i + 1}: unknown type`);
      return;
    }
    remap.set(i, effects.length);
    effects.push(clean);
  });

  const busRemap = new Map(); // saved bus position -> position after cleaning
  const buses = [];
  if (data.buses !== undefined && !Array.isArray(data.buses)) problems.push('buses: nothing usable in them');
  const rawBuses = Array.isArray(data.buses) ? data.buses : [];
  if (rawBuses.length > MAX_BUSES) problems.push(`only the first ${MAX_BUSES} buses are used`);
  rawBuses.slice(0, MAX_BUSES).forEach((b, i) => {
    if (!isObj(b)) {
      problems.push(`bus ${i + 1}: not a bus`);
      return;
    }
    busRemap.set(i, buses.length);
    buses.push({
      name: cleanName(b.name, `bus ${String.fromCharCode(65 + buses.length)}`),
      volume: isNum(b.volume) ? clampVolume(b.volume) : 1,
      pan: isNum(b.pan) ? clampPan(b.pan) : 0,
      muted: b.muted === true,
      effects: cleanInserts(b.effects, `bus ${i + 1}`, problems),
    });
  });

  let master = null;
  if (data.master !== undefined) {
    if (!isObj(data.master)) problems.push('master: nothing usable in it');
    const raw = isObj(data.master) ? data.master : {};
    const volume = isNum(raw.volume) ? clampVolume(raw.volume) : DEFAULT_MASTER_VOLUME;
    const inserts = cleanInserts(raw.effects, 'master', problems);
    const limiterOff = raw.limiter === false;
    if (volume !== DEFAULT_MASTER_VOLUME || inserts.length || limiterOff) master = { volume, effects: inserts, ...(limiterOff ? { limiter: false } : {}) };
  }

  const modules = [];
  const moduleRemap = new Map(); // saved module position -> position after cleaning
  let modulesCapped = false;
  (Array.isArray(data.modules) ? data.modules : []).forEach((m, i) => {
    if (modules.length >= MAX_MODULES) {
      if (!modulesCapped) problems.push(`only the first ${MAX_MODULES} modules are used`);
      modulesCapped = true;
      return;
    }
    const clean = cleanModule(m, remap, busRemap);
    if (!clean) {
      problems.push(`module ${i + 1}: unknown type`);
      return;
    }
    moduleRemap.set(i, modules.length);
    modules.push(clean);
  });

  if (!effects.length && !modules.length) return { scene: null, problems: [...problems, 'scene is empty'] };
  const sequence = data.sequence === undefined ? null : cleanSequence(data.sequence, moduleRemap, problems);
  const tempo = isObj(data.tempo) ? cleanTempo(data.tempo) : null; // older scenes have none
  const key = isObj(data.key) ? cleanKey(data.key) : null;
  return {
    scene: { version: 1, effects, ...(buses.length ? { buses } : {}), ...(master ? { master } : {}), modules, ...(sequence ? { sequence } : {}), ...(tempo ? { tempo } : {}), ...(key?.on ? { key } : {}) },
    problems,
  };
}

const FACTORIES = { melodic: createMelodicModule, rhythmic: createRhythmicModule, drone: createDroneModule, synth: createSynthModule };

function applyParams(m, params) {
  for (const [key, value] of Object.entries(params)) {
    if (m.type === 'rhythmic' && key === 'voices') {
      for (const [drum, pattern] of Object.entries(value)) m.setParam(`voice:${drum}`, pattern);
    } else if (m.type === 'rhythmic' && key === 'rotation') {
      for (const [drum, n] of Object.entries(value)) m.setParam(`rotation:${drum}`, n);
    } else if (m.type === 'rhythmic' && key === 'sounds') {
      for (const [drum, n] of Object.entries(value)) m.setParam(`sound:${drum}`, n);
    } else if (m.type === 'rhythmic' && key === 'mute') {
      for (const [drum, on] of Object.entries(value)) m.setParam(`mute:${drum}`, on);
    } else {
      m.setParam(key, value);
    }
  }
}

/**
 * Builds one module from cleaned data (see cleanModule) and adds it to the engine: parameters, name, volume, pan,
 * sends (`fxs` are the effects built so far, by saved position), bus sends and the bus output (`buses` likewise), mute and the running state.
 * A module that cannot be finished is removed again and the error is thrown. The caller adds the panel.
 */
export function addModuleFromData(engine, e, { fxs = [], buses = [], stopped = false } = {}) {
  const m = FACTORIES[e.type]();
  applyParams(m, e.params);
  m.name = e.name;
  engine.addModule(m);
  try {
    engine.setVolume(m, e.volume);
    engine.setPan(m, e.pan);
    e.sends.forEach((s, slot) => engine.setSend(m, slot, { fx: fxs[s.fx]?.id ?? null, level: s.level }));
    (e.busSends ?? []).forEach((s, slot) => engine.setBusSend(m, slot, { bus: buses[s.bus]?.id ?? null, level: s.level }));
    if (e.output !== undefined && buses[e.output]) engine.setOutput(m, buses[e.output].id);
    if (e.muted) engine.setMuted(m, true);
    if (!e.running) engine.setRunning(m, false); // a mute; not toggle: a module registered while [stop all] is active is stopped already
    if (stopped) engine.haltModule(m); // built switched off: [play all] starts it
  } catch (err) {
    try { engine.removeModule(m.id); } catch { /* already gone */ }
    throw err;
  }
  return m;
}

/** Adds saved inserts to an insert chain; one that cannot be built is skipped and reported as `${where} insert N (type)`. */
function addInserts(chain, inserts, where, skipped) {
  inserts.forEach((e, i) => {
    let item = null;
    try {
      item = chain.add(e.type, e.params);
      item.name = e.name;
      if (!e.enabled) chain.setEnabled(item.id, false);
    } catch {
      if (item) {
        try { chain.remove(item.id); } catch { /* already gone */ }
      }
      skipped.push(`${where} insert ${i + 1} (${e.type})`);
    }
  });
}

/**
 * Replaces the current setup with a validated scene.
 * `ui` = { clear(), addFxPanel(fx), addModulePanel(m), addBusPanel?(bus), addSequencePanel?(sequence) }; clear() must remove every
 * module, effect, bus and the sequence, and reset the master (volume 0.8, no inserts).
 * `stopped` builds every module switched off, to be started by hand.
 * Parts that fail to build are skipped (and reported), never left half-built.
 */
export function applyScene(engine, scene, ui, { stopped = false } = {}) {
  const skipped = [];
  ui.clear();
  engine.setKey(scene.key ?? DEFAULT_KEY); // set before the modules are built, they are put into it as they are added
  engine.setTempo(scene.tempo ?? DEFAULT_TEMPO); // a scene without a tempo plays at the modules' own
  if (engine.isStopped()) engine.playAll(); // a leftover [stop all] would otherwise start the new modules stopped

  const fxs = scene.effects.map((e, i) => {
    let fx = null;
    try {
      fx = engine.addEffect(e.type, e.params);
      fx.name = e.name;
      if (!e.enabled) engine.setFxEnabled(fx, false);
      ui.addFxPanel(fx);
      return fx;
    } catch {
      if (fx) {
        try { engine.removeEffect(fx.id); } catch { /* already gone */ }
      }
      skipped.push(`effect ${i + 1} (${e.type})`);
      return null;
    }
  });

  const buses = (scene.buses ?? []).map((b, i) => {
    let bus = null;
    try {
      bus = engine.addBus(b.name);
      engine.setBusVolume(bus, b.volume);
      engine.setBusPan(bus, b.pan);
      if (b.muted) engine.setBusMute(bus, true);
      addInserts(bus.chain, b.effects, `bus ${i + 1}`, skipped);
      ui.addBusPanel?.(bus);
      return bus;
    } catch {
      if (bus) {
        try { engine.removeBus(bus.id); } catch { /* already gone */ }
      }
      skipped.push(`bus ${i + 1} (${b.name})`);
      return null;
    }
  });

  // A scene without a master has the default one, which clear() left.
  if (scene.master) {
    try {
      engine.setMasterVolume(scene.master.volume);
      engine.masterBus.setLimiter(scene.master.limiter !== false);
      addInserts(engine.masterBus.chain, scene.master.effects, 'master', skipped);
    } catch {
      skipped.push('master');
    }
  }

  const built = []; // scene module position -> id of the module that was built (undefined when it failed)
  scene.modules.forEach((e, i) => {
    let m = null;
    try {
      m = addModuleFromData(engine, e, { fxs, buses, stopped });
      ui.addModulePanel(m);
      built[i] = m.id;
    } catch {
      if (m) {
        try { engine.removeModule(m.id); } catch { /* already gone */ }
      }
      skipped.push(`module ${i + 1} (${e.type})`);
    }
  });

  if (scene.sequence) {
    try {
      const { name, loop, unit, parts } = scene.sequence;
      const sequence = engine.addSequence({
        name,
        loop,
        unit,
        parts: parts.map((p) => ({ name: p.name, duration: p.duration, modules: p.modules.map((i) => built[i]).filter((id) => id !== undefined) })),
      });
      ui.addSequencePanel?.(sequence);
    } catch {
      skipped.push('sequence');
    }
  }
  return { skipped };
}
