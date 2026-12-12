import { sfx } from "./audio";
import { applyExplosion, damageInfected, hitReact, type CombatFx } from "./combat";
import { uid } from "./entities";
import { FLOOD_HEIGHT } from "./hitzones";
import { resolveCircleWalls } from "./map";
import { dist, norm, scale, v, type Vec2 } from "./math";
import type { GrenadeKind, Infected, Projectile, Rect, Survivor } from "./types";
import { GRENADE_ORDER } from "./weapons";

/**
 * Thrown explosives.
 * - Frag: flies in an arc, bounces off walls and the ground, 2 s fuse.
 * - Plasma: sticks to the first Flood form it touches (or wherever it lands),
 *   then a short fuse; a stuck form takes the full blast.
 * - Pipe bomb / molotov: the L4D throwables (flat throw; pipe lures commons).
 */

const GRAVITY = 820;
const FRAG_FUSE = 2;
const PLASMA_FUSE = 1.1;
/** A plasma that never touches anything still goes off eventually. */
const PLASMA_MAX_LIFE = 3;
/** Thrown grenades leave the hand angled a little above the crosshair. */
export const THROW_LOFT = 0.22;

const FRAG_BLAST = { radius: 125, damage: 170 };
const PLASMA_BLAST = { radius: 105, damage: 190 };
/** Extra damage to the form a plasma grenade is stuck to. */
const PLASMA_STUCK_DAMAGE = 700;

export function grenadeCount(s: Survivor, kind: GrenadeKind): number {
  switch (kind) {
    case "frag":
      return s.frags;
    case "plasma":
      return s.plasmas;
    case "pipe":
      return s.pipes;
    case "molotov":
      return s.molotovs;
  }
}

export function addGrenades(s: Survivor, kind: GrenadeKind, n: number): void {
  switch (kind) {
    case "frag":
      s.frags += n;
      break;
    case "plasma":
      s.plasmas += n;
      break;
    case "pipe":
      s.pipes += n;
      break;
    case "molotov":
      s.molotovs += n;
      break;
  }
}

/** Next grenade type in the cycle that you have any of (or just the next one). */
export function nextGrenade(s: Survivor, from: GrenadeKind = s.grenade): GrenadeKind {
  const i = GRENADE_ORDER.indexOf(from);
  for (let k = 1; k <= GRENADE_ORDER.length; k++) {
    const kind = GRENADE_ORDER[(i + k) % GRENADE_ORDER.length]!;
    if (grenadeCount(s, kind) > 0) return kind;
  }
  return GRENADE_ORDER[(i + 1) % GRENADE_ORDER.length]!;
}

/**
 * Throw one grenade along `dir` (map plane) with `pitch` (radians, up is +).
 * `speed` overrides the throw speed (bots pick it to reach a target).
 */
export function throwGrenade(
  s: Survivor,
  kind: GrenadeKind,
  dir: Vec2,
  pitch: number,
  projectiles: Projectile[],
  speed?: number,
): boolean {
  if (s.state !== "alive" || grenadeCount(s, kind) <= 0) return false;
  addGrenades(s, kind, -1);
  const d = norm(dir);
  const start = v(s.pos.x + d.x * 18, s.pos.y + d.y * 18);
  sfx.throwGrenade(s.isPlayer);

  if (kind === "pipe" || kind === "molotov") {
    projectiles.push({
      id: uid("proj"),
      kind,
      pos: start,
      vel: scale(d, kind === "pipe" ? 280 : 260),
      life: kind === "pipe" ? 2.2 : 0.9,
      radius: 8,
      ownerId: s.id,
    });
    return true;
  }

  const v0 = speed ?? (kind === "frag" ? 470 : 440);
  const elev = Math.max(-0.6, Math.min(1.2, pitch + THROW_LOFT));
  projectiles.push({
    id: uid("proj"),
    kind,
    pos: start,
    vel: scale(d, Math.cos(elev) * v0),
    y: s.isPlayer ? 48 - s.crouch * 20 + s.height : 44,
    vy: Math.sin(elev) * v0,
    life: kind === "frag" ? FRAG_FUSE : PLASMA_MAX_LIFE,
    radius: 4,
    ownerId: s.id,
    stuckTo: null,
    stuck: false,
  });
  return true;
}

/** Throw speed for a bot's lob to land about `d` units away (flat ground). */
export function lobSpeed(d: number, elev: number): number {
  return Math.min(560, Math.max(220, Math.sqrt((d * GRAVITY) / Math.sin(2 * elev))));
}
export const BOT_LOB_ELEV = 0.5;

/** Fly, bounce, stick and detonate every projectile; drops the spent ones. */
export function updateProjectiles(
  projectiles: Projectile[],
  dt: number,
  walls: Rect[],
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): Projectile[] {
  for (const p of projectiles) {
    p.life -= dt;
    if (p.y !== undefined) flyArc(p, dt, walls, infected, survivors);
    else flyFlat(p, dt, walls, infected);
    if (p.life <= 0) detonate(p, infected, survivors, fx);
  }
  return projectiles.filter((p) => p.life > 0);
}

