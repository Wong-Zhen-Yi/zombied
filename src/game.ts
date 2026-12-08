import { updateInfectedAi, updateSurvivorBots } from "./ai";
import {
  applyExplosion,
  beginRevive,
  createFx,
  finishHeal,
  finishReload,
  shove,
  startReload,
  throwUtility,
  tryFire,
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
  createCampaignLevel,
  pointInRect,
  resolveCircleWalls,
} from "./map";
import { angleTo, clamp, dist, v } from "./math";
import { renderWorld, screenToWorld, type Camera } from "./render";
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

export class Game {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  input: Input;
  phase: GamePhase = "title";
  level!: Level;
  survivors: Survivor[] = [];
  infected: Infected[] = [];
  projectiles: Projectile[] = [];
  director!: DirectorState;
  fx: CombatFx = createFx();
  cam: Camera = { x: 0, y: 0 };
  prompt = "";
  fireHeld = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");
    this.ctx = ctx;
    this.input = new Input(canvas);
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  resize(): void {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  start(): void {
    resetIds();
    this.level = createCampaignLevel();
    this.survivors = createSurvivors(this.level.spawnPoints);
    this.infected = this.level.infectedSpawns
      .slice(0, 6)
      .map((p) => createInfected("common", p));
    this.projectiles = [];
    this.director = createDirector();
    this.fx = createFx();
    this.phase = "playing";
    const player = this.survivors.find((s) => s.isPlayer);
    if (player) {
      this.cam.x = player.pos.x;
      this.cam.y = player.pos.y;
    }
  }

  update(dt: number): void {
    if (this.phase !== "playing") {
      this.input.endFrame();
      return;
    }

    const walls = allWalls(this.level);
    const player = this.survivors.find((s) => s.isPlayer)!;

    // Timers
    for (const s of this.survivors) {
      s.fireCooldown = Math.max(0, s.fireCooldown - dt);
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
        // Slow incap HP drain
        s.incapHp -= dt * (s.maxIncapHp / 45);
        if (s.incapHp <= 0 || s.bleedTimer <= 0) {
          s.state = "dead";
          s.pinnedBy = null;
          s.smokedBy = null;
        }
      }
    }

    // Player input
    this.handlePlayer(player, walls, dt);

    // Use / revive / pickups
    this.handleInteract(player);

    // Bots + infected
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

    // Process revives (player hold-E or bots)
    for (const s of this.survivors) {
      if (s.state !== "incap" || !s.beingRevivedBy) continue;
      const reviver = this.survivors.find((r) => r.id === s.beingRevivedBy);
      if (!reviver) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      if (reviver.isPlayer && !this.input.down("KeyE")) {
        s.beingRevivedBy = null;
        s.reviveProgress = 0;
        continue;
      }
      updateRevive(reviver, s, dt, this.fx);
    }

    updateInfectedAi(
      this.infected,
      this.survivors,
      this.level,
      walls,
      dt,
      this.fx,
    );

    // Director spawns
    const spawned = updateDirector(
      this.director,
      dt,
      this.level,
      this.survivors,
      this.infected,
    );
    this.infected.push(...spawned);

    // Projectiles
    this.updateProjectiles(dt, walls);

    // Open door near finale when survivors approach
    if (!this.level.doorOpen) {
      const near = this.survivors.some(
        (s) =>
          s.state !== "dead" &&
          s.pos.x > 2500 &&
          dist(s.pos, v(this.level.door.x, this.level.door.y + 60)) < 160,
      );
      if (near || this.director.finaleActive) {
        this.level.doorOpen = true;
        this.fx.floats.push({
          pos: v(this.level.door.x, this.level.door.y),
          text: "DOOR OPEN",
          life: 1.5,
          color: "#7dcea0",
        });
      }
    }

    // Cleanup dead infected after a beat (keep exploded briefly)
    this.infected = this.infected.filter((i) => {
      if (i.state === "dead") return false;
      if (i.state === "exploded") return i.hp > -999; // remove next — mark
      return true;
    });
    // Actually remove exploded immediately after effect
    this.infected = this.infected.filter((i) => i.state !== "exploded" && i.state !== "dead");

    updateFx(this.fx, dt);

    // Camera follow
    this.cam.x += (player.pos.x - this.cam.x) * Math.min(1, 8 * dt);
    this.cam.y += (player.pos.y - this.cam.y) * Math.min(1, 8 * dt);
    this.cam.x = clamp(this.cam.x, this.canvas.width / 2, this.level.width - this.canvas.width / 2);
    this.cam.y = clamp(
      this.cam.y,
      this.canvas.height / 2,
      this.level.height - this.canvas.height / 2,
    );

    this.checkWinLose();
    this.input.endFrame();
  }

