# Zombied Unreal Engine Port Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax. Read **Decisions** first; tasks assume the recommended answers.

**Goal:** Rebuild Zombied in Unreal Engine 5 with the same mechanics, map and feel as the Three.js build. Reach feature parity first; better art comes after.

**Architecture:** C++ game module for all simulation (movement rules, combat, Director, AI). Data assets and Blueprints only for tuning, placeholder visuals and UI layout. The TypeScript game stays the reference implementation until parity sign-off. A one-way **export bridge** (TS → JSON / GLB / WAV) carries the map, weapon tables, meshes and sounds across, so nothing gets re-typed by hand.

**Tech stack:** Unreal Engine 5 (latest stable 5.x at kickoff, pinned), C++20, Enhanced Input, StateTree, NavMesh + Nav Links, Niagara, MetaSounds, UMG + CommonUI, Automation / Functional Tests.

**Scope change to note:** the design spec ([2026-12-09-zombied-l4d-mechanics-design.md](/home/wong2014/.t3/worktrees/zombied/t3-2a67fec3-afab865a452c8c61/docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md)) requires "Browser-native. No native install." The port drops that requirement, so the spec needs an amendment before work starts (Task 0).

---

## Decisions (answer before Task 1)

| # | Question | Recommended | Why |
| --- | --- | --- | --- |
| D1 | Engine version / editor OS | Latest UE 5.x, pinned; **Windows** editor | Windows is the verified machine. The UE Linux editor works but is less polished. |
| D2 | Repo layout | **Separate repo** `zombied-unreal` with Git LFS | `.uasset` / `.umap` are binary and large. Keeps this repo's `npm run verify` fast. |
| D3 | World scale | **1 game unit = 3.0 cm** | Survivor 62 u → 1.86 m, map 6200×3000 u → 186×90 m. See Units. |
| D4 | Networking | **Single player + 3 bots, as today.** Server-authoritative layout so co-op can come later | Real co-op would double the work. Don't block it, don't build it. |
| D5 | Halo-derived assets (`halo3_flood_forms/*.rmf`, `references/halo-flood`) | **Leave out of the Unreal project** | A packaged build is easy to share. The references README already says the art is third-party copyrighted. |
| D6 | Logic: C++ vs Blueprint | **C++ for systems, BP for data / visuals** | 15.8k lines of TS logic map more cleanly to C++. Blueprint diffs can't be reviewed. |

---

**Settled at kickoff (2026-12-12):** D1 is now a **Linux** editor (UE 5.9.0) with `zombied-unreal.sh`; Windows comes later. D2–D6 as recommended. Differences from the tasks below: the export bridge is a Node script (`npm run export:unreal -- <dir>`) rather than a browser page, the C++ project was written from scratch instead of the First Person template, and weapon stats are read from `Data/weapons.json` at runtime.

---

## Units and coordinates

The TS game uses a map plane `(x, y)` plus a separate height `elev`; Three.js draws it as `{x, y=height, z=mapY}`. Unreal is left-handed and Z-up, in centimetres.

**Mapping (no mirroring needed):** `UE.X = x·k`, `UE.Y = mapY·k`, `UE.Z = elev·k`, `k = 3.0`.
East × south = up is left-handed, so the layout carries over unflipped. `facing` (radians, atan2 on the map plane) → `Yaw = degrees(facing)`.

All conversion goes through one header (`ZUnits.h`), never inline literals. Key constants:

| TS constant | TS value | Unreal |
| --- | --- | --- |
| `MOVE_SPEED` | 195 u/s | `MaxWalkSpeed` 585 cm/s |
| `SPRINT_MULT` | 1.65 | 965 cm/s sprint |
| `JUMP_SPEED` | 290 u/s | `JumpZVelocity` 870 cm/s |
| `GRAVITY` | 820 u/s² | 2460 cm/s² → `GravityScale` ≈ 2.51 |
| `STEP` | 18 u | `MaxStepHeight` 54 cm |
| `SURVIVOR_HEIGHT` | 62 u | capsule half-height 93 cm |
| `JUMP_CLIMB` / `LEAP_CLIMB` | 44 / 92 u | nav link heights 132 / 276 cm |
| `CROUCH_DROP` | 20 u | crouch eye drop 60 cm |

Jump apex check: 290² / (2·820) ≈ 51 u, matching the "a jump reaches ~51" comment in [world.ts](/home/wong2014/.t3/worktrees/zombied/t3-2a67fec3-afab865a452c8c61/src/world.ts). Add a unit test that asserts the same apex in cm.

