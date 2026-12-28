import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reorderIndex, moveTarget, makeReorderable, adjacentSteps, dragHandle, applyOrder } from '../js/reorder.js';

// five rows of 40 px with an 8 px gap: 0-40, 48-88, 96-136, 144-184, 192-232
const rows = Array.from({ length: 5 }, (_, i) => ({ top: i * 48, bottom: i * 48 + 40, left: 0, right: 300 }));

test('the target is the row under the pointer', () => {
  assert.equal(reorderIndex(0, 20, rows), 0);
  assert.equal(reorderIndex(0, 100, rows), 2);
  assert.equal(reorderIndex(4, 50, rows), 1);
  assert.equal(reorderIndex(1, 231, rows), 4);
});

test('the target clamps to the first and the last row', () => {
  assert.equal(reorderIndex(2, -500, rows), 0);
  assert.equal(reorderIndex(2, 5000, rows), 4);
});

test('a pointer over its own row keeps the row where it is', () => {
  assert.equal(reorderIndex(3, 150, rows), 3);
  assert.equal(reorderIndex(3, 183, rows), 3);
});

test('a pointer in a gap goes to the nearer row', () => {
  assert.equal(reorderIndex(0, 41, rows), 0);
  assert.equal(reorderIndex(0, 47, rows), 1);
});

test('in a wrapped layout the x position picks between rows on one line', () => {
  const wrapped = [
    { top: 0, bottom: 40, left: 0, right: 100 }, { top: 0, bottom: 40, left: 120, right: 220 },
    { top: 50, bottom: 90, left: 0, right: 100 },
  ];
  assert.equal(reorderIndex(2, 20, wrapped, 150), 1);
  assert.equal(reorderIndex(2, 20, wrapped, 50), 0);
  assert.equal(reorderIndex(0, 70, wrapped, 500), 2);
});

test('no rows, or a broken pointer, keeps the row', () => {
  assert.equal(reorderIndex(0, 10, []), 0);
  assert.equal(reorderIndex(2, NaN, rows), 2);
});

test('a step up or down never goes past either end', () => {
  assert.equal(moveTarget(1, -1, 3), 0);
  assert.equal(moveTarget(1, 1, 3), 2);
  assert.equal(moveTarget(0, -1, 3), null);
  assert.equal(moveTarget(2, 1, 3), null);
});

test('only the drag handle stops the touch scroll', () => {
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.drag-handle\s*\{[^}]*touch-action:\s*none/);
  const rules = [...css.matchAll(/([^{}]+)\{[^}]*touch-action:\s*none[^}]*\}/g)].map((m) => m[1].trim());
  for (const sel of rules) if (/reorder|\.send\b|\.insert\b/.test(sel)) assert.match(sel, /drag-handle/);
});

/* ---- a small fake DOM: enough for the gesture, the buttons and the listener bookkeeping ---- */

