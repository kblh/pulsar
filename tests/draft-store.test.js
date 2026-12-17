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
