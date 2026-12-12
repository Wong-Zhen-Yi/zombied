import { updateInfectedAi, updateSurvivorBots } from "./ai";
import { sfx } from "./audio";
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
    this.input.requestLock();
  }

  update(dt: number): void {
    this.input.poll(dt);
    if (this.phase !== "playing") {
      this.input.endFrame();
      return;
    }

    const walls = allWalls(this.level);
    const player = this.survivors.find((s) => s.isPlayer)!;

    for (const s of this.survivors) {
      // Allowed to dip slightly below 0 so fire timing carries between frames
      s.fireCooldown = Math.max(-0.05, s.fireCooldown - dt);
      s.recoil = Math.max(0, s.recoil - s.recoil * Math.min(1, dt * 7) - dt * 0.02);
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

  handlePlayer(
    player: Survivor,
    walls: ReturnType<typeof allWalls>,
    dt: number,
  ): void {
    if (player.state === "dead") return;

    // Look (mouse + right stick; sensitivity applied in Input)
    player.facing += this.input.look.yaw;
    player.pitch = clamp(player.pitch + this.input.look.pitch, -1.4, 1.4);
    this.view.setLook(player.facing, player.pitch + player.recoil);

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
        this.input.down("KeyD") ||
        Math.hypot(this.input.move.x, this.input.move.y) > 0.3
      ) {
        player.healTimer = 0;
        player.healTarget = null;
      } else {
        return;
      }
    }

    // Jump (Space) when grounded
    const grounded = player.height <= 0.01;
    if (grounded) {
      player.height = 0;
      player.velY = 0;
      if (this.input.pressed("Space")) {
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

    // WASD relative to yaw; Shift = sprint while moving forward on ground
    let mx = 0;
    let mz = 0;
    if (this.input.down("KeyW") || this.input.down("ArrowUp")) mz -= 1;
    if (this.input.down("KeyS") || this.input.down("ArrowDown")) mz += 1;
    if (this.input.down("KeyA") || this.input.down("ArrowLeft")) mx -= 1;
    if (this.input.down("KeyD") || this.input.down("ArrowRight")) mx += 1;
    // Left stick (analog: partial tilt walks slower)
    mx += this.input.move.x;
    mz -= this.input.move.y;
    const analog = Math.min(1, Math.hypot(mx, mz));
    const sprinting =
      grounded &&
      mz < 0 &&
      (this.input.down("ShiftLeft") || this.input.down("ShiftRight"));
    const speed =
      MOVE_SPEED * (sprinting ? SPRINT_MULT : 1) * (grounded ? 1 : 0.85);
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

    if (this.input.pressed("Digit1")) this.swapWeapon(player, WEAPON_ORDER[0]!);
    if (this.input.pressed("Digit2")) this.swapWeapon(player, WEAPON_ORDER[1]!);
    if (this.input.pressed("Digit3")) this.swapWeapon(player, WEAPON_ORDER[2]!);
    if (this.input.pressed("Digit4")) this.swapWeapon(player, WEAPON_ORDER[3]!);
    if (this.input.weaponCycle !== 0) {
      const i = WEAPON_ORDER.indexOf(player.weapon);
      const n = WEAPON_ORDER.length;
      const next = (((i < 0 ? 0 : i) + this.input.weaponCycle) % n + n) % n;
      this.swapWeapon(player, WEAPON_ORDER[next]!);
    }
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
    if (this.input.pressed("KeyT")) player.callHelpTimer = 3;

    const eyeY = EYE_HEIGHT + player.height;
    const weapon = WEAPONS[player.weapon];
    const wantsFire = weapon.automatic
      ? this.input.fireHeld()
      : this.input.firePressed();
    // Up to a few shots per frame so fast guns keep their rate at low FPS
    for (let shot = 0; wantsFire && shot < 4 && player.fireCooldown <= 0; shot++) {
      const magBefore = player.mag;
      {
        tryFire(
          player,
          {
            mode: "fps",
            origin: {
              x: player.pos.x,
              y: eyeY,
              z: player.pos.y,
            },
            yaw: player.facing,
            pitch: player.pitch + player.recoil,
          },
          walls,
          this.infected,
          this.survivors,
          this.fx,
          true,
        );
        this.view.setLook(player.facing, player.pitch + player.recoil);
      }
      if (player.mag === magBefore) break; // didn't fire (empty, reloading…)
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
      hitMarker: this.fx.hitMarker,
      bloom: player?.bloom ?? 0,
    };
  }
}
