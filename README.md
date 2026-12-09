<img src="assets/icon.svg" width="64" height="64" alt="">

# Zombied

Browser **3D first-person** Left 4 Dead **mechanics** prototype. Art is placeholder meshes so you can swap graphics later.

Hard requirement (see [design spec](docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md)): play mode is a **3D FPS**, not top-down.

## Run

```bash
npm install
npm run dev
```

Open the local URL Vite prints (default `http://localhost:5173`). Click **Start Campaign** to capture the mouse.

## What’s in

- Three.js first-person camera (pointer lock, mouse look)
- Campaign stretch: start saferoom → streets → warehouse → finale → end saferoom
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
