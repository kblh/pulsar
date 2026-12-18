# Routing: buses, master effects, mixer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Buses as full channels, effect chains on buses and master, bus sends on modules, reorderable effect sends, a mixer with solo/mute, all saved in scenes.

**Architecture:** A new `insert-chain.js` (serial effect stages, dry kept + wet added) is shared by `buses.js` (bus channels) and the master. `mix.js` gets a mute gain. The engine owns a master input node in front of the master chain. `scene.js` carries `buses`, `master`, `busSends`, `muted` as optional keys. UI goes into new files (`mixer-ui.js`, `reorder.js`) so `ui.js` only grows by wiring.

**Tech Stack:** Vanilla ES modules, Web Audio, `node --test` with the recording `stubCtx` (`tests/helpers/stub-ctx.js`).

**Spec:** `docs/superpowers/specs/2026-12-18-routing-buses-mixer-design.md`

## Global Constraints

- Every gain change ramps (`setTargetAtTime`, `RAMP = 0.02` in `mix.js`); no value jumps.
- A scene without buses sounds exactly as before: the empty chain is a plain connection (no extra node in the path).
- `MAX_BUSES = 8`, `MAX_INSERTS = 6` per chain, `BUS_SLOTS = 3`; default bus send level `0`; default master volume `0.8`.
- Scene stays `version: 1`; new keys optional; old scenes load unchanged.
- Solo is never saved; mute is. Mute wins over solo. Solo mutes only other modules (buses, effects, master are solo-safe).
- Insert = dry signal passes + effect output (scaled by its own `return`) is added; disabled insert = bypass (`fx.setEnabled(false)`); `enabled` is saved.
- Every new JS file goes into `FILES` in `sw.js`; every task that changes cached files bumps `CACHE` (currently `pulsar-v102`) in `sw.js` **and** the pin in `tests/sw-files.test.js`.
- Commit messages in English, `feat: ...; cache vNN`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Do not stage `instructions.md` or `.brain.yml`.
- Run `npm test` before each commit; all green.

## Review Focus

- Deleting a bus (or loading a scene) while a module still sends to it: sends are cleared, no throw, no stray connection.
- Moving/removing an insert while audio runs: no click (gate ramp), chain order after the move matches the saved order.
- A scene file with garbage in `buses` / `master` / `busSends` (wrong types, out-of-range indexes, 50 buses): cleaned and capped, never throws.
- Solo + mute combinations: muted+soloed is silent; un-soloing restores exactly the saved mute states.
- Autosaved draft / reload with buses: restored buses, master chain and sends are identical; loaded modules still start stopped.

---

### Task 1: Mute gain in the module mix

**Files:** Modify `js/mix.js`, `tests/mix.test.js`; bump `sw.js` + `tests/sw-files.test.js`.

**Interfaces:**
- Produces: `connectMix(ctx, out, destination)` now wires `out -> volume -> pan -> mute -> destination`; the meter and all `send()` taps hang off `mute`. New method `mix.setMute(on: boolean)` (ramps the mute gain to 0 / 1). `level()` and `send()` otherwise unchanged.

- [ ] **Step 1: Failing tests** in `tests/mix.test.js`: (a) update "connectMix wires…" to expect `pan.connections[0]` is a gain (`mute`) whose `connections[0]` is `dest`; (b) `setMute(true)` records a `['target', 0, …]` on the mute gain and `setMute(false)` a `['target', 1, …]`; (c) a `send(dest)` gain is connected from the mute node, not from pan.
- [ ] **Step 2:** `node --test tests/mix.test.js` fails.
- [ ] **Step 3:** Implement in `js/mix.js`: add `mute = ctx.createGain()` after `pan`; connect meter and sends from `mute`; `disconnect()` also disconnects `mute`; `send.disconnect` uses `mute.disconnect(gain)`.
- [ ] **Step 4:** `npm test` — fix `tests/sends.test.js` helper (`pan` lookup → the node the sends hang off, i.e. the last `gain` created after the pan) until green.
- [ ] **Step 5:** Bump cache, commit `feat: module mix has a mute gain; cache v103`.

### Task 2: Insert chain

**Files:** Create `js/insert-chain.js`, `tests/insert-chain.test.js`; modify `sw.js` `FILES`.

