import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdates, versionOf } from '../js/updates.js';

// A worker that answers VERSION and records SKIP_WAITING.
const worker = (cache) => ({
  messages: [],
  postMessage(msg, ports) {
    this.messages.push(msg.type);
    if (msg.type === 'VERSION') ports[0].postMessage(cache);
  },
});
const fakeNav = ({ active, waiting = null, controller = active }) => {
  const swListeners = {};
  const reg = { active, waiting, addEventListener: () => {}, update: async () => {} };
  return {
    swListeners,
    nav: { serviceWorker: { controller, register: async () => reg, addEventListener: (t, fn) => { swListeners[t] = fn; } } },
  };
};
const settle = () => new Promise((r) => setTimeout(r, 20));

test('versionOf strips the app prefix', () => {
  assert.equal(versionOf('pulsar-v134'), 'v134');
  assert.equal(versionOf(null), '');
});

test('it reports the running version and a waiting one, and apply asks the worker to take over', async () => {
  const active = worker('pulsar-v134');
  const waiting = worker('pulsar-v135');
  const { nav, swListeners } = fakeNav({ active, waiting });
  let reloads = 0;
  const u = createUpdates({ nav, reload: () => reloads++, onVisible: () => {} });
  await u.start();
  await settle();
  assert.equal(u.version, 'v134');
  assert.equal(u.pending, 'v135');
  swListeners.controllerchange(); // not asked for yet: no reload
  assert.equal(reloads, 0);
  u.apply();
  assert.deepEqual(waiting.messages, ['VERSION', 'SKIP_WAITING']);
  swListeners.controllerchange();
  assert.equal(reloads, 1);
});

test('without a waiting worker, or on the first install, there is nothing to update', async () => {
  const a = createUpdates({ nav: fakeNav({ active: worker('pulsar-v134') }).nav, onVisible: () => {} });
  await a.start();
  await settle();
  assert.equal(a.pending, null);
  const first = createUpdates({ nav: fakeNav({ active: worker('pulsar-v134'), waiting: worker('pulsar-v135'), controller: null }).nav, onVisible: () => {} });
  await first.start();
  await settle();
  assert.equal(first.pending, null);
  await createUpdates({ nav: {}, onVisible: () => {} }).start(); // no service worker support: no error
});
