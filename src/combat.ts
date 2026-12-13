import { sfx } from "./audio";
import {
  dist,
  fromAngle,
  norm,
  randRange,
  sub,
  v,
  type Vec2,
} from "./math";
import {
  bodyPoint,
  onGround,
  SURVIVOR_HEIGHT,
  type P3,
  type World,
} from "./world";
import {
  bodyRadius,
  FLOOD_HEIGHT,
  LIMB_MULT,
  rayHitInfected,
  raySphereT,
  torsoCenterY,
  type ZoneHit,
} from "./hitzones";
import type {
  BulletTrace,
  Decal,
  FloatingText,
  Infected,
  InfectedKind,
  Survivor,
} from "./types";
import { SWORD_SWING_COST, WEAPONS } from "./weapons";
import { createInfected } from "./entities";

export type HitKind = "hit" | "head" | "kill";

/** Decal colour that marks a plasma grenade blast (Effects draws it blue). */
export const PLASMA_BLAST_COLOR = "#5ab0ff";

/** A world-space flesh event for Effects (headshot pop, severed limb). */
export interface Impact {
  pos: { x: number; y: number; z: number };
  kind: "head" | "sever";
  life: number;
}

export interface CombatFx {
  traces: BulletTrace[];
  decals: Decal[];
  floats: FloatingText[];
  /** Player hit-marker flash timer. */
  hitMarker: number;
  /** What the current hit marker shows: plain hit, headshot or kill. */
  hitKind: HitKind;
  impacts: Impact[];
}

export function createFx(): CombatFx {
  return { traces: [], decals: [], floats: [], hitMarker: 0, hitKind: "hit", impacts: [] };
}

export function updateFx(fx: CombatFx, dt: number): void {
  for (const t of fx.traces) t.life -= dt;
  for (const d of fx.decals) d.life -= dt;
  for (const i of fx.impacts) i.life -= dt;
  for (const f of fx.floats) {
    f.life -= dt;
    f.pos.y -= 18 * dt;
  }
  fx.hitMarker = Math.max(0, fx.hitMarker - dt);
  fx.traces = fx.traces.filter((t) => t.life > 0);
  fx.decals = fx.decals.filter((d) => d.life > 0);
  fx.impacts = fx.impacts.filter((i) => i.life > 0);
  fx.floats = fx.floats.filter((f) => f.life > 0);
}

const HIT_RANK: Record<HitKind, number> = { hit: 0, head: 1, kill: 2 };
const HIT_TIME: Record<HitKind, number> = { hit: 0.12, head: 0.2, kill: 0.3 };

/** Flash the player's hit marker; a stronger kind wins over a weaker one. */
export function markHit(fx: CombatFx, kind: HitKind): void {
  if (fx.hitMarker <= 0 || HIT_RANK[kind] >= HIT_RANK[fx.hitKind]) fx.hitKind = kind;
  fx.hitMarker = Math.max(fx.hitMarker, HIT_TIME[fx.hitKind]);
  sfx.hitMarker(kind);
}

export type FireAim =
  | { mode: "point"; aim: P3 }
  | {
      mode: "fps";
      origin: { x: number; y: number; z: number };
      yaw: number;
      pitch: number;
    };

/** Survivor chest height above their feet (friendly fire, Flood spines). */
export const CHEST_HEIGHT = 40;
/** Bots fire from about here above their feet. */
const BOT_GUN_HEIGHT = 44;
/** Melee and pins only reach forms this close in height. */
export const MELEE_HEIGHT = 50;

/** Segment end for a shot from `origin` along yaw/pitch (Three.js YXZ look). */
function shotEnd(origin: P3, yaw: number, pitch: number, range: number): P3 {
  const cosP = Math.cos(pitch);
  return {
    x: origin.x - Math.sin(yaw) * cosP * range,
    y: origin.y + Math.sin(pitch) * range,
    z: origin.z - Math.cos(yaw) * cosP * range,
  };
}

function firstInfectedHit(
  origin: P3,
  end: P3,
  infected: Infected[],
  maxT: number,
  accepts: (inf: Infected) => boolean,
): { inf: Infected; hit: ZoneHit } | null {
  let best: { inf: Infected; hit: ZoneHit } | null = null;
  for (const inf of infected) {
    if (!accepts(inf)) continue;
    const hit = inf.corpse ? rayHitCorpse(origin, end, inf) : rayHitInfected(origin, end, inf);
    if (hit && hit.t < (best ? best.hit.t : maxT)) best = { inf, hit };
  }
  return best;
}

function rayHitCorpse(from: P3, to: P3, inf: Infected): ZoneHit | null {
  const center = corpseCenter(inf);
  const t = raySphereT(from, to, center, 19, 0.5);
  if (t === null) return null;
  return {
    t, zone: "torso", sever: false,
    point: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t },
  };
}

/** Centre of the torso once the model has fallen forward onto the ground. */
export function corpseCenter(inf: Infected): P3 {
  const offset = FLOOD_HEIGHT[inf.kind] * 0.54;
  return {
    x: inf.pos.x + Math.cos(inf.facing) * offset,
    y: inf.elev + 8,
    z: inf.pos.y + Math.sin(inf.facing) * offset,
  };
}

/** First hostile or intact corpse under the crosshair within weapon range. */
export function aimTarget(
  origin: P3,
  yaw: number,
  pitch: number,
  range: number,
  world: World,
  infected: Infected[],
): { inf: Infected; hit: ZoneHit } | null {
  const end = shotEnd(origin, yaw, pitch, range);
  return firstInfectedHit(origin, end, infected, world.raycast(origin, end), isShootable);
}