function fakeEl(tag, doc) {
  const listeners = new Map();
  const classes = new Set();
  const attrs = {};
  const e = {
    tag, doc, children: [], parent: null, style: {}, dataset: {}, disabled: false, onclick: null,
    rect: { top: 0, bottom: 0, left: 0, right: 0 },
    captured: null,
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => (on ?? !classes.has(c) ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    get className() { return [...classes].join(' '); },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    append(...kids) { for (const k of kids) { k.parent = e; e.children.push(k); } },
    remove() { if (e.parent) e.parent.children.splice(e.parent.children.indexOf(e), 1); e.parent = null; },
    contains(x) { for (let n = x; n; n = n.parent) if (n === e) return true; return false; },
    closest(sel) {
      for (let n = e; n; n = n.parent) if (sel.startsWith('.') && n.classList.contains(sel.slice(1))) return n;
      return null;
    },
    get isConnected() { return true; },
    getBoundingClientRect: () => e.rect,
    focus() { doc.activeElement = e; },
    setPointerCapture(id) { e.captured = id; },
    releasePointerCapture(id) { if (e.captured === id) e.captured = null; },
    hasPointerCapture: (id) => e.captured === id,
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
    removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
    dispatch(t, ev = {}) {
      const event = { type: t, target: e, preventDefault() { event.defaultPrevented = true; }, ...ev };
      for (let n = e; n; n = n.parent) for (const fn of [...(n.listeners.get(t) ?? [])]) fn(event);
      if (t === 'click' && e.onclick && !e.disabled) e.onclick(event);
      return event;
    },
    listeners,
    count: () => [...listeners.values()].reduce((s, x) => s + x.size, 0),
  };
  return e;
}

function fakeDoc() {
  const doc = { activeElement: null };
  const root = fakeEl('document', doc);
  Object.assign(doc, {
    createElement: (t) => fakeEl(t, doc),
    createElementNS: (_, t) => fakeEl(t, doc),
    addEventListener: root.addEventListener,
    removeEventListener: root.removeEventListener,
    dispatchKey: (key) => root.dispatch('keydown', { key }),
    count: root.count,
  });
  return doc;
}

function setup({ n = 4, focusFollows } = {}) {
  const doc = fakeDoc();
  globalThis.document = doc;
  const list = fakeEl('div', doc);
  const handles = [];
  const slots = [];
  const items = [];
  for (let i = 0; i < n; i++) {
    const row = fakeEl('div', doc);
    row.rect = { top: i * 50, bottom: i * 50 + 40, left: 0, right: 200 };
    const handle = fakeEl('span', doc);
    handle.className = 'drag-handle';
    const slot = fakeEl('span', doc);
    row.append(handle, slot);
    list.append(row);
    items.push(row);
    handles.push(handle);
    slots.push(slot);
  }
  const moves = [];
  const dispose = makeReorderable(list, {
    handleSelector: '.drag-handle', rows: items, onMove: (f, t) => moves.push([f, t]),
    controlsIn: (row, i) => slots[i], focusFollows, doc,
  });
  return { doc, list, handles, slots, items, moves, dispose };
}

const down = (h, y, extra = {}) => h.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: y, ...extra });
const move = (h, y) => h.dispatch('pointermove', { pointerId: 1, clientX: 10, clientY: y });
const up = (h, y) => h.dispatch('pointerup', { pointerId: 1, clientX: 10, clientY: y });

test('a drag from the handle reports one move on drop and marks the dragged row meanwhile', () => {
  const { handles, items, moves, dispose } = setup();
  down(handles[0], 20);
  assert.ok(items[0].classList.contains('reordering'));
  assert.equal(handles[0].captured, 1);
  move(handles[0], 120);
  assert.ok(items[2].classList.contains('reorder-target'));
  assert.deepEqual(moves, []);
  up(handles[0], 120);
  assert.deepEqual(moves, [[0, 2]]);
  assert.ok(!items[0].classList.contains('reordering'));
  assert.ok(!items[2].classList.contains('reorder-target'));
  assert.equal(handles[0].captured, null);
  assert.equal(items[0].style.transform, '');
  dispose();
});

test('a press outside the handle starts nothing (the page still scrolls)', () => {
  const { items, moves, dispose } = setup();
  const ev = items[1].dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 10, clientY: 60 });
  assert.ok(!ev.defaultPrevented);
  assert.ok(!items[1].classList.contains('reordering'));
  items[1].dispatch('pointerup', { pointerId: 1, clientY: 160 });
  assert.deepEqual(moves, []);
  dispose();
});

test('a drop on its own row reports nothing', () => {
  const { handles, moves, dispose } = setup();
  down(handles[1], 60);
  move(handles[1], 70);
  up(handles[1], 70);
  assert.deepEqual(moves, []);
  dispose();
});

test('escape cancels a drag: no move, state cleared, capture released', () => {
  const { doc, handles, items, moves, dispose } = setup();
  down(handles[0], 20);
  move(handles[0], 170);
  doc.dispatchKey('Escape');
  assert.ok(!items[0].classList.contains('reordering'));
  assert.ok(!items[3].classList.contains('reorder-target'));
  assert.equal(handles[0].captured, null);
  up(handles[0], 170);
  assert.deepEqual(moves, []);
  assert.equal(doc.count(), 0, 'the escape listener is gone after the drag');
  dispose();
});

test('a pointer cancel (the browser took the gesture) drops the drag without a move', () => {
  const { handles, moves, dispose } = setup();
  down(handles[0], 20);
  move(handles[0], 170);
  handles[0].dispatch('pointercancel', { pointerId: 1 });
  up(handles[0], 170);
  assert.deepEqual(moves, []);
  dispose();
});