**Interfaces:**
- Produces: `MAX_INSERTS = 6`; `createInsertChain(ctx, input: AudioNode, output: AudioNode)` returning `{ items, add(type, params?) -> item, remove(id), move(from, to), setParam(id, key, value), setEnabled(id, on), toData(), dispose() }`. `item = { id: 'i<n>', type, name, fx, enabled }` with `fx` the `createEffect` instance (`fx.params` readable). `toData()` = `[{type, name, enabled, params}]` (deep copy). `add` throws at `MAX_INSERTS`, throws on unknown type (via `createEffect`).
- Consumes: `createEffect` from `js/fx.js`.

- [ ] **Step 1: Failing tests** (stubCtx): empty chain → `input.connections` includes `output` and nothing else; after `add`, `input` connects to a stage `in` gain, the stage has `in -> out` (dry) and `in -> fx.input`, `fx.output -> out`, last `out -> output`, and `input` no longer connects directly to `output`; two inserts are linked `out1 -> in2`; `move(0,1)` swaps `items` order and relinks (use `t.mock.timers`); `remove` of the last insert restores the direct connection; `setEnabled(id,false)` calls `fx.setEnabled(false)` and shows in `toData()`; 7th `add` throws; `toData()` is a copy.
- [ ] **Step 2:** run, fail.
- [ ] **Step 3:** Implement `createInsertChain`. Relink approach: a gate gain at the end of the chain ramps to 0, after `RELINK_MS = 40` (setTimeout) every internal link is disconnected and rebuilt in `items` order, then the gate ramps back to 1. Adding to / removing from an empty chain goes through the same relink. Disabled inserts still pass dry.
- [ ] **Step 4:** run, pass. **Step 5:** commit `feat: insert chain for bus and master effects; cache v104`.

### Task 3: Buses

**Files:** Create `js/buses.js`, `tests/buses.test.js`; modify `sw.js` `FILES`.

**Interfaces:**
- Produces: `MAX_BUSES = 8`; `createBuses(ctx, masterIn)` returning `{ list, add(name?) -> bus, remove(id), get(id), setVolume(bus, v), setPan(bus, v), setMute(bus, on), rename(bus, name), level(bus) -> number }`. `bus = { id: 'b<n>', name, volume, pan, muted, input: GainNode, chain }` where `chain` is a Task 2 chain from `bus.input` to the bus volume gain. Auto names `bus A`, `bus B`, … (first unused letter). Graph: `input -> chain -> volume -> pan -> mute -> meter tap, -> masterIn`. `add` throws at `MAX_BUSES`. `remove` ramps the mute to 0, disposes the chain, disconnects after `RETIRE_MS = 150`.
- Consumes: `createInsertChain`, `clampVolume`, `clampPan`.

- [ ] **Step 1: Failing tests:** `add` auto-names A then B and reuses a freed letter; 9th `add` throws; graph connects `mute -> masterIn`; `setVolume/Pan/Mute` clamp and ramp; `remove` drops it from `list` and disconnects after the timer; `level()` is 0 with a ctx without analyser.
- [ ] **Step 2:** fail. **Step 3:** implement (meter tap guarded like `mix.js`; extract the RMS read into a small exported helper in `mix.js` `rmsOf(analyser, buf)` and reuse it in both).
- [ ] **Step 4:** pass. **Step 5:** commit `feat: buses as full channels; cache v105`.

### Task 4: Engine — master chain, buses, module bus sends, mute and solo

**Files:** Modify `js/engine.js`, `js/sends.js` (or a small `js/bus-sends.js` if `sends.js` gets crowded), `tests/sends.test.js`, create `tests/engine-routing.test.js` (stub `AudioContext` globally the way other engine tests do, or test through `createBuses`/`createRouting` directly if the engine cannot be built under node).