/**
 * Advance a burst (BR). Returns true when the next round of the burst is due;
 * the caller then fires it with `tryFire(..., burstRound = true)`.
 */
export function tickBurst(s: Survivor, dt: number): boolean {
  if (s.burstLeft <= 0) return false;
  if (s.state !== "alive" || s.reloadTimer > 0 || s.mag <= 0) {
    s.burstLeft = 0;
    return false;
  }
  s.burstTimer -= dt;
  if (s.burstTimer > 0) return false;
  s.burstLeft -= 1;
  s.burstTimer += WEAPONS[s.weapon].burstGap ?? 0.07;
  return true;
}

/**
 * Hitscan fire. Map uses XZ horizontal (pos.y → world Z).
 * A burst gun's first round starts the burst; the rest come through
 * `tickBurst` with `burstRound` set (they skip the trigger cooldown).
 */
export function tryFire(
  shooter: Survivor,
  aim: FireAim,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
  friendlyFire = true,
  burstRound = false,
): void {
  if (shooter.state !== "alive") return;
  // A latched infection spore doesn't stop you shooting it off; bigger pins do
  if (shooter.smokedBy) return;
  if (shooter.pinnedBy && !pinnedBySpore(shooter, infected)) return;
  if (shooter.healTimer > 0) return;
  if (shooter.reloadTimer > 0) return;
  if (shooter.lunge) return;
  if (!burstRound && shooter.fireCooldown > 0) return;

  const weapon = WEAPONS[shooter.weapon];
  if (weapon.sword) return; // swung, not fired: see swordSwing
  if (shooter.mag <= 0) {
    shooter.burstLeft = 0;
    if (burstRound) return;
    if (shooter.isPlayer) sfx.emptyClick();
    startReload(shooter);
    return;
  }

  shooter.mag -= 1;
  shooter.shots += 1;
  if (!burstRound) {
    // Add (not set) so leftover frame time carries into the next shot and
    // automatic fire keeps its real rate instead of rounding up to whole frames.
    shooter.fireCooldown = Math.max(shooter.fireCooldown, -0.05) + weapon.fireRate;
    if ((weapon.burst ?? 1) > 1) {
      shooter.burstLeft = weapon.burst! - 1;
      shooter.burstTimer = weapon.burstGap ?? 0.07;
      shooter.burstTarget = aim.mode === "point" ? aim.aim : null;
    }
  }
  sfx.shoot(shooter.weapon, shooter.isPlayer);

  const bloomAdd = weapon.bloomPerShot ?? 0.01;
  const bloomMax = weapon.bloomMax ?? 0.12;
  shooter.bloom = Math.min(bloomMax, shooter.bloom + bloomAdd);
  // Moving / airborne add a little extra cone (Halo accuracy model, light)
  const moving =
    Math.hypot(shooter.vel.x, shooter.vel.y) > 40 || !onGround(shooter);
  const moveBloom = moving ? 0.018 : 0;
  // Aiming down sights and crouching tighten the cone
  const stance = (1 - 0.6 * shooter.ads) * (1 - 0.25 * shooter.crouch);
  // Scoped guns are wild from the hip (player only: bots never aim down sights)
  const hip = shooter.isPlayer ? (weapon.hipSpread ?? 0) * (1 - shooter.ads) : 0;
  // Dual-wielding trades accuracy for firepower
  const dual = shooter.left ? 1.35 : 1;
  const spread =
    (weapon.spread + hip + shooter.bloom + moveBloom * (1 - 0.7 * shooter.ads)) * stance * dual;

  // Camera kick: a temporary offset that settles back, so sustained fire
  // doesn't walk your aim up into the sky. Aiming steadies it a little.
  if (shooter.isPlayer && aim.mode === "fps" && weapon.recoil) {
    const steady = 1 - 0.3 * shooter.ads;
    shooter.recoil = Math.min(0.14, shooter.recoil + weapon.recoil.pitch * steady);
    shooter.recoilYaw = Math.max(
      -0.05,
      Math.min(0.05, shooter.recoilYaw + randRange(-1, 1) * weapon.recoil.yaw * steady),
    );
  }

  let origin: P3;
  let baseYaw: number;
  let basePitch: number;

  if (aim.mode === "fps") {
    origin = aim.origin;
    baseYaw = aim.yaw;
    basePitch = aim.pitch;
  } else {
    origin = bodyPoint(shooter, BOT_GUN_HEIGHT);
    const dx = aim.aim.x - origin.x;
    const dz = aim.aim.z - origin.z;
    baseYaw = Math.atan2(-dx, -dz);
    basePitch = Math.atan2(aim.aim.y - origin.y, Math.max(1, Math.hypot(dx, dz)));
  }

  // Damage per form this trigger pull, so a shotgun blast reacts as one hit
  const struck = new Map<Infected, { damage: number; head: boolean }>();
  let headshot = false;
  let corpseHit = false;
  let killed = false;
  for (let p = 0; p < weapon.pellets; p++) {
    const yaw = baseYaw + randRange(-spread, spread);
    const pitch = basePitch + randRange(-spread * 0.45, spread * 0.45);
    const end = shotEnd(origin, yaw, pitch, weapon.range);
    let bestT = world.raycast(origin, end);

    const infHit = firstInfectedHit(origin, end, infected, bestT, isShootable);
    if (infHit) bestT = infHit.hit.t;

    let hitSurv: Survivor | null = null;
    if (friendlyFire) {
      for (const s of survivors) {
        if (s.id === shooter.id || s.state === "dead") continue;
        const chest = bodyPoint(s, CHEST_HEIGHT);
        const t = raySphereT(origin, end, chest, s.radius * 1.1);
        if (t !== null && t < bestT) {
          bestT = t;
          hitSurv = s;
        }
      }
    }
    const hitPos = {
      x: origin.x + (end.x - origin.x) * bestT,
      y: origin.y + (end.y - origin.y) * bestT,
      z: origin.z + (end.z - origin.z) * bestT,
    };

    fx.traces.push({ from: origin, to: hitPos, life: weapon.id === "arc" ? 0.11 : 0.05, plasma: weapon.id === "arc" });

    if (hitSurv) {
      damageSurvivor(hitSurv, Math.ceil(weapon.damage * 0.3), fx, "ff");
    } else if (infHit) {
      const { inf, hit } = infHit;
      if (inf.corpse) {
        damageCorpse(inf, weapon.damage);
        corpseHit = true;
        continue;
      }
      const mult =
        hit.zone === "head"
          ? weapon.headshotMult
          : hit.zone === "torso"
            ? 1
            : LIMB_MULT;
      const dmg = weapon.damage * mult;
      if (hit.zone === "head" && inf.kind !== "infection") {
        headshot = true;
        fx.impacts.push({ pos: hit.point, kind: "head", life: 0.25 });
      }
      if (hit.sever) damageArm(inf, dmg, hit.point, fx);
      const tally = struck.get(inf) ?? { damage: 0, head: false };
      tally.damage += dmg;
      tally.head ||= hit.zone === "head";
      struck.set(inf, tally);
    } else if (bestT < 1) {
      fx.decals.push({
        pos: { x: hitPos.x, y: hitPos.z },
        elev: hitPos.y,
        life: 0.35,
        color: "#555",
        radius: 3,
      });
    }
  }
  for (const [inf, { damage, head }] of struck) {
    infected.push(...damageInfected(inf, damage, fx, survivors, !head));
    hitReact(inf, damage, shooter.pos, survivors, !!weapon.heavy);
    if (isDown(inf)) killed = true;
  }
  if ((struck.size > 0 || corpseHit) && shooter.isPlayer) {
    markHit(fx, killed ? "kill" : headshot ? "head" : "hit");
  }
}

