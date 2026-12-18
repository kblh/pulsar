# Bus as a module output — implementation plan

**Spec:** `docs/superpowers/specs/2026-12-18-bus-output-design.md`. Executed inline, TDD, one commit at the end (cache bump).

1. `js/mix.js` `connectMix`: the mute node feeds a `direct` gain (1) into `destination`; `mix.route(dest)` builds a new direct gain
   (0 -> 1 ramp), ramps the old to 0 and disconnects it after 150 ms; `disconnect()` drops the current one. Test: wiring, crossfade, disconnect.
2. `js/sends.js` routing: `m.output = null` at `attach`; `setOutput(m, busId|null)` (unknown bus -> null, no-op when equal) calls
   `mix.route(bus.input | master)`; `clearBus` also resets `output`. `engine.setOutput`. Test in `tests/sends.test.js` / `engine-routing.test.js`.
3. `js/scene.js`: `serializeModule`-level scenes write `output` (bus position) only when set; `cleanModule` maps it with `busRemap`
   (missing -> omitted); `cloneModuleData` keeps it; `addModuleFromData` calls `engine.setOutput` when set (buses passed in). Tests in `scene.test.js`,
   `scene-apply.test.js` (fake engine gets `setOutput`), an old scene without the key.
4. UI: `js/mixer-ui.js` module strip gets an output select (hidden without buses, refilled on `busSig`); `js/ui.js` detail card
   gets the same `output` row above the bus sends. Verify in the browser.
5. `npm test`, cache v123, commit and push only when asked.
