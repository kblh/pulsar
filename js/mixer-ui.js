import { createVuMeter } from './vu-meter.js';
import { createKnob } from './knob.js';
import { createSwitch } from './switch.js';
import { createPedal } from './pedal.js';
import { createCard } from './card.js';
import { iconButton } from './icons.js';
import { snap, toFraction, keyValue } from './hud.js';
import { MAX_BUSES } from './buses.js';
import { MAX_INSERTS } from './insert-chain.js';
import { FX_TYPES, FX_NEEDS_WORKLET } from './fx.js';
import { FX_LABELS } from './fx-fields.js';
import { outputOptions, busSig } from './sends.js';
import { makeReorderable, moveTarget, dragHandle } from './reorder.js';

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/**
 * What a strip shows: `muted` is its own mute; `dimmed` means silenced by a solo elsewhere (mute wins, so a muted strip is
 * never dimmed). `m.solo` here means "heard through a solo" (itself, its bus or one of its modules). The master is solo-safe.
 */
export function stripState(m, anySolo, { soloSafe = false } = {}) {
  const muted = m.muted === true;
  return { muted, dimmed: !muted && !soloSafe && anySolo && m.solo !== true };
}

/** A pointer's height on a vertical fader as 0..1: the top is full, the bottom silence. */
export function faderFraction(clientY, { top, height }) {
  if (!(height > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - (clientY - top) / height));
}

/** Which strips there are, in order: rebuilt when this changes. */
export const stripsSig = (modules, buses) => `${modules.map((m) => m.id).join()}|${buses.map((b) => b.id).join()}`;

export { moveTarget }; // one step up or down, shared with every reorderable list (js/reorder.js)

const pct = (v) => `${Math.round(v * 100)}%`;
const panText = (v) => (v === 0 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);
const FADER = { min: 0, max: 1, step: 0.01 };

/** A vertical volume fader: a `role="slider"` track driven by Pointer Events and keys. `set` does not call `onInput`. */
function createFader({ value, ariaLabel, onInput }) {
  let cur = snap(value, FADER);
  const fill = el('div', { className: 'fader-fill' });
  const track = el('div', { className: 'fader', tabIndex: 0 }, el('div', { className: 'fader-bar' }, fill));
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-orientation', 'vertical');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '1');
  track.setAttribute('aria-label', ariaLabel);
  const valueEl = el('span', { className: 'fader-value' });
  const render = () => {
    fill.style.setProperty('--p', String(toFraction(cur, FADER) * 100));
    track.setAttribute('aria-valuenow', String(cur));
    track.setAttribute('aria-valuetext', pct(cur));
    valueEl.textContent = pct(cur);
  };
  const change = (next) => {
    if (next === cur) return;
    cur = next;
    render();
    onInput(cur);
  };
  const apply = (y) => change(snap(faderFraction(y, track.getBoundingClientRect()), FADER));
  let pointerId = null;
  track.addEventListener('pointerdown', (e) => {
    if (pointerId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pointerId = e.pointerId;
    try { track.setPointerCapture(e.pointerId); } catch { /* a synthetic event */ }
    e.preventDefault();
    track.focus();
    apply(e.clientY);
  });
  track.addEventListener('pointermove', (e) => { if (e.pointerId === pointerId) apply(e.clientY); });
  const end = (e) => { if (e.pointerId === pointerId) pointerId = null; };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) track.addEventListener(t, end);
  track.addEventListener('keydown', (e) => {
    const v = keyValue(e.key, cur, FADER);
    if (v === null) return;
    e.preventDefault();
    change(v);
  });
  render();
  return {
    node: el('div', { className: 'fader-wrap' }, track, valueEl),
    set(v) {
      const n = snap(v, FADER);
      if (n === cur) return;
      cur = n;
      render();
    },
  };
}

/** A letter toggle (M, S) with its state in aria-pressed. */
function letterToggle(letter, onClick) {
  const b = el('button', { type: 'button', className: 'strip-toggle', textContent: letter });
  b.setAttribute('aria-pressed', 'false');
  b.onclick = onClick;
  return b;
}

/**
 * One channel strip. `ch` gives the channel: { kind, name(), level(), volume(), setVolume(v), pan?(), setPan?(v),
 * muted?(), setMuted?(on), solo?(), setSolo?(on), state(anySolo), open? }.
 */
