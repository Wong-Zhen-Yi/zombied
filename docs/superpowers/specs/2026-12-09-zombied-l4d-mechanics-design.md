# Zombied — Left 4 Dead Mechanics Prototype Design

**Date:** 2026-12-09  
**Status:** Approved direction (user-mandated viewpoint)

## Goal

Ship a browser playable Left 4 Dead–style **mechanics** prototype. Graphics stay placeholder (boxes, capsules, flat materials) so real art can replace them later without rewriting systems.

## Hard requirements

1. **Viewpoint: 3D first-person shooter.** The game **must** be a 3D FPS (camera at eye height, mouse look, WASD move, shoot down the view ray). Top-down / isometric / third-person are **out of scope** and must not ship as the play mode.
2. **Browser-native.** Runs in a modern desktop browser via a local Vite app. No native install.
   - *Amended 2026-12-12:* this applies to the TypeScript build only. The Unreal Engine port in the separate `zombied-unreal` repo is a native app.
3. **Mechanics over presentation.** Placeholder meshes and colors only. No polished art, animations, or audio required for v1.
4. **L4D core fantasy.** Survive a campaign stretch with teammates against commons, specials, and a paced Director.

## Non-goals (v1)

- Multiplayer / networking
- Full Valve campaign parity or licensed content
- Witch, Charger, Spitter, Jockey (defer)
- Production art, skeletal animation, voice lines
- Mobile / touch controls

## Tech approach

| Choice | Decision | Why |
| --- | --- | --- |
| Rendering | **Three.js** WebGL | Standard browser 3D; easy placeholder primitives |
| Input | Pointer Lock + keyboard | Required for FPS mouse look |
| Language | TypeScript + Vite | Matches existing project |
| Physics | Custom AABB / capsule vs box | Enough for corridors; no full physics engine yet |
| Art | Colored `BoxGeometry` / `CapsuleGeometry` | Swappable later via mesh loaders |

**Rejected alternatives**

- Keep top-down 2D — violates hard requirement #1
- Full Unreal/Unity export — heavier than needed for mechanics prototype
- Babylon.js — fine, but Three.js is lighter for this scope

## Player & camera

- Eye-height first-person camera (~1.7m) parented to the local survivor
- Mouse look (yaw/pitch clamped); Pointer Lock engaged on “Start” / canvas click
- WASD on XZ; simple gravity / floor stick; collide with wall AABBs
- Crosshair HUD center; weapon name/ammo overlay (2D DOM or canvas HUD)

## Campaign / map

- Linear stretch: **start saferoom → streets → warehouse → finale yard → end saferoom**
- Walls as extruded box colliders + matching placeholder meshes
- Door to end saferoom unlocks near finale / Director finale flag
- Win: living survivors inside end saferoom after door opens
- Lose: all survivors dead

## Survivors

- 1 local player + 3 AI bots (Bill / Zoey / Louis / Francis placeholders)
- Shared L4D-like states: alive → incap → dead
- Incap: bleed-out timer; hold interact to revive (~5s)
- Items: medkit (channel heal), pills (temp HP), ammo piles, pipe bomb, molotov
- Friendly fire on for player shots (reduced damage)

## Weapons & combat

- Hitscan from camera forward (player) or aim point (bots)
- Loadout slots: pistol, SMG, shotgun, rifle + shove (melee push / interrupt pounce)
- Mag / reserve / reload; automatic vs semi as per weapon def
- Pipe: lure commons then explode; molotov: area burn damage (simplified)

## Infected

| Kind | Role |
| --- | --- |
| Common | Horde chasers; melee |
| Hunter | Pounce → pin; shove/damage frees |
| Smoker | Tongue drag; damage over time until freed/killed |
| Boomer | Explodes; bile marks survivors → attracts commons |
| Tank | Finale pressure; high HP, heavy melee |

Placeholder: distinct colors / scale per kind (no models yet).

## AI Director

Phases: calm → build → peak → relax. Intensity drives common caps and special cooldowns. Finale raises intensity and spawns Tank once. Prefer spawns without LOS when possible.

## Bot behavior (simple)

- Follow player / advance toward end
- Shoot visible threats; prioritize pinned/smoked teammates
- Revive incap allies; self-pills when low

## Presentation / placeholders

- Floor grid or flat plane; walls gray boxes; saferoom tint green
- Survivors: colored capsules; infected: colored capsules/boxes with floating kind labels for specials
- Muzzle: brief ray or flash; damage floaters optional
- **All art is disposable** — render layer must stay swappable

## HUD / UX

- Title screen with controls; click Start → Pointer Lock
- Survivor cards (HP / temp / incap / status)
- Ammo + inventory; interact prompt; Director intensity meter
- End screens: win / wipe → Play Again

## Success criteria

- [ ] Play mode is unmistakably **3D first-person** (not top-down)
- [ ] Can clear start → end saferoom with bots against commons + at least one special type
- [ ] Incap/revive, heal, reload, shove work
- [ ] Director changes spawn pressure over time; finale brings Tank
- [ ] Graphics remain placeholders; README documents controls and FPS requirement

## Open follow-ups (post-v1)

- Additional specials, versus mode, real maps/models, sound, difficulty presets
