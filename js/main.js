import { createEngine } from './engine.js';
import { mountUi } from './ui.js';
import { createSceneStore } from './scene-store.js';
import { createDraftStore } from './draft-store.js';
import { setupBackgroundAudio } from './background.js';
import { loadAccent, saveAccent, applyTheme } from './theme.js';
import { updateAppIcon } from './app-icon.js';
import { createUpdates } from './updates.js';

const updates = createUpdates();
updates.start();

let storage = null;
try {
  storage = window.localStorage; // reading it can throw when site data is blocked
} catch { /* the store then reports 'storage unavailable' */ }

const themeMeta = document.querySelector('meta[name=theme-color]');
let accent = loadAccent(storage);
applyTheme(document.documentElement, themeMeta, accent);
updateAppIcon(accent);

const engine = createEngine();
setupBackgroundAudio(engine);

mountUi({
  updates,
  accent: {
    get: () => accent,
    set(id) {
      accent = id;
      applyTheme(document.documentElement, themeMeta, id);
      saveAccent(storage, id);
      updateAppIcon(id);
    },
  },
  store: createSceneStore(storage),
  draft: createDraftStore(storage),
  scenePanelEl: document.getElementById('scene-panel'),
  engine,
  effectsEl: document.getElementById('effects'),
  mixerEl: document.getElementById('mixer'),
  modulesEl: document.getElementById('modules'),
  synthsEl: document.getElementById('synths'),
  sequenceEl: document.getElementById('sequence'),
  addBtn: document.getElementById('add-btn'),
  addMenuEl: document.getElementById('add-menu'),
  menuBtn: document.getElementById('menu-btn'),
  mainMenuEl: document.getElementById('main-menu'),
  statusEl: document.getElementById('status'),
  transportEl: document.getElementById('transport'),
});
