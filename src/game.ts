import { updateInfectedAi, updateSurvivorBots } from "./ai";
import { createAutopilot, updateAutopilot } from "./autopilot";
import { sfx } from "./audio";
import { Callouts } from "./callouts";
import { FloodVoices } from "./floodvoice";
import { music } from "./music";
import {
  beginRevive,
  createFx,
  finishHeal,
  finishReload,
  aimTarget,
  infectedAimRadius,
  infectedAimY,
  melee,
  pinnedBySpore,
  swordSwing,
  tickBurst,
  tryFire,
  updateFx,
  updateLunge,
  updateRevive,
  useMedkit,
  usePills,
  type CombatFx,
  type FireAim,
} from "./combat";
import { addGrenades, grenadeCount, nextGrenade, throwGrenade, updateProjectiles } from "./grenades";
import {
  canDualWield,
  carries,
  dropLeft,
  dualWield,
  otherGun,
  refillAmmo,
  reloadAll,
  swapTo,
  takeAmmoFrom,
  takeGun,
  tickLeft,
  withLeft,
} from "./loadout";
import { createDirector, updateDirector } from "./director";
import { createInfected, createSurvivors, resetIds } from "./entities";
import { armHostile, updateBodies } from "./hostiles";
import { Input } from "./input";
import { createOutskirtsLevel, pointInRect, separateSurvivors } from "./map";
import { clamp, dist, v, type Vec2 } from "./math";
import { EYE_HEIGHT, View3D } from "./view3d";
import { bodyPoint, onGround, SURVIVOR_HEIGHT, type World } from "./world";
import type {
  DirectorState,
  GamePhase,
  GrenadeKind,
  Infected,
  Level,
  Pickup,
  Projectile,
  Survivor,
  WeaponId,
} from "./types";
import {
  ADS_FOV,
  aimFov,
  DUAL_HOLD_TIME,
  GRENADE_MAX,
  GRENADE_NAME,
  WEAPONS,
} from "./weapons";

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
  magnum: [0.4, 0.45, 90],
  br: [0.12, 0.3, 45],
  sniper: [0.85, 0.6, 180],
  sword: [0.5, 0.3, 110],
};
/** Walk-over pickup radius for grenades and spare ammo in dropped guns. */
const WALK_PICKUP = 30;
const SPRINT_MULT = 1.65;
const JUMP_SPEED = 290;
/** Pickups and revives reach this far up or down (not through a floor). */
const REACH_HEIGHT = 40;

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
  /** Survivor voice lines + HUD subtitle. */
  callouts = new Callouts();
  private floodVoices = new FloodVoices();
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
  /** Took damage while zoomed: knocked out of the scope until aim is released. */
  private scopeKnocked = false;
  /** Use held on a one-handed gun: tap swaps, a long hold dual-wields. */
  private gunHold: { id: string; t: number } | null = null;
  /** AI takeover: the player's survivor is driven by the autopilot. */
  autopilot = false;
  private pilot = createAutopilot();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.view = new View3D(canvas);
    this.input = new Input(canvas, () => this.phase === "playing" && !this.autopilot);
    window.addEventListener("resize", () => this.view.resize());
  }

  start(): void {
    resetIds();
    this.level = createOutskirtsLevel();
    this.survivors = createSurvivors(this.level.spawnPoints);
    // Opening Flood mix — several forms visible early
    this.infected = [
      armHostile(createInfected("combat", v(770, 835))),
      createInfected("combat", v(880, 1110)),
      ...this.level.infectedSpawns.slice(0, 3).map((p) => createInfected("combat", p, p.elev)),
      ...this.level.infectedSpawns.slice(4, 7).map((p) => createInfected("infection", p, p.elev)),
      createInfected("stalker", this.level.infectedSpawns[7]!, this.level.infectedSpawns[7]!.elev),
      createInfected("carrier", this.level.infectedSpawns[8]!, this.level.infectedSpawns[8]!.elev),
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
    this.scopeKnocked = false;
    this.gunHold = null;
    this.autopilot = true;
    this.pilot = createAutopilot();
    this.callouts.reset();
    this.floodVoices.reset();
    music.start();
    // The button that started the game mustn't also pause or jump
    this.input.consume("pause");
    this.input.consume("jump");
    this.input.exitLock();
  }

  update(dt: number): void {
    this.input.poll(dt);
    if ((this.phase === "playing" || this.phase === "paused") && this.director) {
      music.update({
        phase: this.director.phase,
        intensity: this.director.intensity,
        finale: this.director.finaleActive,
        pure: this.infected.some((i) => i.kind === "pure" && i.state !== "dead"),
        active: this.phase === "playing",
      });
    }
    if (this.phase === "playing" && this.input.pressed("pause")) {
      this.pause();
    } else if (this.phase === "paused" && this.input.pressed("pause")) {
      this.resume();
    }
    if (this.phase !== "playing") {
      this.input.endFrame();
      return;
    }
    if (this.input.pressed("takeover")) this.toggleAutopilot();

    const world = this.level.world;
    const player = this.survivors.find((s) => s.isPlayer)!;

    for (const s of this.survivors) {
      // Allowed to dip slightly below 0 so fire timing carries between frames
      s.fireCooldown = Math.max(-0.05, s.fireCooldown - dt);
      // Camera kick settles back at the gun's own rate
      const recover = WEAPONS[s.weapon].recoil?.recover ?? 7;
      s.recoil = Math.max(0, s.recoil - s.recoil * Math.min(1, dt * recover) - dt * 0.02);
      s.recoilYaw -= s.recoilYaw * Math.min(1, dt * recover);
      s.shoveCooldown = Math.max(0, s.shoveCooldown - dt);
      s.grenadeCooldown = Math.max(0, s.grenadeCooldown - dt);
      tickLeft(s, dt);
      updateLunge(s, world, this.infected, this.survivors, this.fx, dt);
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

    if (this.autopilot) {
      this.driveAutopilot(player, dt);
    } else {
      this.handlePlayer(player, world, dt);
      this.handleInteract(player, dt);
    }
    this.useContext = this.prompt !== "";

    // Rumble when the player takes damage
    const health = player.hp + player.shield + player.tempHp;
    if (health < this.lastPlayerHealth - 0.5) {
      const lost = this.lastPlayerHealth - health;
      this.input.rumble(Math.min(1, lost / 25), Math.min(1, lost / 15), 160);
      // Halo: getting hit knocks you out of a zoom
      if (player.ads > 0.3 && WEAPONS[player.weapon].zoom) this.scopeKnocked = true;
    }
    this.lastPlayerHealth = health;

    const calledHelp = player.callHelpTimer > 0;
    updateSurvivorBots(
      this.survivors,
      this.infected,
      world,
      this.level,
      dt,
      this.fx,
      calledHelp,
      this.projectiles,
      this.autopilot,
    );
    // One gravity / landing step per survivor per frame (all their moves
    // above slide them across the map; this drops, lands and steps them)
    for (const s of this.survivors) world.settle(s, dt, SURVIVOR_HEIGHT);

    for (const s of this.survivors) {
      if (s.state !== "incap" || !s.beingRevivedBy) continue;
      const reviver = this.survivors.find((r) => r.id === s.beingRevivedBy);
      if (!reviver) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      if (reviver.isPlayer && !this.autopilot && !this.useHeld()) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      updateRevive(reviver, s, dt, this.fx, world);
    }

    const floodBorn = updateInfectedAi(
      this.infected,
      this.survivors,
      this.level,
      world,
      dt,
      this.fx,
    );
    this.infected.push(...floodBorn);

    const spawned = updateDirector(
      this.director,
      dt,
      this.level,
      this.survivors,
      this.infected,
    );
    this.infected.push(...spawned);

    this.projectiles = updateProjectiles(
      this.projectiles,
      dt,
      world,
      this.infected,
      this.survivors,
      this.fx,
    );

    if (!this.level.doorOpen) {
      const near = this.survivors.some(
        (s) =>
          s.state !== "dead" &&
          s.elev < 40 &&
          s.pos.x > this.level.endSaferoom.x - 450 &&
          dist(s.pos, v(this.level.door.x, this.level.door.y + 60)) < 180,
      );
      if (near || this.director.finaleActive) {
        this.level.doorOpen = true;
        world.openDoor();
        sfx.door();
        this.fx.floats.push({
          pos: v(this.level.door.x, this.level.door.y),
          text: "DOOR OPEN",
          life: 1.5,
          color: "#7dcea0",
        });
      }
    }

    this.infected.push(...updateBodies(this.infected, this.survivors, this.level.pickups, world, dt));
    this.floodVoices.update(dt, this.infected, player);
    this.infected = this.infected.filter(
      (i) => i.state !== "exploded" && (i.state !== "dead" || i.corpse),
    );
    this.callouts.update(dt, this.survivors, this.infected, this.level.pickups, world, this.fx);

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

  /** Hand the player's survivor to the AI, or take it back. */
  toggleAutopilot(on = !this.autopilot): void {
    if (on === this.autopilot) return;
    this.autopilot = on;
    if (on) this.input.exitLock();
    this.pilot = createAutopilot();
    this.crouchToggled = false;
    this.sprintLatch = false;
    this.sprinting = false;
    this.sprintOut = 0;
    this.gunHold = null;
    this.prompt = "";
    const player = this.survivors.find((s) => s.isPlayer);
    if (!player) return;
    if (!on) {
      // Don't carry a revive the AI was doing into manual play
      for (const s of this.survivors) {
        if (s.beingRevivedBy === player.id) {
          s.beingRevivedBy = null;
          s.reviveProgress = 0;
        }
      }
    }
    if (this.phase !== "playing") return;
    this.fx.floats.push({
      pos: v(player.pos.x, player.pos.y - 30),
      text: on ? "AI TAKEOVER" : "YOU HAVE CONTROL",
      life: 1.4,
      color: on ? "#8fd0ff" : "#7dcea0",
    });
    sfx.uiClick();
  }

  /** One frame of AI takeover for the player's survivor. */
  private driveAutopilot(player: Survivor, dt: number): void {
    this.prompt = "";
    const fired = updateAutopilot(
      player,
      this.pilot,
      {
        survivors: this.survivors,
        infected: this.infected,
        world: this.level.world,
        level: this.level,
        director: this.director,
        projectiles: this.projectiles,
        fx: this.fx,
      },
      EYE_HEIGHT,
      dt,
    );
    if (player.state === "alive") this.walkOverPickups(player);
    if (player.state !== "dead") {
      this.view.setLook(player.facing + player.recoilYaw, player.pitch + player.recoil);
    }
    const eyeY = player.elev + EYE_HEIGHT - player.crouch * CROUCH_DROP;
    this.aimOnEnemy = this.checkAimOnEnemy(player, eyeY);
    if (fired) {
      const r = RUMBLE[player.weapon] ?? [0.2, 0.3, 60];
      this.input.rumble(r[0] * 0.5, r[1] * 0.5, r[2]);
    }
  }

  pause(): void {
    if (this.phase !== "playing") return;
    this.phase = "paused";
    this.callouts.silence();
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
      const aimPoint = { x: inf.pos.x, y: infectedAimY(inf), z: inf.pos.y };
      if (!this.level.world.los({ x: player.pos.x, y: eyeY, z: player.pos.y }, aimPoint)) continue;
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
      this.level.world,
      this.infected,
    );
  }

  handlePlayer(player: Survivor, world: World, dt: number): void {
    this.aimOnEnemy = false;
    if (player.state === "dead") return;
    const input = this.input;
    const grounded = onGround(player);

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

    // --- Aim down sights (RMB / LT); that button fires the left gun when dual ---
    if (!input.held("ads")) this.scopeKnocked = false;
    const weaponDef = WEAPONS[player.weapon];
    const adsWanted =
      player.state === "alive" &&
      input.held("ads") &&
      !this.sprinting &&
      !player.left &&
      !player.lunge &&
      !weaponDef.sword &&
      !this.scopeKnocked;
    const adsPressed = input.pressed("ads");
    player.ads += ((adsWanted ? 1 : 0) - player.ads) * Math.min(1, dt * 14);
    if (player.ads < 0.01) player.ads = 0;
    if (!adsWanted) player.zoomLevel = 0;

    // --- Look: aiming slows it, more so the further a scope zooms ---
    const eyeY = player.elev + EYE_HEIGHT - player.crouch * CROUCH_DROP;
    const zoomFov = aimFov(player.weapon, player.zoomLevel);
    const zoomScale =
      Math.tan(((zoomFov / 2) * Math.PI) / 180) / Math.tan(((ADS_FOV / 2) * Math.PI) / 180);
    const adsScale = 1 - (1 - input.settings.adsMult * Math.min(1, zoomScale)) * player.ads;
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
          melee(player, world, this.infected, this.survivors, this.fx);
        }
        if (this.reloadPressed()) reloadAll(player);
        this.handleFire(player, eyeY, dt);
      }
      return;
    }

    // Mid-lunge: the lunge carries you; no steering, shooting or swapping
    if (player.lunge) {
      this.sprinting = false;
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

    // --- Jump (World.settle carries it: gravity, ceilings, landing) ---
    if (grounded && input.pressed("jump") && !this.jumpEatenByStand) {
      player.velY = JUMP_SPEED;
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
      world.moveBody(player, wishX * speed * dt, wishZ * speed * dt, 0, SURVIVOR_HEIGHT);
    } else {
      player.vel.x = 0;
      player.vel.y = 0;
    }
    separateSurvivors(this.survivors, world);

    // --- Weapons: 1 / 2 pick a slot; wheel, Y and D-pad swap ---
    const pickups = this.level.pickups;
    let cycle = input.wheel;
    if (input.pressed("nextWeapon")) cycle += 1;
    if (input.pressed("prevWeapon")) cycle -= 1;
    const zooms = weaponDef.zoom?.length ?? 0;
    if (cycle !== 0 && adsWanted && player.ads > 0.5 && zooms > 1) {
      // Scoped: the swap input steps through the zoom levels instead
      player.zoomLevel = (player.zoomLevel + 1) % zooms;
      sfx.zoom();
      cycle = 0;
    }
    if (input.pressed("weapon1") && player.carry[0]) swapTo(player, player.carry[0], pickups);
    if (input.pressed("weapon2") && player.carry[1]) swapTo(player, player.carry[1], pickups);
    if (cycle !== 0) {
      const other = otherGun(player);
      if (other) swapTo(player, other, pickups);
    }
    if (this.reloadPressed()) reloadAll(player);
    if (input.pressed("melee")) {
      // Halo 2: meleeing while dual-wielding drops the left gun
      dropLeft(player, pickups);
      melee(player, world, this.infected, this.survivors, this.fx);
      input.rumble(0.35, 0.2, 90);
    }
    if (input.pressed("medkit")) useMedkit(player, this.fx);
    if (input.pressed("pills")) usePills(player, this.fx);

    // --- Grenades: G / RB throws the selected type, Q / LB or 3–6 select ---
    const pick: [Parameters<Input["pressed"]>[0], GrenadeKind][] = [
      ["grenadeFrag", "frag"],
      ["grenadePlasma", "plasma"],
      ["grenadePipe", "pipe"],
      ["grenadeMolotov", "molotov"],
    ];
    for (const [action, kind] of pick) {
      if (input.pressed(action)) player.grenade = kind;
    }
    if (input.pressed("grenadeCycle")) player.grenade = nextGrenade(player);
    if (input.pressed("grenade")) {
      if (grenadeCount(player, player.grenade) <= 0) player.grenade = nextGrenade(player);
      if (grenadeCount(player, player.grenade) > 0) {
        // Halo 2: the left gun is dropped to free a hand for the throw
        dropLeft(player, pickups);
        throwGrenade(
          player,
          player.grenade,
          { x: -Math.sin(player.facing), y: -Math.cos(player.facing) },
          player.pitch + player.recoil,
          this.projectiles,
        );
        player.fireCooldown = Math.max(player.fireCooldown, 0.35);
      }
    }
    if (input.pressed("callHelp")) player.callHelpTimer = 3;

    this.handleFire(player, player.elev + EYE_HEIGHT - player.crouch * CROUCH_DROP, dt);
  }

  handleFire(player: Survivor, eyeY: number, dt: number): void {
    const world = this.level.world;
    const aim = (): FireAim => ({
      mode: "fps",
      origin: { x: player.pos.x, y: eyeY, z: player.pos.y },
      yaw: player.facing + player.recoilYaw,
      pitch: player.pitch + player.recoil,
    });
    const shoot = (burstRound = false) =>
      tryFire(player, aim(), world, this.infected, this.survivors, this.fx, true, burstRound);
    const afterShot = () => {
      this.view.setLook(player.facing + player.recoilYaw, player.pitch + player.recoil);
      const r = RUMBLE[player.weapon] ?? [0.2, 0.3, 60];
      this.input.rumble(r[0], r[1], r[2]);
    };

    // A burst already under way finishes even if you start sprinting
    if (tickBurst(player, dt)) {
      shoot(true);
      afterShot();
    }
    // Can't shoot mid-sprint or in the brief sprint-to-fire transition
    if (this.sprinting || this.sprintOut > 0) return;
    const weapon = WEAPONS[player.weapon];

    if (weapon.sword) {
      if (this.input.pressed("fire")) {
        swordSwing(player, world, this.infected, this.survivors, this.fx);
        if (player.lunge) afterShot();
      }
      return;
    }

    const wantsFire = weapon.automatic
      ? this.input.held("fire")
      : this.input.pressed("fire");
    // Up to a few shots per frame so fast guns keep their rate at low FPS
    for (let shot = 0; wantsFire && shot < 4 && player.fireCooldown <= 0; shot++) {
      const before = player.shots;
      shoot();
      if (player.shots === before) break; // didn't fire (empty, reloading…)
      afterShot();
      if (!weapon.automatic) break;
    }

    // Dual-wielding: the aim button is the left gun's trigger
    const left = player.left;
    if (!left) return;
    const leftDef = WEAPONS[left.id];
    const wantsLeft = leftDef.automatic
      ? this.input.held("ads")
      : this.input.pressed("ads");
    for (let shot = 0; wantsLeft && shot < 4 && left.fireCooldown <= 0; shot++) {
      const before = player.leftShots;
      withLeft(player, () => shoot());
      if (player.leftShots === before) break;
      this.view.setLook(player.facing + player.recoilYaw, player.pitch + player.recoil);
      const r = RUMBLE[left.id] ?? [0.2, 0.3, 60];
      this.input.rumble(r[1], r[0], r[2]);
      if (!leftDef.automatic) break;
    }
  }

  /** In reach of the survivor's hands (not through a floor or a wall). */
  private canReach(player: Survivor, pos: Vec2, elev: number, height = 8): boolean {
    return Math.abs(elev - player.elev) < REACH_HEIGHT &&
      this.level.world.los(bodyPoint(player, 34), { x: pos.x, y: elev + height, z: pos.y });
  }

  /** Walk-over pickups (Halo): grenades, and spare rounds from guns you carry. */
  private walkOverPickups(player: Survivor): void {
    for (const p of this.level.pickups) {
      if (p.taken || dist(player.pos, p.pos) > WALK_PICKUP || !this.canReach(player, p.pos, p.elev)) continue;
      if (p.kind === "frag" || p.kind === "plasma") {
        const room = GRENADE_MAX[p.kind] - grenadeCount(player, p.kind);
        if (room > 0) {
          addGrenades(player, p.kind, Math.min(2, room));
          p.taken = true;
          sfx.pickup();
        }
      } else if (p.kind === "weapon" && p.gun && carries(player, p.gun)) {
        if (takeAmmoFrom(player, p)) sfx.pickup();
      }
    }
  }

  handleInteract(player: Survivor, dt: number): void {
    this.prompt = "";
    if (player.state !== "alive") {
      this.gunHold = null;
      return;
    }
    if (player.pinnedBy || player.smokedBy) return;
    const pickups = this.level.pickups;

    this.walkOverPickups(player);
    const canReach = (pos: Vec2, elev: number, height = 8) => this.canReach(player, pos, elev, height);

    const downed = this.survivors.find(
      (s) =>
        s.id !== player.id &&
        s.state === "incap" &&
        dist(s.pos, player.pos) < 48 &&
        canReach(s.pos, s.elev, 18),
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

    // Nearest usable pickup in reach
    let near: Pickup | null = null;
    let nearD = 40;
    for (const p of pickups) {
      if (p.taken || p.kind === "frag" || p.kind === "plasma") continue;
      const d = dist(player.pos, p.pos);
      if (d > nearD || !canReach(p.pos, p.elev)) continue;
      if (p.kind === "weapon" && p.gun && carries(player, p.gun) && !canDualWield(player, p.gun)) {
        continue; // already carried: its ammo was taken by walking over it
      }
      near = p;
      nearD = d;
    }
    if (!near || near.id !== this.gunHold?.id) this.gunHold = null;
    if (!near) return;
    const p = near;

    if (p.kind === "weapon" && p.gun) {
      if (downed) return;
      const name = WEAPONS[p.gun].name;
      const owned = carries(player, p.gun);
      const dual = canDualWield(player, p.gun);
      const verb = player.carry.length < 2 ? `Take ${name}` : `Swap for ${name}`;
      this.prompt = owned
        ? `Hold E — Dual-wield ${name}`
        : dual
          ? `Press E — ${verb} · hold to dual-wield`
          : `Press E — ${verb}`;
      if (!dual) {
        if (this.usePressed()) {
          takeGun(player, p, pickups);
          sfx.pickup();
        }
        return;
      }
      // One-handed: a tap swaps, holding dual-wields
      if (this.usePressed()) this.gunHold = { id: p.id, t: 0 };
      if (!this.gunHold) return;
      if (this.useHeld()) {
        this.gunHold.t += dt;
        if (this.gunHold.t >= DUAL_HOLD_TIME) {
          dualWield(player, p);
          sfx.pickup();
          this.gunHold = null;
        }
      } else {
        if (!owned) {
          takeGun(player, p, pickups);
          sfx.pickup();
        }
        this.gunHold = null;
      }
      return;
    }

    const label: Record<string, string> = {
      ammo: "Ammo",
      medkit: "Medkit",
      pills: "Pills",
      pipe: GRENADE_NAME.pipe,
      molotov: GRENADE_NAME.molotov,
    };
    this.prompt = `Press E — Take ${label[p.kind] ?? p.kind}`;
    if (!this.usePressed() || downed) return;
    switch (p.kind) {
      case "ammo":
        // Ammo piles top up every carried gun to full reserve
        refillAmmo(player);
        break;
      case "medkit":
        player.medkits += 1;
        break;
      case "pills":
        player.pills += 1;
        break;
      case "pipe":
      case "molotov":
        if (grenadeCount(player, p.kind) >= GRENADE_MAX[p.kind]) return;
        addGrenades(player, p.kind, 1);
        break;
      default:
        return;
    }
    p.taken = true;
    sfx.pickup();
  }

  checkWinLose(): void {
    const living = this.survivors.filter((s) => s.state !== "dead");
    if (living.length === 0) {
      if (this.phase === "playing") {
        sfx.lose();
        music.stinger("lose");
        this.callouts.silence();
      }
      this.phase = "lost";
      return;
    }
    if (this.level.doorOpen) {
      const allIn = living.every((s) =>
        s.elev < 40 && pointInRect(s.pos.x, s.pos.y, this.level.endSaferoom),
      );
      if (allIn && living.length > 0) {
        if (this.phase === "playing") {
          sfx.win();
          music.stinger("win");
        }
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
      subtitle: this.phase === "playing" ? this.callouts.subtitle : null,
      intensity: this.director?.intensity ?? 0,
      directorPhase: this.director?.phase ?? "calm",
      finaleActive: this.director?.finaleActive ?? false,
      phase: this.phase,
      pointerLocked: this.input.controlling,
      autopilot: this.autopilot,
      device: this.input.lastDevice,
      ads: player?.ads ?? 0,
      hitMarker: this.fx.hitMarker,
      hitKind: this.fx.hitKind,
      aimOnEnemy: this.phase === "playing" && this.aimOnEnemy,
      bloom: player?.bloom ?? 0,
      /** Full-screen scope overlay (sniper) and its zoom readout. */
      scoped:
        !!player && player.state === "alive" && !!WEAPONS[player.weapon].scope && player.ads > 0.85,
      zoomX: player
        ? Math.round(
            Math.tan((41 * Math.PI) / 180) /
              Math.tan(((aimFov(player.weapon, player.zoomLevel) / 2) * Math.PI) / 180),
          )
        : 1,
    };
  }
}
