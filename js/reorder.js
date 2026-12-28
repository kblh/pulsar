import { iconButton, icon } from './icons.js';

/** Where a row at `i` goes one step `dir` (-1 up, +1 down) in a list of `n`, or null past either end. */
export function moveTarget(i, dir, n) {
  const to = i + dir;
  return to < 0 || to >= n ? null : to;
}

/**
 * A move from `from` to `to` as adjacent swaps ([k, k ± 1] pairs, in order): applied one by one, they shift the rows in
 * between, like a splice move. For lists whose engine only swaps two slots.
 */
export function adjacentSteps(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return [];
  const dir = Math.sign(to - from);
  const steps = [];
  for (let k = from; k !== to; k += dir) steps.push([k, k + dir]);
  return steps;
}

/**
 * The row a dragged row at `from` would drop on, for a pointer at `y` (and `x`, for a list that wraps into several
 * columns) over rows at `rowRects` ({top, bottom, left, right} in their resting places). The row under the pointer wins;
 * its own row keeps it where it is; outside every row the nearest row does, so the result stays within [0, n-1].
 */
export function reorderIndex(from, y, rowRects, x) {
  if (!rowRects.length || !Number.isFinite(y)) return from;
  // the nearest line first (vertical distance), then the nearest row on it (horizontal distance)
  const dy = (r) => Math.max(r.top - y, 0, y - r.bottom);
  const dx = (r) => (Number.isFinite(x) && Number.isFinite(r.left) ? Math.max(r.left - x, 0, x - r.right) : 0);
  const own = rowRects[from];
  if (own && dy(own) === 0 && dx(own) === 0) return from;
  let best = 0;
  rowRects.forEach((r, i) => {
    const b = rowRects[best];
    if (dy(r) < dy(b) || (dy(r) === dy(b) && dx(r) < dx(b))) best = i;
  });
  return best;
}

/** The grip a row is dragged by. CSS gives it `touch-action: none`, so a swipe anywhere else still scrolls the page. */
export function dragHandle(label = 'drag to reorder') {
  const h = document.createElement('span');
  h.className = 'drag-handle';
  h.title = label;
  h.setAttribute('aria-hidden', 'true'); // pointer only: the up / down buttons are the keyboard and screen reader route
  h.append(icon('grip'));
  return h;
}

/**
 * Makes the `rows` of `listEl` reorderable. A drag starts only from an element matching `handleSelector` inside a row
 * (Pointer Events: mouse, pen and touch); the dragged row follows the pointer with the `reordering` class and the row
 * it would land on gets `reorder-target`. `onMove(from, to)` is called once, on the drop; Escape, a pointer cancel or a
 * lost capture drop the drag without a move. With `between` the landing place is shown as a line between rows (`.reorder-marker`) instead of an outline on the row. With `controlsIn(row, i)` every row also gets up / down icon buttons (the
 * keyboard route) calling the same `onMove`; `focusFollows` moves the focus to the same button of the target row,
 * for lists that keep their rows and only swap their content. Returns `dispose()`, which ends a drag in progress and
 * removes every listener and button it added.
 */
