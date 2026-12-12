# AGENTS.md — Zombied

## What this is

Browser **3D FPS** Left 4 Dead mechanics demo (Three.js + Vite + TypeScript). Placeholder meshes; swap art later.

## Platforms

- **Windows:** `zombied.cmd` / `scripts\zombied.ps1` (primary; verified on this machine)
- **Linux / macOS:** `./zombied` (same command surface; not verified in every change)

## Privacy

No accounts, no telemetry, no user save data in-repo. Do not commit secrets. Demo uses only synthetic placeholder content.

## Structure

| Path | Role |
| --- | --- |
| `src/game.ts` | Loop, player, win/lose |
| `src/view3d.ts` | Three.js scene / FPS camera |
| `src/shapes.ts` | Box/cylinder primitives for guns, bodies, pickups |
| `src/floodmodels.ts` | Procedural Flood forms (all but the combat form) |
| `src/combatsculpt.ts` / `combatform.ts` | Sculpted combat form: shape source, and the skinned in-game copy loaded from `combatform.bin`. After changing the shape run `npm run bake:combatform` |
| `src/modelpack.ts` | Loads the optional `.rmf` enemy models (`*_forms/`) over the built-in bodies; static pose, materials made in code |
| `src/atmosphere.ts` | Sky, sun shadows, bloom and colour grade |
| `src/gpu.ts` | GPU detection (software / integrated / discrete), graphics presets, dynamic resolution, saved graphics settings |
| `src/effects.ts` | Particles, tracers, decals, muzzle and blast lights |
| `src/textures.ts` | Procedural canvas textures (no image assets) |
| `src/audio.ts` | Procedural SFX (layered guns, Flood voices), shared AudioContext, SFX / music buses and audio settings; SFX master 0.1 at 100% |
| `src/music.ts` | Adaptive procedural score: calm / build / peak / finale layers driven by the Director, win / lose stingers |
| `src/callouts.ts` | Survivor voice lines (SpeechSynthesis) + HUD subtitle, found by watching game state |
| `src/floodvoice.ts` | Watches Flood forms and voices spot / attack / death / idle cries |
| `src/combat.ts` / `weapons.ts` | Hitscan + bursts, melee lunge / shove / sword, explosions; weapon defs |
| `src/loadout.ts` | Two-weapon carry, swaps, dropped guns, dual-wield (`withLeft`) |
| `src/grenades.ts` | Frag / plasma / pipe / molotov throws, arcs, sticking, detonation |
| `src/hitzones.ts` | Per-form head / torso / limb hit zones (match `makeFloodBody`) |
| `src/ai.ts` / `director.ts` | Survivor bots, Flood pursuit, and AI Director |
| `src/autopilot.ts` | AI takeover (`B` / pause menu): drives the player's survivor to the saferoom, fights, revives, loots |
| `src/hostiles.ts` | Hostile weapons, cross-faction combat, corpses and reanimation |
| `src/map.ts` | Outskirts geometry, ramps, and navigation waypoints |
| `src/world.ts` | 3D collision, grounding, raycasts and waypoint navigation |
| `scripts/` | Shared launcher |

## Commands

- `zombied` — deps, optional ff update, serve, open browser
- `zombied verify` / `npm run verify` — `tsc` + production build
- `npm run dev` — Vite only

## Skipped Wong specs (deliberate)

Tray / autostart / always-on service, device pairing, per-user app-data saves, and a Windows tray icon — this is a local browser demo, not a background host.