---

## Module map (TS → Unreal)

| TS file | Unreal home |
| --- | --- |
| `game.ts` (loop, phases, win/lose) | `AZGameMode` + `AZGameState` (phase: title / playing / paused / won / lost) |
| `types.ts` `Survivor` | `AZSurvivorCharacter` + components: `UZHealthComponent` (hp, shield, temp hp, incap, bleed, infection), `UZLoadoutComponent`, `UZReviveComponent` |
| `types.ts` `Infected` | `AZFloodCharacter` + `UZFloodFormData` data asset per kind (infection, combat, carrier, stalker, whip, ranged, pure, raider) |
| `world.ts` collision / grounding | `UCharacterMovementComponent` tuned to the table above; nothing custom |
| `world.ts` waypoint nav | Recast NavMesh + `ANavLinkProxy` for jumps, ledge scrambles and the broken-span leap |
| `map.ts` | Level built by an editor script from exported JSON (Task 2), then a hand greybox pass |
| `weapons.ts` | `UZWeaponData` primary data assets (one per `WeaponId`), generated from JSON |
| `combat.ts` | `UZWeaponComponent` (hitscan traces, bloom, recoil, burst, ADS, zoom), `UZMeleeComponent` (lunge, shove, sword), damage via `UGameplayStatics::ApplyPointDamage` with custom `UDamageType`s |
| `hitzones.ts` | Physics Asset bodies per bone; a bone → zone (head / torso / limb / severable arm) table on each form's data asset |
| `loadout.ts` | `UZLoadoutComponent` (two-slot carry, swap, drop with ammo, dual-wield left hand) |
| `grenades.ts` | `AZGrenade` + `UProjectileMovementComponent` (bounce); plasma attaches to the hit component; molotov spawns an `AZFireArea` |
| `ai.ts` (Flood) | `AZFloodController` + one StateTree per behaviour family (melee chaser, leaper / pinner, carrier, whip, ranged, pure) |
| `ai.ts` (bots) | `AZBotController` + StateTree (follow, fight, revive, heal, loot, throw) |
| `autopilot.ts` | `UZAutopilotComponent` on the **player** controller that feeds the same input path as a human, so the first-person camera stays put. Reuses bot StateTree tasks |
| `director.ts` | `UZDirectorSubsystem` (`UWorldSubsystem`), near line-for-line port |
| `hostiles.ts` | Armed Flood, gun scavenging, corpses / reanimation (ragdoll → get-up montage), raiders |
| `entities.ts` | Spawn helpers on the Director subsystem |
| `view3d.ts`, `shapes.ts` | Character / weapon Blueprints with placeholder meshes; first-person arms + viewmodel using UE's first-person rendering (separate FOV / no wall clipping) |
| `floodmodels.ts`, `combatform.ts` / `combatsculpt.ts` | Imported GLB meshes from the export bridge (Task 1) |
| `modelpack.ts` | Dropped (D5) |
| `atmosphere.ts` | Sky Atmosphere, Directional Light, Exponential Height Fog, Post Process Volume (bloom, colour grade LUT) |
| `gpu.ts` | Dropped: engine scalability groups + `UGameUserSettings` + built-in dynamic resolution |
| `effects.ts` | Niagara systems (muzzle, tracers, blood, plasma, explosions), decal actors |
| `textures.ts` | Baked to PNG by the export bridge, then UE materials |
| `audio.ts` | Phase 1: WAVs rendered offline from the existing synth. Phase 2: MetaSound sources for variation |
| `music.ts` | MetaSound with four stem layers crossfaded from Director intensity / phase, Quartz for bar-aligned stingers |
| `callouts.ts` | Lines pre-rendered to WAV with a local offline TTS (no cloud), Sound Waves with subtitles, rate-limit / interrupt logic in `UZCalloutSubsystem` |
| `floodvoice.ts` | `UZFloodVoiceComponent`: state-change cues + attenuation |
| `hud.ts`, `index.html` menus | UMG widgets; CommonUI for gamepad-navigable title / pause / settings |
| `input.ts` | Enhanced Input actions + KBM and gamepad mapping contexts; custom aim assist (slowdown + LT snap); Force Feedback for rumble |
| `math.ts` | `FMath` / `FVector`; drop |
| `infected-prototype.ts`, `infected-rebuild.ts`, `floodgallery.ts` | Not ported (dev pages) |

