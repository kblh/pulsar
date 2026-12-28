import { SCALES, pitchClasses, toggleClass, melodicPool, OCTAVE_SHIFT_MAX, RAND_OCTAVES_MAX } from './scales.js';
import { flipStep, formatPattern, isOnlyHit } from './rhythm.js';
import { createStepGrid } from './step-grid.js';
import { createRhythmCircle } from './rhythm-circle.js';
import { BUILT_IN_RHYTHMS, createRhythmStore } from './rhythm-store.js';
import { DRUM_SOUNDS } from './synth.js';
import { createKeyboard } from './keyboard.js';
import { createTonnetz } from './tonnetz.js';
import { createCircle } from './circle.js';
import { WAVES, ROOTS } from './options.js';
import { cleanName, NAME_MAX, serializeModule, cloneModuleData, addModuleFromData, MAX_MODULES, MAX_EFFECTS } from './scene.js';
import { createSwitch } from './switch.js';
import { createCardViz } from './card-viz.js';
import { createModuleMix } from './module-mix.js';
import { mountScenes, defaultDownload } from './scenes-ui.js';
import { serializeScene, applyScene, validateScene } from './scene.js';
import { randomScene as makeRandomScene } from './random-scene.js';
import { addMenuItems, menuItem, createMenu, createStatus } from './menu.js';
import { shouldHandleSpace } from './keys.js';
import { ACCENTS, deriveTheme } from './theme.js';
import { DEFAULT_TEMPO, TEMPO_MIN, TEMPO_MAX } from './timing.js';
import { MAX_FILE_BYTES } from './scene-file.js';
import { moduleFilename, moduleToFile, parseModuleFile } from './module-file.js';
import { createCard } from './card.js';
import { iconButton, setIcon, icon } from './icons.js';
import { createSegmented } from './controls.js';
import { createKnob } from './knob.js';
import { createEnvelopeEditor } from './envelope.js';
import { splitRoot, joinRoot, formatCents } from './hud.js';
import { createPedal } from './pedal.js';
import { SLOTS, BUS_SLOTS, busOptions, outputOptions, busSig } from './sends.js';
import { FX_TYPES, FX_NEEDS_WORKLET } from './fx.js';
import { FX_LABELS } from './fx-fields.js';
import { mountSequenceCard } from './sequence-ui.js';
import { createDetail } from './detail.js';
import { inheritedParams } from './inherit.js';
import { createMelodicModule, createRhythmicModule, createDroneModule, createSynthModule } from './module.js';
import { createPlayPads } from './play-pads.js';
import { createSectionNav } from './section-nav.js';
import { mountMixer } from './mixer-ui.js';
import { makeReorderable, dragHandle, adjacentSteps, reorderCards } from './reorder.js';


function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** A control with its label above it. */
function field(label, ...controls) {
  return el('div', { className: 'field' }, el('span', { className: 'field-label', textContent: label }), ...controls);
}

/** A titled group of fields; on a wide screen the groups sit in columns. */
function group(title, ...children) {
  return el('div', { className: 'group' }, el('h3', { className: 'group-title', textContent: title }), ...children);
}

/** Knobs side by side; they wrap on a narrow screen. */
const knobs = (...nodes) => el('div', { className: 'knobs' }, ...nodes);

function select(options, value, onChange) {
  const s = el('select');
  for (const o of options) s.append(el('option', { value: o, textContent: o, selected: o === value }));
  s.onchange = () => onChange(s.value);
  return s;
}

function text(value, onChange) {
  const i = el('input', { type: 'text', value, spellcheck: false });
  i.onchange = () => onChange(i.value);
  return i;
}

const pct = (v) => `${Math.round(v * 100)}%`;
const waveOptions = WAVES.map((w) => ({ value: w, label: { sawtooth: 'saw', triangle: 'tri' }[w] ?? w }));

/** A segmented switch (the node only). */
const seg = (options, value, ariaLabel, onChange) => createSegmented({ options, value, ariaLabel, onChange }).node;

/** A knob for `m.params[key]`; it shows what the module accepted and never writes on first paint. */
function paramKnob(label, m, key, { min, max, step, format = String, defaultValue }) {
  const k = createKnob({
    min, max, step, format, label, ariaLabel: label, value: m.params[key], defaultValue,
    onInput: (v) => {
      m.setParam(key, v);
      k.set(m.params[key]);
    },
  });
  return k.node;
}

/** The tempo knob; it is dimmed while the global BPM is on. */
function bpmKnob(m) {
  const node = paramKnob('bpm', m, 'bpm', { min: 20, max: 300, step: 1, defaultValue: 120 });
  node.classList.add('bpm-row');
  return node;
}

/** A text grid row: one span per step; update() paints the pattern and playhead. */
function gridRow(name, getPattern, getPitches) {
  const spans = Array.from({ length: 16 }, () => el('span', { className: 'step' }));
  const line = el('div', { className: 'line' }, el('span', { className: 'name', textContent: name }), ...spans);
  return {
    node: line,
    update(playhead) {
      const p = getPattern();
      const pitches = getPitches?.();
      spans.forEach((s, i) => {
        s.textContent = p[i] ? (pitches ? pitches[i].toString(16) : 'x') : '.';
        s.className = `step ${p[i] ? 'on' : 'off'}${i === playhead ? ' now' : ''}`;
      });
    },
  };
}

function pitchRows(m, { withNotes, withOctaves = true, melodic = false }) {
  const cfg = () => ({ ...m.params.pitchConfig });
  const setCfg = (k) => (v) => m.setParam('pitchConfig', { ...cfg(), notes: cfg().notes ?? 'C4 E4 G4 A4', [k]: k === 'octaves' || k === 'octave' ? Number(v) : v });
  const c = m.params.pitchConfig;
  const octaves = createKnob({
    min: 1, max: 4, step: 1, format: String, label: 'octaves', ariaLabel: 'octaves', value: c.octaves ?? 2, defaultValue: 2,
    onInput: (v) => {
      setCfg('octaves')(v);
      octaves.set(m.params.pitchConfig.octaves ?? 2);
    },
  });
  // The octave the melodic module plays in: in the middle at first, three steps down and three up.
  const octave = createKnob({
    min: -OCTAVE_SHIFT_MAX, max: OCTAVE_SHIFT_MAX, step: 1, format: (v) => (v > 0 ? `+${v}` : String(v)), label: 'octave', ariaLabel: 'octave',
    value: c.octave ?? 0, defaultValue: 0,
    onInput: (v) => {
      setCfg('octave')(v);
      octave.set(m.params.pitchConfig.octave ?? 0);
    },
  });
  const mode = createSegmented({ options: ['scale', 'notes'], value: c.mode, ariaLabel: 'pitch mode', onChange: setCfg('mode') });
  const scaleSelect = select(Object.keys(SCALES), c.scale ?? 'pentatonicMinor', setCfg('scale'));
  const rootSelect = select(ROOTS, c.root ?? 'C', setCfg('root'));
  const keyRow = field('root and scale', el('div', { className: 'pair' }, rootSelect, scaleSelect));
  const rows = [
    field(melodic ? 'scale' : 'pitch', mode.node),
    keyRow,
    ...(withOctaves ? [knobs(octaves.node)] : []),
    ...(melodic ? [knobs(octave.node, paramKnob('density', m, 'density', { min: 1, max: 10, step: 1, defaultValue: 4 }))] : []),
    ...(withNotes ? [field('notes', text(c.notes ?? 'C4 E4 G4 A4', setCfg('notes')))] : []),
  ];
  let shown = c.mode;
  // Only a scale has a choice of scale: in notes mode (or once a key outside it is picked) just the root is left.
  const showScale = () => { if (melodic) scaleSelect.hidden = m.params.pitchConfig.mode !== 'scale'; };
  showScale();
  rows.syncMode = () => { // the keyboard can switch the mode
    const now = m.params.pitchConfig.mode;
    if (now !== shown) mode.set((shown = now));
    keyRow.classList.toggle('key-overridden', m.key?.on === true && now === 'scale'); // the global key overrides root and scale
    showScale();
  };
  rows.syncMode.octave = () => octave.set(m.params.pitchConfig.octave ?? 0);
  return rows;
}

