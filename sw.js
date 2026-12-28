const CACHE = 'pulsar-v152';
const FILES = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/ui.js', 'js/engine.js', 'js/clock.js', 'js/clock.worker.js',
  'js/module.js', 'js/synth.js', 'js/track.js', 'js/timing.js', 'js/global-key.js', 'js/evolution.js',
  'js/melody.js', 'js/rhythm.js', 'js/scales.js', 'js/rng.js', 'js/drone.js', 'js/transport.js', 'js/mix.js', 'js/fx.js', 'js/sends.js', 'js/insert-chain.js', 'js/buses.js', 'js/mixer-ui.js', 'js/module-mix.js', 'js/card-viz.js', 'js/reorder.js',
  'js/options.js', 'js/scene.js', 'js/scene-store.js', 'js/scenes-ui.js', 'js/scene-file.js', 'js/card.js', 'js/detail.js', 'js/hud.js', 'js/controls.js', 'js/envelope.js',
  'js/fx-fields.js', 'js/crush.js', 'js/slide.js', 'js/section-nav.js', 'js/worklet.js', 'js/bitcrusher.worklet.js',
  'js/sequence.js', 'js/sequence-ui.js', 'js/module-file.js',
  'js/background.js', 'js/knob.js', 'js/pedal.js', 'js/switch.js', 'js/step-grid.js', 'js/keyboard.js', 'js/circle.js', 'js/rhythm-circle.js', 'js/rhythm-store.js',
  'js/play-pads.js', 'js/tonnetz.js', 'js/random-scene.js', 'js/inherit.js', 'js/updates.js', 'js/icons.js', 'js/menu.js', 'js/keys.js', 'js/theme.js', 'js/draft-store.js', 'js/vu-meter.js', 'js/app-icon.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' })))))); // a new version waits until the page asks for it (SKIP_WAITING), so music is never cut off
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
  else if (e.data?.type === 'VERSION') e.ports[0]?.postMessage(CACHE);
});
self.addEventListener('fetch', (e) => {
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