/** A hostile fires an inaccurate round at either opposing faction. */
export function fireHostileGun(
  source: Infected,
  aim: P3,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  const gun = source.gun;
  if (!gun || source.attackCooldown > 0) return;
  const weapon = WEAPONS[gun.id];
  if (gun.mag <= 0) {
    const rounds = Math.min(weapon.magSize, gun.reserve);
    gun.mag = rounds;
    gun.reserve -= rounds;
    source.attackCooldown = weapon.reloadTime;
    return;
  }

  gun.mag--;
  const raider = source.kind === "raider";
  source.attackCooldown = Math.max(raider ? 0.52 : 0.32, weapon.fireRate) * randRange(1, 1.3);
  sfx.shoot(gun.id, false);
  const origin = bodyPoint(source, FLOOD_HEIGHT[source.kind] * 0.6);
  const dx = aim.x - origin.x;
  const dz = aim.z - origin.z;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(aim.y - origin.y, Math.hypot(dx, dz));
  const spread = weapon.spread + (raider ? 0.035 : 0.09);
  const pellets = Math.min(weapon.pellets, 5);
  const born: Infected[] = [];
  for (let pellet = 0; pellet < pellets; pellet++) {
    const end = shotEnd(origin, yaw + randRange(-spread, spread), pitch + randRange(-spread * 0.6, spread * 0.6), weapon.range);
    let t = world.raycast(origin, end);
    const enemy = firstInfectedHit(origin, end, infected, t,
      (inf) => !isDown(inf) && (inf.kind === "raider") !== raider);
    if (enemy) t = enemy.hit.t;
    let survivor: Survivor | null = null;
    for (const s of survivors) {
      if (s.state === "dead") continue;
      const hit = raySphereT(origin, end, bodyPoint(s, s.state === "incap" ? 16 : CHEST_HEIGHT), s.radius * 1.1);
      if (hit === null || hit >= t) continue;
      t = hit;
      survivor = s;
    }
    const plasma = gun.id === "arc";
    fx.traces.push({
      from: origin,
      to: { x: origin.x + (end.x - origin.x) * t, y: origin.y + (end.y - origin.y) * t, z: origin.z + (end.z - origin.z) * t },
      life: plasma ? 0.11 : 0.05,
      plasma,
    });
    if (survivor) {
      damageSurvivor(survivor, Math.min(14, weapon.damage * 0.42), fx, "hostile-gun");
    } else if (enemy) {
      const damage = weapon.damage * (raider ? 0.7 : 0.85);
      const head = enemy.hit.zone === "head";
      born.push(...damageInfected(enemy.inf, damage * (head ? weapon.headshotMult : 1), fx, survivors, !head));
      hitReact(enemy.inf, damage, source.pos, survivors);
    }
  }
  infected.push(...born);
}

function isShootable(inf: Infected): boolean {
  return !isDown(inf) || (inf.corpse?.hp ?? 0) > 0;
}