/** The three oscillators (wave, level, octave, detune each) of the synth, the melodic module and the drone. */
function oscGroup(m) {
  const oscRow = (i) => {
    const o = () => m.params.oscs[i];
    const set = (key) => (v) => m.setParam(`osc:${i}`, { [key]: v });
    const knob = (label, key, opts) => {
      const k = createKnob({
        ...opts, label, ariaLabel: `osc ${i + 1} ${label}`, value: o()[key],
        onInput: (v) => {
          set(key)(v);
          k.set(o()[key]);
        },
      });
      return k.node;
    };
    return field(`osc ${i + 1}`, el('div', { className: 'osc-row' },
      seg(waveOptions, o().wave, `osc ${i + 1} wave`, set('wave')),
      knobs(
        knob('level', 'level', { min: 0, max: 1, step: 0.05, format: pct, defaultValue: i === 0 ? 1 : 0 }),
        knob('octave', 'octave', { min: -2, max: 2, step: 1, format: (v) => (v > 0 ? `+${v}` : String(v)), defaultValue: 0 }),
        knob('detune', 'detune', { min: -50, max: 50, step: 1, format: formatCents, defaultValue: 0 }),
      )));
  };
  return group('oscillators', ...[0, 1, 2].map(oscRow));
}

const NOTE_VIEW_KEY = 'pulsar.noteView';

/** The notes of a melody as a circle of fifths (the default) or a keyboard, with a switch; the choice is remembered. */
function notePicker({ keyboard, circle }) {
  let view = 'circle';
  try { if (localStorage.getItem(NOTE_VIEW_KEY) === 'keys') view = 'keys'; } catch { /* storage is blocked */ }
  const holder = el('div', { className: 'note-picker' });
  const show = (v) => holder.replaceChildren((v === 'keys' ? keyboard : circle).node);
  const mode = createSegmented({
    options: ['circle', 'keys'], value: view, ariaLabel: 'notes view',
    onChange: (v) => {
      show(v);
      try { localStorage.setItem(NOTE_VIEW_KEY, v); } catch { /* storage is blocked */ }
    },
  });
  show(view);
  return {
    node: el('div', { className: 'note-view' }, mode.node, holder),
    set(classes) {
      keyboard.set(classes);
      circle.set(classes);
    },
  };
}

function melodicControls(m, live) {
  const pitch = pitchRows(m, { withNotes: false, withOctaves: false, melodic: true });
  const set = (k) => (v) => m.setParam(k, v);
  const toggle = (pc) => {
    m.setParam('pitchConfig', toggleClass(m.params.pitchConfig, pc));
    paint();
  };
  const keyboard = notePicker({ keyboard: createKeyboard({ onToggle: toggle }), circle: createCircle({ onToggle: toggle }) });
  const rhythmGrid = createStepGrid({
    ariaLabel: 'rhythm steps',
    onToggle: (i) => {
      if (isOnlyHit(m.state.rhythm.current, i)) return; // a melody needs one hit
      m.setParam('rhythm', formatPattern(flipStep(m.state.rhythm.current, i)));
      paint();
    },
  });
  const paint = () => {
    pitch.syncMode();
    keyboard.set(pitchClasses(m.params.pitchConfig));
    rhythmGrid.set(m.state.rhythm.current);
    // the note each sounding step plays now (the melody evolves, so this follows it)
    const size = melodicPool(m.params.pitchConfig, 0).length; // the notes of one octave; an index past them is an octave higher
    const idx = (i) => Math.min(m.state.melody.current[i], m.pool.length - 1);
    const on = m.state.rhythm.current;
    rhythmGrid.setLabels(on.map((o, i) => (o ? midiName(m.pool[idx(i)]) : '')), on.map((o, i) => (o ? Math.floor(idx(i) / size) : 0)), m.state.velocities);
  };
  paint();
  live.push({ update: (playhead) => { paint(); rhythmGrid.setPlayhead(playhead); } });
  const envelope = createEnvelopeEditor({
    env: m.params.env,
    onChange: (partial) => {
      m.setParam('env', partial);
      envelope.set(m.params.env); // the module's accepted values
    },
  });
  return [
    oscGroup(m),
    group('envelope', envelope.node),
    group('timing', knobs(
      bpmKnob(m),
      paramKnob('swing', m, 'swing', { min: 0, max: 1, step: 0.05, format: pct, defaultValue: 0 }),
    )),
    group('notes', ...pitch, field('notes', keyboard.node)),
    group('rhythm', field('steps', rhythmGrid.node)),
    group('randomize',
      knobs(
        paramKnob('notes', m, 'randomize', { min: 0, max: 10, step: 1, defaultValue: 5 }),
        paramKnob('octaves', m, 'randOctaves', { min: 0, max: RAND_OCTAVES_MAX, step: 1, defaultValue: 0 }),
        paramKnob('rhythm', m, 'rhythmMod', { min: 0, max: 10, step: 1, defaultValue: 5 }),
        paramKnob('density', m, 'densityMod', { min: 1, max: 10, step: 1, defaultValue: 1 }),
        paramKnob('velocity', m, 'velocity', { min: 0, max: 3, step: 1, defaultValue: 0 }),
      ),
      field('evolution', seg(['drift', 'walk'], m.params.evolution, 'evolution', set('evolution')))),
  ];
}

/** The panel title's name: click to edit, Enter or blur keeps it, Esc cancels, empty falls back to the type. */
function nameEditor(obj) {
  const node = el('span');
  const show = () => {
    const b = el('button', { textContent: obj.name, className: 'name-btn', title: 'click to rename' });
    b.onclick = edit;
    node.replaceChildren(b);
  };
  function edit() {
    const input = el('input', { type: 'text', value: obj.name, spellcheck: false, maxLength: NAME_MAX });
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      if (commit) obj.name = cleanName(input.value, obj.type);
      show();
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') {
        e.preventDefault(); // cancels the rename only, the detail stays open
        finish(false);
      }
    };
    input.onblur = () => finish(true);
    node.replaceChildren(input);
    input.focus();
    input.select();
  }
  show();
  return node;
}