  handlePlayer(player: Survivor, walls: ReturnType<typeof allWalls>, dt: number): void {
    if (player.state === "dead") return;

    const aim = screenToWorld(
      this.input.mouse.x,
      this.input.mouse.y,
      this.cam,
      this.canvas,
    );

    if (player.state === "incap") {
      // Can still look; teammates revive
      player.facing = angleTo(player.pos, aim);
      if (this.input.pressed("Space")) player.callHelpTimer = 3;
      return;
    }

    if (player.pinnedBy || player.smokedBy) {
      player.facing = angleTo(player.pos, aim);
      // Shove can free from hunter if somehow — shove handled below only if free
      if (this.input.pressed("Space")) player.callHelpTimer = 4;
      return;
    }

    if (player.healTimer > 0) {
      player.facing = angleTo(player.pos, aim);
      // Movement cancels heal
      if (
        this.input.down("KeyW") ||
        this.input.down("KeyA") ||
        this.input.down("KeyS") ||
        this.input.down("KeyD")
      ) {
        player.healTimer = 0;
        player.healTarget = null;
      } else {
        return;
      }
    }

    let mx = 0;
    let my = 0;
    if (this.input.down("KeyW") || this.input.down("ArrowUp")) my -= 1;
    if (this.input.down("KeyS") || this.input.down("ArrowDown")) my += 1;
    if (this.input.down("KeyA") || this.input.down("ArrowLeft")) mx -= 1;
    if (this.input.down("KeyD") || this.input.down("ArrowRight")) mx += 1;
    if (mx || my) {
      const len = Math.hypot(mx, my);
      mx /= len;
      my /= len;
      const speed = 165;
      player.pos.x += mx * speed * dt;
      player.pos.y += my * speed * dt;
    }
    const resolved = resolveCircleWalls(
      player.pos.x,
      player.pos.y,
      player.radius,
      walls,
    );
    player.pos.x = resolved.x;
    player.pos.y = resolved.y;
    player.facing = angleTo(player.pos, aim);

    // Weapon select
    if (this.input.pressed("Digit1")) this.swapWeapon(player, "pistol");
    if (this.input.pressed("Digit2")) this.swapWeapon(player, "smg");
    if (this.input.pressed("Digit3")) this.swapWeapon(player, "shotgun");
    if (this.input.pressed("Digit4")) this.swapWeapon(player, "rifle");

    if (this.input.pressed("KeyR")) startReload(player);
    if (this.input.pressed("KeyF")) {
      shove(player, walls, this.infected, this.survivors, this.fx);
    }
    if (this.input.pressed("KeyQ")) useMedkit(player, this.fx);
    if (this.input.pressed("KeyG")) usePills(player, this.fx);
    if (this.input.pressed("KeyC") && player.pipes > 0) {
      throwUtility(player, "pipe", aim, this.projectiles);
    }
    if (this.input.pressed("KeyV") && player.molotovs > 0) {
      throwUtility(player, "molotov", aim, this.projectiles);
    }
    if (this.input.pressed("Space")) player.callHelpTimer = 3;

    const weapon = WEAPONS[player.weapon];
    if (this.input.mouse.down) {
      if (weapon.automatic || this.input.mouse.justPressed) {
        tryFire(
          player,
          aim,
          walls,
          this.infected,
          this.survivors,
          this.fx,
          true,
        );
      }
    }
  }

  swapWeapon(s: Survivor, id: WeaponId): void {
    if (s.weapon === id) return;
    // Keep shared ammo pools loosely: swap mag state simply
    s.weapon = id;
    const w = WEAPONS[id];
    if (s.mag > w.magSize) s.mag = w.magSize;
    if (s.reserve > w.reserveMax) s.reserve = w.reserveMax;
    s.reloadTimer = 0;
  }

