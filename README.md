<img src="assets/icon.svg" width="64" height="64" alt="">

# Zombied

Browser **3D first-person** Left 4 Dead **mechanics** prototype on a Halo 2 **Outskirts**-inspired map (hotel LZ → underpass → courtyard → beach → extraction). Art is simple box/cylinder meshes.

## Run (this PC)

**One command / double-click** (Windows):

```bat
zombied
```

Or double-click [`zombied.cmd`](zombied.cmd). First time, also run `zombied config` so `zombied` is on your user PATH.

That installs deps if needed, starts the Vite server, and opens the browser. Click **Start AI Playtest** to watch the AI play. Press **B** to take over, then click the game to capture the mouse.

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
- Procedural SFX (Web Audio) at **10%** master volume by default. Each gun is layered (a sharp crack, a noise body, a low thump and a rumble tail), so the pistol, magnum, SMG, shotgun, rifle, BR and sniper each sound different. Teammates' guns sit lower in the mix.
- **Flood voices:** each form has its own sound: infection forms chitter, combat forms growl, Carriers gurgle, stalkers screech, whip forms rattle and hiss, ranged forms click and moan, and the Pure form roars. They cry out when they spot you, lunge or swing, and die, and growl now and then when idle. They get quieter with distance.
- **Adaptive music**, made in the browser (no recordings). It is an original score in D minor that follows the AI Director: a sparse drone and glassy notes when calm, taiko drums and a rising drone in build, driving drums with a low string riff and a monk-like choir at peak, and a heavier cue with brass stabs and a low choir for the finale or when a Pure form is alive. Layers crossfade over a few seconds. A short cue plays when you win or lose.
- **Survivor callouts:** the player and bots speak short lines through the browser's speech synthesis (each survivor gets a different voice and pitch): reloading, grenade out, Carrier or Pure form spotted, I'm down, help, reviving, healing, ammo here, nice shot. A subtitle shows each line. Lines are rate-limited, and urgent ones (down, Pure form) cut in. With no speech voices installed, you still get the subtitles.
- **Outskirts traversal:** take the ramps onto the highway deck or stay on the street below. The broken span drops into the underpass. Courtyard steps lead to raised cover, and the hotel has a street balcony and an upper floor with stairs down to the lobby. The route still leads through the beach and tunnel to extraction.
- **Height affects combat:** shoot from the balcony, duck behind low cover, and bounce grenades off ramps and decks. Cover reduces blast damage, and pickups and revives require reaching the right floor. Teammates and Flood use ramps and stairs. Combat forms, stalkers, and infection pods can scramble up ledges or leap the broken highway span, and Flood can drop into fights from the highway and hotel mezzanine.
- 1 player + 3 AI survivors
- **Armed Flood:** some combat forms spawn with guns. Unarmed forms can grab dropped weapons, and armed forms drop their guns with the rounds they have left. Their aim is loose, but they can pin you down at close and medium range.
- **Reanimation:** a combat form dropped by body shots can twitch and get back up after a few seconds. Headshots, explosives, fire, and melee finishers keep it down. Destroy twitching bodies before they rise, and watch for infection pods crawling to fallen survivors and raiders to make new combat forms.
- **Helix raiders:** the Director occasionally sends a small squad of purple-armoured raiders during the build phase. They fight both sides and drop **Arc Carbines**, fast-firing plasma weapons you and the bots can pick up. The Director reduces Flood pressure while a squad is active.
- Guns, melee lunge and shove, reload, friendly fire
- Incap / bleed / revive, medkits, pills, ammo
- **Halo 2 weapon sandbox:** pistol, magnum, SMG, pump shotgun, assault rifle, Battle Rifle (3-round burst, 2× zoom), Sniper Rifle (scoped, two zoom levels, wild from the hip) and an Energy Sword (lunges at anything within ~4 m in front of you; its battery drains 10% per swing).
- **Two-weapon carry:** you hold two guns. Picking up a third swaps out the one in your hands, which drops where you stand with its rounds still in it. Walk over a gun you already carry to take its spare rounds. Guns are placed around the map: a shotgun, rifle and pistol in the starting LZ, a magnum and BR on the plaza, a pair of SMGs in courtyard 2, the sniper rifle on the east highway span, the sword in the hotel's lower hall, a shotgun and BR on the beach, a rifle and magnum in the tunnel.
- **Dual-wielding** (Halo 2 rules): with a one-handed gun (pistol, SMG, magnum) in hand, hold use on another one-handed gun to take it in your left hand. Each trigger fires one gun, reload reloads both, and there's no aiming down sights. Throwing a grenade, meleeing or swapping weapons drops the left gun. Dual-wielded guns are a little less accurate.
- **Melee:** one Flood form within reach gets a Halo lunge and a hard hit (kills a combat form). Two or more right in your face get the L4D shove instead: light damage, but it staggers and pushes back the whole crowd. Melee also rips a latched spore off you. With the sword in hand, melee swings the sword.
- **Grenades:** frag (arcs, bounces off walls and the floor, 2 s fuse), plasma (sticks to the first enemy it touches, or wherever it lands, then 1 s fuse; a stuck form takes the full blast), plus the L4D pipe bomb and molotov. Up to 4 frags, 4 plasmas, 2 pipes and 2 molotovs. Frag and plasma grenades are picked up by walking over them; you start with 2 frags and a plasma.
- **Scopes:** getting hit while zoomed knocks you out of the zoom until you let go of aim.
- **Bots** carry a primary and a pistol, fall back on the pistol when dry, top up at ammo piles, swap to a better gun they find lying near the player (they leave the sniper and sword for you), fire the BR in bursts, melee anything in their face, and lob frags into packs of Flood (or stick plasmas on big forms) when no teammate is near the blast.
- **Aim matters:** every Flood form has head, torso and limb hit zones matched to its model. Headshots multiply damage per gun (pistol ×2.5, BR ×2.5, magnum and sniper ×3; rifle ×1.5, SMG ×1.25, shotgun ×1.2) and limb hits do 75%. Infection pods still die to any hit.
- **Hit reactions:** any hit makes a form flinch and delays its next swing. Heavy hits (a close shotgun blast, magnum, sniper, melee, explosions) stagger and knock it back, and break off pounces, pins and whip grabs. Pure forms ignore everything except the heaviest hits. Shoot a combat form's blade arm enough and it tears off; armless, it hits for half as much.
- **Feedback:** hit markers on the crosshair (white X for a hit, gold ringed X for a headshot, big red X for a kill), each with its own tick sound. The crosshair turns red over an enemy or intact corpse inside your gun's range. Headshots burst sparks from the head. No damage numbers.
- **Recoil:** each gun has its own camera kick, sideways wobble and recovery speed, and the viewmodel kicks back and climbs, then settles. Aiming down sights steadies both.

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
| Jump onto low cover or across gaps | Space | A |
| Reload (both guns when dual-wielding) | R | X |
| Use / pick up or swap a gun (including dropped Arc Carbines) / revive (hold) | E or F | X when a prompt is shown |
| Dual-wield a one-handed gun | Hold E or F on it | Hold X on it |
| Fire left gun (dual-wielding) | RMB | LT |
| Melee (lunge / shove / finish a nearby corpse) | V / mouse back button | R3 |
| Swap weapon | Wheel, 1 / 2 (slot) | Y, D-pad ← → |
| Sniper: next zoom level (while scoped) | Wheel | Y or D-pad |
| Throw grenade | G | RB |
| Next grenade type | Q | LB |
| Select frag / plasma / pipe / molotov | 3 / 4 / 5 / 6 | — |
| Medkit / pills | H / X | D-pad ↑ / ↓ |
| Call for help | Z, T or middle mouse | View |
| Pause | Esc / P | Start |