/** One send slot: a target select (rebuilt by fill() when effects come and go) and a level knob. */
function sendRow(engine, m, slot, newEffect) {
  const sel = el('select');
  const fill = () => {
    sel.replaceChildren(
      el('option', { value: '', textContent: '—' }),
      ...engine.effects.map((fx) => el('option', { value: fx.id, textContent: `${fx.id} ${fx.name}` })),
    );
    sel.value = m.sends[slot].fx ?? '';
  };
  sel.onchange = () => {
    engine.setSend(m, slot, { fx: sel.value || null });
    sel.value = m.sends[slot].fx ?? '';
  };
  fill();
  sel.setAttribute('aria-label', `send ${slot + 1} target`);
  const level = createKnob({
    min: 0, max: 1, step: 0.01, format: pct, ariaLabel: `send ${slot + 1} level`, value: m.sends[slot].level, defaultValue: 0,
    onInput: (v) => {
      engine.setSend(m, slot, { level: v });
      level.set(m.sends[slot].level);
    },
  });
  // A new effect of the chosen type, created and put into this slot in one go.
  const fresh = el('select', { className: 'send-new' });
  fresh.setAttribute('aria-label', `send ${slot + 1} new effect`);
  const types = FX_TYPES.filter((t) => !FX_NEEDS_WORKLET.includes(t) || engine.hasWorklet());
  fresh.append(el('option', { value: '', textContent: '+' }), ...types.map((t) => el('option', { value: t, textContent: FX_LABELS[t] ?? t })));
  fresh.onchange = async () => {
    const type = fresh.value;
    fresh.value = '';
    if (!type) return;
    const fx = await newEffect(type);
    if (!fx) return;
    engine.setSend(m, slot, { fx: fx.id });
    fill();
  };
  // the head: a grip to drag the row by, its name, and up / down (added by makeReorderable into `steps`)
  const steps = el('span', { className: 'reorder-steps' });
  const head = el('div', { className: 'reorder-head' }, dragHandle(), el('span', { className: 'field-label', textContent: `send ${slot + 1}` }), steps);
  const row = el('div', { className: 'field send-field' }, head, el('div', { className: 'send' }, sel, fresh, level.node));
  /** Shows what the slot holds now (after a reorder swapped the slot data). */
  const update = () => {
    sel.value = m.sends[slot].fx ?? '';
    level.set(m.sends[slot].level);
  };
  return { row, fill, update, steps };
}

/** One bus send slot: a bus select (rebuilt by fill() when buses come and go) and a level knob. */
function busSendRow(engine, m, slot) {
  const sel = el('select');
  const fill = () => {
    sel.replaceChildren(...busOptions(engine.buses).map((o) => el('option', { value: o.value, textContent: o.text })));
    sel.value = m.busSends[slot].bus ?? '';
  };
  sel.onchange = () => {
    engine.setBusSend(m, slot, { bus: sel.value || null });
    sel.value = m.busSends[slot].bus ?? '';
  };
  fill();
  sel.setAttribute('aria-label', `bus send ${slot + 1} target`);
  const level = createKnob({
    min: 0, max: 1, step: 0.01, format: pct, ariaLabel: `bus send ${slot + 1} level`, value: m.busSends[slot].level, defaultValue: 0,
    onInput: (v) => {
      engine.setBusSend(m, slot, { level: v });
      level.set(m.busSends[slot].level);
    },
  });
  return { row: field(`bus send ${slot + 1}`, el('div', { className: 'send' }, sel, level.node)), fill };
}

