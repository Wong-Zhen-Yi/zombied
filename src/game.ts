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

const LOOK_SENS = 0.0022;
const MOVE_SPEED = 195;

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

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.view = new View3D(canvas);
    this.input = new Input(canvas);
    window.addEventListener("resize", () => this.view.resize());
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
    this.view.resetLevel(this.level);
    const player = this.survivors.find((s) => s.isPlayer);
    if (player) {
      // Face down the campaign corridor (+X)
      player.facing = -Math.PI / 2;
      player.pitch = 0;
      this.view.setLook(player.facing, player.pitch);
    }
    this.input.requestLock();
  }

  update(dt: number): void {
    if (this.phase !== "playing") {
      this.input.endFrame();
      return;
    }

    const walls = allWalls(this.level);
    const player = this.survivors.find((s) => s.isPlayer)!;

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
        s.incapHp -= dt * (s.maxIncapHp / 45);
        if (s.incapHp <= 0 || s.bleedTimer <= 0) {
          s.state = "dead";
          s.pinnedBy = null;
          s.smokedBy = null;
        }
      }
    }

    this.handlePlayer(player, walls, dt);
    this.handleInteract(player);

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

  handlePlayer(
    player: Survivor,
    walls: ReturnType<typeof allWalls>,
    dt: number,
  ): void {
    if (player.state === "dead") return;

    // Mouse look
    player.facing -= this.input.mouseDelta.x * LOOK_SENS;
    player.pitch -= this.input.mouseDelta.y * LOOK_SENS;
    player.pitch = clamp(player.pitch, -1.4, 1.4);
    this.view.setLook(player.facing, player.pitch);

    if (player.state === "incap") {
      if (this.input.pressed("Space")) player.callHelpTimer = 3;
      return;
    }

    if (player.pinnedBy || player.smokedBy) {
      if (this.input.pressed("Space")) player.callHelpTimer = 4;
      return;
    }

    if (player.healTimer > 0) {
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

    // WASD relative to yaw
    let mx = 0;
    let mz = 0;
    if (this.input.down("KeyW") || this.input.down("ArrowUp")) mz -= 1;
    if (this.input.down("KeyS") || this.input.down("ArrowDown")) mz += 1;
    if (this.input.down("KeyA") || this.input.down("ArrowLeft")) mx -= 1;
    if (this.input.down("KeyD") || this.input.down("ArrowRight")) mx += 1;
    if (mx || mz) {
      const len = Math.hypot(mx, mz);
      mx /= len;
      mz /= len;
      const forwardX = -Math.sin(player.facing);
      const forwardZ = -Math.cos(player.facing);
      const rightX = Math.cos(player.facing);
      const rightZ = -Math.sin(player.facing);
      // W sets mz=-1 → move along forward
      const wishX = forwardX * -mz + rightX * mx;
      const wishZ = forwardZ * -mz + rightZ * mx;
      player.pos.x += wishX * MOVE_SPEED * dt;
      player.pos.y += wishZ * MOVE_SPEED * dt;
    }

    const resolved = resolveCircleWalls(
      player.pos.x,
      player.pos.y,
      player.radius,
      walls,
    );
    player.pos.x = resolved.x;
    player.pos.y = resolved.y;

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

    const aimDist = 400;
    const aimPoint = {
      x: player.pos.x + -Math.sin(player.facing) * aimDist,
      y: player.pos.y + -Math.cos(player.facing) * aimDist,
    };
    if (this.input.pressed("KeyC") && player.pipes > 0) {
      throwUtility(player, "pipe", aimPoint, this.projectiles);
    }
    if (this.input.pressed("KeyV") && player.molotovs > 0) {
      throwUtility(player, "molotov", aimPoint, this.projectiles);
    }
    if (this.input.pressed("Space")) player.callHelpTimer = 3;

    const weapon = WEAPONS[player.weapon];
    if (this.input.mouse.down && this.input.pointerLocked) {
      if (weapon.automatic || this.input.mouse.justPressed) {
        tryFire(
          player,
          {
            mode: "fps",
            origin: {
              x: player.pos.x,
              y: EYE_HEIGHT,
              z: player.pos.y,
            },
            yaw: player.facing,
            pitch: player.pitch,
          },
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
      if (this.input.pressed("KeyE") && !downed) {
        if (p.kind === "ammo") {
          const w = WEAPONS[player.weapon];
          player.reserve = Math.min(
            w.reserveMax,
            player.reserve + Math.floor(w.magSize * 3),
          );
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

      if (p.kind === "pipe") {
        for (const inf of this.infected) {
          if (inf.kind !== "common" || inf.state === "dead") continue;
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
      this.phase = "lost";
      return;
    }
    if (this.level.doorOpen) {
      const allIn = living.every((s) =>
        pointInRect(s.pos.x, s.pos.y, this.level.endSaferoom),
      );
      if (allIn && living.length > 0) {
        this.phase = "won";
      }
    }
  }

  render(): void {
    if (this.phase === "title") {
      this.view.renderer.setClearColor(0x0c0e10, 1);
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
      phase: this.phase,
      weaponOrder: WEAPON_ORDER,
      pointerLocked: this.input.pointerLocked,
    };
  }
}
