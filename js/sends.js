import { createEffect } from './fx.js';
import { clampLevel } from './mix.js';

/** Effect slots per module. */
export const SLOTS = 5;
/** Bus send slots per module. */
export const BUS_SLOTS = 3;

/** The options of a bus-send select: a dash (no bus) and one per bus. */
export const busOptions = (buses) => [{ value: '', text: '—' }, ...buses.map((b) => ({ value: b.id, text: b.name }))];
/** The options of a module's output select: the master and one per bus. */
export const outputOptions = (buses) => [{ value: '', text: 'master' }, ...buses.map((b) => ({ value: b.id, text: b.name }))];
/** Changes when a bus comes, goes or is renamed (the cue to refill bus-send selects). */
export const busSig = (buses) => buses.map((b) => `${b.id}:${b.name}`).join();
const DEFAULT_LEVEL = 0.3;
const BUS_DEFAULT_LEVEL = 0; // a bus send adds to the direct output: silent until raised
const RETIRE_MS = 150; // long enough for a send's ramp to reach silence
const TAIL_PAD_MS = 100;

/**
 * Effects, the module -> effect sends and the module -> bus sends. Owns the effect instances and every send gain;
 * `buses` (from createBuses) is only looked up, never changed.
 */
export function createRouting(ctx, master, buses = null) {
  const effects = [];
  const attached = new Map(); // module id -> { m, mix, active: [null | { fxId, send }], busActive: [null | { busId, send }] }
  let counter = 0;

  function retire(entry) {
    entry.send.setLevel(0);
    setTimeout(() => entry.send.disconnect(), RETIRE_MS);
  }

  function setSend(m, slot, patch = {}) {
    const a = attached.get(m.id);
    if (!a || !Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return;
    const s = m.sends[slot];
    const levelChanged = 'level' in patch;
    if (levelChanged) s.level = clampLevel(patch.level);
    if ('fx' in patch) s.fx = effects.some((e) => e.id === patch.fx) ? patch.fx : null;

    let cur = a.active[slot];
    if (cur && cur.fxId !== s.fx) {
      retire(cur);
      cur = a.active[slot] = null;
    }
    if (!cur && s.fx) {
      const fx = effects.find((e) => e.id === s.fx);
      cur = a.active[slot] = { fxId: s.fx, send: a.mix.send(fx.input) };
      cur.send.setLevel(s.level);
    } else if (cur && levelChanged) {
      cur.send.setLevel(s.level);
    }
  }

  function setBusSend(m, slot, patch = {}) {
    const a = attached.get(m.id);
    if (!a || !Number.isInteger(slot) || slot < 0 || slot >= BUS_SLOTS) return;
    const s = m.busSends[slot];
    const levelChanged = 'level' in patch;
    if (levelChanged) s.level = clampLevel(patch.level);
    if ('bus' in patch) s.bus = buses?.get(patch.bus) ? patch.bus : null;

    let cur = a.busActive[slot];
    if (cur && cur.busId !== s.bus) {
      retire(cur);
      cur = a.busActive[slot] = null;
    }
    if (!cur && s.bus) {
      cur = a.busActive[slot] = { busId: s.bus, send: a.mix.send(buses.get(s.bus).input) };
      cur.send.setLevel(s.level);
    } else if (cur && levelChanged) {
      cur.send.setLevel(s.level);
    }
  }

  /** Where the module's direct output goes: a bus id, or null for the master. An unknown bus means the master. */
  function setOutput(m, busId) {
    const a = attached.get(m.id);
    if (!a) return;
    const bus = busId ? buses?.get(busId) : null;
    m.output = bus ? bus.id : null;
    a.mix.route(bus ? bus.input : master);
  }

  /** Swaps two effect send slots; the live send gains move with their data, so nothing is heard. */
  function moveSend(m, from, to) {
    const a = attached.get(m.id);
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < SLOTS;
    if (!a || !ok(from) || !ok(to) || from === to) return;
    [m.sends[from], m.sends[to]] = [m.sends[to], m.sends[from]];
    [a.active[from], a.active[to]] = [a.active[to], a.active[from]];
  }

  return {
    effects,
    addEffect(type, params) {
      const fx = createEffect(ctx, type, params);
      fx.id = `fx${++counter}`;
      fx.name = type;
      fx.output.connect(master);
      effects.push(fx);
      return fx;
    },
    setFxParam: (fx, key, value) => fx.setParam(key, value),
    setFxEnabled: (fx, on) => fx.setEnabled(on),
    removeEffect(id) {
      const i = effects.findIndex((e) => e.id === id);
      if (i < 0) return;
      const fx = effects[i];
      for (const { m } of attached.values()) {
        m.sends.forEach((s, slot) => {
          if (s.fx === id) setSend(m, slot, { fx: null });
        });
      }
      effects.splice(i, 1);
      fx.dispose();
      setTimeout(() => fx.disconnect(), fx.tailMs() + TAIL_PAD_MS);
    },
    attach(m, mix) {
      m.sends = Array.from({ length: SLOTS }, () => ({ fx: null, level: DEFAULT_LEVEL }));
      m.busSends = Array.from({ length: BUS_SLOTS }, () => ({ bus: null, level: BUS_DEFAULT_LEVEL }));
      m.output = null; // the master
      attached.set(m.id, { m, mix, active: Array(SLOTS).fill(null), busActive: Array(BUS_SLOTS).fill(null) });
    },
    detach(m) {
      const a = attached.get(m.id);
      if (!a) return;
      for (const entry of [...a.active, ...a.busActive]) entry?.send.disconnect();
      attached.delete(m.id);
    },
    setSend,
    setBusSend,
    setOutput,
    moveSend,
    /** Clears every module's bus sends that point at `busId` and sends its modules back to the master (call before the bus goes away). */
    clearBus(busId) {
      for (const { m } of attached.values()) {
        if (m.output === busId) setOutput(m, null);
        m.busSends.forEach((s, slot) => {
          if (s.bus === busId) setBusSend(m, slot, { bus: null });
        });
      }
    },
  };
}