function damageCorpse(inf: Infected, amount: number): void {
  if (!inf.corpse) return;
  inf.corpse.hp -= amount;
  if (inf.corpse.hp <= 0) inf.corpse = undefined;
}

function isDown(inf: Infected): boolean {
  return inf.state === "dead" || inf.state === "exploded";
}

/** Single-shot damage that always staggers each form (heavy hit). */
const POISE: Record<InfectedKind, number> = {
  infection: 0,
  combat: 45,
  carrier: 70,
  stalker: 70,
  whip: 80,
  ranged: 90,
  pure: 420,
  raider: 40,
};

/**
 * Hit reaction. Any hit flinches (delays the next swing); a heavy hit —
 * big damage in one go, or a heavy weapon / melee — staggers, knocks the
 * form back and breaks off pounces, pins and whips. Pure forms ignore
 * everything short of a truly heavy hit.
 */
export function hitReact(
  inf: Infected,
  damage: number,
  from: Vec2,
  survivors: Survivor[],
  forceHeavy = false,
  knockPower = 1,
): void {
  if (inf.state === "dead" || inf.state === "exploded") return;
  const heavy = damage >= POISE[inf.kind] || (forceHeavy && inf.kind !== "pure");
  if (!heavy && inf.kind === "pure") return;
  inf.attackCooldown = Math.max(inf.attackCooldown, heavy ? 0.6 : 0.25);
  const dur = heavy ? (inf.kind === "pure" ? 0.35 : 0.55) : 0.14;
  if (dur > inf.stagger) {
    inf.stagger = dur;
    inf.staggerMax = dur;
  }
  if (!heavy) {
    if (inf.kind === "ranged" || inf.kind === "whip") {
      inf.specialTimer = Math.max(inf.specialTimer, 0.35);
    }
    return;
  }
  const away = norm(sub(inf.pos, from));
  const push =
    (inf.kind === "pure" ? 90 : inf.kind === "carrier" ? 170 : 280) * knockPower;
  inf.knock.x += away.x * push;
  inf.knock.y += away.y * push;
  if (inf.state === "pounce") {
    inf.state = "chase";
    inf.vel = v();
    inf.specialTimer = Math.max(inf.specialTimer, 1.2);
  } else if (inf.state === "pinning") {
    releasePin(inf, survivors);
    inf.specialTimer = Math.max(inf.specialTimer, 2);
  } else if (inf.state === "tongue") {
    releaseTongue(inf, survivors);
  } else if (inf.state === "attack") {
    inf.state = "chase";
  }
}

/** Damage to a combat form's blade arm; enough of it tears the arm off. */
function damageArm(inf: Infected, dmg: number, at: P3, fx: CombatFx): void {
  if (inf.armLost || inf.kind !== "combat") return;
  inf.armDamage += dmg;
  if (inf.armDamage < inf.maxHp * 0.4) return;
  inf.armLost = true;
  fx.impacts.push({ pos: { ...at }, kind: "sever", life: 0.25 });
  fx.decals.push({ pos: { x: at.x, y: at.z }, elev: inf.elev, life: 6, color: "#4a6a28", radius: 10 });
}

/** Height to aim at for centre mass (bots, aim assist). */
export function infectedAimY(inf: Infected): number {
  return torsoCenterY(inf);
}

/** Aim-assist window radius for the whole form. */
export function infectedAimRadius(inf: Infected): number {
  return bodyRadius(inf);
}

/** Is this survivor held by a small infection spore (which they can fight off)? */
export function pinnedBySpore(s: Survivor, infected: Infected[]): Infected | null {
  if (!s.pinnedBy) return null;
  const inf = infected.find((i) => i.id === s.pinnedBy);
  return inf && inf.kind === "infection" && inf.state !== "dead" ? inf : null;
}

/** Which way a survivor is facing on the map (player: camera; bots: facing angle). */
function facingDir(s: Survivor): Vec2 {
  return s.isPlayer
    ? { x: -Math.sin(s.facing), y: -Math.cos(s.facing) }
    : fromAngle(s.facing, 1);
}

/** Living forms within `reach` in front of `s` (dot ≥ `cone`), in sight. */
function formsInFront(
  s: Survivor,
  dir: Vec2,
  reach: number,
  cone: number,
  infected: Infected[],
  world: World,
): Infected[] {
  const out: Infected[] = [];
  for (const inf of infected) {
    if (isDown(inf)) continue;
    if (Math.abs(inf.elev - s.elev) > MELEE_HEIGHT) continue;
    const to = sub(inf.pos, s.pos);
    const d = Math.hypot(to.x, to.y);
    if (d > reach + inf.radius) continue;
    const nd = norm(to);
    if (d > s.radius + inf.radius && nd.x * dir.x + nd.y * dir.y < cone) continue;
    const h = Math.min(30, FLOOD_HEIGHT[inf.kind] * 0.6);
    if (!world.los(bodyPoint(s, 30), bodyPoint(inf, h))) continue;
    out.push(inf);
  }
  return out;
}

/** Best form to lunge at: close and near the centre of view. */
function lungeTarget(
  s: Survivor,
  dir: Vec2,
  range: number,
  infected: Infected[],
  world: World,
): Infected | null {
  let best: Infected | null = null;
  let bestScore = Infinity;
  for (const inf of formsInFront(s, dir, range, 0.6, infected, world)) {
    const to = sub(inf.pos, s.pos);
    const nd = norm(to);
    const score = Math.hypot(to.x, to.y) * (2 - (nd.x * dir.x + nd.y * dir.y));
    if (score < bestScore) {
      bestScore = score;
      best = inf;
    }
  }
  return best;
}

