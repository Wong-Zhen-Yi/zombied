import { updateInfectedAi, updateSurvivorBots } from "./ai";
import { sfx } from "./audio";
import {
  applyExplosion,
  beginRevive,
  createFx,
  finishHeal,
  finishReload,
  aimTarget,
  infectedAimRadius,
  infectedAimY,
  pinnedBySpore,
  shove,
  startReload,
  throwUtility,
  tryFire,
  tryFloodConvert,
  updateFx,
  updateRevive,
  useMedkit,
  usePills,
  type CombatFx,
} from "./combat";
import { createDirector, updateDirector } from "./director";
import { createInfected, createSurvivors, resetIds } from "./entities";
import { Input } from "./input";
import {
  allWalls,
  createOutskirtsLevel,
  losClear,
  pointInRect,
  resolveCircleWalls,
  separateSurvivors,
} from "./map";
import { clamp, dist, v } from "./math";
import { EYE_HEIGHT, View3D } from "./view3d";
import type {
  DirectorState,
  GamePhase,
  Infected,
  Level,
  Projectile,
  Survivor,
  WeaponId,
} from "./types";
import { WEAPON_ORDER, WEAPONS } from "./weapons";

const MOVE_SPEED = 195;
/** How far the eye drops when fully crouched. */
const CROUCH_DROP = 20;
/** Delay between ending a sprint and being able to fire (sprint-to-fire). */
const SPRINT_OUT_TIME = 0.14;
/** Controller rumble per shot: strong, weak, milliseconds. */
const RUMBLE: Partial<Record<WeaponId, [number, number, number]>> = {
  pistol: [0.15, 0.35, 60],
  smg: [0.08, 0.3, 45],
  shotgun: [0.7, 0.5, 140],
  rifle: [0.15, 0.35, 50],
};
const SPRINT_MULT = 1.65;
const JUMP_SPEED = 290;
const GRAVITY = 820;