Proposed source layout:

```
Source/Zombied/
  Core/        ZUnits.h, ZGameMode, ZGameState, ZDirectorSubsystem
  Characters/  ZSurvivorCharacter, ZFloodCharacter, Components/
  Combat/      ZWeaponData, ZWeaponComponent, ZMeleeComponent, ZGrenade, ZDamageTypes, ZHitZones
  AI/          ZBotController, ZFloodController, ZAutopilotComponent, StateTree/ (tasks, conditions)
  World/       ZPickup, ZSaferoomDoor, ZFireArea
  Audio/       ZCalloutSubsystem, ZMusicSubsystem, ZFloodVoiceComponent
  UI/          widget base classes
Source/ZombiedEditor/
  ZLevelImport (JSON → level), ZDataImport (JSON → data assets)
```

---

## Tasks

Sizes are rough, for one developer who knows UE C++: S ≈ 2–3 days, M ≈ 1 week, L ≈ 2 weeks. Total ≈ 14–18 weeks to parity.

### Task 0: Decide and set up (S)

- [ ] Settle D1–D6; amend the design spec's "Browser-native" requirement
- [ ] Create `zombied-unreal` from the C++ First Person template; set up `.gitattributes` for LFS and a UE `.gitignore`
- [ ] Turn off telemetry: no analytics provider, crash reporter set to local only, no EOS / online subsystem (matches the AGENTS.md privacy rules)
- [ ] Settings save to `Saved/Config` (outside the repo). Note in AGENTS.md that this replaces localStorage
- [ ] Windows build script (`zombied-unreal.cmd` → `RunUAT BuildCookRun`) and a `verify` target: compile + run automation tests headless
- [ ] Copy fonts (Barlow Condensed, Share Tech Mono, both OFL) and `icon.svg`

### Task 1: Export bridge in this repo (M)

Most of the content is generated in code (canvas textures, Web Audio), so the exporter runs as a Vite dev page, like the existing prototype pages, and downloads a zip.

- [ ] `npm run export:unreal` opens `/src/export-unreal.html`
- [ ] `level.json`: walls (rect, base, top, style), ramps (rise, low, high, stairs, style), spawn points, Flood spawns, high spawns, saferooms, door, pickups, `OUTSKIRTS_ROUTE`, ocean / beach bands, all in TS units with a `unitsPerMetre` header
- [ ] `weapons.json`, `forms.json` (hp, speed, radius, attack timings, hit-zone sizes from `hitzones.ts`), `director.json` (timers, caps)
- [ ] `meshes/*.glb` via `GLTFExporter`: each Flood form from `floodmodels.ts`, the skinned combat form from `combatform.bin` (keep its hip bones), gun viewmodels and world guns from `shapes.ts`, pickups
- [ ] `textures/*.png` from `textures.ts`
- [ ] `audio/*.wav` via `OfflineAudioContext`: each gun layer set, Flood voice cries, grenade / explosion / UI sounds, plus 4 music stems and win / lose stingers from `music.ts`
- [ ] `callouts.json`: every line from `callouts.ts` with category, priority and cooldowns
- [ ] Exporter runs in `npm run verify`'s typecheck; its output is gitignored here

### Task 2: World and movement (M)

- [ ] `ZUnits.h` and its tests (jump apex, step height, speeds)
- [ ] Editor import: `level.json` → static mesh actors (cube meshes scaled per wall, ramp / stair meshes), tagged by `WallStyle` for material swaps; pickups and spawns as marker actors
- [ ] NavMesh bounds; nav links generated at ledges ≤ `JUMP_CLIMB` (bots) and ≤ `LEAP_CLIMB` (Flood leapers), plus the broken highway span
- [ ] `AZSurvivorCharacter` movement: walk, sprint (blocks firing; 0.14 s sprint-out), crouch toggle / hold, jump-from-crouch stands up first, air control matched to TS
- [ ] Enhanced Input: every row of the README controls table, KBM and gamepad
- [ ] Mouse: raw input, sensitivity, ADS sensitivity, invert Y. Keep the spike filter as an option behind a setting; check whether remote-desktop spikes still happen under UE first
- [ ] Gamepad: deadzone, response curve, edge turn boost
- **Check:** walk the whole route LZ → underpass → courtyard → hotel upper floor → beach → tunnel → extraction; every ramp, stair, balcony and gap jump that works in TS works in UE

### Task 3: Weapons and combat (L)

