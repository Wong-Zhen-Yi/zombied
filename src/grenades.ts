import { sfx } from "./audio";
import { applyExplosion, damageInfected, hitReact, type CombatFx } from "./combat";
import { uid } from "./entities";
import { FLOOD_HEIGHT } from "./hitzones";
import { dist, norm, scale, v, type Vec2 } from "./math";
import type { GrenadeKind, Infected, Projectile, Survivor } from "./types";
import { GRENADE_ORDER } from "./weapons";
import { GRAVITY, type World } from "./world";

/**
 * Thrown explosives. All of them fly in a 3D arc, off walls, floors,
 * ceilings and ramps, and onto (or off) raised floors.
 * - Frag: bounces, 2 s fuse.
 * - Plasma: sticks to the first Flood form it touches (or wherever it lands),
 *   then a short fuse; a stuck form takes the full blast.
 * - Pipe bomb: bounces like a frag and lures combat forms until it goes off.
 * - Molotov: bursts into fire on the first thing it hits.
 */

const FRAG_FUSE = 2;
const PIPE_FUSE = 3.2;
/** A molotov that somehow never hits anything still bursts. */
const MOLOTOV_MAX_LIFE = 4;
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
  const start = { ...s.pos };
  sfx.throwGrenade(s.isPlayer);
  const v0 = speed ?? (kind === "frag" ? 470 : kind === "molotov" ? 420 : 440);
  const elev = Math.max(-0.6, Math.min(1.2, pitch + THROW_LOFT));
  projectiles.push({
    id: uid("proj"),
    kind,
    pos: start,
    vel: scale(d, Math.cos(elev) * v0),
    y: s.elev + (s.isPlayer ? 48 - s.crouch * 20 : 44),
    vy: Math.sin(elev) * v0,
    life:
      kind === "frag"
        ? FRAG_FUSE
        : kind === "plasma"
          ? PLASMA_MAX_LIFE
          : kind === "pipe"
            ? PIPE_FUSE
            : MOLOTOV_MAX_LIFE,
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
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): Projectile[] {
  for (const p of projectiles) {
    const steps = Math.max(1, Math.ceil(Math.hypot(p.vel.x, p.vy, p.vel.y) * dt / p.radius));
    for (let i = 0; i < steps; i++) {
      flyArc(p, dt / steps, world, infected, survivors);
      if (p.stuck || p.life <= 0) break;
    }
    p.life -= dt;
    if (p.kind === "pipe") lure(p, infected, dt, world);
    if (p.life <= 0) detonate(p, world, infected, survivors, fx);
  }
  return projectiles.filter((p) => p.life > 0);
}

/** Pipe bomb beeps: common forms nearby are drawn to it. */
function lure(p: Projectile, infected: Infected[], dt: number, world: World): void {
  for (const inf of infected) {
    if (inf.kind !== "combat" || inf.state === "dead") continue;
    if (Math.hypot(dist(inf.pos, p.pos), p.y - inf.elev) < 280 &&
        world.los({ x: inf.pos.x, y: inf.elev + 24, z: inf.pos.y }, { x: p.pos.x, y: p.y, z: p.pos.y })) {
      inf.alerted = true;
      inf.wanderTarget = { ...p.pos };
      const pull = Math.atan2(p.pos.y - inf.pos.y, p.pos.x - inf.pos.x);
      world.moveBody(inf, Math.cos(pull) * 70 * dt, Math.sin(pull) * 70 * dt, 0, FLOOD_HEIGHT[inf.kind]);
    }
  }
}

/** Ballistic arc with bounces, or riding a form it stuck to. */
function flyArc(
  p: Projectile,
  dt: number,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
): void {
  if (p.stuckTo) {
    const host = infected.find((i) => i.id === p.stuckTo);
    if (host && host.state !== "dead" && host.state !== "exploded") {
      p.pos.x = host.pos.x;
      p.pos.y = host.pos.y;
      p.y = host.elev + FLOOD_HEIGHT[host.kind] * 0.6;
      return;
    }
    // Host died first: the grenade drops where it was
    p.stuckTo = null;
    p.y = world.support(p.pos.x, p.pos.y, p.radius, p.y) + 3;
    return;
  }
  if (p.stuck) return;

  p.vy -= GRAVITY * dt;
  const fromY = p.y;
  let nextY = p.y + p.vy * dt;

  // Walls (anything standing above the grenade's underside)
  const r = world.resolve(p.pos.x + p.vel.x * dt, p.pos.y + p.vel.y * dt, p.radius, p.y - 3, 6, 0);
  const pushX = r.x - (p.pos.x + p.vel.x * dt);
  const pushY = r.y - (p.pos.y + p.vel.y * dt);
  p.pos.x = r.x;
  p.pos.y = r.y;
  if (r.pushed) {
    if (p.kind === "molotov") {
      p.life = 0;
      return;
    }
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

  // Ceilings: the underside of a deck or floor above
  if (p.vy > 0) {
    const up = { x: p.pos.x, y: fromY + 3, z: p.pos.y };
    const t = world.raycast(up, { x: p.pos.x, y: nextY + 3, z: p.pos.y });
    if (t < 1) {
      if (p.kind === "molotov") {
        p.life = 0;
        return;
      }
      if (p.kind === "plasma") {
        stick(p, null, survivors);
        return;
      }
      nextY = fromY;
      p.vy = -p.vy * 0.3;
    }
  }
  p.y = nextY;

  if (p.kind === "plasma") {
    for (const inf of infected) {
      if (inf.state === "dead" || inf.state === "exploded") continue;
      if (dist(inf.pos, p.pos) > inf.radius + 7) continue;
      if (p.y > inf.elev + FLOOD_HEIGHT[inf.kind] + 6 || p.y < inf.elev - 4) continue;
      stick(p, inf, survivors);
      return;
    }
  }

  // Floors: the ground, a deck, a ramp
  const floor = world.support(p.pos.x, p.pos.y, p.radius, Math.max(fromY, p.y) + 2);
  if (p.y <= floor + 3) {
    p.y = floor + 3;
    if (p.kind === "plasma") {
      stick(p, null, survivors);
      return;
    }
    if (p.kind === "molotov") {
      p.life = 0;
      return;
    }
    if (p.vy < -70) {
      p.vy = -p.vy * 0.38;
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
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  const at = p.y;
  switch (p.kind) {
    case "pipe":
      applyExplosion(p.pos, at, 110, 180, world, infected, survivors, fx);
      break;
    case "molotov":
      applyExplosion(p.pos, at, 90, 60, world, infected, survivors, fx, true);
      break;
    case "frag":
      applyExplosion(p.pos, at, FRAG_BLAST.radius, FRAG_BLAST.damage, world, infected, survivors, fx);
      break;
    case "plasma": {
      const host = p.stuckTo ? infected.find((i) => i.id === p.stuckTo) : null;
      if (host && host.state !== "dead" && host.state !== "exploded") {
        infected.push(...damageInfected(host, PLASMA_STUCK_DAMAGE, fx, survivors));
        hitReact(host, PLASMA_STUCK_DAMAGE, p.pos, survivors, true, 1.5);
      }
      applyExplosion(
        p.pos,
        at,
        PLASMA_BLAST.radius,
        PLASMA_BLAST.damage,
        world,
        infected,
        survivors,
        fx,
        false,
        true,
      );
      break;
    }
    default:
      break;
  }
}