/** Halo melee lunge: reach up to this far to a form in front of you. */
const MELEE_LUNGE_RANGE = 130;
/** The L4D shove's reach; two or more forms inside it means "shove", not "lunge". */
const SHOVE_REACH = 62;
const SHOVE_DAMAGE = 20;

/**
 * Melee button. Context decides what it does:
 * - a latched infection spore: rip it off;
 * - energy sword with battery: sword swing;
 * - two or more forms in your face: L4D shove (pushes the whole crowd back);
 * - one form within lunge range: Halo lunge and a big hit;
 * - nothing near: a shove at the air.
 */
export function melee(
  survivor: Survivor,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  if (survivor.state !== "alive" || survivor.shoveCooldown > 0) return;
  if (survivor.smokedBy || survivor.lunge) return;
  if (survivor.pinnedBy) {
    // Melee rips a latched spore off and kills it; other pins need help
    const spore = pinnedBySpore(survivor, infected);
    if (!spore) return;
    survivor.shoveCooldown = 0.85;
    if (survivor.isPlayer) {
      sfx.shove();
      markHit(fx, "kill");
    }
    infected.push(...damageInfected(spore, Math.max(WEAPONS.melee.damage, spore.hp), fx, survivors));
    return;
  }
  const weapon = WEAPONS[survivor.weapon];
  if (weapon.sword && survivor.mag > 0) {
    swordSwing(survivor, world, infected, survivors, fx);
    return;
  }
  const dir = facingDir(survivor);
  const crowd = formsInFront(survivor, dir, SHOVE_REACH, 0.15, infected, world);
  if (crowd.length < 2) {
    const target = lungeTarget(survivor, dir, MELEE_LUNGE_RANGE, infected, world);
    if (target) {
      startLunge(survivor, target, WEAPONS.melee.damage, false);
      return;
    }
  }
  if (crowd.length === 0) finishCorpses(survivor, dir, infected, world, fx);
  shove(survivor, dir, crowd, world, infected, survivors, fx);
}

function finishCorpses(s: Survivor, dir: Vec2, infected: Infected[], world: World, fx: CombatFx): void {
  for (const inf of infected) {
    if (!inf.corpse) continue;
    const center = corpseCenter(inf);
    const delta = { x: center.x - s.pos.x, y: center.z - s.pos.y };
    const d = Math.hypot(delta.x, delta.y);
    if (d > SHOVE_REACH || Math.abs(center.y - s.elev) > MELEE_HEIGHT) continue;
    if (d > 20 && delta.x * dir.x + delta.y * dir.y < d * 0.2) continue;
    if (!world.los(bodyPoint(s, 30), center)) continue;
    damageCorpse(inf, Infinity);
    if (s.isPlayer) markHit(fx, "hit");
  }
}

/** L4D shove: light damage, but staggers and pushes back everything in the arc. */
function shove(
  survivor: Survivor,
  dir: Vec2,
  targets: Infected[],
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  survivor.shoveCooldown = 0.85;
  if (survivor.isPlayer) sfx.shove();
  world.moveBody(survivor, dir.x * 8, dir.y * 8, 0, SURVIVOR_HEIGHT);
  let killed = false;
  for (const inf of targets) {
    const nd = norm(sub(inf.pos, survivor.pos));
    infected.push(...damageInfected(inf, SHOVE_DAMAGE, fx, survivors));
    if (isDown(inf)) killed = true;
    // Shoves always stagger and knock back (pure forms just get nudged)
    hitReact(inf, SHOVE_DAMAGE, survivor.pos, survivors, true, 1.5);
    world.moveBody(inf, nd.x * 24, nd.y * 24, 0, FLOOD_HEIGHT[inf.kind]);
    inf.attackCooldown = Math.max(inf.attackCooldown, 0.8);
  }
  if (targets.length > 0 && survivor.isPlayer) markHit(fx, killed ? "kill" : "hit");
}

/** Begin a lunge at `target`; the hit lands in `updateLunge`. */
function startLunge(s: Survivor, target: Infected, damage: number, sword: boolean): void {
  s.lunge = { targetId: target.id, time: sword ? 0.32 : 0.22, damage, sword };
  s.shoveCooldown = 0.85;
  s.burstLeft = 0;
  if (!s.isPlayer) s.facing = Math.atan2(target.pos.y - s.pos.y, target.pos.x - s.pos.x);
}

/**
 * Energy sword swing: lunges at a form within the sword's range, otherwise
 * slashes whatever is right in front. Each swing drains the battery.
 */
export function swordSwing(
  s: Survivor,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  const weapon = WEAPONS[s.weapon];
  if (!weapon.sword || s.state !== "alive" || s.lunge) return;
  if (s.fireCooldown > 0 || s.smokedBy || s.pinnedBy) return;
  if (s.mag <= 0) {
    if (s.isPlayer) sfx.emptyClick();
    s.fireCooldown = 0.3;
    return;
  }
  s.mag = Math.max(0, s.mag - SWORD_SWING_COST);
  s.fireCooldown = weapon.fireRate;
  s.shots += 1;
  sfx.swordSwing(s.isPlayer);
  const dir = facingDir(s);
  const target = lungeTarget(s, dir, weapon.range, infected, world);
  if (target) {
    startLunge(s, target, weapon.damage, true);
    return;
  }
  s.shoveCooldown = 0.85;
  let hit = false;
  let killed = false;
  for (const inf of formsInFront(s, dir, SHOVE_REACH, 0.2, infected, world)) {
    strike(s, inf, weapon.damage, true, world, infected, survivors, fx);
    hit = true;
    if (isDown(inf)) killed = true;
  }
  if (!hit) finishCorpses(s, dir, infected, world, fx);
  if (hit && s.isPlayer) markHit(fx, killed ? "kill" : "hit");
}

