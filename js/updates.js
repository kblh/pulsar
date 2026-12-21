/** 'pulsar-v134' -> 'v134' (anything else is returned as it is). */
export const versionOf = (cache) => String(cache ?? '').replace(/^pulsar-/, '');

/** Asks a service worker which version (cache name) it is; null when it does not answer. */
function askVersion(worker, timeout = 1500) {
  return new Promise((resolve) => {
    try {
      const ch = new MessageChannel();
      const timer = setTimeout(() => { ch.port1.close(); resolve(null); }, timeout);
      ch.port1.onmessage = (e) => {
        clearTimeout(timer);
        ch.port1.close(); // an open port keeps a process alive
        resolve(typeof e.data === 'string' ? versionOf(e.data) : null);
      };
      worker.postMessage({ type: 'VERSION' }, [ch.port2]);
    } catch {
      resolve(null);
    }
  });
}

/**
 * The app's version and its updates. A new version installs in the background and then only waits (so nothing
 * restarts while music plays); `apply()` lets it take over and the page reloads. `version` is the running version,
 * `pending` the waiting one (or null). `onChange(fn)` is called whenever one of them changes.
 * nav / reload / onVisible are injectable for tests.
 */
export function createUpdates({
  nav = globalThis.navigator,
  reload = () => globalThis.location.reload(),
  onVisible = (fn) => globalThis.document?.addEventListener('visibilitychange', () => {
    if (globalThis.document.visibilityState === 'visible') fn();
  }),
} = {}) {
  const state = { version: null, pending: null };
  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => fn());
  let waiting = null;
  let applied = false;

  const api = {
    get version() { return state.version; },
    get pending() { return state.pending; },
    onChange(fn) { listeners.add(fn); },
    apply() {
      if (!waiting) return;
      applied = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    },
    async start() {
      const sw = nav?.serviceWorker;
      if (!sw) return;
      sw.addEventListener('controllerchange', () => {
        if (applied) reload(); // also fires on the first install (clients.claim): only reload on the user's request
      });
      const offer = async (worker) => {
        if (!sw.controller) return; // first install: nothing to update from
        waiting = worker;
        state.pending = (await askVersion(worker)) ?? 'new';
        changed();
      };
      let reg;
      try {
        reg = await sw.register('sw.js', { updateViaCache: 'none' });
      } catch {
        return;
      }
      const running = reg.active ?? sw.controller;
      if (running) {
        state.version = await askVersion(running);
        changed();
      }
      if (reg.waiting) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed') offer(w);
        });
      });
      onVisible(() => {
        try { reg.update()?.catch?.(() => {}); } catch { /* offline: next time */ }
      });
    },
  };
  return api;
}
