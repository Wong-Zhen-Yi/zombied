import { finishReload, startReload } from "./combat";
import { uid } from "./entities";
import { v } from "./math";
import type { GunAmmo, Pickup, Survivor, WeaponId } from "./types";
import { CARRY_MAX, WEAPONS } from "./weapons";

/**
 * Halo weapon carry, shared by the player and bots:
 * two guns (`carry`), the one in hand is `weapon` / `mag` / `reserve` and the
 * holstered one keeps its rounds in `stash`. Picking up a gun with both slots
 * full swaps out the one in hand, which is dropped as a world pickup with its
 * ammo. One-handed guns can be dual-wielded: the left-hand gun is `left`.
 */

/** Most dropped guns left lying around; the oldest are cleared away. */
const MAX_DROPPED = 16;
let dropSeq = 0;

/** The holstered gun, if you carry two. */
export function otherGun(s: Survivor): WeaponId | null {
  return s.carry.find((id) => id !== s.weapon) ?? null;
}

/** Does this survivor already have this gun (either hand or holstered)? */
export function carries(s: Survivor, id: WeaponId): boolean {
  return s.carry.includes(id) || s.left?.id === id;
}

/** Can `s` dual-wield the gun `id` with what's in their hand right now? */
export function canDualWield(s: Survivor, id: WeaponId): boolean {
  return !s.left && !!WEAPONS[s.weapon].oneHanded && !!WEAPONS[id].oneHanded;
}

/** Put a gun on the ground as a pickup that keeps its rounds. */
export function dropGun(
  id: WeaponId,
  ammo: GunAmmo,
  at: { x: number; y: number },
  elev: number,
  pickups: Pickup[],
): void {
  if (WEAPONS[id].sword && ammo.mag <= 0) return; // a spent sword just fizzles out
  pickups.push({
    id: uid("gun"),
    kind: "weapon",
    pos: v(at.x, at.y),
    elev,
    taken: false,
    gun: id,
    ammo: { mag: ammo.mag, reserve: ammo.reserve },
    dropped: ++dropSeq,
  });
  // Clear taken drops, and the oldest once there are too many
  for (let i = pickups.length - 1; i >= 0; i--) {
    if (pickups[i]!.dropped !== undefined && pickups[i]!.taken) pickups.splice(i, 1);
  }
  const drops = pickups.filter((p) => p.dropped !== undefined);
  if (drops.length > MAX_DROPPED) {
    drops.sort((a, b) => a.dropped! - b.dropped!);
    for (const old of drops.slice(0, drops.length - MAX_DROPPED)) {
      pickups.splice(pickups.indexOf(old), 1);
    }
  }
}

/** Drop a dual-wielder's left-hand gun (Halo 2: to throw, melee or swap). */
export function dropLeft(s: Survivor, pickups: Pickup[]): void {
  if (!s.left) return;
  dropGun(s.left.id, s.left, { x: s.pos.x + 10, y: s.pos.y + 6 }, s.ground, pickups);
  s.left = null;
}

/** Holster the gun in hand (keeping its ammo) and draw a carried one. */
export function swapTo(s: Survivor, id: WeaponId, pickups: Pickup[]): void {
  if (s.weapon === id || !s.carry.includes(id)) return;
  const next = s.stash[id];
  if (!next) return;
  dropLeft(s, pickups);
  s.stash[s.weapon] = { mag: s.mag, reserve: s.reserve };
  delete s.stash[id];
  equip(s, id, next);
}

/** Put `id` in hand with these rounds; cancels anything the old gun was doing. */
function equip(s: Survivor, id: WeaponId, ammo: GunAmmo): void {
  s.weapon = id;
  s.mag = ammo.mag;
  s.reserve = ammo.reserve;
  s.reloadTimer = 0; // cancelled reload loses nothing: rounds stay in reserve
  s.fireCooldown = Math.max(s.fireCooldown, 0.3); // draw time
  s.bloom = 0;
  s.burstLeft = 0;
  s.zoomLevel = 0;
}

/**
 * Pick up a world gun. With a free slot it goes into your hands; with two
 * guns the one in hand is dropped in its place (Halo swap).
 */
