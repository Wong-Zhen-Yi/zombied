<img src="assets/icon.svg" width="64" height="64" alt="">

# Zombied

Browser Left 4 Dead **mechanics** prototype. Art is placeholder shapes so you can swap graphics later.

## Run

```bash
npm install
npm run dev
```

Open the local URL Vite prints (default `http://localhost:5173`).

## What’s in

- Top-down campaign stretch: start saferoom → streets → warehouse → finale yard → end saferoom
- 1 player + 3 AI survivors (Bill / Zoey / Louis / Francis placeholders)
- Common infected + Hunter / Smoker / Boomer + Tank on finale
- AI Director pacing (calm → build → peak → relax)
- Guns, shove, reload, friendly fire
- Incap, bleed-out, revive (hold `E`)
- Medkits, pills, ammo piles, pipe bombs, molotovs
- Boomer bile attracts horde; pipes lure commons then explode

## Controls

| Input | Action |
| --- | --- |
| WASD | Move |
| Mouse / LMB | Aim / shoot |
| R | Reload |
| F | Shove |
| E | Use / revive / pickup |
| 1–4 | Pistol / SMG / Shotgun / Rifle |
| Q / G | Medkit / Pills |
| C / V | Pipe / Molotov |
| Space | Call bots for help |

## Assumptions

- Top-down 2D canvas (not FPS) so mechanics ship without 3D assets
- Single-player with bot teammates (no netcode yet)
- Special infected subset: Hunter, Smoker, Boomer, Tank (no Witch / Charger / Spitter / Jockey yet)
- Colored circles/rects stand in for characters, walls, and items

## Project layout

- `src/game.ts` — session loop, win/lose, player actions
- `src/director.ts` — spawn pacing
- `src/ai.ts` — infected + survivor bot behavior
- `src/combat.ts` — guns, shove, heal, damage, utilities
- `src/map.ts` — level geometry & collision
- `src/render.ts` — placeholder drawing (swap this later for real art)
