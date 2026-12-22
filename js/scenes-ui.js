import { iconButton } from './icons.js';
import { serializeScene, applyScene, cleanName } from './scene.js';
import { sceneToFile, scenesToFile, parseSceneFile, uniqueName, MAX_FILE_BYTES } from './scene-file.js';

const ADJ = ['blue', 'dark', 'silver', 'golden', 'quiet', 'slow', 'broken', 'hollow', 'velvet', 'neon', 'distant', 'frozen', 'lazy', 'wild', 'pale', 'electric', 'lost', 'soft', 'burning', 'midnight', 'rusty', 'hidden', 'amber', 'cosmic'];
const NOUN = ['moon', 'tree', 'river', 'ghost', 'storm', 'garden', 'echo', 'dream', 'machine', 'ocean', 'signal', 'desert', 'mirror', 'comet', 'forest', 'engine', 'shadow', 'tide', 'lantern', 'orbit', 'bloom', 'harbor', 'thunder', 'drift'];
/** A 1-2 word English name such as "blue moon" or "dark tree". */
export function randomName(rnd = Math.random) {
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  return rnd() < 0.2 ? pick(NOUN) : `${pick(ADJ)} ${pick(NOUN)}`;
}

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

export function defaultDownload(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The save row and the scene list in the panel below the header; the hamburger menu opens them (`openSave`, `openLoad`).
 * `sceneUi` is what applyScene needs: { clear, addFxPanel, addModulePanel, addSequencePanel }. `say(text)` shows a status message.
 */
export function mountScenes({ engine, store, sceneUi, panelEl, say, titleEl = null, download = defaultDownload }) {
  let mode = null; // 'save' | 'load' | null
  let lastName = '';
  const TITLE_KEY = 'pulsar.scene-id'; // the header title survives a reload together with the draft
  const keep = (id) => { try { id === null ? localStorage.removeItem(TITLE_KEY) : localStorage.setItem(TITLE_KEY, String(id)); } catch { /* no storage */ } };
  let currentId = null; // the saved scene shown in the header
  try { currentId = localStorage.getItem(TITLE_KEY); } catch { /* no storage */ }
  const showTitle = () => {
    const entry = currentId === null ? null : store.list().find((e) => e.id === currentId);
    if (!entry) currentId = null;
    else lastName = entry.name; // after a reload the save dialog still proposes the name
    if (!titleEl) return;
    keep(currentId);
    titleEl.textContent = entry ? entry.name : '';
    titleEl.hidden = !entry;
    const brandName = document.getElementById('brand-name');
    if (brandName) brandName.hidden = !!entry; // a named scene replaces the PULSAR wordmark
  };
  let pendingDelete = null;
  let deleteTimer = null;
  let renaming = null;

  const fileInput = el('input', { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  document.body.append(fileInput);

  const disarmDelete = () => {
    clearTimeout(deleteTimer);
    pendingDelete = null;
  };

  const toggleMode = (next) => {
    mode = mode === next ? null : next;
    disarmDelete();
    renaming = null;
    render();
  };
  // like the other menus: a press outside or Escape closes it
  const onOutside = (e) => { if (!panelEl.contains(e.target)) setMode(null); };
  const onEscape = (e) => {
    if (e.key !== 'Escape' || (e.target.closest?.('input') && mode === 'save')) return;
    e.preventDefault();
    setMode(null);
  };
  const setMode = (next) => {
    mode = next;
    disarmDelete();
    renaming = null;
    render();
  };

  function doSave(name) {
    if (!engine.modules.length && !engine.effects.length) {
      say('nothing to save');
      return;
    }
    const r = store.save(name, serializeScene({ modules: engine.modules, effects: engine.effects, stoppedByTransport: engine.stoppedByTransport, sequence: engine.sequence, tempo: engine.tempo, key: engine.key, buses: engine.buses, master: engine.masterBus }));
    if (!r.ok) {
      say(r.error);
      return;
    }
    lastName = cleanName(name, 'scene');
    currentId = store.list().find((e) => e.name === lastName)?.id ?? null;
    say(`saved "${lastName}"`);
    mode = null;
    render();
  }

  async function doLoad(entry) {
    await engine.resume();
    await engine.ready; // a scene with a bitcrusher needs the worklet
    const scene = store.get(entry.id);
    if (!scene) {
      say(`"${entry.name}" could not be loaded`);
      return;
    }
    const { skipped } = applyScene(engine, scene, sceneUi, { stopped: true });
    lastName = entry.name;
    currentId = entry.id;
    say(skipped.length ? `loaded "${entry.name}", skipped: ${skipped.join(', ')}` : `loaded "${entry.name}"`);
    mode = null;
    render();
  }

  function exportCurrent(name) {
    if (!engine.modules.length && !engine.effects.length) {
      say('nothing to export');
      return;
    }
    const scene = serializeScene({ modules: engine.modules, effects: engine.effects, stoppedByTransport: engine.stoppedByTransport, sequence: engine.sequence, tempo: engine.tempo, key: engine.key, buses: engine.buses, master: engine.masterBus });
    const file = sceneToFile(name, scene);
    download(file.filename, file.text);
  }

  function exportEntry(entry) {
    const scene = store.get(entry.id);
    if (!scene) {
      say(`"${entry.name}" could not be exported`);
      return;
    }
    const file = sceneToFile(entry.name, scene);
    download(file.filename, file.text);
  }

  function exportAll() {
    const entries = store.list().flatMap((e) => {
      const scene = store.get(e.id);
      return scene ? [{ name: e.name, scene }] : [];
    });
    if (!entries.length) {
      say('nothing to export');
      return;
    }
    const file = scenesToFile(entries);
    download(file.filename, file.text);
  }

  async function doImport(files) {
    let imported = 0;
    let skipped = 0;
    const reasons = [];
    const notes = [];
    let storageError = null;
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) { // refuse before reading a huge file into memory
        skipped++;
        reasons.push(`${file.name}: file is larger than 1 MB`);
        continue;
      }
      let text;
      try {
        text = await file.text();
      } catch {
        skipped++;
        reasons.push(`${file.name}: could not be read`);
        continue;
      }
      const parsed = parseSceneFile(text, file.name);
      const { entries, problems } = parsed;
      skipped += parsed.skipped;
      for (const p of problems) reasons.push(`${file.name}: ${p}`);
      for (const n of parsed.notes) notes.push(`${file.name}: ${n}`);
      for (const entry of entries) {
        if (storageError) {
          skipped++;
          continue;
        }
        const r = store.save(uniqueName(entry.name, store.list().map((x) => x.name)), entry.scene);
        if (r.ok) {
          imported++;
        } else {
          storageError = r.error;
          skipped++;
          reasons.push(r.error);
        }
      }
    }
    const dropped = notes.length ? `; parts dropped: ${notes.slice(0, 2).join('; ')}` : '';
    say(`imported ${imported}${skipped ? `, skipped ${skipped}: ${reasons.slice(0, 3).join('; ')}` : ''}${dropped}`);
    render();
  }

  fileInput.onchange = () => {
    const files = [...fileInput.files];
    fileInput.value = ''; // the same file can be picked again
    if (files.length) doImport(files);
  };

  function saveRow() {
    const input = el('input', { type: 'text', value: lastName, spellcheck: false, maxLength: 24 });
    input.onkeydown = (e) => {
      if (e.key === 'Enter') doSave(input.value);
      else if (e.key === 'Escape') toggleMode('save');
    };
    const ok = iconButton('check', { label: 'save' });
    ok.onclick = () => doSave(input.value);
    const cancel = iconButton('close', { label: 'cancel' });
    cancel.onclick = () => toggleMode('save');
    const dice = iconButton('dice', { label: 'random name' });
    dice.onclick = () => { input.value = randomName(); input.focus(); };
    const exportFile = iconButton('export', { label: 'export file' });
    exportFile.onclick = () => exportCurrent(input.value);
    queueMicrotask(() => input.focus());
    return el('div', { className: 'row' }, el('label', { textContent: 'save as' }), input, dice, ok, exportFile, cancel);
  }

  function sceneRow(entry) {
    if (renaming === entry.id) {
      const input = el('input', { type: 'text', value: entry.name, spellcheck: false, maxLength: 24 });
      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        renaming = null;
        if (commit) {
          const r = store.rename(entry.id, input.value);
          if (!r.ok) say(r.error);
        }
        render();
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      };
      input.onblur = () => finish(true);
      queueMicrotask(() => { input.focus(); input.select(); });
      return el('div', { className: 'row' }, input);
    }
    const name = el('button', { textContent: entry.name, className: 'scene-name' });
    name.onclick = () => doLoad(entry);
    const exportBtn = iconButton('export', { label: 'export scene' });
    exportBtn.onclick = () => exportEntry(entry);
    const rename = iconButton('rename', { label: 'rename scene' });
    rename.onclick = () => { renaming = entry.id; disarmDelete(); render(); };
    const sure = pendingDelete === entry.id;
    const del = iconButton(sure ? 'check' : 'trash', { label: sure ? 'sure? tap again' : 'delete scene' });
    del.onclick = () => {
      disarmDelete();
      if (!sure) {
        pendingDelete = entry.id;
        deleteTimer = setTimeout(() => {
          pendingDelete = null;
          if (mode === 'load' && !renaming) render(); // never rebuild the panel under something being typed
        }, 3000);
        render();
        return;
      }
      const r = store.remove(entry.id);
      if (!r.ok) say(r.error);
      render();
    };
    return el('div', { className: 'row' }, name, el('span', { className: 'spacer' }), exportBtn, rename, del);
  }

  function render() {
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onEscape, true);
    if (mode) {
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('keydown', onEscape, true);
    }
    showTitle();
    panelEl.replaceChildren();
    if (mode === 'save') panelEl.append(saveRow());
    if (mode === 'load') {
      const scenes = store.list();
      const sep = () => el('div', { className: 'menu-sep', role: 'separator' });
      const importBtn = iconButton('import', { label: 'import scenes' });
      importBtn.onclick = () => fileInput.click();
      const closeLoad = iconButton('close', { label: 'close' });
      closeLoad.onclick = () => setMode(null);
      const top = el('div', { className: 'row' }, importBtn);
      if (scenes.length) {
        const all = iconButton('export', { label: 'export all scenes' });
        all.onclick = exportAll;
        top.append(all);
      }
      top.append(el('span', { className: 'spacer' }), closeLoad);
      panelEl.append(top);
      if (!scenes.length) panelEl.append(sep(), el('div', { className: 'muted', textContent: 'no saved scenes' }));
      for (const entry of scenes) panelEl.append(sep(), sceneRow(entry));
    }
  }
  render();
  return {
    openSave: () => setMode('save'),
    openLoad: () => setMode('load'),
    reset() { currentId = null; lastName = ''; showTitle(); }, // a new scene has no name until it is saved
  };
}