**Interfaces:**
- Produces on the engine: `buses` (the `list`), `addBus(name?)`, `removeBus(id)`, `setBusVolume/Pan/Mute(bus, v)`, `renameBus(bus, name)`, `busLevel(bus)`; `master = { volume, chain }` as `engine.masterBus` with `setMasterVolume(v)`, `masterLevel()`, and chain ops through `engine.masterBus.chain`; `setBusSend(m, slot, { bus?, level? })`; `moveSend(m, from, to)` (swaps the two `sends` slots' `{fx, level}` data and updates their active send gains; no audio gap); `setMuted(m, on)`, `setSolo(m, on)`. Module fields: `m.busSends = [{bus: id|null, level}] x BUS_SLOTS (3)`, `m.muted`, `m.solo`. `BUS_SLOTS` exported from `sends.js`.
- Graph change in `createEngine`: all mixes and effect outputs connect to a new `masterIn` gain; `masterIn -> masterChain -> master gain (0.8) -> limiter -> trim -> destination`.
- Effective module mute = `m.muted || (anySolo && !m.solo)`, recomputed on every mute/solo change and when a module is added or removed.

- [ ] **Step 1: Failing tests:** bus send creates a send gain from the module's mix to `bus.input` at level 0 and ramps on `setBusSend({level})`; changing/removing the bus retires the send (as `retire` does for effect sends); `removeBus` clears every module's `busSends` pointing at it; `moveSend(m,0,2)` swaps data and `m.sends[0]`/`[2]` match the active targets; solo table: (muted only) silent, (solo A) B silent A audible, (muted+solo) silent, (un-solo) back to saved mute; module added while a solo is active is muted.
- [ ] **Step 2:** fail. **Step 3:** implement; reuse `mix.send(dest)`; keep `sends.js` effect behaviour untouched.
- [ ] **Step 4:** full `npm test` green. **Step 5:** commit `feat: engine routing for buses, master chain, bus sends, solo and mute; cache v106`.

### Task 5: Scenes carry the routing

**Files:** Modify `js/scene.js`, `tests/scene.test.js`, `tests/scene-apply.test.js`, `tests/draft-store.test.js` (one round-trip case).

**Interfaces:**
- Consumes: Task 4 engine API. Produces: `serializeScene` adds `buses: [{name, volume, pan, muted, effects}]` (only when any exist), `master: {volume, effects}` (only when volume ≠ 0.8 or it has inserts), per module `busSends: [{bus: index|null, level}]` and `muted` (only when true / any send set — keep older output byte-identical for scenes without routing). `cleanModule(m, fxRemap, busRemap = new Map())` cleans `busSends` (3 slots, level default 0) and `muted` (bool, default false). `validateScene` cleans `buses` (cap `MAX_BUSES`, each with ≤ `MAX_INSERTS` valid effects, clamped values, problems reported) and `master`. `applyScene` builds buses after effects and before modules, sets master volume/inserts, and applies `busSends`/`muted` in `addModuleFromData` via a `buses` option. `ui` gets optional `addBusPanel(bus)`; `ui.clear()` must also remove buses and reset the master (volume 0.8, no inserts).
- Loading is a full replace: buses/inserts from before are removed first.

- [ ] **Step 1: Failing tests:** round-trip with 2 buses (one with a reverb insert), master volume 0.5 + insert, a module sending to bus 1 at 0.4 and muted; scene without these keys serializes exactly as before and loads with zero buses and master 0.8; garbage input (bus index 99, `buses: 'x'`, 50 buses, 20 inserts, NaN levels) is cleaned/capped without throwing; `applyScene` with `{stopped:true}` still starts modules stopped; draft round-trip keeps buses.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** pass. **Step 5:** commit `feat: scenes save buses, master chain, bus sends and mute; cache v107`.

### Task 6: Bus sends in the module detail

**Files:** Modify `js/ui.js` (module controls: a `bus sends` group after `sends`, using a new `busSendRow(engine, m, slot)` modelled on `sendRow`), `js/section-nav.js` (`SECTION_ICONS['bus sends'] = 'sends'`), `css/style.css` only if needed; test: `tests/section-nav.test.js` for the icon.

**Interfaces:** Consumes `engine.buses`, `engine.setBusSend`. A select (`—` + bus names, refilled in `frame()` when the bus list signature changes, same pattern as `effectsSig`/`sendFills`) and a level knob (default 0); aria-labels `bus send N target` / `bus send N level`.

- [ ] **Step 1:** failing test for the icon mapping. **Step 2:** fail. **Step 3:** implement the row + group + refill. **Step 4:** `npm test`; load the app in a browser (`run` skill) and check a bus send row appears once a bus exists (buses are created in Task 7, so temporarily test via the console `engine.addBus()` if exposed, otherwise do this check at the end of Task 7). **Step 5:** commit `feat: bus sends in the module detail; cache v108`.

### Task 7: Mixer section, bus and master cards

**Files:** Create `js/mixer-ui.js`, `tests/mixer-ui.test.js` (pure helpers only: strip model, dimmed-state rule, fader value mapping); modify `index.html` (new `<section class="section"><h2 class="section-title">mixer</h2><div id="mixer" class="mixer"></div></section>` after effects), `js/main.js` (pass `mixerEl`), `js/ui.js` (`mountMixer(...)`, `addBusPanel`, `sceneUi.clear` additions, frame-loop meter updates), `css/style.css`, `sw.js`.

**Interfaces:** `mountMixer({ engine, container, detail, say, nameEditor })` returns `{ addBusPanel(bus), removeBusPanel(id), update(dt) }`. One vertical strip per module, bus, and master: LED meter (`createVuMeter`), vertical volume fader, pan knob, `M` button (all but master), `S` button (modules only), name. An "add bus" icon button at the end (status message at the 8-bus cap). Bus and master strips open a detail card holding the insert chain: pedals via `createPedal`, add menu from `FX_TYPES` (worklet types only if `engine.hasWorklet()`), remove, bypass switch, up/down buttons per insert (drag arrives in Task 8), rename and delete on bus cards. Non-soloed modules (silenced by another's solo) are shown dimmed; `aria-pressed` on M/S.

- [ ] **Step 1: Failing tests** for the helpers: `stripState(m, anySolo)` → `{muted, dimmed}` (mute wins; dimmed only when silenced by solo and not itself muted).
- [ ] **Step 2:** fail. **Step 3:** implement `mixer-ui.js` and the wiring; extend `tests/css-layout.test.js`-style checks only if an existing rule requires it (run the suite). **Step 4:** `npm test`; browser check with the `run` skill: add buses, route a module, mute/solo, reload (draft restores buses), phone width scrolls the mixer horizontally. **Step 5:** commit `feat: mixer with buses, master chain, solo and mute; cache v109`.

### Task 8: Drag & drop reorder

**Files:** Create `js/reorder.js`, `tests/reorder.test.js`; modify `js/ui.js` (send rows), `js/mixer-ui.js` (insert list), `css/style.css`, `sw.js`.

**Interfaces:**
- Produces: `reorderIndex(from, y, rowRects) -> number` (pure: target index for a pointer position) and `makeReorderable(listEl, { handleSelector, onMove(from, to), rows }) -> dispose()` using Pointer Events (mouse + touch; a touch only starts a drag from the handle, so vertical scrolling elsewhere keeps working; `touch-action: none` on the handle only). Each row also gets up/down icon buttons calling the same `onMove` (keyboard/accessibility route).
- Consumes: `engine.moveSend(m, from, to)`; `chain.move(from, to)` for inserts.

- [ ] **Step 1: Failing tests:** `reorderIndex` clamps to `[0, n-1]`, returns the row under the pointer, and keeps `from` when the pointer is on its own row.
- [ ] **Step 2:** fail. **Step 3:** implement; after a move the send selects/knobs must show the swapped values (re-`fill()`). **Step 4:** `npm test`; browser check: drag a send row with mouse and with touch emulation, use the up/down buttons, confirm the sound is unchanged for sends and changes for inserts. **Step 5:** commit `feat: reorder effect sends and inserts; cache v110`.

---

## Self-review

- **Spec coverage:** audio graph (T1–T4), master volume + chain (T4, T7), bus sends (T4, T6), reorder (T4 `moveSend`, T8), mixer + solo/mute (T4, T7), scene format + old scenes + draft (T5), limits (Global Constraints; T2/T3/T5 tests), smaller calls: bypass (T2), meters post-mute (T1, T3), add-bus button (T7), full replace on load (T5), mute-wins and dimming (T4, T7), no master mute (T7).
- **Types:** `moveSend(m, from, to)`, `setBusSend(m, slot, {bus, level})`, `chain.move(from, to)` named the same in T4, T7, T8; bus ids `b<n>`, insert ids `i<n>`.
- **Open for the executor:** exact CSS of the strips, fader implementation (vertical variant of the existing slider), relink timing constants.