export function takeGun(s: Survivor, p: Pickup, pickups: Pickup[]): void {
  if (p.taken || !p.gun || carries(s, p.gun)) return;
  const ammo = p.ammo ?? { mag: WEAPONS[p.gun].magSize, reserve: 0 };
  p.taken = true;
  dropLeft(s, pickups);
  if (s.carry.length < CARRY_MAX) {
    s.stash[s.weapon] = { mag: s.mag, reserve: s.reserve };
    s.carry.push(p.gun);
  } else {
    dropGun(s.weapon, { mag: s.mag, reserve: s.reserve }, p.pos, p.elev, pickups);
    s.carry[s.carry.indexOf(s.weapon)] = p.gun;
  }
  equip(s, p.gun, ammo);
}

/** Take a one-handed gun into the left hand (Halo 2 dual-wield). */
export function dualWield(s: Survivor, p: Pickup): void {
  if (p.taken || !p.gun || !canDualWield(s, p.gun)) return;
  const ammo = p.ammo ?? { mag: WEAPONS[p.gun].magSize, reserve: 0 };
  p.taken = true;
  s.left = { id: p.gun, mag: ammo.mag, reserve: ammo.reserve, fireCooldown: 0.3, reloadTimer: 0 };
  s.ads = 0;
  s.zoomLevel = 0;
}

/**
 * Walk over a gun you already carry and take the rounds you have room for
 * (Halo ammo pickup). Returns true if any were taken.
 */
export function takeAmmoFrom(s: Survivor, p: Pickup): boolean {
  if (p.taken || !p.gun || !p.ammo) return false;
  const def = WEAPONS[p.gun];
  if (def.infiniteReserve || def.sword) return false;
  const slots: GunAmmo[] = [];
  if (s.weapon === p.gun) slots.push(s);
  if (s.left?.id === p.gun) slots.push(s.left);
  const held = s.stash[p.gun];
  if (held) slots.push(held);
  let took = false;
  for (const slot of slots) {
    const room = def.reserveMax - slot.reserve;
    if (room <= 0) continue;
    const fromReserve = Math.min(room, p.ammo.reserve);
    p.ammo.reserve -= fromReserve;
    const fromMag = Math.min(room - fromReserve, p.ammo.mag);
    p.ammo.mag -= fromMag;
    slot.reserve += fromReserve + fromMag;
    if (fromReserve + fromMag > 0) took = true;
  }
  if (p.ammo.mag <= 0 && p.ammo.reserve <= 0) p.taken = true;
  return took;
}

/** Refill every carried gun's reserve (ammo piles). */
export function refillAmmo(s: Survivor): void {
  s.reserve = WEAPONS[s.weapon].reserveMax;
  for (const [id, a] of Object.entries(s.stash)) {
    if (a) a.reserve = WEAPONS[id as WeaponId].reserveMax;
  }
  if (s.left) s.left.reserve = WEAPONS[s.left.id].reserveMax;
}

/**
 * Run `fn` as if the left-hand gun were in the right hand: lets tryFire,
 * startReload and finishReload work on the left gun unchanged.
 */
export function withLeft<T>(s: Survivor, fn: () => T): T | undefined {
  const l = s.left;
  if (!l) return undefined;
  const right = {
    weapon: s.weapon,
    mag: s.mag,
    reserve: s.reserve,
    fireCooldown: s.fireCooldown,
    reloadTimer: s.reloadTimer,
    burstLeft: s.burstLeft,
  };
  const shots = s.shots;
  s.weapon = l.id;
  s.mag = l.mag;
  s.reserve = l.reserve;
  s.fireCooldown = l.fireCooldown;
  s.reloadTimer = l.reloadTimer;
  s.burstLeft = 0;
  try {
    return fn();
  } finally {
    // The left gun may have been dropped inside fn (never by our callers)
    if (s.left) {
      s.left.mag = s.mag;
      s.left.reserve = s.reserve;
      s.left.fireCooldown = s.fireCooldown;
      s.left.reloadTimer = s.reloadTimer;
    }
    s.leftShots += s.shots - shots;
    s.shots = shots;
    Object.assign(s, right);
  }
}

/** Reload both hands. */
export function reloadAll(s: Survivor): void {
  startReload(s);
  withLeft(s, () => startReload(s));
}

/** Tick the left gun's cooldown and reload. */
export function tickLeft(s: Survivor, dt: number): void {
  const l = s.left;
  if (!l) return;
  l.fireCooldown = Math.max(-0.05, l.fireCooldown - dt);
  if (l.reloadTimer > 0) {
    l.reloadTimer -= dt;
    if (l.reloadTimer <= 0) withLeft(s, () => finishReload(s));
  }
}
