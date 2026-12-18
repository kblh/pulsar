# Bus as a module output (group bus) — design

## Intent
A bus should also work as a **group**: "melodic" and "drums" each get a bus, and one fader, pan, mute and insert chain
(compressor, EQ, reverb…) acts on the whole group, as in a DAW. Today a bus is only an aux target: a module reaches it through
a bus send *and* still plays into the master directly.

## Goals / non-goals
- Goal: every module has an **output**: `master` (default) or one bus.
- Goal: the existing 5 effect sends and 3 bus sends stay as they are (aux). Sends tap the signal *after* the module's mute,
  as now, whatever the output is.
- Goal: old scenes load unchanged (no `output` key means master).
- Non-goal: bus -> bus routing (no groups of groups, no cycles to check), several outputs per module, sidechain.
- Anti-goal: an output change must never click or double the signal while it switches.

## Behaviour
- Output `master`: as today (`module out -> volume -> pan -> mute -> direct -> masterIn`).
- Output `bus X`: `... -> mute -> direct -> bus X input`. The module no longer reaches the master except through the bus
  (and through its own aux sends, if set up).
- Switching: a new `direct` gain for the new destination ramps 0 -> 1 while the old one ramps 1 -> 0 and is disconnected after
  150 ms (the same retire pattern as the sends). No click, no moment of silence.
- Deleting a bus sends its modules back to `master` (like `clearBus` does for bus sends).
- Meters: a module's meter is still after its own mute (what it adds to its output); the bus meter shows the group sum.
- Mute / solo: unchanged. Solo is per module, buses stay solo-safe.

## UI
- Mixer strip of a module: a small select under the pan knob, `→ master` / `→ bus A …`; shown only once a bus exists, so a
  user without buses sees no change.
- Module detail: an `output` row in the routing section next to the bus sends, the same select.
- Strips stay in module order (no regrouping by bus in this step).

## Data
- Scene: module key `output` = position in `buses`, written only when it is not master; `cleanModule` maps it with `busRemap`
  and falls back to master when the bus is missing (same as sends). `cloneModuleData` keeps it. Scene format stays `version: 1`.
- Engine: `engine.setOutput(m, busId | null)`, `m.output` (bus id or null), `routing.setOutput` next to `setBusSend`;
  `mix.route(dest)` in `connectMix` does the crossfade above.

## Approaches considered
1. **Output select + aux sends kept (chosen):** smallest change to the audio graph (one extra gain per module), keeps every
   saved scene valid, gives groups and aux sends together.
2. Bus only as a group, sends removed: simpler model, but breaks the send-to-reverb-bus use and old scenes.
3. Bus parents (a bus owns modules, strips nested under it): nicest UI, much bigger rewrite of the mixer; can come later on top of 1.

## Left to the builder
Select styling, the exact label text, and where the output row sits in the detail card.

## Tests
`mix.route` crossfade (stub ctx: new gain up, old gain down, old disconnected after the retire time); `setOutput` with a missing
bus goes to master; `removeBus` returns its modules to master; scene round trip, an old scene without `output`, an `output` that
points at a missing bus; mixer select lists master + buses and follows a bus rename.