test('a right click or a second pointer does not start or hijack a drag', () => {
  const { handles, items, moves, dispose } = setup();
  down(handles[0], 20, { button: 2 });
  assert.ok(!items[0].classList.contains('reordering'));
  down(handles[0], 20);
  handles[1].dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 10, clientY: 60 });
  handles[0].dispatch('pointerup', { pointerId: 2, clientY: 170 });
  up(handles[0], 170);
  assert.deepEqual(moves, [[0, 3]]);
  dispose();
});

test('every row gets up and down buttons that call the same move; the ends are disabled', () => {
  const { slots, moves, dispose } = setup();
  const [up0, down0] = slots[0].children;
  const [up3, down3] = slots[3].children;
  assert.equal(up0.getAttribute('aria-label'), 'move up');
  assert.equal(down0.getAttribute('aria-label'), 'move down');
  assert.ok(up0.disabled && !down0.disabled && !up3.disabled && down3.disabled);
  down0.dispatch('click');
  slots[2].children[0].dispatch('click');
  assert.deepEqual(moves, [[0, 1], [2, 1]]);
  dispose();
});

test('the focus follows a stepped row, unless asked not to', () => {
  const a = setup();
  a.slots[1].children[1].focus();
  a.slots[1].children[1].dispatch('click');
  assert.equal(a.doc.activeElement, a.slots[2].children[1]);
  a.slots[3].children[0].dispatch('click');
  a.slots[3].children[0].focus();
  a.slots[3].children[0].dispatch('click');
  assert.equal(a.doc.activeElement, a.slots[2].children[0]);
  a.dispose();
  const b = setup({ focusFollows: false });
  b.slots[1].children[1].focus();
  b.slots[1].children[1].dispatch('click');
  assert.equal(b.doc.activeElement, b.slots[1].children[1]);
  b.dispose();
});

test('the focus lands on the other button when the same one is disabled at the target', () => {
  const { doc, slots, dispose } = setup();
  slots[2].children[1].focus();
  slots[2].children[1].dispatch('click');
  assert.equal(doc.activeElement, slots[3].children[0]);
  dispose();
});

test('dispose removes every listener and the buttons, even mid-drag', () => {
  const { doc, list, handles, items, slots, dispose } = setup();
  down(handles[0], 20);
  dispose();
  assert.equal(list.count(), 0);
  assert.equal(doc.count(), 0);
  for (const h of handles) assert.equal(h.count(), 0);
  assert.equal(handles[0].captured, null);
  assert.ok(!items[0].classList.contains('reordering'));
  for (const s of slots) assert.equal(s.children.length, 0);
});

test('a move from i to j is a run of adjacent swaps that shifts the rows between', () => {
  assert.deepEqual(adjacentSteps(0, 3), [[0, 1], [1, 2], [2, 3]]);
  assert.deepEqual(adjacentSteps(3, 1), [[3, 2], [2, 1]]);
  assert.deepEqual(adjacentSteps(2, 2), []);
  assert.deepEqual(adjacentSteps(1, NaN), []);
  // applied as swaps, the steps give the same order as a splice move
  const list = ['a', 'b', 'c', 'd'];
  for (const [x, y] of adjacentSteps(0, 2)) [list[x], list[y]] = [list[y], list[x]];
  assert.deepEqual(list, ['b', 'c', 'a', 'd']);
});

test('the drag grip is hidden from assistive tech (the up / down buttons are the accessible route)', () => {
  globalThis.document = fakeDoc();
  const h = dragHandle();
  assert.equal(h.getAttribute('aria-hidden'), 'true');
  assert.ok(h.classList.contains('drag-handle'));
});

test('applyOrder reorders the listed items in their own slots and leaves the others', () => {
  const list = [{ id: 'a' }, { id: 'synth' }, { id: 'b' }, { id: 'c' }];
  applyOrder(list, ['c', 'a', 'b']);
  assert.deepEqual(list.map((x) => x.id), ['c', 'synth', 'a', 'b']);
});

test('applyOrder takes numbers and strings alike, and ignores a list that does not match', () => {
  const list = [{ id: 1 }, { id: 2 }];
  applyOrder(list, ['2', '1']);
  assert.deepEqual(list.map((x) => x.id), [2, 1]);
  applyOrder(list, ['1', '9']);
  assert.deepEqual(list.map((x) => x.id), [2, 1]);
});
