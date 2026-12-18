# Routing: buses, master effects, mixer — design

Status: awaiting approval. Calls marked **[call]** are mine, not yet agreed with Petr.

## Intent and why

Pulsar's routing is minimal: `module.out -> volume -> pan -> master`, plus 5 fixed send slots per module, each pointing at one
shared effect (all effects run in parallel, their output goes straight to `master`). Master is a gain + limiter with no UI.
Petr wants DAW-style routing: a mixer, buses as real channels, bus sends next to effect sends, reorderable effect sends,
effects on buses and master. Solo/mute and saving the routing in scenes were added during brainstorming.

## Goals

1. **Buses** — full channels: input -> insert chain -> volume -> pan -> mute -> meter -> master.
2. **Master** gets the same insert chain and a volume fader (the limiter stays as a safety net after it).
3. **Bus sends** on every module, a separate section next to the effect sends (3 slots: bus + level).
4. **Reorder** of a module's effect send slots by drag & drop.
5. **Mixer** view: one strip per module, bus and master — meter, volume, pan, mute, solo.
6. Everything above is saved in scenes, exports and the autosaved draft; old scenes still load.

## Non-goals / anti-goals

- Effect send order stays purely cosmetic (the sends stay parallel). Petr chose this explicitly ("A").
- No bus -> bus routing, no sidechain, no pre-fader sends, no automation, no per-send pan. Not now.
- Must not change how any existing scene sounds (a scene without buses sounds exactly as before).
- Mixing must not add clicks: every gain change keeps the 20 ms ramp (`RAMP` in `mix.js`).

## Approaches considered

1. **Bus as a full channel (chosen).** Closest to a DAW; the mixer just draws the channels.
2. Shared send targets (one list of effects and buses): small UI change, but a bus would have no volume, pan, meter — useless for a mixer.
3. Bus as a named rack of today's send effects: smallest, but no serial chain, so "effects on master and buses" has no meaning.

## Design

### Audio graph

```
module.out -> volume -> pan -> muteGain -+-> meter tap
                                         +-> master input            (direct)
                                         +-> fx send gains -> shared effects -> master input   (as today)
                                         +-> bus send gains -> bus input
bus:    input -> [insert 1 -> insert 2 ...] -> volume -> pan -> muteGain -> meter tap -> master input
master: master input -> [inserts] -> master gain (default 0.8) -> limiter -> trim -> destination
```

- `muteGain` sits after pan and before the send taps, so a muted module is silent everywhere, sends included. **[call]**
- An empty insert chain is a plain connection (no extra node in the signal path).
- Buses and effects keep today's rule "dry + wet": the **insert** keeps the dry signal and adds the effect's output scaled by its own
  `return` parameter — the same sound a send at level 1 gives. **[call]** Consequence: wet-only effects (chorus, vibrato, tremolo, eq,
  distortion, bitcrusher) add a processed copy under the dry sound; they cannot *replace* it. A "replace" mode is a later extension.
- Bus/master inserts are **their own effect instances** (created with `createEffect`), not entries of the global effects list
  (which stays the list of send targets). Same params, same pedal UI. **[call]**
- Inserts in a chain run in series, so their order is audible; the chain is re-wired when it is reordered or an insert is added/removed
  (short ramp-down of the changed link, as `retire` in `sends.js` does).

### Engine / data

- New `js/buses.js` (like `sends.js`): `createBuses(ctx, masterIn)` owns bus channels; `addBus(name)`, `removeBus(id)`, `setBusVolume/Pan/Mute`,
  `addInsert(owner, type, params)`, `removeInsert`, `moveInsert(owner, from, to)`, `setInsertParam/Enabled`. `owner` = a bus or `'master'`.
- `connectMix` (`mix.js`) gets `setMute(on)` and a general `send(dest)` already exists — bus sends reuse it.
- Module gets `m.busSends = [{ bus: id|null, level }]` x `BUS_SLOTS = 3`, and `m.muted`, `m.solo` (solo is **not saved** **[call]**; mute is).
  Default send level for a new bus send: 0 (silent until raised) **[call]** — differs from the 0.3 of effect sends because a bus send
  is the signal added on top of a direct output, so a surprise 0.3 would just make the module louder.