/** Pipe bomb / molotov: straight line at chest height, stop at walls. */
function flyFlat(p: Projectile, dt: number, walls: Rect[], infected: Infected[]): void {
  p.pos.x += p.vel.x * dt;
  p.pos.y += p.vel.y * dt;
  const hitWall = resolveCircleWalls(p.pos.x, p.pos.y, p.radius, walls);
  if (Math.hypot(hitWall.x - p.pos.x, hitWall.y - p.pos.y) > 0.1) {
    p.pos.x = hitWall.x;
    p.pos.y = hitWall.y;
    p.life = 0;
  }
  if (p.kind !== "pipe") return;
  // Pipe bomb beeps: common forms are drawn to it
  for (const inf of infected) {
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

/** Frag / plasma: ballistic arc with bounces, or riding a form it stuck to. */
function flyArc(
  p: Projectile,
  dt: number,
  walls: Rect[],
  infected: Infected[],
  survivors: Survivor[],
): void {
  if (p.stuckTo) {
    const host = infected.find((i) => i.id === p.stuckTo);
    if (host && host.state !== "dead" && host.state !== "exploded") {
      p.pos.x = host.pos.x;
      p.pos.y = host.pos.y;
      p.y = FLOOD_HEIGHT[host.kind] * 0.6;
      return;
    }
    // Host died first: the grenade drops where it was
    p.stuckTo = null;
    p.y = 3;
    return;
  }
  if (p.stuck) return;

  p.vy! -= GRAVITY * dt;
  p.pos.x += p.vel.x * dt;
  p.pos.y += p.vel.y * dt;
  p.y! += p.vy! * dt;

  const r = resolveCircleWalls(p.pos.x, p.pos.y, p.radius, walls);
  const pushX = r.x - p.pos.x;
  const pushY = r.y - p.pos.y;
  if (Math.hypot(pushX, pushY) > 0.05) {
    p.pos.x = r.x;
    p.pos.y = r.y;
    if (p.kind === "plasma") {
      stick(p, null, survivors);
      return;
    }
    // Reflect off the wall face, losing some speed
    const n = norm({ x: pushX, y: pushY });
    const along = p.vel.x * n.x + p.vel.y * n.y;
    if (along < 0) {
      p.vel.x = (p.vel.x - 2 * along * n.x) * 0.55;
      p.vel.y = (p.vel.y - 2 * along * n.y) * 0.55;
      sfx.bounce();
    }
  }

  if (p.kind === "plasma") {
    for (const inf of infected) {
      if (inf.state === "dead" || inf.state === "exploded") continue;
      if (dist(inf.pos, p.pos) > inf.radius + 7) continue;
      if (p.y! > FLOOD_HEIGHT[inf.kind] + 6) continue;
      stick(p, inf, survivors);
      return;
    }
  }

  if (p.y! <= 3) {
    p.y = 3;
    if (p.kind === "plasma") {
      stick(p, null, survivors);
      return;
    }
    if (p.vy! < -70) {
      p.vy = -p.vy! * 0.38;
      p.vel.x *= 0.62;
      p.vel.y *= 0.62;
      sfx.bounce();
    } else {
      // Rolling to a stop
      p.vy = 0;
      const f = Math.max(0, 1 - dt * 4);
      p.vel.x *= f;
      p.vel.y *= f;
    }
  }
}

function stick(p: Projectile, host: Infected | null, survivors: Survivor[]): void {
  p.stuck = true;
  p.stuckTo = host?.id ?? null;
  p.vel = v();
  p.vy = 0;
  p.life = Math.min(p.life, PLASMA_FUSE);
  const owner = survivors.find((s) => s.id === p.ownerId);
  sfx.plasmaStick(!!owner?.isPlayer || !!host);
}

function detonate(
  p: Projectile,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  switch (p.kind) {
    case "pipe":
      applyExplosion(p.pos, 110, 180, infected, survivors, fx);
      break;
    case "molotov":
      applyExplosion(p.pos, 90, 60, infected, survivors, fx, true);
      break;
    case "frag":
      applyExplosion(p.pos, FRAG_BLAST.radius, FRAG_BLAST.damage, infected, survivors, fx);
      break;
    case "plasma": {
      const host = p.stuckTo ? infected.find((i) => i.id === p.stuckTo) : null;
      if (host && host.state !== "dead" && host.state !== "exploded") {
        infected.push(...damageInfected(host, PLASMA_STUCK_DAMAGE, fx, survivors));
        hitReact(host, PLASMA_STUCK_DAMAGE, p.pos, survivors, true, 1.5);
      }
      applyExplosion(p.pos, PLASMA_BLAST.radius, PLASMA_BLAST.damage, infected, survivors, fx, false, true);
      break;
    }
    default:
      break;
  }
}