- **Aiming** zooms in (the BR to 2×, the sniper to its scope), slows your look and movement, tightens your spread and steadies recoil. Go for heads: precision guns (pistol) reward headshots most. Crouching also tightens spread and lowers your view.
- **Sprinting** stops you shooting. Firing, aiming, meleeing or reloading ends the sprint, and there's a short delay before the first shot.
- **Controller extras:** stick deadzone and response curve, turn boost when the right stick is held at its edge, aim assist (slowdown over targets plus a snap when you pull LT), and rumble on firing and taking damage.
- **Settings:** mouse sensitivity, stick look speed, ADS sensitivity, invert Y, aim assist, vibration and raw mouse input, plus music volume, SFX volume (100% is the original level, up to 200%) and a survivor callouts toggle, are on the title and pause screens, saved in this browser's local storage.
- **Mouse spikes:** a mouse jump that is both large and far bigger than the motion just before it is ignored, as is the first 0.1 s after capturing the mouse. Remote-desktop links can report such jumps when the cursor re-centres, which shows up as the camera spinning. If it still spins, try turning off **Raw mouse input**, or open the game with `?mouselog` to log mouse events to the console. See [`docs/remote-mouse-spikes.md`](docs/remote-mouse-spikes.md).

If an infection spore latches onto you, look down and shoot it or melee it to kill it. Larger Flood pins still need a teammate.

Each gun keeps its own magazine and reserve, even when dropped; the pistol has unlimited reserve. Ammo piles refill every gun you carry. The grenade panel highlights the type G / RB will throw; if you're out of it, the throw uses the next type you have.

## Specs

- Design: [`docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md`](docs/superpowers/specs/2026-12-09-zombied-l4d-mechanics-design.md)
- Plan: [`docs/superpowers/plans/2026-12-09-zombied-3d-fps.md`](docs/superpowers/plans/2026-12-09-zombied-3d-fps.md)

## Unreal port

`npm run export:unreal -- <zombied-unreal>/Data` writes `level.json` and `weapons.json` for the Unreal Engine port (separate `zombied-unreal` repo).