- Solo: when any module is soloed, every non-soloed **module** is muted; buses, effects and master are never muted by solo (solo-safe). **[call]**
- Limits: `MAX_BUSES = 8`, 6 inserts per chain. **[call]**
- Deleting a bus clears the bus sends that pointed at it (as `removeEffect` does for effect sends).

### Reorder of effect sends

Drag & drop of the 5 send rows in the module detail; dropping swaps the slot data (`{fx, level}`) between positions via the existing
`setSend` (no audio change, so it is click-free). Needs mouse, touch (Pointer Events, like `controls.js`; a vertical swipe must still
scroll the page) and a keyboard route: up/down buttons per row, so it is accessible. The same control is used for reordering insert chains
(there the order does change the sound). **[call]**

### Scene format (still `version: 1`, new keys optional)

```
scene.buses:  [{ name, volume, pan, muted, effects: [{type, name, enabled, params}] }]
scene.master: { volume, effects: [...] }
module.busSends: [{ bus: <index in scene.buses> | null, level }]
module.muted: bool
```

Buses are referenced by position like effects are. `validateScene`/`cleanModule` clean all of it (clamp, cap counts, drop broken
entries, report problems) and a scene without these keys loads as today. The draft store reuses `serializeScene`, so it follows for free.
Master volume was not saved before; absent means 0.8.

### Mixer UI

A new section **mixer** at the bottom of the page (own tab in the section navigation on phones), one vertical strip per channel,
horizontally scrollable:

```
 syn1   mel1   rhy2  | bus A  bus B | master
  ▮▮     ▮▮     ▮▮   |  ▮▮     ▮▮   |  ▮▮      meter (LED, theme colour, same component as cards)
  ┃      ┃      ┃    |  ┃      ┃    |  ┃       volume fader
  ◐      ◐      ◐    |  ◐      ◐    |          pan
 [M][S] [M][S] [M][S]| [M]    [M]   |  [M]?    mute / solo (solo on modules only)
```

Bus and master strips open a card with their insert chain (pedals, add/remove/reorder) — same card pattern as effect cards.
Module cards get the "bus sends" group beside "sends" in the detail. The card on the homepage keeps its LED meter. Colours and look follow the
current theme; no new visual language. Mixer meters reuse `createVuMeter` and `engine.level()` (buses and master get a meter tap too).

## Work order (each step is committable and keeps the tests green)

1. Engine: `buses.js`, mute in `mix.js`, master input and master/bus inserts, tests with the fake audio context.
2. Module bus sends + `scene.js` (serialize, validate, apply) + tests; solo/mute in the engine.
3. Mixer section and the bus/master cards in the UI.
4. Drag & drop reorder of effect sends (and of insert chains).

## Smaller calls (after the builder check)

- A disabled insert is a bypass (its wet part is off, the dry signal passes); `enabled` is saved. **[call]**
- Meters sit after the mute gain, so a muted channel shows nothing; bus and master meters are post-fader, mono RMS like `level()`. **[call]**
- Buses are created with an "add bus" button in the mixer only (auto-named bus A, B, C, renameable); deleted from the bus card. **[call]**
- Loading a scene is a full replace: all buses, inserts and master inserts are torn down first; a scene without `buses` means none, without
  `master` means volume 0.8 and no inserts. **[call]**
- Mute wins over solo (muted + soloed = silent). Modules silenced only by another's solo are shown dimmed in the mixer. **[call]**
- The master strip has no mute button. **[call]**

## Left to the builder

Exact CSS/layout of the strips, the fader control (a vertical variant of the existing slider is fine), the re-wiring detail, test layout,
`sw.js` cache bump and `FILES` entries for each new file (project rule), wording of the status messages.