/** One melee / sword blow landing on a form. */
function strike(
  s: Survivor,
  inf: Infected,
  damage: number,
  sword: boolean,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  const nd = norm(sub(inf.pos, s.pos));
  infected.push(...damageInfected(inf, damage, fx, survivors));
  hitReact(inf, damage, s.pos, survivors, true, sword ? 1.8 : 1.3);
  world.moveBody(inf, nd.x * 24, nd.y * 24, 0, FLOOD_HEIGHT[inf.kind]);
  inf.attackCooldown = Math.max(inf.attackCooldown, 0.7);
  if (s.isPlayer) {
    if (sword) sfx.swordHit();
    else sfx.shove();
  }
  if (inf.state === "tongue" && inf.targetId === s.id) releaseTongue(inf, survivors);
}

/**
 * Carry a lunge forward: close the distance fast, then land the blow.
 * Runs for every survivor each frame; movement input is ignored meanwhile.
 */
export function updateLunge(
  s: Survivor,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
  dt: number,
): void {
  const l = s.lunge;
  if (!l) return;
  if (s.state !== "alive" || s.pinnedBy || s.smokedBy) {
    s.lunge = null;
    return;
  }
  const inf = infected.find((i) => i.id === l.targetId && !isDown(i));
  if (!inf) {
    s.lunge = null;
    return;
  }
  const reach = s.radius + inf.radius + 8;
  let d = dist(s.pos, inf.pos);
  if (d > reach) {
    const nd = norm(sub(inf.pos, s.pos));
    const step = Math.min(d - reach, (l.sword ? 1100 : 750) * dt);
    world.moveBody(s, nd.x * step, nd.y * step, 0, SURVIVOR_HEIGHT);
    s.vel.x = (nd.x * step) / Math.max(dt, 1e-4);
    s.vel.y = (nd.y * step) / Math.max(dt, 1e-4);
    d = dist(s.pos, inf.pos);
  }
  l.time -= dt;
  if (d > reach + 2 && l.time > 0) return;
  s.lunge = null;
  s.vel.x = 0;
  s.vel.y = 0;
  // Blocked, out-run or out of reach above / below: whiff
  if (d > reach + 18 || Math.abs(inf.elev - s.elev) > MELEE_HEIGHT) return;
  strike(s, inf, l.damage, l.sword, world, infected, survivors, fx);
  if (s.isPlayer) markHit(fx, isDown(inf) ? "kill" : "hit");
}

export function startReload(s: Survivor): void {
  const w = WEAPONS[s.weapon];
  if (s.reloadTimer > 0) return;
  if (s.mag >= w.magSize) return;
  if (s.reserve <= 0 && !w.infiniteReserve) return;
  s.reloadTimer = w.reloadTime;
  if (s.isPlayer) sfx.reloadStart();
}

export function finishReload(s: Survivor): void {
  const w = WEAPONS[s.weapon];
  const need = w.magSize - s.mag;
  const take = w.infiniteReserve ? need : Math.min(need, s.reserve);
  s.mag += take;
  if (!w.infiniteReserve) s.reserve -= take;
  s.reloadTimer = 0;
  if (s.isPlayer) sfx.reloadDone();
}

export function damageInfected(
  inf: Infected,
  amount: number,
  fx: CombatFx,
  survivors: Survivor[],
  bodyShot = false,
): Infected[] {
  if (inf.state === "dead" || inf.state === "exploded") return [];
  // Infection forms are one-hit pods, whatever hits them
  if (inf.kind === "infection") amount = Math.max(amount, inf.hp);
  inf.hp -= amount;
  inf.alerted = true;
  sfx.hit();
  // No per-hit damage numbers: the hit marker and headshot pop say enough
  fx.decals.push({
    pos: { ...inf.pos },
    elev: inf.elev,
    life: 0.35,
    color: "#3a5a20",
    radius: 6,
  });

  if (inf.hp <= 0) {
    if (inf.kind === "carrier") {
      return explodeBoomer(inf, survivors, fx);
    }
    if (inf.state === "pinning") releasePin(inf, survivors);
    if (inf.state === "tongue") releaseTongue(inf, survivors);
    inf.state = "dead";
    const canRise = inf.kind === "combat" && bodyShot && !inf.reanimated;
    if (canRise || inf.kind === "raider") {
      inf.corpse = { hp: 30, life: 26, rise: canRise ? randRange(6, 10) : null };
    }
  }
  return [];
}