function createStrip(ch) {
  const vu = createVuMeter();
  vu.node.classList.add('strip-meter');
  const name = ch.open
    ? el('button', { type: 'button', className: 'strip-name', title: ch.openTitle ?? 'open the inserts', onclick: ch.open })
    : el('span', { className: 'strip-name' });
  const fader = createFader({ value: ch.volume(), ariaLabel: 'volume', onInput: (v) => { ch.setVolume(v); fader.set(ch.volume()); } });
  const pan = ch.pan ? createKnob({
    min: -1, max: 1, step: 0.01, format: panText, ariaLabel: 'pan', value: ch.pan(), defaultValue: 0,
    onInput: (v) => { ch.setPan(v); pan.set(ch.pan()); },
  }) : null;
  pan?.node.classList.add('knob-compact');
  const mute = ch.setMuted ? letterToggle('M', () => ch.setMuted(!ch.muted())) : null;
  const solo = ch.setSolo ? letterToggle('S', () => ch.setSolo(!ch.solo())) : null;
  const limit = ch.limiter ? letterToggle('L', () => ch.limiter.set(!ch.limiter.on())) : null;
  if (limit) {
    limit.setAttribute('aria-label', 'limiter');
    limit.title = 'limiter';
  }
  // where the module's direct output goes: the master or a bus (shown once there is a bus)
  const out = ch.output ? el('select', { className: 'strip-output' }) : null;
  let outSig = null;
  if (out) {
    out.hidden = true;
    out.onchange = () => {
      ch.output.set(out.value || null);
      out.value = ch.output.get() ?? '';
    };
  }
  const node = el('div', { className: `strip strip-${ch.kind}` },
    name, vu.node, fader.node, ...(pan ? [pan.node] : [el('span', { className: 'strip-gap' })]),
    ...(out ? [out] : []),
    el('div', { className: 'strip-toggles' }, ...[mute, solo, limit].filter(Boolean)));
  node.setAttribute('role', 'group');
  let shown = '';
  let vol = ch.volume();
  let pn = ch.pan?.();
  return {
    node,
    focusName: () => name.focus?.(),
    update(dt, anySolo) {
      const n = ch.name();
      if (n !== shown) {
        shown = n;
        name.textContent = n;
        node.setAttribute('aria-label', n);
        fader.node.firstChild.setAttribute('aria-label', `${n} volume`);
        pan?.node.querySelector('[role=slider]')?.setAttribute('aria-label', `${n} pan`);
        mute?.setAttribute('aria-label', `mute ${n}`);
        solo?.setAttribute('aria-label', `solo ${n}`);
      }
      if (out) {
        const buses = ch.output.buses();
        const sig = `${busSig(buses)}|${n}`;
        if (sig !== outSig) {
          outSig = sig;
          out.replaceChildren(...outputOptions(buses).map((o) => el('option', { value: o.value, textContent: o.text })));
          out.setAttribute('aria-label', `${n} output`);
        }
        out.hidden = buses.length === 0;
        out.value = ch.output.get() ?? '';
      }
      vu.update(ch.level(), dt);
      if (ch.volume() !== vol) fader.set((vol = ch.volume())); // a scene load or a clone can change it
      if (pan && ch.pan() !== pn) pan.set((pn = ch.pan()));
      const st = ch.state(anySolo);
      mute?.setAttribute('aria-pressed', String(st.muted));
      solo?.setAttribute('aria-pressed', String(ch.solo()));
      limit?.setAttribute('aria-pressed', String(ch.limiter.on()));
      node.classList.toggle('muted', st.muted);
      node.classList.toggle('dimmed', st.dimmed);
    },
  };
}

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
function chainCard({ engine, chain, title, kind, nameEditor, actions = [], detail, say, extra = [] }) {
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
    kind: `chain ${kind}`, title: title(), iconName: 'fx', nameEditor, actions, detail,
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
 * The mixer section: a strip per module, per bus and the master, then an add-bus button. Bus and master strips open
 * a detail card with their insert chain. `update(dt)` runs every frame: it rebuilds the strips when modules or buses come
 * and go, and paints meters and states.
 */
export function mountMixer({ engine, container, detail, say, nameEditor, moduleCard = () => null }) {
  const strips = el('div', { className: 'mixer-strips' });
  container.append(strips);
  const chains = new Map(); // bus id -> { card, update, bus }
  const lastOpen = new Map(); // card -> was open last frame (to give focus back to its strip)
  let stripList = [];
  let sig = null;

  const limiter = createSwitch({ label: 'limiter', on: engine.masterBus.limiter, onToggle: () => engine.masterBus.setLimiter(!engine.masterBus.limiter) });
  const limiterRow = el('div', { className: 'limiter-row' }, el('span', { textContent: 'limiter' }), limiter.node);
  const master = chainCard({ engine, chain: engine.masterBus.chain, title: () => 'master', kind: 'master', nameEditor: el('span', { textContent: 'master' }), detail, say, extra: [limiterRow] });
  container.append(master.card.node);

  function addBusPanel(bus) {
    if (chains.has(bus.id)) return;
    // the name editor works on a stand-in, so a rename goes through the engine (which cleans it)
    const named = { get name() { return bus.name; }, set name(v) { engine.renameBus(bus, v); }, get type() { return bus.name; } };
    const entry = chainCard({
      engine, chain: bus.chain, title: () => bus.name, kind: 'bus', nameEditor: nameEditor(named), detail, say,
      actions: [iconButton('trash', { label: 'delete bus', onClick: () => removeBusPanel(bus.id) })],
    });
    chains.set(bus.id, { ...entry, bus });
    container.append(entry.card.node);
  }

  function removeBusPanel(id) {
    const entry = chains.get(id);
    if (entry) {
      if (detail.current() === entry.card) detail.close();
      entry.dispose();
      entry.card.node.remove();
      chains.delete(id);
      lastOpen.delete(entry.card);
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

  container.parentElement?.querySelector('.section-title')?.append(addBusBtn); // the plus sits in the section title like the others

  function rebuild() {
    const anyBus = engine.buses.length > 0;
    const moduleStrip = (m) => createStrip({
      kind: 'module', name: () => m.name, level: () => engine.level(m),
      open: () => { const c = moduleCard(m); if (c) detail.open(c); }, openTitle: 'open the module',
      volume: () => m.volume, setVolume: (v) => engine.setVolume(m, v),
      pan: () => m.pan, setPan: (v) => engine.setPan(m, v),
      muted: () => m.muted, setMuted: (on) => engine.setMuted(m, on),
      solo: () => m.solo, setSolo: (on) => engine.setSolo(m, on),
      output: { get: () => m.output, set: (id) => engine.setOutput(m, id), buses: () => engine.buses },
      state: (anySolo) => stripState({ muted: m.muted, solo: engine.soloPlays(m) }, anySolo),
    });
    const busStrip = (bus) => ({
      card: chains.get(bus.id)?.card,
      strip: createStrip({
        kind: 'bus', name: () => bus.name, level: () => engine.busLevel(bus), open: () => detail.open(chains.get(bus.id).card),
        volume: () => bus.volume, setVolume: (v) => engine.setBusVolume(bus, v),
        pan: () => bus.pan, setPan: (v) => engine.setBusPan(bus, v),
        muted: () => bus.muted, setMuted: (on) => engine.setBusMute(bus, on),
        solo: () => bus.solo, setSolo: (on) => engine.setBusSolo(bus, on),
        state: (anySolo) => stripState({ muted: bus.muted, solo: engine.soloPlays(bus) }, anySolo),
      }),
    });
    const masterStrip = createStrip({
      kind: 'master', name: () => 'master', level: () => engine.masterLevel(), open: () => detail.open(master.card),
      volume: () => engine.masterBus.volume, setVolume: (v) => engine.setMasterVolume(v),
      limiter: { on: () => engine.masterBus.limiter, set: (on) => engine.masterBus.setLimiter(on) },
      muted: () => engine.masterBus.muted, setMuted: (on) => engine.masterBus.setMuted(on),
      state: () => ({ muted: engine.masterBus.muted, dimmed: false }),
    });
    stripList = [
      ...engine.modules.map((m) => ({ strip: moduleStrip(m), get card() { return moduleCard(m); } })),
      ...engine.buses.map(busStrip),
      { strip: masterStrip, card: master.card },
    ];
    const sep = () => el('span', { className: 'strip-sep', role: 'separator' });
    strips.replaceChildren(
      ...engine.modules.map((_, i) => stripList[i].strip.node),
      ...(engine.modules.length ? [sep()] : []),
      ...stripList.slice(engine.modules.length, -1).map((s) => s.strip.node),
      ...(anyBus ? [sep()] : []),
      masterStrip.node);
  }

  return {
    addBusPanel,
    removeBusPanel,
    update(dt) {
      // buses the engine no longer has (or got without a panel) are brought in line first
      for (const id of [...chains.keys()]) if (!engine.buses.some((b) => b.id === id)) removeBusPanel(id);
      for (const bus of engine.buses) addBusPanel(bus);
      const s = stripsSig(engine.modules, engine.buses);
      if (s !== sig) {
        sig = s;
        rebuild();
      }
      const anySolo = engine.anySolo();
      for (const { strip, card } of stripList) {
        strip.update(dt, anySolo);
        if (!card) continue;
        const open = card.node.classList.contains('open');
        // the card's own name button is hidden in the mixer: give focus back to the strip that opened it
        if (lastOpen.get(card) && !open && (document.activeElement === document.body || !document.activeElement)) strip.focusName();
        lastOpen.set(card, open);
      }
      master.update();
      limiter.set(engine.masterBus.limiter);
      for (const c of chains.values()) c.update();
    },
  };
}