- [ ] Data import: `weapons.json` → `UZWeaponData` assets
- [ ] Hitscan from camera, pellets, spread, Halo bloom per shot / max, hip spread (sniper), headshot multiplier, `heavy` stagger
- [ ] Recoil (pitch kick, yaw jitter, recover; viewmodel push and climb)
- [ ] ADS blend, zoom FOVs, sniper zoom cycling and scope overlay, scope knock-out on damage
- [ ] BR burst, automatic vs semi-auto, fire rate, reload, infinite pistol reserve
- [ ] Two-weapon carry, swap, drop with the gun's own mag / reserve, walk-over ammo top-up, despawn of dropped guns
- [ ] Dual-wield: hold use on a one-handed gun, left trigger, reload both, no ADS, drop on grenade / melee / swap, extra spread
- [ ] Melee: single target → lunge + hard hit; two or more close → L4D shove (stagger + push); corpse finisher; rips spores off
- [ ] Energy Sword: ~4 m lunge, 10% battery per swing
- [ ] Friendly fire
- [ ] Hit zones via physics asset + zone table; combat-form arm severing (hide bone, spawn gib, `armLost` behaviour)
- **Check:** a test map with a dummy per form; an automation test fires each weapon at head / torso / limb and asserts damage matches TS within rounding

### Task 4: Survivor systems (M)

- [ ] `UZHealthComponent`: hp, Halo shields with regen delay, temp hp (pills), incap hp, bleed-out, death
- [ ] Revive (hold use, progress, interrupts), medkit and pills timings, call for help
- [ ] Infection meter → combat form on 100 or death while infected
- [ ] Pins: infection spore latch (shoot / melee off, look down), larger pins need a teammate; `smokedBy` / whip tongue
- [ ] Spore mark (`bileTimer`) and Flood targeting priority
- [ ] Pickups: medkit, pills, ammo, frag, plasma, pipe, molotov, weapons; floor / reach height rule (`REACH_HEIGHT`)

### Task 5: Flood AI (L)

- [ ] `AZFloodController` perception (sight from `seesForm`, hearing gunfire), alert / wander / chase
- [ ] StateTrees per family: melee chaser (combat, pure), leaper / pinner (infection, stalker), carrier (waddle, burst into pods), whip (tendril grab), ranged (spine volley)
- [ ] Stagger and knockback, attack cooldowns, `rising` get-up time
- [ ] Ledge scramble and highway-span leap via nav links with custom traversal (launch arc, not teleport)
- [ ] Drop-in ambushes from highway / mezzanine `highSpawns`
- [ ] Armed Flood: spawn with guns, loose aim, scavenge dropped guns, drop gun + remaining rounds on death
- [ ] Corpses: ragdoll, twitch, reanimation unless killed by headshot / explosive / fire / melee finisher; one raise per body
- [ ] Pods seek fallen survivors and raiders → new combat forms
- [ ] Helix raiders: squad spawn, fight both factions, drop Arc Carbines
- **Check:** each form fights a bot squad in the test map; no stuck forms over a 10-minute soak

### Task 6: Director, bots and autopilot (L)

- [ ] `UZDirectorSubsystem`: calm / build / peak / relax, intensity from damage and kills, waves, specials cooldown, raider squads (lowering Flood pressure), Pure form, finale. Port timers from `director.json`
- [ ] Opening Flood mix from `Game.start()`
- [ ] Bots: follow leader, hold, fight, revive, free pinned teammates, heal, pick guns (`wantedGun`), throw grenades (`botGrenade`), separation
- [ ] Autopilot (`B` / pause menu): drives the player's pawn along `OUTSKIRTS_ROUTE` at a human-like turn rate; same behaviours as bots; toggling hands control back cleanly
- [ ] **Start AI Playtest** on the title screen, as in TS
- [ ] Saferoom door, win on extraction, lose on squad wipe
- **Check:** automated playtest. Launch headless with autopilot on and fixed seeds; pass = reaches the end saferoom within N minutes in ≥ 8 of 10 runs. This becomes the main regression test

### Task 7: Grenades and effects (M)

- [ ] Frag (arc, bounce, 2 s fuse), plasma (stick to first enemy or surface, 1 s fuse, full blast on the stuck form), pipe bomb (lure Flood), molotov (fire area)
- [ ] Carry limits 4 / 4 / 2 / 2; start with 2 frags + 1 plasma; walk-over pickup; type cycling and fallback to the next type you have
- [ ] Blast damage reduced by cover (trace check), ramp / deck bounces
- [ ] Niagara: muzzle flashes, tracers (plasma variant), blood / Flood gore, explosions, fire; muzzle and blast lights; decals with lifetime
- [ ] Floating damage text if kept (it is in `types.ts`)

