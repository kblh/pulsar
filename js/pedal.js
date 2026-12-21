import { createKnob } from './knob.js';
import { FX_FIELDS, FX_PEDALS } from './fx-fields.js';
import { FX_DEFAULTS } from './fx.js';
import { createSwitch } from './switch.js';

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** The knob a sync switch replaces (the delay's time, the tremolo's speed, the chorus's rate). */
const SYNC_KNOB = { delay: 'time', tremolo: 'speed', chorus: 'rate' };

/**
 * An effect as a guitar pedal: an enclosure in the theme's colours, a knob for every parameter, the silkscreen name,
 * an LED and a footswitch that bypasses the effect. `onToggle()` is called when the footswitch is pressed; the caller
 * flips the effect and then shows the result with `setEnabled`. Knobs show the value the effect actually accepted.
 */
export function createPedal({ fx, setParam, onToggle }) {
  const look = FX_PEDALS[fx.type] ?? { title: fx.type.toUpperCase() };
  const knobs = FX_FIELDS[fx.type].map(({ key, min, max, step, scale, format }) => {
    const knob = createKnob({
      min, max, step, scale, format, label: key, ariaLabel: key, value: fx.params[key], defaultValue: FX_DEFAULTS[fx.type]?.[key],
      onInput: (v) => {
        setParam(key, v);
        knob.set(fx.params[key]);
      },
    });
    return knob;
  });
  // The delay, the tremolo and the chorus can follow the global BPM in a chosen note division; its time / speed knob is then dimmed, otherwise the division knob.
  let syncSwitch = null;
  if (SYNC_KNOB[fx.type]) {
    const knobOf = (key) => knobs[FX_FIELDS[fx.type].findIndex((f) => f.key === key)];
    const timeKnob = knobOf(SYNC_KNOB[fx.type]);
    const divKnob = knobOf('division');
    const showSync = () => {
      const on = fx.params.sync >= 0.5;
      syncSwitch.set(on);
      timeKnob.node.style.opacity = on ? '0.4' : '';
      divKnob.node.style.opacity = on ? '' : '0.4';
    };
    syncSwitch = createSwitch({ label: 'sync with global bpm', onToggle: () => { setParam('sync', fx.params.sync >= 0.5 ? 0 : 1); showSync(); } });
    syncSwitch.node.title = 'sync with global BPM (pick the note with the division knob)';
    showSync();
  }
  const led = el('span', { className: 'pedal-led' });
  const foot = createSwitch({ label: 'effect on', large: true, onToggle: () => onToggle() });
  const node = el('div', { className: `fx-controls pedal pedal-${fx.type}` },
    el('div', { className: 'knobs' }, ...knobs.map((k) => k.node)),
    el('div', { className: 'pedal-plate' }, el('span', { className: 'pedal-name', textContent: look.title }),
      ...(syncSwitch ? [el('span', { className: 'pedal-sync' }, syncSwitch.node, el('span', { className: 'muted', textContent: 'sync' }))] : [])),
    el('div', { className: 'pedal-foot' }, led, foot.node));

  const setEnabled = (on) => {
    node.classList.toggle('bypassed', !on);
    foot.set(on);
  };
  setEnabled(fx.enabled);
  return { node, setEnabled };
}