/** Carrier burst: spore-mark survivors + spawn infection forms. */
export function explodeBoomer(
  inf: Infected,
  survivors: Survivor[],
  fx: CombatFx,
): Infected[] {
  inf.state = "exploded";
  sfx.explode();
  inf.hp = 0;
  fx.decals.push({
    pos: { ...inf.pos },
    elev: inf.elev,
    life: 1.2,
    color: "#6a8a3a",
    radius: 80,
  });
  fx.floats.push({
    pos: v(inf.pos.x, inf.pos.y - 24),
    text: "POD BURST",
    life: 1.1,
    color: "#a0d060",
  });
  for (const s of survivors) {
    if (s.state === "dead") continue;
    if (dist(s.pos, inf.pos) < 100 && Math.abs(s.elev - inf.elev) < 70) {
      s.bileTimer = Math.max(s.bileTimer, 14);
      addInfection(s, 28, fx);
      damageSurvivor(s, 6, fx, "spores");
    }
  }
  const pods: Infected[] = [];
  const n = 4 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const pod = createInfected(
      "infection",
      { x: inf.pos.x + Math.cos(a) * 28, y: inf.pos.y + Math.sin(a) * 28 },
      inf.elev,
    );
    pod.alerted = true;
    pods.push(pod);
  }
  return pods;
}

export function addInfection(s: Survivor, amount: number, fx: CombatFx): void {
  if (s.state === "dead") return;
  // A bigger health bar resists infection in proportion, or the extra health
  // would never be reached before turning
  amount *= 100 / s.maxHp;
  s.infection = Math.min(100, s.infection + amount);
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 26),
    text: `INFECT +${Math.round(amount)}`,
    life: 0.55,
    color: "#8bc34a",
  });
}

/** If a live host reaches full infection, birth a combat form. */
export function tryFloodConvert(
  s: Survivor,
  fx: CombatFx,
): Infected | null {
  if (s.state === "dead" || s.infection < 100) return null;
  killSurvivor(s, fx);
  s.corpseRecorded = true;
  s.infection = 0;
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 32),
    text: "COMBAT FORM",
    life: 1.6,
    color: "#c5e1a5",
  });
  fx.decals.push({
    pos: { ...s.pos },
    elev: s.elev,
    life: 1.4,
    color: "#4a6a28",
    radius: 36,
  });
  const born = createInfected("combat", s.pos, s.elev);
  born.rising = 0.8;
  born.alerted = true;
  born.hp = Math.floor(born.maxHp * 1.15);
  return born;
}

export function damageSurvivor(
  s: Survivor,
  amount: number,
  fx: CombatFx,
  _reason: string,
): void {
  if (s.state === "dead") return;

  if (s.state === "incap") {
    s.incapHp -= amount;
    fx.floats.push({
      pos: v(s.pos.x, s.pos.y - 20),
      text: `${Math.round(amount)}`,
      life: 0.45,
      color: "#ff6b5a",
    });
    if (s.incapHp <= 0) {
      killSurvivor(s, fx);
    }
    return;
  }

  s.shieldDelay = 4.2;
  let left = amount;

  // Overshield (pills) → energy shields → health (Halo order)
  if (s.tempHp > 0 && left > 0) {
    const absorb = Math.min(s.tempHp, left);
    s.tempHp -= absorb;
    left -= absorb;
  }
  if (s.shield > 0 && left > 0) {
    const before = s.shield;
    const absorb = Math.min(s.shield, left);
    s.shield -= absorb;
    left -= absorb;
    if (before > 0 && s.shield <= 0 && s.isPlayer) sfx.shieldBreak();
  }
  if (left > 0) {
    s.hp -= left;
    if (s.isPlayer) sfx.hurt();
  } else if (s.isPlayer) {
    sfx.shieldHit();
  }

  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 20),
    text: `${Math.round(amount)}`,
    life: 0.4,
    color: s.shield > 0 ? "#7ec8ff" : "#ff6b5a",
  });

  if (s.hp <= 0) {
    incapSurvivor(s, fx);
  }
}

export function incapSurvivor(s: Survivor, fx: CombatFx): void {
  s.hp = 0;
  s.shield = 0;
  s.shieldDelay = 0;
  s.tempHp = 0;
  s.bloom = 0;
  s.state = "incap";
  s.incapHp = s.maxIncapHp;
  s.bleedTimer = 45;
  s.reviveProgress = 0;
  s.healTimer = 0;
  s.reloadTimer = 0;
  s.burstLeft = 0;
  s.lunge = null;
  if (s.isPlayer) sfx.incap();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 28),
    text: "INCAP",
    life: 1.2,
    color: "#ff4444",
  });
}

export function killSurvivor(s: Survivor, fx: CombatFx): void {
  s.state = "dead";
  s.hp = 0;
  s.incapHp = 0;
  s.pinnedBy = null;
  s.smokedBy = null;
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 28),
    text: s.infection >= 25 ? "INFECTED" : "DEAD",
    life: 1.5,
    color: s.infection >= 25 ? "#8bc34a" : "#aa2222",
  });
}

export function beginRevive(reviver: Survivor, target: Survivor): void {
  if (reviver.state !== "alive") return;
  if (target.state !== "incap") return;
  if (reviver.pinnedBy || reviver.smokedBy) return;
  if (dist(reviver.pos, target.pos) > 48 || Math.abs(reviver.elev - target.elev) > 40) return;
  target.beingRevivedBy = reviver.id;
}

