import { CHEST_HEIGHT, corpseCenter, damageInfected, damageSurvivor, fireHostileGun, hitReact, type CombatFx } from "./combat";
import { createInfected } from "./entities";
import { FLOOD_HEIGHT, torsoCenterY } from "./hitzones";
import { dropGun } from "./loadout";
import { angleTo, dist, norm, randRange, sub, v } from "./math";
import type { Infected, NavPoint, Pickup, Survivor, WeaponId } from "./types";
import { WEAPONS } from "./weapons";
import { bodyPoint, onGround, STEP, type World } from "./world";

const FLOOD_GUNS: WeaponId[] = ["smg", "rifle", "br", "shotgun"];
export const RISE_TIME = 0.85;
const POD_INCUBATION = 2.2;

export function armHostile(inf: Infected): Infected {
  const id = inf.kind === "raider" ? "arc" : FLOOD_GUNS[Math.floor(Math.random() * FLOOD_GUNS.length)]!;
  const w = WEAPONS[id];
  inf.gun = { id, mag: Math.ceil(w.magSize * 0.65), reserve: inf.kind === "raider" ? 24 : 8 };
  inf.attackCooldown = randRange(0.5, 1.1);
  return inf;
}

/** Record casualties once, drop their guns, then advance bodies and reanimations. */
export function updateBodies(
  infected: Infected[],
  survivors: Survivor[],
  pickups: Pickup[],
  world: World,
  dt: number,
): Infected[] {
  for (const s of survivors) {
    if (s.state !== "dead") continue;
    if (!s.corpseRecorded) {
      const body = createInfected("combat", s.pos, s.elev);
      body.facing = s.isPlayer ? -s.facing - Math.PI / 2 : s.facing;
      body.state = "dead";
      body.corpse = { hp: 30, life: 32, rise: s.infection >= 25 ? 8 : null, survivorColor: s.color };
      infected.push(body);
      s.corpseRecorded = true;
    }
  }

  const born: Infected[] = [];
  for (const inf of infected) {
    if (inf.state !== "dead") continue;
    if (inf.gun) {
      const { id, mag, reserve } = inf.gun;
      const floor = world.support(inf.pos.x, inf.pos.y, 4, inf.elev + STEP);
      dropGun(id, { mag, reserve }, inf.pos, floor, pickups);
      inf.gun = undefined;
    }

    const corpse = inf.corpse;
    if (!corpse) continue;
    world.settle(inf, dt, 14);
    corpse.life -= dt;
    if (corpse.life <= 0) {
      inf.corpse = undefined;
    } else if (corpse.rise !== null) {
      corpse.rise -= dt;
      if (corpse.rise <= 0 && onGround(inf)) born.push(raiseBody(inf));
    }
  }
  return born;
}

/** A pod crawls to a corpse, burrows into it, and starts reanimation. */
export function seekBody(pod: Infected, infected: Infected[], world: World, dt: number): boolean {
  let target: Infected | undefined;
  let best = 520;
  for (const inf of infected) {
    if (!inf.corpse || !onGround(inf) || (inf.corpse.rise ?? Infinity) <= POD_INCUBATION) continue;
    const d = Math.hypot(dist(pod.pos, inf.pos), (pod.elev - inf.elev) * 2);
    // Stick to the current corpse unless it is destroyed or gets up.
    if (d >= best && pod.targetId !== inf.id) continue;
    const center = corpseCenter(inf);
    if (pod.targetId !== inf.id && !world.los(bodyPoint(pod, 15), center) &&
        (Math.abs(pod.ground - inf.ground) <= STEP || d > 240)) continue;
    target = inf;
    best = d;
    if (pod.targetId === inf.id) break;
  }
  if (!target?.corpse) return false;

  const center = corpseCenter(target);
  const goal = { x: center.x, y: center.z, elev: target.ground };
  pod.alerted = true;
  pod.targetId = target.id;
  pod.state = "chase";
  if (dist(pod.pos, goal) < 17 && Math.abs(pod.elev - target.elev) < 22 &&
      world.los(bodyPoint(pod, 12), center)) {
    pod.vel = v();
    target.corpse.rise = POD_INCUBATION;
    pod.state = "dead";
    return true;
  }
  moveHostile(pod, goal, world, dt, pod.speed * 0.64);
  return true;
}

function raiseBody(body: Infected): Infected {
  body.corpse = undefined;
  const inf = createInfected("combat", body.pos, body.elev);
  inf.facing = body.facing;
  inf.armLost = body.armLost;
  inf.hp = Math.round(inf.maxHp * 0.7);
  inf.reanimated = true;
  inf.rising = RISE_TIME;
  inf.alerted = true;
  return inf;
}

