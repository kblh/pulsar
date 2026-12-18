import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftStore } from '../js/draft-store.js';
import { serializeScene } from '../js/scene.js';
import { createMelodicModule } from '../js/module.js';

function memory() {
  const data = new Map();
  return {
    data, sets: 0,
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { this.sets++; data.set(k, v); },
    removeItem(k) { data.delete(k); },
  };
}
const scene = () => serializeScene({ modules: [Object.assign(createMelodicModule(), { sends: Array.from({ length: 5 }, () => ({ fx: null, level: 0.3 })) })], effects: [] });

test('a saved draft comes back through load', () => {
  const s = memory();
  const draft = createDraftStore(s);
  const sc = scene();
  assert.equal(draft.save(sc), true);
  assert.deepEqual(createDraftStore(s).load(), sc);
});

test('an unchanged scene is not written twice', () => {
  const s = memory();
  const draft = createDraftStore(s);
  const sc = scene();
  draft.save(sc);
  draft.save(sc);
  assert.equal(s.sets, 1);
});

test('saving an empty setup or clearing removes the draft', () => {
  const s = memory();
  const draft = createDraftStore(s);
  draft.save(scene());
  draft.save(null);
  assert.equal(draft.load(), null);
  draft.save(scene());
  draft.clear();
  assert.equal(s.data.size, 0);
});

test('garbage, a newer version and missing storage give null, never throw', () => {
  const s = memory();
  const draft = createDraftStore(s);
  s.data.set('pulsar.draft', '{nope');
  assert.equal(draft.load(), null);
  s.data.set('pulsar.draft', JSON.stringify({ version: 2, scene: scene() }));
  assert.equal(draft.load(), null);
  assert.equal(createDraftStore(null).load(), null);
  assert.equal(createDraftStore(null).save(scene()), false);
});

test('a throwing storage makes save report false', () => {
  const draft = createDraftStore({ getItem: () => null, setItem() { throw new Error('full'); }, removeItem() {} });
  assert.equal(draft.save(scene()), false);
});

test('a draft keeps buses, the master and bus sends', () => {
  const s = memory();
  const draft = createDraftStore(s);
  const m = Object.assign(createMelodicModule(), {
    sends: Array.from({ length: 5 }, () => ({ fx: null, level: 0.3 })),
    busSends: [{ bus: 'b2', level: 0.4 }, { bus: null, level: 0 }, { bus: null, level: 0 }],
    muted: true,
  });
  const chain = { toData: () => [] };
  const sc = serializeScene({ modules: [m], effects: [], buses: [{ id: 'b2', name: 'drums', volume: 0.5, pan: 0, muted: false, chain }], master: { volume: 0.6, chain } });
  assert.equal(draft.save(sc), true);
  const back = draft.load();
  assert.deepEqual(back.buses, [{ name: 'drums', volume: 0.5, pan: 0, muted: false, effects: [] }]);
  assert.deepEqual(back.master, { volume: 0.6, effects: [] });
  assert.deepEqual(back.modules[0].busSends[0], { bus: 0, level: 0.4 });
  assert.equal(back.modules[0].muted, true);
});
