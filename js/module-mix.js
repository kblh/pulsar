import { createSlider } from './controls.js';
import { createKnob } from './knob.js';

/**
 * What a channel shows: `muted` is its own mute; `dimmed` means silenced by a solo elsewhere (mute wins, so a muted channel is
 * never dimmed). `m.solo` here means "heard through a solo" (itself, its bus or one of its modules). The master is solo-safe.
 */
export function stripState(m, anySolo, { soloSafe = false } = {}) {
  const muted = m.muted === true;
  return { muted, dimmed: !muted && !soloSafe && anySolo && m.solo !== true };
}

const pct = (v) => `${Math.round(v * 100)}%`;
const panText = (v) => (v === 0 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);

/** A letter toggle ([M], [S], [L]) with its state in aria-pressed. */
function toggle(letter, label, onClick) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'strip-toggle', textContent: letter, onclick: onClick });
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-label', label);
  return b;
}

/**
 * What a card carries for its own mix: [M] ([S], [L]) buttons for the head, and a row with the volume slider and the pan knob.
 * `ch` gives the channel: { name(), volume(), setVolume(v), pan?(), setPan?(v), muted(), setMuted(on), solo?(), setSolo?(on),
 * limiter?: { on(), set(on) }, state(anySolo) }. `update(anySolo)` runs every frame: it follows a change made elsewhere
 * (a scene load, a clone, a solo) and returns whether the channel is silenced (muted, or by a solo elsewhere).
 */
export function createChannelMix(ch) {
  const n0 = ch.name();
  const mute = toggle('M', `mute ${n0}`, () => ch.setMuted(!ch.muted()));
  const solo = ch.setSolo ? toggle('S', `solo ${n0}`, () => ch.setSolo(!ch.solo())) : null;
  const limit = ch.limiter ? toggle('L', 'limiter', () => ch.limiter.set(!ch.limiter.on())) : null;
  if (limit) limit.title = 'limiter';
  const volume = createSlider({
    min: 0, max: 1, step: 0.01, value: ch.volume(), format: pct, ariaLabel: `${n0} volume`,
    onInput: (v) => { ch.setVolume(v); volume.set(ch.volume()); },
  });
  const pan = ch.setPan ? createKnob({
    min: -1, max: 1, step: 0.01, value: ch.pan(), defaultValue: 0, format: panText, ariaLabel: `${n0} pan`,
    onInput: (v) => { ch.setPan(v); pan.set(ch.pan()); },
  }) : null;
  pan?.node.classList.add('knob-compact');
  const row = document.createElement('div');
  row.className = 'card-mix';
  row.append(volume.node, ...(pan ? [pan.node] : []));
  let vol = ch.volume();
  let pn = pan ? ch.pan() : 0;
  let named = n0;
  return {
    lead: [mute, ...(solo ? [solo] : []), ...(limit ? [limit] : [])],
    row,
    update(anySolo = false) {
      const name = ch.name();
      if (name !== named) {
        named = name;
        mute.setAttribute('aria-label', `mute ${name}`);
        solo?.setAttribute('aria-label', `solo ${name}`);
        volume.node.querySelector('[role=slider]')?.setAttribute('aria-label', `${name} volume`);
        pan?.node.querySelector('[role=slider]')?.setAttribute('aria-label', `${name} pan`);
      }
      if (ch.volume() !== vol) volume.set((vol = ch.volume()));
      if (pan && ch.pan() !== pn) pan.set((pn = ch.pan()));
      const st = ch.state(anySolo);
      mute.setAttribute('aria-pressed', String(st.muted));
      solo?.setAttribute('aria-pressed', String(ch.solo() === true));
      limit?.setAttribute('aria-pressed', String(ch.limiter.on()));
      return st.muted || st.dimmed;
    },
  };
}

/** The mix of a module card. */
export function createModuleMix(engine, m) {
  const mix = createChannelMix({
    name: () => m.name,
    volume: () => m.volume, setVolume: (v) => engine.setVolume(m, v),
    pan: () => m.pan, setPan: (v) => engine.setPan(m, v),
    muted: () => m.muted, setMuted: (on) => engine.setMuted(m, on),
    solo: () => m.solo, setSolo: (on) => engine.setSolo(m, on),
    state: (anySolo) => stripState({ muted: m.muted, solo: engine.soloPlays(m) }, anySolo),
  });
  return { ...mix, update: () => mix.update(engine.anySolo()) };
}

/** The mix of a bus card. */
export function createBusMix(engine, bus) {
  const mix = createChannelMix({
    name: () => bus.name,
    volume: () => bus.volume, setVolume: (v) => engine.setBusVolume(bus, v),
    pan: () => bus.pan, setPan: (v) => engine.setBusPan(bus, v),
    muted: () => bus.muted, setMuted: (on) => engine.setBusMute(bus, on),
    solo: () => bus.solo, setSolo: (on) => engine.setBusSolo(bus, on),
    state: (anySolo) => stripState({ muted: bus.muted, solo: engine.soloPlays(bus) }, anySolo),
  });
  return { ...mix, update: () => mix.update(engine.anySolo()) };
}

/** The mix of the master card: volume, mute and the limiter, no pan or solo. */
export function createMasterMix(engine) {
  return createChannelMix({
    name: () => 'master',
    volume: () => engine.masterBus.volume, setVolume: (v) => engine.setMasterVolume(v),
    muted: () => engine.masterBus.muted, setMuted: (on) => engine.masterBus.setMuted(on),
    limiter: { on: () => engine.masterBus.limiter, set: (on) => engine.masterBus.setLimiter(on) },
    state: () => ({ muted: engine.masterBus.muted, dimmed: false }),
  });
}
