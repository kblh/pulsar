import { createBusMix, createMasterMix, stripState } from './module-mix.js';
import { createCardViz } from './card-viz.js';
import { createSwitch } from './switch.js';
import { createPedal } from './pedal.js';
import { createCard } from './card.js';
import { iconButton } from './icons.js';
import { MAX_BUSES } from './buses.js';
import { MAX_INSERTS } from './insert-chain.js';
import { FX_TYPES, FX_NEEDS_WORKLET } from './fx.js';
import { FX_LABELS } from './fx-fields.js';
import { outputOptions, busSig } from './sends.js';
import { makeReorderable, moveTarget, dragHandle, reorderCards } from './reorder.js';

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

export { stripState, moveTarget }; // `moveTarget`: one step up or down, shared with every reorderable list (js/reorder.js)

/**
 * Add an insert once the audio is up. Never rejects: a failed resume is said; a chain disposed meanwhile (its bus was
 * deleted while waiting) gets nothing and nothing is said. Resolves whether the insert was added.
 */
export async function addInsert({ engine, chain, type, say }) {
  if (chain.disposed) return false;
  if (chain.items.length >= MAX_INSERTS) {
    say(`at most ${MAX_INSERTS} inserts`);
    return false;
  }
  try {
    await engine.resume();
    await engine.ready; // the bitcrusher needs its worklet
  } catch {
    say('could not start the audio');
    return false;
  }
  if (chain.disposed) return false;
  try {
    chain.add(type);
    return true;
  } catch {
    say('could not add the effect');
    return false;
  }
}

/**
 * The detail card of an insert chain (a bus or the master): a pedal per insert with its bypass switch, up / down and
 * remove, and an add select. It rebuilds itself whenever the chain's items change (an add, a move, a scene load).
 */
function chainCard({ engine, chain, title, kind, nameEditor, actions = [], detail, say, extra = [], lead = [], mix = null, bg = null, grip = false }) {
  const list = el('div', { className: 'inserts' });
  const add = el('select', { className: 'insert-add' });
  add.setAttribute('aria-label', 'add an insert');
  const types = () => FX_TYPES.filter((t) => !FX_NEEDS_WORKLET.includes(t) || engine.hasWorklet());
  const fillAdd = () => add.replaceChildren(el('option', { value: '', textContent: 'add an insert' }),
    ...types().map((t) => el('option', { value: t, textContent: FX_LABELS[t] ?? t })));
  add.onfocus = fillAdd; // the worklet may load after the card is built
  fillAdd();
  add.onchange = () => {
    const type = add.value;
    add.value = '';
    if (type) addInsert({ engine, chain, type, say });
  };
  const card = createCard({
    kind: `chain ${kind}`, title: title(), iconName: kind === 'master' ? 'sound' : 'fx', nameEditor, actions, detail, lead, mix, bg, grip,
    body: [el('div', { className: 'chain-body' }, ...extra, list, el('div', { className: 'insert-add-row' }, add))],
  });
  let sig = null;
  let rows = [];
  let disposeReorder = () => {};
  const rebuild = () => {
    disposeReorder();
    rows = chain.items.map((item, i) => {
      const flip = () => chain.setEnabled(item.id, !item.enabled);
      const pedal = createPedal({ fx: item.fx, setParam: (k, v) => chain.setParam(item.id, k, v), onToggle: flip });
      const bypass = createSwitch({ label: 'insert on', on: item.enabled, onToggle: flip });
      const steps = el('span', { className: 'reorder-steps' });
      const head = el('div', { className: 'insert-head' },
        dragHandle(), el('span', { className: 'insert-num', textContent: String(i + 1) }), bypass.node, steps,
        iconButton('trash', { label: 'remove', onClick: () => chain.remove(item.id) }));
      const node = el('div', { className: 'insert' }, head, pedal.node);
      node.dataset.id = item.id;
      list.append(node);
      return { item, pedal, bypass, node, steps };
    });
    // the order is the signal path here, so a move is heard; the list rebuilds on the next update and keeps the focus
    disposeReorder = makeReorderable(list, {
      handleSelector: '.drag-handle',
      rows: rows.map((r) => r.node),
      controlsIn: (row, i) => rows[i].steps,
      focusFollows: false,
      onMove: (from, to) => chain.move(from, to),
    });
  };
  return {
    card,
    /** Drop the reorder listeners (a pending drag, the capture-phase Escape) before the card is thrown away. */
    dispose() {
      disposeReorder();
      disposeReorder = () => {};
    },
    update() {
      card.setTitle(title());
      const s = chain.items.map((it) => it.id).join();
      if (s !== sig) {
        sig = s;
        // a move rebuilds the list: keep the focus on the moved insert's same button (or its first usable one)
        const a = document.activeElement;
        const keepId = list.contains(a) ? a.closest('.insert')?.dataset.id : null;
        const keepLabel = keepId ? a.getAttribute('aria-label') : null;
        list.replaceChildren();
        rebuild();
        const moved = keepId ? [...list.children].find((n) => n.dataset.id === keepId) : null;
        if (moved) (moved.querySelector(`.insert-head button[aria-label="${keepLabel}"]:not(:disabled)`) ?? moved.querySelector('.reorder-steps button:not(:disabled)') ?? moved.querySelector('.insert-head button:not(:disabled)'))?.focus();
      }
      for (const { item, pedal, bypass } of rows) {
        pedal.setEnabled(item.enabled);
        bypass.set(item.enabled);
      }
    },
  };
}

