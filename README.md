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

| Input | Action |
| --- | --- |
| WASD | Move |
| Mouse | Look (pointer lock) |
| LMB | Shoot |
| R | Reload |
| F | Shove |
| E | Use / revive / pickup |
| 1–4 | Pistol / SMG / Shotgun / Rifle |
| Q / G | Medkit / Pills |
| C / V | Pipe / Molotov |
| Space | Call bots for help |
| Esc | Release mouse |

## Specs

- Design: [`docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md`](docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md)
- Plan: [`docs/superpowers/plans/2026-12-09-zombied-3d-fps.md`](docs/superpowers/plans/2026-12-09-zombied-3d-fps.md)
