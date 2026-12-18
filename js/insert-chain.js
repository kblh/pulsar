import { createEffect } from './fx.js';

export const MAX_INSERTS = 6;
const RELINK_MS = 40; // long enough for the 20 ms gate ramp to reach silence (or to come back up)
const RAMP = 0.02; // seconds
const TAIL_PAD_MS = 100; // after an effect's tail, before its nodes are disconnected

/**
 * A series of effect inserts between `input` and `output`. Each stage keeps the dry signal (in -> out) and adds the
 * effect's own output, so a bypassed insert is transparent. An empty chain is just input -> output.
 *
 * Reordering and removing inside a non-empty chain go through a short gate: every stage output ramps to silence, the
 * stages are rewired once (rapid calls share one rewire) and ramp back up. Going empty needs no gate: the dry path
 * moves to input -> output at the same level, and the removed stages stay wired to `output` (with nothing feeding
 * them) until the effects' tails have faded.
 */
export function createInsertChain(ctx, input, output) {
  const items = [];
  const stages = new Map(); // item id -> { inG, outG, tail }
  let counter = 0;
  let timer = null;
  let gated = false; // the stage outputs are ramping to silence for a pending rewire
  let disposed = false;
  let first = output; // what `input` currently connects to

  const ramp = (g, v) => g.gain.setTargetAtTime(v, ctx.currentTime, RAMP / 4);

  function stageOf(item, silent = false) {
    let s = stages.get(item.id);
    if (!s) {
      s = { inG: ctx.createGain(), outG: ctx.createGain(), tail: 0 };
      if (silent) s.outG.gain.value = 0; // born inside a gate: comes in with the ramp, not with a jump
      stages.set(item.id, s);
    }
    return s;
  }

  function rebuild(afterGate = false) {
    input.disconnect(first);
    for (const s of stages.values()) { s.inG.disconnect(); s.outG.disconnect(); }
    for (const [id] of [...stages]) {
      if (!items.some((i) => i.id === id)) stages.delete(id); // removed during the gate: already silent
    }
    for (const it of items) {
      const s = stageOf(it, afterGate);
      s.inG.connect(s.outG);
      s.inG.connect(it.fx.input);
      it.fx.output.connect(s.outG);
    }
    items.forEach((it, i) => {
      const next = items[i + 1];
      stages.get(it.id).outG.connect(next ? stages.get(next.id).inG : output);
    });
    first = items.length ? stages.get(items[0].id).inG : output;
    input.connect(first);
    for (const it of items) ramp(stages.get(it.id).outG, 1);
  }

  /** The chain is empty: dry goes straight through; the old stages carry only the fading tails, then are dropped. */
  function goEmpty() {
    input.disconnect(first);
    input.connect(output);
    first = output;
    const old = [...stages.values()];
    stages.clear();
    if (!old.length) return;
    const tail = Math.max(...old.map((s) => s.tail));
    setTimeout(() => {
      for (const s of old) { s.inG.disconnect(); s.outG.disconnect(); }
    }, tail + TAIL_PAD_MS);
  }

  function settle() {
    timer = null;
    gated = false;
    if (items.length) rebuild(true); else goEmpty();
  }

  /** Ramp every stage output to silence, then rewire in `items` order. Calls inside the window share one rewire. */
  function relink() {
    for (const s of stages.values()) ramp(s.outG, 0);
    if (gated) return;
    if (timer !== null) clearTimeout(timer);
    gated = true;
    timer = setTimeout(settle, RELINK_MS);
  }

  /** Items just became empty. With a gate pending, ramp the stages back up first so the dry path does not jump. */
  function emptied() {
    if (timer === null) { goEmpty(); return; }
    if (!gated) return;
    clearTimeout(timer);
    gated = false;
    for (const s of stages.values()) ramp(s.outG, 1);
    timer = setTimeout(settle, RELINK_MS);
  }

  /** Stop an effect: its return fades over the tail and its stage keeps its wiring until then. */
  function retire(item) {
    const s = stages.get(item.id);
    if (s) s.tail = item.fx.tailMs();
    item.fx.dispose();
    setTimeout(() => item.fx.disconnect(), item.fx.tailMs() + TAIL_PAD_MS);
  }

  input.connect(output);

  const find = (id) => items.find((i) => i.id === id);

  return {
    items,
    get disposed() { return disposed; },
    add(type, params) {
      if (items.length >= MAX_INSERTS) throw new Error('too many inserts');
      const fx = createEffect(ctx, type, params);
      const item = { id: `i${++counter}`, type, name: type, fx, enabled: true };
      const wasEmpty = items.length === 0;
      items.push(item);
      // Empty -> one insert keeps an unbroken dry path, so it can rewire at once (unless a rewire is pending).
      if (wasEmpty && timer === null) rebuild(); else relink();
      return item;
    },
    remove(id) {
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) return;
      const [item] = items.splice(i, 1);
      retire(item);
      if (items.length === 0) emptied(); else relink();
    },
    move(from, to) {
      if (!Number.isInteger(from) || !Number.isInteger(to)) return;
      if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return;
      items.splice(to, 0, items.splice(from, 1)[0]);
      relink();
    },
    setParam(id, key, value) {
      find(id)?.fx.setParam(key, value);
    },
    setEnabled(id, on) {
      const it = find(id);
      if (!it) return;
      it.enabled = !!on;
      it.fx.setEnabled(!!on);
    },
    toData() {
      return items.map((i) => ({ type: i.type, name: i.name, enabled: i.enabled, params: { ...i.fx.params } }));
    },
    dispose() {
      disposed = true;
      const gone = items.splice(0);
      for (const it of gone) retire(it);
      if (gone.length) emptied();
    },
  };
}