export class Game {
  canvas: HTMLCanvasElement;
  view: View3D;
  input: Input;
  phase: GamePhase = "title";
  level!: Level;
  survivors: Survivor[] = [];
  infected: Infected[] = [];
  projectiles: Projectile[] = [];
  director!: DirectorState;
  fx: CombatFx = createFx();
  prompt = "";
  private floodConverted = new Set<string>();
  private crouchToggled = false;
  private sprintLatch = false;
  private sprinting = false;
  private sprintOut = 0;
  private jumpEatenByStand = false;
  /** Something usable was in reach last frame (controller X = use, not reload). */
  private useContext = false;
  private lastPlayerHealth = 0;
  /** Crosshair is over a Flood form within the gun's range. */
  private aimOnEnemy = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.view = new View3D(canvas);
    this.input = new Input(canvas);
    window.addEventListener("resize", () => this.view.resize());
  }

  start(): void {
    resetIds();
    this.floodConverted.clear();
    this.level = createOutskirtsLevel();
    this.survivors = createSurvivors(this.level.spawnPoints);
    // Opening Flood mix — several forms visible early
    this.infected = [
      ...this.level.infectedSpawns.slice(0, 4).map((p) => createInfected("combat", p)),
      ...this.level.infectedSpawns.slice(4, 7).map((p) => createInfected("infection", p)),
      createInfected("stalker", this.level.infectedSpawns[7]!),
      createInfected("carrier", this.level.infectedSpawns[8]!),
    ];
    this.projectiles = [];
    this.director = createDirector();
    this.fx = createFx();
    this.phase = "playing";
    this.view.resetLevel(this.level);
    const player = this.survivors.find((s) => s.isPlayer);
    if (player) {
      // Look east across the open courtyard — Pelican wreck + gate + skyline
      player.facing = -Math.PI / 2;
      player.pitch = -0.12;
      this.view.setLook(player.facing, player.pitch);
    }
    this.crouchToggled = false;
    this.sprintLatch = false;
    this.sprinting = false;
    this.sprintOut = 0;
    this.useContext = false;
    this.lastPlayerHealth = 0;
    this.aimOnEnemy = false;
    // The button that started the game mustn't also pause or jump
    this.input.consume("pause");
    this.input.consume("jump");
    this.input.requestLock();
  }

  update(dt: number): void {
    this.input.poll(dt);
    if (this.phase === "playing" && this.input.pressed("pause")) {
      this.pause();
    } else if (this.phase === "paused" && this.input.pressed("pause")) {
      this.resume();
    }
    if (this.phase !== "playing") {
      this.input.endFrame();
      return;
    }

    const walls = allWalls(this.level);
    const player = this.survivors.find((s) => s.isPlayer)!;

    for (const s of this.survivors) {
      // Allowed to dip slightly below 0 so fire timing carries between frames
      s.fireCooldown = Math.max(-0.05, s.fireCooldown - dt);
      // Camera kick settles back at the gun's own rate
      const recover = WEAPONS[s.weapon].recoil?.recover ?? 7;
      s.recoil = Math.max(0, s.recoil - s.recoil * Math.min(1, dt * recover) - dt * 0.02);
      s.recoilYaw -= s.recoilYaw * Math.min(1, dt * recover);
      s.shoveCooldown = Math.max(0, s.shoveCooldown - dt);
      s.callHelpTimer = Math.max(0, s.callHelpTimer - dt);
      if (s.bileTimer > 0) s.bileTimer = Math.max(0, s.bileTimer - dt);
      if (s.reloadTimer > 0) {
        s.reloadTimer -= dt;
        if (s.reloadTimer <= 0) finishReload(s);
      }
      if (s.healTimer > 0) {
        s.healTimer -= dt;
        if (s.healTimer <= 0) finishHeal(s, this.fx);
      }
      if (s.state === "incap") {
        s.bleedTimer -= dt;
        s.incapHp -= dt * (s.maxIncapHp / 45);
        if (s.incapHp <= 0 || s.bleedTimer <= 0) {
          s.state = "dead";
          s.pinnedBy = null;
          s.smokedBy = null;
        }
      }
      // Halo bloom settles when not firing
      if (s.fireCooldown <= -0.02 && s.bloom > 0) {
        s.bloom = Math.max(0, s.bloom - dt * 0.22);
      }
      // Shield recharge: delay, then refill
      if (s.state === "alive") {
        if (s.shieldDelay > 0) {
          s.shieldDelay = Math.max(0, s.shieldDelay - dt);
        } else if (s.shield < s.maxShield) {
          s.shield = Math.min(s.maxShield, s.shield + 75 * dt);
        }
      }
      // Slow Flood biomass creep while spore-marked
      if (s.state !== "dead" && s.bileTimer > 0 && s.infection < 100) {
        s.infection = Math.min(100, s.infection + dt * 2.5);
      }
    }

    this.handlePlayer(player, walls, dt);
    this.handleInteract(player);
    this.useContext = this.prompt !== "";

    // Rumble when the player takes damage
    const health = player.hp + player.shield + player.tempHp;
    if (health < this.lastPlayerHealth - 0.5) {
      const lost = this.lastPlayerHealth - health;
      this.input.rumble(Math.min(1, lost / 25), Math.min(1, lost / 15), 160);
    }
    this.lastPlayerHealth = health;

    const calledHelp = player.callHelpTimer > 0;
    updateSurvivorBots(
      this.survivors,
      this.infected,
      walls,
      this.level,
      dt,
      this.fx,
      calledHelp,
    );

    for (const s of this.survivors) {
      if (s.state !== "incap" || !s.beingRevivedBy) continue;
      const reviver = this.survivors.find((r) => r.id === s.beingRevivedBy);
      if (!reviver) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      if (reviver.isPlayer && !this.useHeld()) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      updateRevive(reviver, s, dt, this.fx);
    }

    const floodBorn = updateInfectedAi(
      this.infected,
      this.survivors,
      this.level,
      walls,
      dt,
      this.fx,
    );
    this.infected.push(...floodBorn);

    // Death while infected → combat form (once per survivor)
    for (const s of this.survivors) {
      if (s.state !== "dead" || s.infection < 25) continue;
      if (this.floodConverted.has(s.id)) continue;
      this.floodConverted.add(s.id);
      const born = tryFloodConvert(s, this.fx, true);
      if (born) this.infected.push(born);
    }

    const spawned = updateDirector(
      this.director,
      dt,
      this.level,
      this.survivors,
      this.infected,
    );
    this.infected.push(...spawned);

    this.updateProjectiles(dt, walls);

    if (!this.level.doorOpen) {
      const near = this.survivors.some(
        (s) =>
          s.state !== "dead" &&
          s.pos.x > this.level.endSaferoom.x - 450 &&
          dist(s.pos, v(this.level.door.x, this.level.door.y + 60)) < 180,
      );
      if (near || this.director.finaleActive) {
        this.level.doorOpen = true;
        sfx.door();
        this.fx.floats.push({
          pos: v(this.level.door.x, this.level.door.y),
          text: "DOOR OPEN",
          life: 1.5,
          color: "#7dcea0",
        });
      }
    }

    this.infected = this.infected.filter(
      (i) => i.state !== "exploded" && i.state !== "dead",
    );

    updateFx(this.fx, dt);
    this.checkWinLose();

    if (this.phase !== "playing") {
      this.input.exitLock();
    }

    this.input.endFrame();
  }

  /** Use/interact held: E/F, or controller X while something is in reach. */
  private useHeld(): boolean {
    return (
      this.input.held("use") ||
      (this.input.held("useOrReload") && this.useContext)
    );
  }

  private usePressed(): boolean {
    return (
      this.input.pressed("use") ||
      (this.input.pressed("useOrReload") && this.useContext)
    );
  }

  private reloadPressed(): boolean {
    return (
      this.input.pressed("reload") ||
      (this.input.pressed("useOrReload") && !this.useContext)
    );
  }

  pause(): void {
    if (this.phase !== "playing") return;
    this.phase = "paused";
    this.input.exitLock();
  }

  resume(): void {
    if (this.phase !== "paused") return;
    this.phase = "playing";
    this.input.requestLock();
  }

  /**
   * Controller aim assist: returns a look-speed scale (slowdown while the
   * crosshair is over a target) and, on aim-down-sights, nudges toward the
   * nearest target.
   */
  private aimAssist(player: Survivor, eyeY: number, adsPressed: boolean): number {
    const s = this.input.settings;
    if (!s.aimAssist || this.input.lastDevice !== "pad") return 1;
    const aimYaw = player.facing;
    const aimPitch = player.pitch + player.recoil;
    let best: { dYaw: number; dPitch: number; ang: number; window: number } | null = null;
    for (const inf of this.infected) {
      if (inf.state === "dead" || inf.state === "exploded") continue;
      const dx = inf.pos.x - player.pos.x;
      const dz = inf.pos.y - player.pos.y;
      const horiz = Math.hypot(dx, dz);
      if (horiz > 900 || horiz < 1) continue;
      const dy = infectedAimY(inf) - eyeY;
      const yaw = Math.atan2(-dx, -dz);
      const pitch = Math.atan2(dy, horiz);
      let dYaw = yaw - aimYaw;
      dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
      const dPitch = pitch - aimPitch;
      const ang = Math.hypot(dYaw, dPitch);
      const d3 = Math.hypot(horiz, dy);
      const window = Math.atan2(infectedAimRadius(inf) * 3, d3);
      if (ang > window * 1.8) continue;
      if (!losClear(player.pos, inf.pos, allWalls(this.level))) continue;
      if (!best || ang / window < best.ang / best.window) {
        best = { dYaw, dPitch, ang, window };
      }
    }
    if (!best) return 1;
    if (adsPressed && best.ang < best.window * 1.8) {
      // Snap most of the way onto the target when you pull aim
      player.facing += best.dYaw * 0.65;
      player.pitch = clamp(player.pitch + best.dPitch * 0.65, -1.55, 1.55);
    }
    return best.ang < best.window ? 0.5 : 0.75;
  }

  private checkAimOnEnemy(player: Survivor, eyeY: number): boolean {
    if (player.state !== "alive") return false;
    const weapon = WEAPONS[player.weapon];
    return !!aimTarget(
      { x: player.pos.x, y: eyeY, z: player.pos.y },
      player.facing + player.recoilYaw,
      player.pitch + player.recoil,
      weapon.range,
      allWalls(this.level),
      this.infected,
    );
  }

  handlePlayer(
    player: Survivor,
    walls: ReturnType<typeof allWalls>,
    dt: number,
  ): void {
    this.aimOnEnemy = false;
    if (player.state === "dead") return;
    const input = this.input;
    const grounded = player.height <= 0.01;

    // --- Stance: crouch (C toggles, Ctrl holds, controller B toggles) ---
    if (input.pressed("crouchToggle")) this.crouchToggled = !this.crouchToggled;
    if (input.pressed("sprint")) this.crouchToggled = false;
    if (input.pressed("jump") && player.crouch > 0.5) {
      // Modern behaviour: jump from crouch stands you up first
      this.crouchToggled = false;
      this.jumpEatenByStand = true;
    }
    const crouchWanted =
      player.state === "alive" && (this.crouchToggled || input.held("crouchHold"));
    player.crouch += ((crouchWanted ? 1 : 0) - player.crouch) * Math.min(1, dt * 12);

    // --- Aim down sights (RMB / LT) ---
    const adsWanted =
      player.state === "alive" && input.held("ads") && !this.sprinting;
    const adsPressed = input.pressed("ads");
    player.ads += ((adsWanted ? 1 : 0) - player.ads) * Math.min(1, dt * 14);
    if (player.ads < 0.01) player.ads = 0;

    // --- Look ---
    const eyeY = EYE_HEIGHT - player.crouch * CROUCH_DROP + player.height;
    const adsScale = 1 - (1 - input.settings.adsMult) * player.ads;
    const assist = this.aimAssist(player, eyeY, adsPressed && adsWanted);
    player.facing += input.mouseLook.yaw * adsScale + input.stickLook.yaw * adsScale * assist;
    player.pitch = clamp(
      player.pitch +
        input.mouseLook.pitch * adsScale +
        input.stickLook.pitch * adsScale * assist,
      -1.55,
      1.55,
    );
    this.view.setLook(player.facing + player.recoilYaw, player.pitch + player.recoil);
    this.aimOnEnemy = this.checkAimOnEnemy(player, eyeY);

    if (player.state === "incap") {
      this.sprinting = false;
      if (input.pressed("jump") || input.pressed("callHelp")) player.callHelpTimer = 3;
      return;
    }

    if (player.pinnedBy || player.smokedBy) {
      this.sprinting = false;
      if (input.pressed("jump") || input.pressed("callHelp")) player.callHelpTimer = 4;
      // A spore on you can be shot or meleed off; you just can't walk away
      if (pinnedBySpore(player, this.infected)) {
        if (input.pressed("melee")) {
          shove(player, walls, this.infected, this.survivors, this.fx);
        }
        if (this.reloadPressed()) startReload(player);
        this.handleFire(player, eyeY);
      }
      return;
    }

    // --- Movement input (keyboard + left stick) ---
    let mx = 0;
    let mz = 0;
    if (input.held("moveF")) mz -= 1;
    if (input.held("moveB")) mz += 1;
    if (input.held("moveL")) mx -= 1;
    if (input.held("moveR")) mx += 1;
    mx += input.move.x;
    mz -= input.move.y;
    const analog = Math.min(1, Math.hypot(mx, mz));

    if (player.healTimer > 0) {
      if (analog > 0.3) {
        player.healTimer = 0;
        player.healTarget = null;
      } else {
        return;
      }
    }

    // --- Jump ---
    if (grounded) {
      player.height = 0;
      player.velY = 0;
      if (input.pressed("jump") && !this.jumpEatenByStand) {
        player.velY = JUMP_SPEED;
        player.height = 0.02;
      }
    } else {
      player.velY -= GRAVITY * dt;
      player.height += player.velY * dt;
      if (player.height <= 0) {
        player.height = 0;
        player.velY = 0;
      }
    }
    this.jumpEatenByStand = false;

    // --- Sprint: Shift held, or L3 toggles until you stop moving forward ---
    const forwardish = analog > 0.5 && mz < -0.5 * Math.hypot(mx, mz);
    if (input.pressed("sprint") && input.lastDevice === "pad") {
      this.sprintLatch = !this.sprintLatch;
    }
    if (!forwardish) this.sprintLatch = false;
    const firingIntent = input.held("fire") || input.held("ads");
    if (firingIntent || input.pressed("melee") || player.reloadTimer > 0) {
      this.sprintLatch = false;
    }
    const wantSprint =
      forwardish &&
      grounded &&
      !firingIntent &&
      player.reloadTimer <= 0 &&
      (input.held("sprint") && input.lastDevice === "mouse" || this.sprintLatch);
    if (this.sprinting && !wantSprint) this.sprintOut = SPRINT_OUT_TIME;
    this.sprinting = wantSprint;
    if (wantSprint) this.crouchToggled = false;
    this.sprintOut = Math.max(0, this.sprintOut - dt);

    const speed =
      MOVE_SPEED *
      (this.sprinting ? SPRINT_MULT : 1) *
      (grounded ? 1 : 0.85) *
      (1 - 0.45 * player.ads) *
      (1 - 0.45 * player.crouch);
    if (mx || mz) {
      const len = Math.hypot(mx, mz);
      mx = (mx / len) * analog;
      mz = (mz / len) * analog;
      const forwardX = -Math.sin(player.facing);
      const forwardZ = -Math.cos(player.facing);
      const rightX = Math.cos(player.facing);
      const rightZ = -Math.sin(player.facing);
      const wishX = forwardX * -mz + rightX * mx;
      const wishZ = forwardZ * -mz + rightZ * mx;
      player.vel.x = wishX * speed;
      player.vel.y = wishZ * speed;
      player.pos.x += wishX * speed * dt;
      player.pos.y += wishZ * speed * dt;
    } else {
      player.vel.x = 0;
      player.vel.y = 0;
    }

    const resolved = resolveCircleWalls(
      player.pos.x,
      player.pos.y,
      player.radius,
      walls,
    );
    player.pos.x = resolved.x;
    player.pos.y = resolved.y;
    separateSurvivors(this.survivors, walls);

    // --- Weapons ---
    const slots = ["weapon1", "weapon2", "weapon3", "weapon4"] as const;
    slots.forEach((a, i) => {
      if (input.pressed(a)) this.swapWeapon(player, WEAPON_ORDER[i]!);
    });
    let cycle = input.wheel;
    if (input.pressed("nextWeapon")) cycle += 1;
    if (input.pressed("prevWeapon")) cycle -= 1;
    if (cycle !== 0) {
      const i = WEAPON_ORDER.indexOf(player.weapon);
      const n = WEAPON_ORDER.length;
      const next = (((i < 0 ? 0 : i) + cycle) % n + n) % n;
      this.swapWeapon(player, WEAPON_ORDER[next]!);
    }
    if (this.reloadPressed()) startReload(player);
    if (input.pressed("melee")) {
      shove(player, walls, this.infected, this.survivors, this.fx);
      input.rumble(0.35, 0.2, 90);
    }
    if (input.pressed("medkit")) useMedkit(player, this.fx);
    if (input.pressed("pills")) usePills(player, this.fx);

    const aimDist = 400;
    const aimPoint = {
      x: player.pos.x + -Math.sin(player.facing) * aimDist,
      y: player.pos.y + -Math.cos(player.facing) * aimDist,
    };
    if (input.pressed("lethal") && player.pipes > 0) {
      throwUtility(player, "pipe", aimPoint, this.projectiles);
    }
    if (input.pressed("tactical") && player.molotovs > 0) {
      throwUtility(player, "molotov", aimPoint, this.projectiles);
    }
    if (input.pressed("callHelp")) player.callHelpTimer = 3;

    this.handleFire(player, eyeY);
  }

  handleFire(player: Survivor, eyeY: number): void {
    // Can't shoot mid-sprint or in the brief sprint-to-fire transition
    if (this.sprinting || this.sprintOut > 0) return;
    const walls = allWalls(this.level);
    const weapon = WEAPONS[player.weapon];
    const wantsFire = weapon.automatic
      ? this.input.held("fire")
      : this.input.pressed("fire");
    // Up to a few shots per frame so fast guns keep their rate at low FPS
    for (let shot = 0; wantsFire && shot < 4 && player.fireCooldown <= 0; shot++) {
      const magBefore = player.mag;
      tryFire(
        player,
        {
          mode: "fps",
          origin: { x: player.pos.x, y: eyeY, z: player.pos.y },
          yaw: player.facing + player.recoilYaw,
          pitch: player.pitch + player.recoil,
        },
        walls,
        this.infected,
        this.survivors,
        this.fx,
        true,
      );
      this.view.setLook(player.facing + player.recoilYaw, player.pitch + player.recoil);
      if (player.mag === magBefore) break; // didn't fire (empty, reloading…)
      const r = RUMBLE[player.weapon] ?? [0.2, 0.3, 60];
      this.input.rumble(r[0], r[1], r[2]);
      if (!weapon.automatic) break;
    }
  }

  /** Holster the current gun (keeping its ammo) and draw another. */
  swapWeapon(s: Survivor, id: WeaponId): void {
    if (s.weapon === id) return;
    const next = s.stash[id];
    if (!next) return; // not carried
    s.stash[s.weapon] = { mag: s.mag, reserve: s.reserve };
    delete s.stash[id];
    s.weapon = id;
    s.mag = next.mag;
    s.reserve = next.reserve;
    s.reloadTimer = 0; // cancelled reload loses nothing: rounds stay in reserve
    s.fireCooldown = Math.max(s.fireCooldown, 0.3); // draw time
    s.bloom = 0;
  }

  handleInteract(player: Survivor): void {
    this.prompt = "";
    if (player.state !== "alive") return;
    if (player.pinnedBy || player.smokedBy) return;

    const downed = this.survivors.find(
      (s) =>
        s.id !== player.id &&
        s.state === "incap" &&
        dist(s.pos, player.pos) < 48,
    );
    if (downed) {
      this.prompt = `Hold E — Revive ${downed.name}`;
      if (this.useHeld()) {
        if (downed.beingRevivedBy !== player.id) beginRevive(player, downed);
      } else if (downed.beingRevivedBy === player.id) {
        downed.beingRevivedBy = null;
        downed.reviveProgress = 0;
      }
    }

    for (const p of this.level.pickups) {
      if (p.taken) continue;
      if (dist(player.pos, p.pos) > 36) continue;
      this.prompt =
        p.kind === "ammo"
          ? "Press E — Take Ammo"
          : p.kind === "medkit"
            ? "Press E — Take Medkit"
            : p.kind === "pills"
              ? "Press E — Take Pills"
              : p.kind === "pipe"
                ? "Press E — Take Pipe Bomb"
                : "Press E — Take Molotov";
      if (this.usePressed() && !downed) {
        let took = false;
        if (p.kind === "ammo") {
          // Ammo piles top up every carried gun to full reserve
          player.reserve = WEAPONS[player.weapon].reserveMax;
          for (const [id, a] of Object.entries(player.stash)) {
            if (a) a.reserve = WEAPONS[id as WeaponId].reserveMax;
          }
          p.taken = true;
          took = true;
        } else if (p.kind === "medkit") {
          player.medkits += 1;
          p.taken = true;
          took = true;
        } else if (p.kind === "pills") {
          player.pills += 1;
          p.taken = true;
          took = true;
        } else if (p.kind === "pipe") {
          player.pipes += 1;
          p.taken = true;
          took = true;
        } else if (p.kind === "molotov") {
          player.molotovs += 1;
          p.taken = true;
          took = true;
        }
        if (took) sfx.pickup();
      }
      break;
    }
  }

  updateProjectiles(dt: number, walls: ReturnType<typeof allWalls>): void {
    for (const p of this.projectiles) {
      p.life -= dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      const hitWall = resolveCircleWalls(p.pos.x, p.pos.y, p.radius, walls);
      const blocked =
        Math.hypot(hitWall.x - p.pos.x, hitWall.y - p.pos.y) > 0.1;
      if (blocked) {
        p.pos.x = hitWall.x;
        p.pos.y = hitWall.y;
        p.life = 0;
      }

      if (p.kind === "pipe") {
        for (const inf of this.infected) {
          if (inf.kind !== "combat" || inf.state === "dead") continue;
          if (dist(inf.pos, p.pos) < 280) {
            inf.alerted = true;
            inf.wanderTarget = { ...p.pos };
            const pull = Math.atan2(p.pos.y - inf.pos.y, p.pos.x - inf.pos.x);
            inf.pos.x += Math.cos(pull) * 70 * dt;
            inf.pos.y += Math.sin(pull) * 70 * dt;
          }
        }
      }

      if (p.life <= 0) {
        if (p.kind === "pipe") {
          applyExplosion(
            p.pos,
            110,
            180,
            this.infected,
            this.survivors,
            this.fx,
          );
        } else {
          applyExplosion(
            p.pos,
            90,
            60,
            this.infected,
            this.survivors,
            this.fx,
            true,
          );
        }
      }
    }
    this.projectiles = this.projectiles.filter((p) => p.life > 0);
  }

  checkWinLose(): void {
    const living = this.survivors.filter((s) => s.state !== "dead");
    if (living.length === 0) {
      if (this.phase === "playing") sfx.lose();
      this.phase = "lost";
      return;
    }
    if (this.level.doorOpen) {
      const allIn = living.every((s) =>
        pointInRect(s.pos.x, s.pos.y, this.level.endSaferoom),
      );
      if (allIn && living.length > 0) {
        if (this.phase === "playing") sfx.win();
        this.phase = "won";
      }
    }
  }

  render(): void {
    if (this.phase === "title") {
      this.view.renderer.setClearColor(0x7ec4e0, 1);
      this.view.renderer.clear();
      return;
    }
    const player = this.survivors.find((s) => s.isPlayer);
    this.view.sync(
      this.level,
      this.survivors,
      this.infected,
      this.projectiles,
      this.fx,
      player?.id ?? null,
    );
    this.view.render();
  }

  getHud() {
    const player = this.survivors.find((s) => s.isPlayer);
    return {
      survivors: this.survivors,
      player,
      prompt: this.prompt,
      intensity: this.director?.intensity ?? 0,
      directorPhase: this.director?.phase ?? "calm",
      finaleActive: this.director?.finaleActive ?? false,
      phase: this.phase,
      weaponOrder: WEAPON_ORDER,
      pointerLocked: this.input.controlling,
      device: this.input.lastDevice,
      ads: player?.ads ?? 0,
      hitMarker: this.fx.hitMarker,
      hitKind: this.fx.hitKind,
      aimOnEnemy: this.phase === "playing" && this.aimOnEnemy,
      bloom: player?.bloom ?? 0,
    };
  }
}