/**
 * The buses section: a card per bus and the master (always there), then an add-bus button. A card carries the channel's own
 * [M] [S], volume and pan like a module card, with an animated background that follows its level; it opens a detail
 * with the insert chain. `update(dt)` runs every frame: it adds and removes cards as buses come and go and paints states.
 */
export function mountMixer({ engine, container, detail, say, nameEditor }) {
  const chains = new Map(); // bus id -> { card, update, bus, mix, viz }

  const limiter = createSwitch({ label: 'limiter', on: engine.masterBus.limiter, onToggle: () => engine.masterBus.setLimiter(!engine.masterBus.limiter) });
  const limiterRow = el('div', { className: 'limiter-row' }, el('span', { textContent: 'limiter' }), limiter.node);
  const masterMix = createMasterMix(engine);
  const masterViz = createCardViz('bus');
  const master = chainCard({
    engine, chain: engine.masterBus.chain, title: () => 'master', kind: 'master', nameEditor: el('span', { textContent: 'master' }), detail, say,
    extra: [limiterRow], lead: masterMix.lead, mix: masterMix.row, bg: masterViz.node,
  });
  container.append(master.card.node);

  function addBusPanel(bus) {
    if (chains.has(bus.id)) return;
    // the name editor works on a stand-in, so a rename goes through the engine (which cleans it)
    const named = { get name() { return bus.name; }, set name(v) { engine.renameBus(bus, v); }, get type() { return bus.name; } };
    const mix = createBusMix(engine, bus);
    const viz = createCardViz('bus');
    const entry = chainCard({
      engine, chain: bus.chain, title: () => bus.name, kind: 'bus', nameEditor: nameEditor(named), detail, say,
      actions: [iconButton('trash', { label: 'delete bus', onClick: () => removeBusPanel(bus.id) })],
      lead: mix.lead, mix: mix.row, bg: viz.node, grip: true,
    });
    entry.card.node.dataset.id = String(bus.id);
    chains.set(bus.id, { ...entry, bus, mix, viz });
    container.append(entry.card.node);
  }

  function removeBusPanel(id) {
    const entry = chains.get(id);
    if (entry) {
      if (detail.current() === entry.card) detail.close();
      entry.dispose();
      entry.card.node.remove();
      chains.delete(id);
    }
    if (engine.buses.some((b) => b.id === id)) engine.removeBus(id);
  }

  const addBusBtn = iconButton('plus', { label: 'add bus', className: 'section-add' });
  addBusBtn.onclick = async () => {
    if (engine.buses.length >= MAX_BUSES) return void say(`at most ${MAX_BUSES} buses`);
    try {
      await engine.resume();
    } catch {
      return void say('could not start the audio');
    }
    if (engine.buses.length >= MAX_BUSES) return void say(`at most ${MAX_BUSES} buses`);
    try { addBusPanel(engine.addBus()); } catch { say('could not add the bus'); }
  };

  reorderCards(container, engine.buses); // the master has no id on its node, so it stays first
  container.parentElement?.querySelector('.section-title')?.append(addBusBtn); // the plus sits in the section title like the others

  let t0 = performance.now();
  return {
    addBusPanel,
    removeBusPanel,
    update(dt) {
      // buses the engine no longer has (or got without a panel) are brought in line first
      for (const id of [...chains.keys()]) if (!engine.buses.some((b) => b.id === id)) removeBusPanel(id);
      for (const bus of engine.buses) addBusPanel(bus);
      const t = (performance.now() - t0) / 1000;
      const m = masterMix.update(engine.anySolo());
      master.card.node.classList.toggle('stopped', m);
      masterViz.update(t, dt, { active: !m, level: engine.masterLevel() });
      master.update();
      limiter.set(engine.masterBus.limiter);
      for (const c of chains.values()) {
        const silenced = c.mix.update();
        c.card.node.classList.toggle('stopped', silenced);
        c.viz.update(t, dt, { active: !silenced, level: engine.busLevel(c.bus) });
        c.update();
      }
    },
  };
}