/** The module's output: the master or a bus. `fill()` rebuilds the options when buses come and go, `update()` follows a change made in the mixer. */
function outputRow(engine, m) {
  const sel = el('select');
  const update = () => { sel.value = m.output ?? ''; };
  const fill = () => {
    sel.replaceChildren(...outputOptions(engine.buses).map((o) => el('option', { value: o.value, textContent: o.text })));
    update();
  };
  sel.onchange = () => {
    engine.setOutput(m, sel.value || null);
    update();
  };
  fill();
  sel.setAttribute('aria-label', 'output');
  return { row: field('output', sel), fill, update };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const midiName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

/** The drone's base tone: a tone select and an octave knob. Both show what the module accepted. */
function rootPicker(m) {
  const cur = () => splitRoot(m.params.rootNote) ?? { root: 'C', octave: 2 };
  const show = () => {
    const c = cur();
    tone.value = c.root;
    octave.set(c.octave);
  };
  const apply = (root, oct) => {
    m.setParam('rootNote', joinRoot(root, oct)); // the module refuses tones outside C0-C6
    show();
  };
  const tone = select(ROOTS, cur().root, (root) => apply(root, cur().octave));
  const octave = createKnob({
    min: 0, max: 6, step: 1, format: String, label: 'octave', ariaLabel: 'octave', value: cur().octave, defaultValue: 2,
    onInput: (o) => apply(tone.value, o),
  });
  const toneRow = field('base tone', tone);
  return Object.assign([toneRow, knobs(octave.node)], { show: () => toneRow.classList.toggle('key-overridden', m.key?.on === true) });
}

/** The live synth: pads to play, three oscillators, an envelope and a scale. */
const PAD_LAYOUT_KEY = 'pulsar.padLayout';
const padLayoutOptions = [{ value: 'grid', label: 'grid', icon: 'grid' }, { value: 'keys', label: 'keys', icon: 'keys' }, { value: 'kalimba', label: 'kalimba', icon: 'kalimba' }, { value: 'tonnetz', label: 'tonnetz', icon: 'tonnetz' }];

function synthControls(m, live) {
  let padLayout = 'grid';
  try {
    const saved = window.localStorage.getItem(PAD_LAYOUT_KEY);
    if (saved === 'kalimba' || saved === 'keys' || saved === 'tonnetz') padLayout = saved;
  } catch { /* no storage */ }
  let layoutNow = padLayout;
  const pads = createPlayPads({
    label: (i) => midiName(m.padNote(i)),
    role: (i) => m.padRole(i),
    layout: padLayout === 'tonnetz' ? 'grid' : padLayout,
    keysActive: () => m.running && layoutNow !== 'tonnetz', // the active synth is played from the computer keyboard on the main page too
    onDown: (i) => m.noteOn(i),
    onUp: (i) => m.noteOff(i),
    onSlide: (from, to) => m.slide(from, to),
  });
  // the tonnetz is a layout of its own: circles play a note, triangles a chord (from the scale's root note, one octave up from the octave knob)
  const tonnetz = createTonnetz({
    root: () => m.padNote(0),
    name: midiName,
    onDown: (id, midis) => m.noteOnMidis(id, midis),
    onUp: (id) => m.noteOff(id),
    onSlide: (from, to, midis) => m.slideMidis(from, to, midis),
  });
  const showLayout = () => {
    pads.node.style.display = layoutNow === 'tonnetz' ? 'none' : ''; // not [hidden]: the grid's display wins over it
    tonnetz.node.style.display = layoutNow === 'tonnetz' ? '' : 'none';
  };
  showLayout();
  live.push({ update: () => {
    pads.setLabels();
    if (layoutNow === 'tonnetz') tonnetz.setLabels();
    if (!m.running) { pads.releaseAll(); tonnetz.releaseAll(); }
  } });
  const envelope = createEnvelopeEditor({
    env: m.params.env,
    onChange: (partial) => {
      m.setParam('env', partial);
      envelope.set(m.params.env);
    },
  });
  const pitch = pitchRows(m, { withNotes: true, withOctaves: false });
  live.push({ update: () => pitch.syncMode() });
  return [
    group('play',
      el('div', { className: 'play-layout' }, seg(padLayoutOptions, padLayout, 'pad layout', (v) => {
        pads.releaseAll();
        tonnetz.releaseAll();
        layoutNow = v;
        if (v !== 'tonnetz') pads.setLayout(v);
        showLayout();
        if (v === 'tonnetz') tonnetz.setLabels();
        try { window.localStorage.setItem(PAD_LAYOUT_KEY, v); } catch { /* no storage */ }
      })),
      pads.node,
      tonnetz.node,
      Object.assign(knobs(
        paramKnob('octave', m, 'octave', { min: -2, max: 2, step: 1, format: (v) => (v > 0 ? `+${v}` : String(v)), defaultValue: 0 }),
        paramKnob('portamento', m, 'glide', { min: 0, max: 0.15, step: 0.005, format: (v) => (v === 0 ? 'off' : `${Math.round(v * 1000)} ms`), defaultValue: 0 }),
      ), { className: 'knobs play-octave' })),
    oscGroup(m),
    group('envelope', envelope.node),
    group('scale', ...pitch),
  ];
}

function droneControls(m, live) {
  const root = rootPicker(m);
  const pitch = pitchRows(m, { withNotes: true });
  live.push({ update: () => { root.show(); pitch.syncMode(); } });
  return [
    oscGroup(m),
    group('pitch', ...root, ...pitch),
    group('evolution', knobs(
      paramKnob('max extra', m, 'maxExtra', { min: 0, max: 6, step: 1 }),
      paramKnob('rate', m, 'rate', { min: 1, max: 10, step: 1 }),
      paramKnob('fade', m, 'fade', { min: 0.5, max: 30, step: 0.5, format: (v) => `${v} s` }),
    )),
  ];
}

/** A one-line status row for modules without a step grid. */
function statusRow(name, getText) {
  const value = el('span', { textContent: '' });
  const line = el('div', { className: 'line' }, el('span', { className: 'name', textContent: name }), value);
  return { node: line, update: () => { value.textContent = getText(); } };
}

const RHYTHM_VIEW_KEY = 'pulsar.rhythmView';
const storageOrNull = () => { try { return window.localStorage; } catch { return null; } };
const rhythmStore = createRhythmStore(storageOrNull() ?? { getItem: () => null, setItem: () => { throw new Error('no storage'); } });

/** Built-in grooves and the user's saved ones: pick to load, save the current one under a name, delete a saved one. */
function rhythmLibrary(m, repaint) {
  const msg = el('div', { className: 'muted rhythm-msg', role: 'status' });
  const picker = el('select');
  picker.setAttribute('aria-label', 'rhythm');
  const name = el('input', { type: 'text', placeholder: 'name', spellcheck: false, maxLength: 24 });
  name.setAttribute('aria-label', 'rhythm name');
  const remove = iconButton('trash', { label: 'delete saved rhythm' });
  const say = (t) => { msg.textContent = t; };
  const option = (r, saved) => el('option', { value: `${saved ? 's' : 'b'}:${r.id}`, textContent: r.name });
  const refill = (selected) => {
    const saved = rhythmStore.list();
    picker.replaceChildren(
      el('option', { value: '', textContent: 'choose a rhythm' }),
      el('optgroup', { label: 'built in' }, ...BUILT_IN_RHYTHMS.map((r) => option(r, false))),
      ...(saved.length ? [el('optgroup', { label: 'saved' }, ...saved.map((r) => option(r, true)))] : []));
    picker.value = selected ?? '';
    remove.disabled = !picker.value.startsWith('s:');
  };
  const find = (value) => (value.startsWith('s:') ? rhythmStore.get(value.slice(2)) : BUILT_IN_RHYTHMS.find((r) => r.id === value.slice(2)));
  picker.onchange = () => {
    const r = picker.value ? find(picker.value) : null;
    remove.disabled = !picker.value.startsWith('s:');
    if (!r) return;
    for (const [d, pattern] of Object.entries(r.voices)) m.setParam(`voice:${d}`, pattern);
    for (const d of ['kick', 'snare', 'hat']) m.setParam(`rotation:${d}`, r.rotation?.[d] ?? 0);
    for (const [d, n] of Object.entries(r.sounds ?? {})) m.setParam(`sound:${d}`, n);
    say('');
    repaint();
  };
  const save = iconButton('save', { label: 'save the rhythm' });
  save.onclick = () => {
    const r = rhythmStore.save(name.value, { voices: m.params.voices, rotation: m.params.rotation, sounds: m.params.sounds });
    if (!r.ok) return say(r.error);
    say(`saved "${name.value.trim()}"`);
    name.value = '';
    refill(`s:${r.id}`);
  };
  name.onkeydown = (e) => { if (e.key === 'Enter') save.onclick(); };
  remove.onclick = () => {
    const r = rhythmStore.remove(picker.value.slice(2));
    say(r.ok ? 'deleted' : r.error);
    refill();
  };
  refill();
  return field('rhythms', picker, el('div', { className: 'pair' }, name, save, remove), msg);
}

function rhythmicControls(m, live) {
  const set = (k) => (v) => m.setParam(k, v);
  const DRUMS = ['kick', 'snare', 'hat'];
  let lane = 'kick';
  const flip = (drum, i) => {
    m.setParam(`voice:${drum}`, formatPattern(flipStep(m.state.voices[drum].current, i)));
    paint();
  };
  const grid = createStepGrid({ ariaLabel: 'kick steps', onToggle: (i) => flip(lane, i), max: 32 });
  const circle = createRhythmCircle({ onToggle: flip });
  const paint = () => {
    grid.set(m.state.voices[lane].current);
    circle.set(Object.fromEntries(DRUMS.map((d) => [d, m.state.voices[d].current])), m.params.rotation);
  };
  const laneField = field('lane', seg(DRUMS, lane, 'lane', (v) => {
    lane = v;
    grid.node.setAttribute('aria-label', `${lane} steps`);
    paint();
  }));
  const gridField = field('steps', grid.node);
  let view = 'circle';
  try { if (localStorage.getItem(RHYTHM_VIEW_KEY) === 'grid') view = 'grid'; } catch { /* storage is blocked */ }
  const circleBox = el('div', { className: 'circle-box' }, circle.node);
  const showView = (v) => {
    view = v;
    circleBox.hidden = v !== 'circle';
    laneField.hidden = gridField.hidden = v !== 'grid';
  };
  const viewSeg = seg(['circle', 'grid'], view, 'rhythm view', (v) => {
    showView(v);
    try { localStorage.setItem(RHYTHM_VIEW_KEY, v); } catch { /* storage is blocked */ }
  });
  showView(view);
  const muteButtons = DRUMS.map((d) => {
    const b = el('button', { type: 'button', className: 'mute-btn' });
    const show = () => {
      const muted = m.params.mute[d];
      b.setAttribute('aria-pressed', String(muted));
      b.title = `${muted ? 'unmute' : 'mute'} ${d}`;
      b.setAttribute('aria-label', `mute ${d}`); // the state is aria-pressed
      b.replaceChildren(icon(muted ? 'mute' : 'sound'), el('span', { textContent: d }));
    };
    b.onclick = () => {
      m.setParam(`mute:${d}`, !m.params.mute[d]);
      show();
    };
    show();
    return b;
  });
  const soundSegs = DRUMS.map((d) => createSegmented({
    options: DRUM_SOUNDS[d], value: DRUM_SOUNDS[d][m.params.sounds[d]], ariaLabel: `${d} sound`,
    onChange: (v) => m.setParam(`sound:${d}`, DRUM_SOUNDS[d].indexOf(v)),
  }));
  // Steps and rotation of each lane: the rotation knob ends at the lane's last step, so it is built again when the lane changes length.
  const laneKnobs = DRUMS.map((d) => {
    const box = el('div', { className: 'knobs' });
    let rot = null;
    let subs = null;
    const build = () => {
      const n = m.state.voices[d].current.length;
      subs.set(n);
      rot = createKnob({
        min: 0, max: n - 1, step: 1, format: String, label: 'rotation', ariaLabel: `${d} rotation`, value: m.params.rotation[d], defaultValue: 0,
        onInput: (v) => {
          m.setParam(`rotation:${d}`, v);
          rot.set(m.params.rotation[d]);
          paint();
        },
      });
      box.replaceChildren(subs.node, rot.node);
    };
    subs = createKnob({
      min: 2, max: 32, step: 1, format: String, label: 'steps', ariaLabel: `${d} steps`, value: m.state.voices[d].current.length, defaultValue: 16,
      onInput: (v) => {
        m.setParam(`subs:${d}`, v);
        subs.set(m.state.voices[d].current.length);
        build();
        paint();
      },
    });
    build();
    return { node: field(d, box), build };
  });
  const library = rhythmLibrary(m, () => {
    laneKnobs.forEach((k) => k.build());
    paint();
    soundSegs.forEach((sg, k) => sg.set(DRUM_SOUNDS[DRUMS[k]][m.params.sounds[DRUMS[k]]]));
  });
  paint();
  live.push({
    update: (playhead) => {
      paint();
      const j = (stepsOf, pos) => (pos < 0 ? -1 : (((pos - m.params.rotation[lane]) % stepsOf) + stepsOf) % stepsOf);
      grid.setPlayhead(playhead < 0 ? -1 : j(m.state.voices[lane].current.length, m.state.positions[lane]));
      circle.setPlayhead(playhead, m.state.positions);
    },
  });
  return [
    group('timing', knobs(
      bpmKnob(m),
      paramKnob('swing', m, 'swing', { min: 0, max: 1, step: 0.05, format: pct, defaultValue: 0 }),
    )),
    group('pattern',
      field('view', viewSeg),
      circleBox,
      laneField,
      gridField,
      field('mute', el('div', { className: 'mute-row' }, ...muteButtons))),
    group('steps and rotation', ...laneKnobs.map((k) => k.node)),
    group('sounds', ...DRUMS.map((d, k) => field(d, soundSegs[k].node))),
    group('rhythms', library),
    group('evolution',
      knobs(paramKnob('rhythm mod', m, 'rhythmMod', { min: 1, max: 10, step: 1 })),
      field('evolution', seg(['drift', 'walk'], m.params.evolution, 'evolution', set('evolution')))),
  ];
}

export function mountUi({ engine, effectsEl, mixerEl = null, modulesEl, synthsEl, sequenceEl, addBtn, addMenuEl, menuBtn, mainMenuEl, statusEl, transportEl, scenePanelEl, store, draft = null, accent, updates = null }) {
  const panels = new Map(); // module id -> { card, rows, module, mix, viz, synthOn }
  const fxCards = new Map(); // effect id -> { card, fx, bypass, pedal }
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const detail = createDetail({
    win: window,
    doc: document,
    transition: (fn) => {
      if (!document.startViewTransition || reduced.matches) return void fn();
      const t = document.startViewTransition(fn);
      t.ready.catch(() => {}); // a newer transition skipping this one rejects `ready`; that is fine
      return t;
    },
  });
  const sendFills = new Map(); // module id -> fill functions of its send selects
  const busFills = new Map(); // module id -> fill functions of its bus send selects
  const reorders = new Map(); // module id -> dispose of its send reorder
  let effectsSig = '';
  let busesSig = '';

  function removeFxPanel(id) {
    engine.removeEffect(id);
    const entry = fxCards.get(id);
    if (entry && detail.current() === entry.card) detail.close();
    entry?.card.node.remove();
    fxCards.delete(id);
  }

  let sequenceUi = null; // the card of the one sequence, if there is one

  function addSequencePanel(seq) {
    sequenceUi = mountSequenceCard({ engine, seq, detail, container: sequenceEl, nameEditor, onRemove: removeSequencePanel });
  }

  function removeSequencePanel() {
    if (sequenceUi) {
      if (detail.current() === sequenceUi.card) detail.close();
      sequenceUi.remove();
      sequenceUi = null;
    }
    engine.removeSequence();
  }

  function removeModulePanel(id) {
    engine.removeModule(id);
    sendFills.delete(id);
    busFills.delete(id);
    reorders.get(id)?.();
    reorders.delete(id);
    const entry = panels.get(id);
    if (entry && detail.current() === entry.card) detail.close();
    entry?.card.node.remove();
    panels.delete(id);
  }

  /** The hamburger in a card's detail header: clone, export and remove live in its menu. */
  function actionsMenu(items) {
    const button = iconButton('menu', { label: 'actions' });
    const panel = el('div', { className: 'menu card-menu', role: 'menu', hidden: true });
    createMenu({
      button,
      panel,
      render(p) {
        for (const it of items) {
          p.append(menuItem(it));
          if (it !== items[items.length - 1]) p.append(el('div', { className: 'menu-sep', role: 'separator' }));
        }
      },
    });
    return el('span', { className: 'card-menu-wrap' }, button, panel);
  }

  function addFxPanel(fx) {
    const bypass = createSwitch({ label: 'effect on', on: fx.enabled, onToggle: () => { engine.setFxEnabled(fx, !fx.enabled); bypass.set(fx.enabled); } });
    const remove = { icon: 'trash', label: 'remove', onSelect: () => removeFxPanel(fx.id) };
    const cloneBtn = {
      icon: 'clone',
      label: 'clone',
      onSelect: async () => {
        if (engine.effects.length >= MAX_EFFECTS) return say(`at most ${MAX_EFFECTS} effects`);
        let copy = null;
        try {
          copy = engine.addEffect(fx.type, JSON.parse(JSON.stringify(fx.params)));
          copy.name = cleanName(`${fx.name} copy`, fx.type);
          if (fx.enabled === false) engine.setFxEnabled(copy, false);
          addFxPanel(copy);
        } catch {
          if (copy) { try { engine.removeEffect(copy.id); } catch { /* already gone */ } }
          say('could not clone the effect');
        }
      },
    };
    const pedal = createPedal({
      fx,
      setParam: (key, v) => engine.setFxParam(fx, key, v),
      onToggle: () => {
        engine.setFxEnabled(fx, !fx.enabled);
        bypass.set(fx.enabled);
      },
    });
    const controls = pedal.node;
    const viz = createCardViz(`effect:${fx.type}`);
    const card = createCard({
      kind: 'effect',
      title: fx.name,
      grip: true,
      nameEditor: el('span', {}, `${fx.id} `, nameEditor(fx)),
      lead: [bypass.node],
      bg: viz.node,
      actions: [actionsMenu([cloneBtn, remove])],
      body: [controls],
      detail,
    });
    card.node.dataset.id = String(fx.id);
    fxCards.set(fx.id, { card, fx, bypass, pedal, viz });
    effectsEl.append(card.node);
  }

  function addPanel(m) {
    const isSynth = m.type === 'synth'; // played by hand: no start / stop
    // A synth is switched on or off like an effect (only one is on at a time); the other modules keep running and are muted or unmuted.
    const synthOn = isSynth ? createSwitch({ label: 'synth on', on: m.running, onToggle: () => { engine.setRunning(m, !m.running); synthOn.set(m.running); } }) : null;
    const mix = createModuleMix(engine, m); // [M] [S], volume and pan sit on the card itself
    const viz = createCardViz(m.type);
    const remove = { icon: 'trash', label: 'remove', onSelect: () => removeModulePanel(m.id) };
    const cloneBtn = {
      icon: 'clone',
      label: 'clone',
      onSelect: () => {
        if (engine.modules.length >= MAX_MODULES) return say(`at most ${MAX_MODULES} modules`);
        const data = cloneModuleData(m, { effects: engine.effects, buses: engine.buses, stoppedByTransport: engine.stoppedByTransport });
        try {
          addPanel(addModuleFromData(engine, data, { fxs: engine.effects, buses: engine.buses }));
        } catch {
          say('could not clone the module');
        }
      },
    };
    const exportBtn = {
      icon: 'export',
      label: 'export',
      onSelect: () => defaultDownload(moduleFilename(m.name), moduleToFile(serializeModule(m, engine.stoppedByTransport))),
    };

    let rows;
    if (m.type === 'drone') {
      rows = [
        statusRow('now', () =>
          [...m.state.sounding().map(midiName), ...m.state.releasing().map((n) => `${midiName(n)}↓`)].join(' + '),
        ),
      ];
    } else if (m.type === 'melodic') {
      rows = [gridRow('pitch', () => m.state.rhythm.current, () => m.state.melody.current)];
    } else {
      rows = [];
    }
    const live = []; // updaters of the interactive controls (step grids, keyboard)
    const grid = el('div', { className: 'grid' }, ...rows.map((r) => r.node));
    const sends = Array.from({ length: SLOTS }, (_, slot) => sendRow(engine, m, slot, addEffect));
    const busSends = Array.from({ length: BUS_SLOTS }, (_, slot) => busSendRow(engine, m, slot));
    sendFills.set(m.id, sends.map((x) => x.fill));
    const output = outputRow(engine, m);
    busFills.set(m.id, [...busSends.map((x) => x.fill), output.fill]);
    const sendsGroup = group('sends', ...sends.map((x) => x.row));
    // parallel sends: moving a slot changes nothing heard, only where they sit. The engine swaps two slots, so a drag
    // over several rows is a run of adjacent swaps: the rows between shift, as in the insert list.
    reorders.set(m.id, makeReorderable(sendsGroup, {
      handleSelector: '.drag-handle',
      rows: sends.map((x) => x.row),
      controlsIn: (row, i) => sends[i].steps,
      onMove: (from, to) => {
        for (const [a, b] of adjacentSteps(from, to)) engine.moveSend(m, a, b);
        sends.forEach((x) => x.update());
      },
    }));
    const controls = [
      ...{ melodic: melodicControls, rhythmic: rhythmicControls, drone: droneControls, synth: synthControls }[m.type](m, live),
      sendsGroup,
      group('bus sends', output.row, ...busSends.map((x) => x.row)),
    ];
    // the pattern view joins the rhythm section when the module has one (a melodic module), so it is one tab on a phone
    const rhythmGroup = controls.find((c) => c.classList?.contains('group') && c.querySelector('.group-title')?.textContent === 'rhythm');
    if (rhythmGroup && rows.length) rhythmGroup.append(grid);
    const card = createCard({
      kind: isSynth ? 'module synth' : 'module',
      iconName: { melodic: 'note', rhythmic: 'drum', drone: 'wave', synth: 'pads' }[m.type],
      title: `${m.name}`,
      nameEditor: nameEditor(m),
      grip: true,
      lead: mix.lead,
      trail: synthOn ? [synthOn.node] : [],
      mix: mix.row,
      bg: viz.node,
      actions: [actionsMenu([cloneBtn, exportBtn, remove])],
      body: [el('div', { className: 'groups' }, ...controls, ...(rows.length && !rhythmGroup ? [group('pattern view', grid)] : []))],
      detail,
    });
    createSectionNav({ scroller: card.node, head: card.node.querySelector('.card-head'), groups: [...card.node.querySelectorAll('.group')] });
    card.node.dataset.id = String(m.id);
    (isSynth && synthsEl ? synthsEl : modulesEl).append(card.node);
    panels.set(m.id, { card, rows: [...rows, ...live], module: m, mix, viz, synthOn, syncOutput: output.update });
  }

  async function add(factory) {
    await engine.resume();
    const m = factory();
    engine.addModule(m);
    addPanel(m);
  }

  async function addEffect(type) {
    await engine.resume();
    await engine.ready; // the bitcrusher needs its worklet
    try {
      const fx = engine.addEffect(type);
      addFxPanel(fx);
      return fx;
    } catch {
      return null; // an effect this browser cannot build (the menu does not offer it)
    }
  }

  const say = createStatus(statusEl);
  const mixer = mixerEl ? mountMixer({ engine, container: mixerEl, detail, say, nameEditor }) : null;
  let scenes = null; // the save/load panel, when there is a scene store

  const sceneUi = {
    clear() {
      detail.close();
      for (const m of [...engine.modules]) removeModulePanel(m.id);
      for (const fx of [...engine.effects]) removeFxPanel(fx.id);
      removeSequencePanel();
      // a load is a full replace: no buses, the master back to volume 0.8 without inserts (the master card follows its chain)
      for (const bus of [...engine.buses]) {
        if (mixer) mixer.removeBusPanel(bus.id); else engine.removeBus(bus.id);
      }
      engine.setMasterVolume(0.8);
      engine.masterBus.setLimiter(true);
      for (const it of [...engine.masterBus.chain.items]) engine.masterBus.chain.remove(it.id);
    },
    addFxPanel,
    addModulePanel: addPanel,
    addSequencePanel,
    addBusPanel: (bus) => mixer?.addBusPanel(bus),
  };

  setIcon(addBtn, 'plus', 'add');
  setIcon(menuBtn, 'menu', 'menu');
  const addActions = {
    // a new module takes over the key, scale and rhythm of the ones already there
    melodic: () => add(() => createMelodicModule(inheritedParams('melodic', engine.modules))),
    rhythmic: () => add(() => createRhythmicModule(inheritedParams('rhythmic', engine.modules))),
    drone: () => add(() => createDroneModule(inheritedParams('drone', engine.modules))),
    synth: () => add(() => createSynthModule(inheritedParams('synth', engine.modules))),
    sequence: () => {
      let seq;
      try {
        seq = engine.addSequence({});
      } catch {
        return; // there is one already
      }
      addSequencePanel(seq);
    },
    import: () => {
      engine.resume().catch(() => {}); // here is the user's gesture; after the file picker there may be none (iOS)
      moduleInput.click();
    },
  };
  createMenu({
    button: addBtn,
    panel: addMenuEl,
    render(panel) {
      panel.classList.add('menu-grid');
      let group = null;
      for (const item of addMenuItems({ hasWorklet: engine.hasWorklet(), hasSequence: !!engine.sequence })) {
        const run = item.id.startsWith('fx:') ? () => addEffect(item.id.slice(3)) : addActions[item.id];
        if (group !== null && item.group !== group) panel.append(el('div', { className: 'menu-sep', role: 'separator' }));
        group = item.group;
        panel.append(menuItem({ icon: item.icon, label: item.label, onSelect: run, tile: item.tile }));
      }
    },
  });

  // a plus in the title of the synth, modules and effects sections adds one of that kind right there
  const sectionAdd = (listEl, label, groups) => {
    const title = listEl?.parentElement?.querySelector('.section-title');
    if (!title) return;
    const button = iconButton('plus', { label, className: 'section-add' });
    const items = () => addMenuItems({ hasWorklet: engine.hasWorklet(), hasSequence: !!engine.sequence }).filter((i) => groups.includes(i.group));
    const run = (item) => (item.id.startsWith('fx:') ? addEffect(item.id.slice(3)) : addActions[item.id]());
    if (groups.includes('synth')) {
      button.onclick = () => run(items()[0]);
      title.append(button);
      return;
    }
    const panel = el('div', { className: 'menu menu-grid', role: 'menu', hidden: true });
    title.append(el('span', { className: 'card-menu-wrap' }, button, panel));
    createMenu({
      button,
      panel,
      render(p) {
        for (const item of items()) p.append(menuItem({ icon: item.icon, label: item.label, tile: item.tile, onSelect: () => run(item) }));
      },
    });
  };
  for (const [el, list] of [[synthsEl, engine.modules], [modulesEl, engine.modules], [effectsEl, engine.effects]]) if (el) reorderCards(el, list);
  sectionAdd(synthsEl, 'add synth', ['synth']);
  sectionAdd(modulesEl, 'add module', ['modules']);
  sectionAdd(effectsEl, 'add effect', ['fx']);

  const confirmTimers = new Set();
  const randomScene = async () => {
    await engine.resume();
    await engine.ready; // a scene with a bitcrusher needs the worklet
    const { scene } = validateScene(makeRandomScene(Math.random, { worklet: engine.hasWorklet() }));
    if (!scene) return;
    scenes?.reset(); // a random scene has no name until it is saved
    applyScene(engine, scene, sceneUi);
    say('random scene');
  };
  createMenu({
    button: menuBtn,
    panel: mainMenuEl,
    render(panel, close) {
      for (const t of confirmTimers) clearTimeout(t);
      confirmTimers.clear();
      const isEmpty = () => !engine.modules.length && !engine.effects.length && !engine.sequence;
      // a row that empties the scene: the second tap confirms (an empty scene needs no confirmation)
      const confirmItem = (iconName, label, run) => {
        let armed = false;
        let timer = null;
        const item = menuItem({
          icon: iconName,
          label,
          keepOpen: true,
          onSelect() {
            if (isEmpty()) {
              run();
              return close();
            }
            if (!armed) {
              armed = true;
              setIcon(item, 'check');
              item.querySelector('span').textContent = 'sure? tap again';
              timer = setTimeout(() => {
                armed = false;
                setIcon(item, iconName);
                item.querySelector('span').textContent = label;
              }, 5000);
              confirmTimers.add(timer);
              return undefined;
            }
            clearTimeout(timer);
            run();
            return close();
          },
        });
        return item;
      };
      const newItem = confirmItem('new', 'new scene', () => {
        sceneUi.clear();
        scenes?.reset();
        engine.setTempo(DEFAULT_TEMPO);
      });
      const randomItem = confirmItem('dice', 'random scene', randomScene);
      const sep = () => el('div', { className: 'menu-sep', role: 'separator' });
      panel.append(newItem, sep(), randomItem);
      if (scenes) {
        panel.append(sep(), menuItem({ icon: 'load', label: 'load', onSelect: () => scenes.openLoad() }));
        panel.append(sep(), menuItem({ icon: 'save', label: 'save', onSelect: () => scenes.openSave() }));
      }
      if (accent) {
        const swatches = el('div', { className: 'swatches' });
        const paint = () => swatches.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === accent.get())));
        for (const a of ACCENTS) {
          const b = el('button', { type: 'button', className: 'swatch', title: a.name });
          b.dataset.id = a.id;
          b.setAttribute('aria-label', a.name);
          b.style.background = deriveTheme(a.hue, a.mono)['--accent'];
          b.onclick = () => {
            accent.set(a.id);
            paint();
          };
          swatches.append(b);
        }
        paint();
        const themeItem = menuItem({
          icon: 'theme',
          label: 'theme',
          keepOpen: true,
          onSelect: () => (swatches.isConnected ? swatches.remove() : themeItem.after(swatches)), // stays open, so colours can be tried
        });
        panel.append(sep(), themeItem);
      }
      if (updates?.pending) {
        panel.append(sep(), menuItem({ icon: 'use', label: `update to ${updates.pending}`, onSelect: () => { say('updating...'); updates.apply(); } }));
      }
      if (updates?.version) panel.append(el('div', { className: 'menu-version muted', textContent: `pulsar ${updates.version}` }));
    },
  });

  if (updates) {
    updates.onChange(() => {
      const has = !!updates.pending;
      const was = menuBtn.classList.contains('has-update');
      menuBtn.classList.toggle('has-update', has);
      if (has && !was) say(`new version ${updates.pending} - menu > update`);
    });
  }

  // Importing module files: each file becomes a new module (its sends stay empty, effects are not part of a module file).
  const moduleInput = el('input', { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  async function importModules(files) {
    let added = 0;
    let skipped = 0;
    const reasons = [];
    const skip = (file, why) => {
      skipped++;
      reasons.push(`${file.name}: ${why}`);
    };
    for (const file of files) {
      if (engine.modules.length >= MAX_MODULES) { skip(file, `there are already ${MAX_MODULES} modules`); continue; }
      if (file.size > MAX_FILE_BYTES) { skip(file, 'file is larger than 1 MB'); continue; } // before reading it
      let text;
      try {
        text = await file.text();
      } catch {
        skip(file, 'could not be read');
        continue;
      }
      const { entries, problems } = parseModuleFile(text);
      if (!entries.length) { skip(file, problems[0] ?? 'nothing usable'); continue; }
      try {
        addPanel(addModuleFromData(engine, entries[0]));
        added++;
      } catch {
        skip(file, 'could not be added');
      }
    }
    say(`imported ${added}${skipped ? `, skipped ${skipped}: ${reasons.slice(0, 3).join('; ')}` : ''}`);
  }
  moduleInput.onchange = () => {
    const files = [...moduleInput.files];
    moduleInput.value = ''; // the same file can be picked again
    if (files.length) importModules(files);
  };
  document.body.append(moduleInput);

  // Offer [play all] whenever nothing is actually running (or the transport was stopped).
  const showsPlay = () => engine.isStopped() || (engine.hasModules() && !engine.anyRunning());
  const global = iconButton('play', { label: 'play all', className: 'play' });
  const togglePlay = async () => {
    await engine.resume();
    if (showsPlay()) engine.playAll(); else engine.stopAll();
  };
  global.onclick = togglePlay;
  const tempoToggle = iconButton('metronome', { label: 'global bpm' });
  tempoToggle.onclick = () => engine.setTempo({ on: !engine.tempo.on });
  const tempoInput = el('input', { type: 'number', className: 'bpm-input', min: TEMPO_MIN, max: TEMPO_MAX, step: 1, value: engine.tempo.bpm });
  tempoInput.setAttribute('aria-label', 'global bpm');
  const setBpm = (v) => {
    if (Number.isFinite(v)) engine.setTempo({ bpm: v });
    tempoInput.value = engine.tempo.bpm;
  };
  tempoInput.onchange = () => setBpm(Number(tempoInput.value));
  const bpmDown = iconButton('minus', { label: 'slower' });
  bpmDown.onclick = () => setBpm(engine.tempo.bpm - 1);
  const bpmUp = iconButton('plus', { label: 'faster' });
  bpmUp.onclick = () => setBpm(engine.tempo.bpm + 1);
  const keyToggle = iconButton('scale', { label: 'global scale' });
  keyToggle.onclick = () => engine.setKey({ on: !engine.key.on });
  const keyRoot = select(ROOTS, engine.key.root, (root) => engine.setKey({ root }));
  const keyScale = select(Object.keys(SCALES), engine.key.scale, (scale) => engine.setKey({ scale }));
  keyRoot.setAttribute('aria-label', 'global root');
  keyScale.setAttribute('aria-label', 'global scale');
  // The bar itself only reports what is shared; the controls live in a panel that opens upwards.
  const bpmInfo = el('span', { className: 'transport-info bpm-info' });
  const keyInfo = el('span', { className: 'transport-info key-info' });
  const expand = iconButton('chevron', { label: 'tempo and scale', className: 'expand' });
  expand.setAttribute('aria-expanded', 'false');
  const panel = el('div', { className: 'transport-panel', hidden: true },
    el('div', { className: 'transport-row' }, tempoToggle, bpmDown, tempoInput, bpmUp),
    el('div', { className: 'transport-row' }, keyToggle, keyRoot, keyScale));
  expand.onclick = () => {
    const open = panel.hidden;
    panel.hidden = !open;
    expand.setAttribute('aria-expanded', String(open));
  };
  transportEl.append(panel, el('div', { className: 'transport-main' }, global, bpmInfo, keyInfo, expand));
  let tempoSig = '';
  let keySig = '';
  document.addEventListener('keydown', (e) => {
    if (!shouldHandleSpace(e)) return;
    e.preventDefault(); // the page must not scroll
    togglePlay();
  });

  let lastFrame = performance.now();
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    const play = showsPlay();
    if (global.dataset.state !== String(play)) {
      global.dataset.state = String(play);
      setIcon(global, play ? 'play' : 'stop', play ? 'play all' : 'stop all');
    }
    const t = engine.tempo;
    const tSig = `${t.on}:${t.bpm}:${panels.size}`;
    if (tSig !== tempoSig) { // a scene load or a new module can change what the tempo controls show
      tempoSig = tSig;
      tempoToggle.setAttribute('aria-pressed', String(t.on));
      if (document.activeElement !== tempoInput) tempoInput.value = t.bpm;
      transportEl.classList.toggle('tempo-on', t.on);
      bpmInfo.textContent = t.on ? `${t.bpm} bpm` : '';
      document.body.classList.toggle('tempo-on', t.on);
      for (const r of document.querySelectorAll('.bpm-row')) {
        if (t.on) r.title = 'global BPM is on'; else r.removeAttribute('title');
      }
    }
    const k = engine.key;
    const kSig = `${k.on}:${k.root}:${k.scale}`;
    if (kSig !== keySig) { // a scene load can change the key
      keySig = kSig;
      keyToggle.setAttribute('aria-pressed', String(k.on));
      keyRoot.value = k.root;
      keyScale.value = k.scale;
      transportEl.classList.toggle('key-on', k.on);
      keyInfo.textContent = k.on ? `${k.root} ${k.scale}` : '';
    }
    const sig = engine.effects.map((fx) => `${fx.id}:${fx.name}`).join();
    if (sig !== effectsSig) {
      effectsSig = sig;
      for (const fills of sendFills.values()) fills.forEach((f) => f());
    }
    const bSig = busSig(engine.buses);
    if (bSig !== busesSig) {
      busesSig = bSig;
      for (const fills of busFills.values()) fills.forEach((f) => f());
    }
    for (const { card, fx, bypass, pedal, viz } of fxCards.values()) {
      card.setTitle(fx.name);
      bypass.set(fx.enabled);
      card.node.classList.toggle('stopped', !fx.enabled);
      pedal.setEnabled(fx.enabled);
      viz.update(now / 1000, dt, { active: fx.enabled });
    }
    for (const { card, rows, module, mix, viz, synthOn, syncOutput } of panels.values()) {
      syncOutput();
      card.setTitle(`${module.name}`);
      const silenced = mix.update() || !engine.isPlaying(module); // muted, silenced by a solo elsewhere, or a synth that is off
      card.node.classList.toggle('stopped', silenced);
      if (synthOn) synthOn.set(module.running);
      viz.update(now / 1000, dt, { active: !silenced, level: engine.level(module) });
      if (card.node.classList.contains('open')) rows.forEach((r) => r.update(module.playhead));
    }
    sequenceUi?.update();
    mixer?.update(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  if (scenePanelEl && store) scenes = mountScenes({ engine, store, sceneUi, panelEl: scenePanelEl, say, titleEl: document.getElementById('scene-title') });

  if (draft) keepDraft();

  /** Brings back the scene from before a reload, then saves every change of the setup as the new draft. */
  async function keepDraft() {
    const saved = draft.load();
    if (saved) {
      await engine.ready; // a scene with a bitcrusher needs the worklet
      const { skipped } = applyScene(engine, saved, sceneUi, { stopped: true });
      say(skipped.length ? `restored your scene, skipped: ${skipped.join(', ')}` : 'restored your scene');
      // a page without a gesture cannot start audio: the first press does
      const wake = () => { engine.resume().catch(() => {}); };
      addEventListener('pointerdown', wake, { once: true, capture: true });
      addEventListener('keydown', wake, { once: true, capture: true });
    }
    const snapshot = () => {
      const empty = !engine.modules.length && !engine.effects.length;
      draft.save(empty ? null : serializeScene({ modules: engine.modules, effects: engine.effects, stoppedByTransport: engine.stoppedByTransport, sequence: engine.sequence, tempo: engine.tempo, key: engine.key, buses: engine.buses, master: engine.masterBus }));
    };
    setInterval(snapshot, 1500);
    addEventListener('pagehide', snapshot);
    document.addEventListener('visibilitychange', () => { if (document.hidden) snapshot(); });
  }
}
