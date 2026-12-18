import { createEffect } from './fx.js';

export const MAX_INSERTS = 6;
const RELINK_MS = 40; // long enough for the 20 ms gate ramp to reach silence
const RAMP = 0.02; // seconds

/**
 * A series of effect inserts between `input` and `output`. Each stage keeps the dry signal (in -> out) and adds the
 * effect's own output, so a bypassed insert is transparent. An empty chain is just input -> output.
 */
export function createInsertChain(ctx, input, output) {
  const items = [];
  const stages = new Map(); // item id -> { inG, outG }
  let counter = 0;
  let timer = null;
  let first = output; // what `input` currently connects to

  const ramp = (g, v) => g.gain.setTargetAtTime(v, ctx.currentTime, RAMP / 4);

  function stageOf(item) {
    let s = stages.get(item.id);
    if (!s) {
      s = { inG: ctx.createGain(), outG: ctx.createGain() };
      stages.set(item.id, s);
    }
    return s;
  }

  function rebuild() {
    timer = null;
    input.disconnect(first);
    for (const s of stages.values()) { s.inG.disconnect(); s.outG.disconnect(); }
    for (const [id, s] of [...stages]) {
      if (items.some((i) => i.id === id)) continue;
      stages.delete(id);
    }
    for (const it of items) {
      const s = stageOf(it);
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

  /** Ramp every stage output to silence, then rewire in `items` order. Calls inside the window share one rewire. */
  function relink() {
    if (timer !== null) return;
    for (const s of stages.values()) ramp(s.outG, 0);
    timer = setTimeout(rebuild, RELINK_MS);
  }

  /** Empty <-> non-empty has an unbroken dry path, so it can rewire at once. */
  function relinkNow() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    rebuild();
  }

  input.connect(output);

  const find = (id) => items.find((i) => i.id === id);

  return {
    items,
    add(type, params) {
      if (items.length >= MAX_INSERTS) throw new Error('too many inserts');
      const fx = createEffect(ctx, type, params);
      const item = { id: `i${++counter}`, type, name: type, fx, enabled: true };
      const wasEmpty = items.length === 0;
      items.push(item);
      if (wasEmpty) relinkNow(); else relink();
      return item;
    },
    remove(id) {
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) return;
      const [item] = items.splice(i, 1);
      item.fx.dispose();
      setTimeout(() => item.fx.disconnect(), item.fx.tailMs());
      if (items.length === 0) relinkNow(); else relink();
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
      if (timer !== null) { clearTimeout(timer); timer = null; }
      const gone = items.splice(0);
      for (const it of gone) { it.fx.dispose(); setTimeout(() => it.fx.disconnect(), it.fx.tailMs()); }
      rebuild();
    },
  };
}