  handleInteract(player: Survivor): void {
    this.prompt = "";
    if (player.state !== "alive") return;
    if (player.pinnedBy || player.smokedBy) return;

    // Revive nearby
    const downed = this.survivors.find(
      (s) =>
        s.id !== player.id &&
        s.state === "incap" &&
        dist(s.pos, player.pos) < 48,
    );
    if (downed) {
      this.prompt = `Hold E — Revive ${downed.name}`;
      if (this.input.down("KeyE")) {
        if (downed.beingRevivedBy !== player.id) beginRevive(player, downed);
        // progress in update loop via beingRevivedBy
      } else if (downed.beingRevivedBy === player.id) {
        downed.beingRevivedBy = null;
        downed.reviveProgress = 0;
      }
    } else {
      // cancel player revive if walked away
      for (const s of this.survivors) {
        if (s.beingRevivedBy === player.id && this.input.down("KeyE") === false) {
          // only clear if not holding — handled above
        }
      }
    }

    // Player revive progress
    if (downed && downed.beingRevivedBy === player.id && this.input.down("KeyE")) {
      // updateRevive called in main loop for all — ensure link
    }

    // Pickups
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
      if (this.input.pressed("KeyE")) {
        if (p.kind === "ammo") {
          const w = WEAPONS[player.weapon];
          player.reserve = Math.min(w.reserveMax, player.reserve + Math.floor(w.magSize * 3));
          p.taken = true;
        } else if (p.kind === "medkit") {
          player.medkits += 1;
          p.taken = true;
        } else if (p.kind === "pills") {
          player.pills += 1;
          p.taken = true;
        } else if (p.kind === "pipe") {
          player.pipes += 1;
          p.taken = true;
        } else if (p.kind === "molotov") {
          player.molotovs += 1;
          p.taken = true;
        }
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

      // Pipe attracts commons while fuse burns
      if (p.kind === "pipe") {
        for (const inf of this.infected) {
          if (inf.kind !== "common" || inf.state === "dead") continue;
          if (dist(inf.pos, p.pos) < 280) {
            inf.alerted = true;
            inf.wanderTarget = { ...p.pos };
            // pull mildly
            const pull = Math.atan2(p.pos.y - inf.pos.y, p.pos.x - inf.pos.x);
            inf.pos.x += Math.cos(pull) * 70 * dt;
            inf.pos.y += Math.sin(pull) * 70 * dt;
          }
        }
      }

      if (p.life <= 0) {
        if (p.kind === "pipe") {
          applyExplosion(p.pos, 110, 180, this.infected, this.survivors, this.fx);
        } else {
          applyExplosion(p.pos, 90, 60, this.infected, this.survivors, this.fx, true);
        }
      }
    }
    this.projectiles = this.projectiles.filter((p) => p.life > 0);
  }

  checkWinLose(): void {
    const living = this.survivors.filter((s) => s.state !== "dead");
    if (living.length === 0) {
      this.phase = "lost";
      return;
    }

    // Win: all living survivors inside end saferoom after door opens
    if (this.level.doorOpen) {
      const allIn = living.every((s) =>
        pointInRect(s.pos.x, s.pos.y, this.level.endSaferoom),
      );
      if (allIn && living.length > 0) {
        // Prefer at least someone made it — L4D style: any survivor in saferoom can close
        // Require player or any survivor for prototype — all living must be in
        this.phase = "won";
      }
    }
  }

  render(): void {
    if (this.phase === "title") {
      this.ctx.fillStyle = "#0c0e10";
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    renderWorld(
      this.ctx,
      this.canvas,
      this.cam,
      this.level,
      this.survivors,
      this.infected,
      this.projectiles,
      this.fx,
    );
  }

  getHud() {
    const player = this.survivors.find((s) => s.isPlayer);
    return {
      survivors: this.survivors,
      player,
      prompt: this.prompt,
      intensity: this.director?.intensity ?? 0,
      phase: this.phase,
      weaponOrder: WEAPON_ORDER,
    };
  }
}