export function scavengeGun(inf: Infected, pickups: Pickup[], world: World, dt: number): boolean {
  if (inf.gun && inf.gun.mag + inf.gun.reserve > 0) return false;
  let best = 195;
  let gun: Pickup | undefined;
  for (const p of pickups) {
    if (p.taken || p.dropped === undefined || !p.gun || !p.ammo) continue;
    if (p.gun === "melee" || WEAPONS[p.gun].sword || p.ammo.mag + p.ammo.reserve <= 0) continue;
    const d = dist(inf.pos, p.pos);
    if (d >= best || Math.abs(inf.elev - p.elev) > 28 ||
        !world.los(bodyPoint(inf, 28), { x: p.pos.x, y: p.elev + 7, z: p.pos.y })) continue;
    gun = p;
    best = d;
  }
  if (!gun?.gun || !gun.ammo) return false;
  if (best < 26 && Math.abs(inf.elev - gun.elev) < 20) {
    inf.gun = { id: gun.gun, ...gun.ammo };
    inf.attackCooldown = Math.max(inf.attackCooldown, 0.6);
    gun.taken = true;
    return false;
  }
  moveHostile(inf, { ...gun.pos, elev: gun.elev }, world, dt, inf.speed);
  return true;
}

export function moveHostile(inf: Infected, goal: NavPoint, world: World, dt: number, speed: number, climb = STEP): void {
  const next = world.navStep(inf, inf.nav, goal.x, goal.y, goal.elev, climb, dt);
  const dir = norm(sub(next, inf.pos));
  const step = Math.min(dist(inf.pos, next), speed * dt);
  inf.facing = angleTo(inf.pos, next);
  inf.vel = v(dir.x * speed, dir.y * speed);
  world.moveBody(inf, dir.x * step, dir.y * step, dt, FLOOD_HEIGHT[inf.kind], climb);
}

export function nearestOpponent(
  inf: Infected,
  infected: Infected[],
  world: World,
  range: number,
): Infected | undefined {
  let best: Infected | undefined;
  let score = range;
  for (const other of infected) {
    if ((other.kind === "raider") === (inf.kind === "raider") || other.state === "dead" || other.state === "exploded") continue;
    const d = Math.hypot(dist(inf.pos, other.pos), inf.elev - other.elev);
    if (d >= score || !world.los(bodyPoint(inf, FLOOD_HEIGHT[inf.kind] * 0.65), { x: other.pos.x, y: torsoCenterY(other), z: other.pos.y })) continue;
    score = d;
    best = other;
  }
  return best;
}

export function engageOpponent(
  inf: Infected,
  target: Infected | Survivor,
  infected: Infected[],
  survivors: Survivor[],
  world: World,
  dt: number,
  fx: CombatFx,
  climb = STEP,
): void {
  const other = "kind" in target ? target : null;
  const aim = bodyPoint(target, target.state === "incap" ? 16 : CHEST_HEIGHT);
  if (other) aim.y = torsoCenterY(other);
  const d = Math.hypot(dist(inf.pos, target.pos), aim.y - inf.elev - FLOOD_HEIGHT[inf.kind] * 0.6);
  inf.facing = angleTo(inf.pos, target.pos);
  inf.targetId = target.id;
  const origin = bodyPoint(inf, FLOOD_HEIGHT[inf.kind] * 0.6);
  const gun = inf.gun;
  if (gun && gun.mag + gun.reserve > 0 && d < Math.min(430, WEAPONS[gun.id].range * 0.8) && world.los(origin, aim)) {
    inf.state = "attack";
    inf.vel = v();
    world.settle(inf, dt, FLOOD_HEIGHT[inf.kind]);
    fireHostileGun(inf, aim, world, infected, survivors, fx);
    return;
  }
  if (d < inf.radius + target.radius + 20 && world.los(origin, aim)) {
    inf.state = "attack";
    inf.vel = v();
    world.settle(inf, dt, FLOOD_HEIGHT[inf.kind]);
    if (inf.attackCooldown <= 0) {
      const damage = inf.kind === "pure" ? 36 : inf.kind === "combat" && inf.armLost ? 6 : 15;
      if ("kind" in target) {
        infected.push(...damageInfected(target, damage, fx, survivors));
        hitReact(target, damage, inf.pos, survivors);
      } else {
        damageSurvivor(target, 6, fx, "raider-melee");
      }
      inf.attackCooldown = 0.65;
    }
    return;
  }
  inf.state = "chase";
  moveHostile(inf, { ...target.pos, elev: target.ground }, world, dt, inf.speed, climb);
}