export function makeReorderable(listEl, { handleSelector, onMove, rows, controlsIn, focusFollows = true, between = false, doc = listEl.ownerDocument ?? document }) {
  const rowsNow = () => (typeof rows === 'function' ? rows() : rows);
  let drag = null; // { from, to, row, handle, pointerId, startX, startY, dx, dy }

  // `between`: show where the row would land as a line between two rows (a bar between columns, or a line between stacked rows)
  const placeMarker = () => {
    const marker = drag.marker;
    if (!marker) return;
    if (drag.to === drag.from) {
      marker.hidden = true;
      return;
    }
    const list = rowsNow();
    const row = list[drag.to];
    const after = drag.to > drag.from;
    // layout positions (unaffected by the dragged row's transform); the list is the rows' offset parent
    const sameLine = list.some((x, i) => i !== drag.to && Math.abs(x.offsetTop - row.offsetTop) < 8);
    const GAP = 6;
    marker.hidden = false;
    marker.className = sameLine ? 'reorder-marker vertical' : 'reorder-marker horizontal';
    if (sameLine) Object.assign(marker.style, { left: `${after ? row.offsetLeft + row.offsetWidth + GAP - 1.5 : row.offsetLeft - GAP - 1.5}px`, top: `${row.offsetTop}px`, width: '', height: `${row.offsetHeight}px` });
    else Object.assign(marker.style, { left: `${row.offsetLeft}px`, top: `${after ? row.offsetTop + row.offsetHeight + GAP - 1.5 : row.offsetTop - GAP - 1.5}px`, width: `${row.offsetWidth}px`, height: '' });
  };

  const setTarget = (to) => {
    if (drag.to === to) return;
    const list = rowsNow();
    if (!between && drag.to !== drag.from) list[drag.to]?.classList.remove('reorder-target');
    drag.to = to;
    if (between) placeMarker();
    else if (to !== drag.from) list[to]?.classList.add('reorder-target');
  };

  const onPointerMove = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.dx = e.clientX - drag.startX;
    drag.dy = e.clientY - drag.startY;
    drag.row.style.transform = `translate(${drag.dx}px, ${drag.dy}px)`;
    // the dragged row's rect includes its offset: measure it where it rests
    const rects = rowsNow().map((r, i) => {
      const b = r.getBoundingClientRect();
      if (i !== drag.from) return b;
      return { top: b.top - drag.dy, bottom: b.bottom - drag.dy, left: b.left - drag.dx, right: b.right - drag.dx };
    });
    setTarget(reorderIndex(drag.from, e.clientY, rects, e.clientX));
  };

  const end = (commit) => {
    if (!drag) return;
    const { from, to, row, handle, pointerId, marker } = drag;
    setTarget(from);
    marker?.remove();
    drag = null;
    row.classList.remove('reordering');
    row.style.transform = '';
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', onPointerUp);
    handle.removeEventListener('pointercancel', onPointerCancel);
    handle.removeEventListener('lostpointercapture', onPointerCancel);
    doc.removeEventListener('keydown', onKey, true);
    try {
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    } catch { /* the pointer is already gone */ }
    if (commit && to !== from) onMove(from, to);
  };

  function onPointerUp(e) {
    if (drag && e.pointerId === drag.pointerId) {
      onPointerMove(e);
      end(true);
    }
  }
  function onPointerCancel(e) {
    if (drag && e.pointerId === drag.pointerId) end(false);
  }
  function onKey(e) {
    if (drag && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation?.(); // an open detail would close on this Escape otherwise
      end(false);
    }
  }

  const onPointerDown = (e) => {
    if (drag) return; // a second finger while one is dragging
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const handle = e.target.closest?.(handleSelector);
    if (!handle || !listEl.contains(handle)) return;
    const from = rowsNow().findIndex((r) => r.contains(handle));
    if (from < 0) return;
    e.preventDefault(); // no text selection, no focus change
    const row = rowsNow()[from];
    let marker = null;
    if (between) {
      marker = doc.createElement('div');
      marker.hidden = true;
      listEl.append(marker);
    }
    drag = { from, to: from, row, handle, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, marker };
    row.classList.add('reordering');
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', onPointerUp);
    handle.addEventListener('pointercancel', onPointerCancel);
    handle.addEventListener('lostpointercapture', onPointerCancel);
    doc.addEventListener('keydown', onKey, true);
    try { handle.setPointerCapture(e.pointerId); } catch { /* not an active pointer (synthetic event) */ }
  };
  listEl.addEventListener('pointerdown', onPointerDown);

  // the keyboard route: up / down per row
  const steps = [];
  if (controlsIn) {
    const list = rowsNow();
    list.forEach((row, i) => {
      const step = (dir, name, label) => {
        const to = moveTarget(i, dir, list.length);
        const b = iconButton(name, {
          label,
          onClick: () => {
            if (to === null) return;
            const had = doc.activeElement === b;
            onMove(i, to);
            if (focusFollows && had) {
              const there = steps[to];
              const same = dir < 0 ? there.up : there.down;
              (same.disabled ? (dir < 0 ? there.down : there.up) : same).focus();
            }
          },
        });
        b.disabled = to === null;
        return b;
      };
      const up = step(-1, 'up', 'move up');
      const down = step(1, 'down', 'move down');
      controlsIn(row, i).append(up, down);
      steps.push({ up, down });
    });
  }

  return function dispose() {
    end(false);
    listEl.removeEventListener('pointerdown', onPointerDown);
    for (const { up, down } of steps) {
      up.remove();
      down.remove();
    }
    steps.length = 0;
  };
}

/** Puts the items of `list` whose ids are in `ids` into that order, in place, each group in the slots those items held (others stay put). */
export function applyOrder(list, ids) {
  const want = ids.map(String);
  const slots = [];
  list.forEach((x, i) => { if (want.includes(String(x.id))) slots.push(i); });
  const byId = new Map(list.map((x) => [String(x.id), x]));
  const sorted = want.map((id) => byId.get(id)).filter(Boolean);
  if (sorted.length !== slots.length) return list;
  slots.forEach((slot, k) => { list[slot] = sorted[k]; });
  return list;
}

/**
 * Cards in `container` can be dragged by their `.card-grip` to a new place. A card takes part when its node has `dataset.id`
 * (the master card has none). On a drop the nodes are moved and `list` (the engine's own array) is put in the same order.
 */
export function reorderCards(container, list) {
  const cards = () => [...container.children].filter((n) => n.classList.contains('card') && n.dataset.id !== undefined);
  return makeReorderable(container, {
    handleSelector: '.card-grip',
    rows: cards,
    between: true,
    onMove(from, to) {
      const nodes = cards();
      const [moved] = nodes.splice(from, 1);
      nodes.splice(to, 0, moved);
      for (const n of nodes) container.append(n);
      applyOrder(list, nodes.map((n) => n.dataset.id));
    },
  });
}
