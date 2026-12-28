import { createSlider } from './controls.js';
import { createKnob } from './knob.js';
import { stripState } from './mixer-ui.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const panText = (v) => (v === 0 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);

function toggle(letter, label, onClick) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'strip-toggle', textContent: letter, onclick: onClick });
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-label', label);
  return b;
}

/**
 * What a module card carries for its own mix: [M] and [S] buttons for the head, and a row with the volume slider and the
 * pan knob. `update()` runs every frame: it follows a change made elsewhere (a scene load, a clone, the mixer's solo of a bus).
 */
export function createModuleMix(engine, m) {
  const mute = toggle('M', `mute ${m.name}`, () => engine.setMuted(m, !m.muted));
  const solo = toggle('S', `solo ${m.name}`, () => engine.setSolo(m, !m.solo));
  const volume = createSlider({
    min: 0, max: 1, step: 0.01, value: m.volume, format: pct, ariaLabel: `${m.name} volume`,
    onInput: (v) => { engine.setVolume(m, v); volume.set(m.volume); },
  });
  const pan = createKnob({
    min: -1, max: 1, step: 0.01, value: m.pan, defaultValue: 0, format: panText, ariaLabel: `${m.name} pan`,
    onInput: (v) => { engine.setPan(m, v); pan.set(m.pan); },
  });
  pan.node.classList.add('knob-compact');
  const row = document.createElement('div');
  row.className = 'card-mix';
  row.append(volume.node, pan.node);
  let vol = m.volume;
  let pn = m.pan;
  let named = m.name;
  return {
    lead: [mute, solo],
    row,
    /** Returns whether the module is silenced (by its mute, or by a solo elsewhere). */
    update() {
      if (m.name !== named) {
        named = m.name;
        mute.setAttribute('aria-label', `mute ${named}`);
        solo.setAttribute('aria-label', `solo ${named}`);
        volume.node.querySelector('[role=slider]')?.setAttribute('aria-label', `${named} volume`);
        pan.node.querySelector('[role=slider]')?.setAttribute('aria-label', `${named} pan`);
      }
      if (m.volume !== vol) volume.set((vol = m.volume));
      if (m.pan !== pn) pan.set((pn = m.pan));
      const st = stripState({ muted: m.muted, solo: engine.soloPlays(m) }, engine.anySolo());
      mute.setAttribute('aria-pressed', String(st.muted));
      solo.setAttribute('aria-pressed', String(m.solo === true));
      return st.muted || st.dimmed;
    },
  };
}
