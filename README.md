<img src="assets/icon.svg" width="64" height="64" alt="">

# Zombied

Browser **3D first-person** Left 4 Dead **mechanics** prototype on a Halo 2 **Outskirts**-inspired map (hotel LZ → underpass → courtyard → beach → extraction). Art is simple box/cylinder meshes.

## Run (this PC)

**One command / double-click** (Windows):

```bat
zombied
```

Or double-click [`zombied.cmd`](zombied.cmd). First time, also run `zombied config` so `zombied` is on your user PATH.

That installs deps if needed, starts the Vite server, and opens the browser. Click **Start Campaign** to capture the mouse.

| Command | What it does |
| --- | --- |
| `zombied` | Update (ff-only) → serve → open |
| `zombied stop` / `restart` | Stop or bounce the server |
| `zombied config` / `config --check` | PATH setup / report |
| `zombied verify` | Typecheck + production build |
| `zombied --help` | Full flag list |

Dev without the launcher:

```bash
npm install
npm run dev
```

Default URL: `http://127.0.0.1:5173` (`ZOMBIED_PORT` / `ZOMBIED_HOST` override).

## What’s in

- Three.js first-person camera (pointer lock, mouse look)
- All art as **simple boxes/cylinders** (FPS gun viewmodels, world guns, blocky characters, pickups)
- Procedural SFX (Web Audio) at **10%** master volume
- One map: Outskirts (hotel → highway underpass → courtyard → beach → extraction)
- 1 player + 3 AI survivors
- Commons + Hunter / Smoker / Boomer + Tank on finale
- AI Director pacing
- Guns, shove, reload, friendly fire
- Incap / bleed / revive, medkits, pills, ammo, pipe, molotov

## Controls

Default bindings follow modern shooters (Call of Duty / Apex-style layouts).

| Action | Keyboard & mouse | Controller |
| --- | --- | --- |
| Move | WASD | Left stick |
| Look | Mouse | Right stick |
| Fire | LMB | RT |
| Aim down sights | RMB (hold) | LT (hold) |
| Sprint | Shift (hold) | L3 (click to toggle) |
| Crouch | C (toggle) / Ctrl (hold) | B (toggle) |
| Jump | Space | A |
| Reload | R | X |
| Use / pick up / revive (hold) | E or F | X when a prompt is shown |
| Melee (shove) | V / mouse back button | R3 |
| Next / previous weapon | Wheel, 1–4 | Y, D-pad ← → |
| Pipe bomb (lethal) | G | RB |
| Molotov (tactical) | Q | LB |
| Medkit / pills | H / X | D-pad ↑ / ↓ |
| Call for help | Z, T or middle mouse | View |
| Pause | Esc / P | Start |

- **Aiming** zooms in, slows your look and movement, and tightens your spread. Crouching also tightens spread and lowers your view.
- **Sprinting** stops you shooting. Firing, aiming, meleeing or reloading ends the sprint, and there's a short delay before the first shot.
- **Controller extras:** stick deadzone and response curve, turn boost when the right stick is held at its edge, aim assist (slowdown over targets plus a snap when you pull LT), and rumble on firing and taking damage.
- **Settings:** mouse sensitivity, stick look speed, ADS sensitivity, invert Y, aim assist, vibration and raw mouse input are on the title and pause screens, saved in this browser's local storage.
- **Mouse spikes:** a mouse jump that is both large and far bigger than the motion just before it is ignored, as is the first 0.1 s after capturing the mouse. Remote-desktop links can report such jumps when the cursor re-centres, which shows up as the camera spinning. If it still spins, try turning off **Raw mouse input**, or open the game with `?mouselog` to log mouse events to the console. See [`docs/remote-mouse-spikes.md`](docs/remote-mouse-spikes.md).

If an infection spore latches onto you, look down and shoot it or melee it to kill it. Larger Flood pins still need a teammate.

Each gun keeps its own magazine and reserve; the pistol has unlimited reserve. Ammo piles refill every gun you carry.

## Specs

- Design: [`docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md`](docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md)
- Plan: [`docs/superpowers/plans/2026-12-09-zombied-3d-fps.md`](docs/superpowers/plans/2026-12-09-zombied-3d-fps.md)