### Task 8: Presentation (L)

- [ ] Atmosphere: sun direction and horizon colour from `atmosphere.ts`, fog, bloom, colour grade; Lumen on High / Epic, cheaper GI on Low
- [ ] Materials for each `WallStyle`, ocean and beach bands, placeholder survivor colours
- [ ] Animation: survivors on the UE5 Manny skeleton with stock locomotion; Flood forms animated procedurally with Control Rig to match the TS look (walk cycles, hunch, lunge, stagger, get-up). Mocap later
- [ ] HUD (UMG): health / shield / temp, ammo per hand, grenade panel, teammate cards, prompts, crosshair (on-enemy tint), scope overlay, subtitle line, Director meter (debug)
- [ ] Menus (CommonUI): title, pause, settings (graphics, mouse, stick, ADS sens, invert, aim assist, vibration, raw input, music, SFX 0–200%, callouts toggle)
- [ ] Audio: import WAVs; SFX / music sound classes and mix (SFX master 0.1 at 100%, teammates' guns lower); distance attenuation for Flood voices
- [ ] Music MetaSound: four layers crossfaded over a few seconds by Director phase; Pure form / finale cue; win / lose stingers on Quartz
- [ ] Callouts: per-survivor voice, rate limit, urgent lines cut in, subtitles always on even when muted

### Task 9: Settings, performance, packaging (S)

- [ ] Map Low / Medium / High / Ultra to scalability groups; Auto uses the engine benchmark (replaces `gpu.ts`)
- [ ] Dynamic resolution with a frame-time target
- [ ] Perf budget: 60 fps on the integrated-GPU profile the TS build supports, at Low
- [ ] Shipping package for Win64; Linux package as best effort (same split as AGENTS.md platforms)

### Task 10: Parity sign-off (M)

- [ ] Go through each README "What's in" bullet and controls row side by side with the TS build, and record pass / fail in a checklist doc
- [ ] Tuning pass on feel: movement, recoil, bloom, melee timings, Director pacing
- [ ] Update both READMEs and AGENTS.md; mark the TS build as reference-only (or retire it) once signed off

---

## Order and parallel work

```mermaid
flowchart LR
  T0["0 Setup"] --> T1["1 Export bridge"]
  T1 --> T2["2 World + movement"]
  T2 --> T3["3 Weapons"]
  T2 --> T5["5 Flood AI"]
  T3 --> T4["4 Survivor systems"]
  T4 --> T6["6 Director, bots, autopilot"]
  T5 --> T6
  T3 --> T7["7 Grenades + FX"]
  T1 --> T8["8 Presentation"]
  T6 --> T9["9 Packaging"]
  T7 --> T9
  T8 --> T9
  T9 --> T10["10 Parity sign-off"]
```

Tasks 3 and 5 can run in parallel after movement works. Task 8 (UI, audio, atmosphere) can start as soon as the bridge exports exist.

---

## Risks

| Risk | Mitigation |
| --- | --- |
| Feel drifts (TS movement is custom; CharacterMovement isn't) | One conversion header, unit tests on apex / speeds, side-by-side tuning in Task 10. Subclass the movement component if step-up or air control can't match |
| Procedural animation has no direct UE equivalent | Control Rig procedural first; accept a simpler look until mocap |
| Procedural audio loses variation once baked to WAV | Render several variations per sound in the bridge; move gun layers to MetaSounds later |
| No runtime speech synthesis | Pre-rendered lines with a local TTS; fixed line list from `callouts.ts` |
| Custom `World` nav handles leaps that NavMesh doesn't | Nav links with custom traversal; soak test in Task 5 |
| Repo size and LFS bandwidth | Separate repo (D2); keep generated imports out of git where they can be re-imported from the bridge |
| Halo names and assets | D5 keeps extracted assets out. "Flood" / "Halo" naming is fine for a private demo but needs renaming before any public release |
| The TS build keeps changing during the port | Freeze new TS features at Task 0, or re-run the bridge at each milestone and diff the JSON |

## Out of scope

Online co-op, new art beyond placeholders + Flood GLBs, console / mobile builds, accounts, telemetry, mod support.