export function updateRevive(
  reviver: Survivor,
  target: Survivor,
  dt: number,
  fx: CombatFx,
  world: World,
): void {
  if (target.beingRevivedBy !== reviver.id) return;
  if (reviver.state !== "alive" || target.state !== "incap") {
    target.beingRevivedBy = null;
    target.reviveProgress = 0;
    return;
  }
  if (dist(reviver.pos, target.pos) > 52 || Math.abs(reviver.elev - target.elev) > 40 ||
      !world.los(bodyPoint(reviver, 34), bodyPoint(target, 18))) {
    target.beingRevivedBy = null;
    target.reviveProgress = 0;
    return;
  }
  target.reviveProgress += dt / 5; // 5 seconds
  if (target.reviveProgress >= 1) {
    target.state = "alive";
    target.hp = Math.round(target.maxHp * 0.3);
    target.shield = Math.floor(target.maxShield * 0.35);
    target.shieldDelay = 0;
    target.tempHp = 0;
    target.bloom = 0;
    target.incapHp = target.maxIncapHp;
    target.bleedTimer = 0;
    target.reviveProgress = 0;
    target.beingRevivedBy = null;
    fx.floats.push({
      pos: v(target.pos.x, target.pos.y - 24),
      text: "REVIVED",
      life: 1,
      color: "#7dcea0",
    });
  }
}

export function useMedkit(s: Survivor, fx: CombatFx): boolean {
  if (s.state !== "alive" || s.medkits <= 0) return false;
  if (s.healTimer > 0) return false;
  if (s.hp >= s.maxHp && s.tempHp <= 0) return false;
  s.medkits -= 1;
  s.healTimer = 4;
  s.healTarget = "self";
  s.reloadTimer = 0;
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "HEALING…",
    life: 0.8,
    color: "#7dcea0",
  });
  return true;
}

export function finishHeal(s: Survivor, fx: CombatFx): void {
  s.hp = s.maxHp;
  s.tempHp = 0;
  s.healTimer = 0;
  s.healTarget = null;
  if (s.isPlayer) sfx.heal();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "HEALED",
    life: 0.9,
    color: "#7dcea0",
  });
}

export function usePills(s: Survivor, fx: CombatFx): boolean {
  if (s.state !== "alive" || s.pills <= 0) return false;
  s.pills -= 1;
  // Halo overshield — stacks on top of energy shields
  s.tempHp = Math.min(50, s.tempHp + 50);
  if (s.isPlayer) sfx.heal();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "+OVERSHIELD",
    life: 0.8,
    color: "#8fd0ff",
  });
  return true;
}

export function releasePin(inf: Infected, survivors: Survivor[]): void {
  if (inf.targetId) {
    const s = survivors.find((x) => x.id === inf.targetId);
    if (s && s.pinnedBy === inf.id) s.pinnedBy = null;
  }
  inf.targetId = null;
  inf.state = "chase";
}

export function releaseTongue(inf: Infected, survivors: Survivor[]): void {
  if (inf.targetId) {
    const s = survivors.find((x) => x.id === inf.targetId);
    if (s && s.smokedBy === inf.id) {
      s.smokedBy = null;
    }
  }
  inf.targetId = null;
  inf.tongueOrigin = null;
  inf.tongueLength = 0;
  inf.state = "chase";
  inf.specialTimer = 3;
}

/** Share of blast damage that reaches a target behind solid cover. */
const COVER_MULT = 0.3;

/**
 * Blast at `pos`, `elev` (the surface it went off on, or the grenade's
 * height). Damage falls off with 3D distance; anything with a solid between
 * it and the blast takes only a fraction.
 */
export function applyExplosion(
  pos: Vec2,
  elev: number,
  radius: number,
  damage: number,
  world: World,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
  fire = false,
  plasma = false,
): void {
  sfx.explode();
  fx.decals.push({
    pos: { ...pos },
    elev: world.support(pos.x, pos.y, 4, elev + 4),
    life: fire ? 3 : 0.8,
    // Effects keys the blast colour off this (orange fire, blue plasma)
    color: fire ? "#d4782a" : plasma ? PLASMA_BLAST_COLOR : "#d4d4d4",
    radius,
  });
  const center: P3 = { x: pos.x, y: elev, z: pos.y };
  /** 0–1 share of the blast reaching a body's middle at `h` above its feet. */
  const reach = (b: Survivor | Infected, h: number, r: number, falloff: boolean): number => {
    const mid = bodyPoint(b, h);
    const d = Math.hypot(mid.x - center.x, mid.y - center.y, mid.z - center.z);
    if (d >= r) return 0;
    const share = falloff ? 1 - d / r : 1;
    return world.los(center, mid) ? share : share * COVER_MULT;
  };
  const born: Infected[] = [];
  for (const inf of infected) {
    if (inf.corpse) {
      const mid = corpseCenter(inf);
      const distance = Math.hypot(mid.x - center.x, mid.y - center.y, mid.z - center.z);
      if (distance < radius && world.los(center, mid)) damageCorpse(inf, Infinity);
      continue;
    }
    if (isDown(inf)) continue;
    const share = reach(inf, FLOOD_HEIGHT[inf.kind] * 0.5, radius + inf.radius, true);
    if (share > 0) {
      born.push(...damageInfected(inf, damage * share, fx, survivors));
      if (inf.corpse && world.los(center, corpseCenter(inf))) damageCorpse(inf, Infinity);
      hitReact(inf, damage * share, pos, survivors, !fire && share > 0.25, 1.5);
    }
  }
  infected.push(...born);
  for (const s of survivors) {
    if (s.state === "dead") continue;
    // Survivors only take the inner part of the blast, at a flat quarter
    const share = reach(s, 30, radius * 0.7, false);
    if (share > 0) damageSurvivor(s, damage * 0.25 * share, fx, "explosion");
  }
}
