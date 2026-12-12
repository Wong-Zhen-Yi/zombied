import type { GrenadeKind, WeaponDef, WeaponId } from "./types";

/**
 * The Halo 2 sandbox plus the L4D guns. Everyone carries two guns
 * (CARRY_MAX); the rest are world pickups. fireRate is seconds between
 * trigger pulls, magSize and reserveMax are rounds (the sword's mag is its
 * battery).
 */
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: {
    id: "pistol",
    name: "Pistol",
    damage: 24,
    pellets: 1,
    spread: 0.02,
    range: 560,
    fireRate: 0.175,
    reloadTime: 1.6,
    magSize: 15,
    reserveMax: 0,
    infiniteReserve: true,
    automatic: false,
    oneHanded: true,
    bloomPerShot: 0.01,
    bloomMax: 0.05,
    headshotMult: 2.5,
    recoil: { pitch: 0.022, yaw: 0.004, recover: 9, push: 4.5, climb: 0.16 },
  },
  magnum: {
    id: "magnum",
    name: "Magnum",
    damage: 55,
    pellets: 1,
    spread: 0.012,
    range: 700,
    fireRate: 0.45,
    reloadTime: 1.55,
    magSize: 8,
    reserveMax: 48,
    automatic: false,
    oneHanded: true,
    bloomPerShot: 0.02,
    bloomMax: 0.05,
    headshotMult: 3,
    heavy: true,
    recoil: { pitch: 0.04, yaw: 0.006, recover: 7, push: 6.5, climb: 0.3 },
  },
  smg: {
    id: "smg",
    name: "SMG",
    damage: 14,
    pellets: 1,
    spread: 0.03,
    range: 460,
    fireRate: 0.065,
    reloadTime: 2.2,
    magSize: 50,
    reserveMax: 480,
    automatic: true,
    oneHanded: true,
    bloomPerShot: 0.006,
    bloomMax: 0.07,
    headshotMult: 1.25,
    recoil: { pitch: 0.008, yaw: 0.007, recover: 11, push: 2.2, climb: 0.05 },
  },
  shotgun: {
    id: "shotgun",
    name: "Pump Shotgun",
    damage: 16,
    pellets: 10,
    spread: 0.11,
    range: 260,
    fireRate: 0.875,
    reloadTime: 2.8,
    magSize: 8,
    reserveMax: 128,
    automatic: false,
    bloomPerShot: 0.02,
    bloomMax: 0.04,
    headshotMult: 1.2,
    recoil: { pitch: 0.05, yaw: 0.01, recover: 6, push: 8, climb: 0.28 },
  },
  rifle: {
    id: "rifle",
    name: "Assault Rifle",
    damage: 22,
    pellets: 1,
    spread: 0.018,
    range: 620,
    fireRate: 0.0875,
    reloadTime: 2.3,
    magSize: 50,
    reserveMax: 360,
    automatic: true,
    bloomPerShot: 0.005,
    bloomMax: 0.06,
    headshotMult: 1.5,
    recoil: { pitch: 0.009, yaw: 0.004, recover: 10, push: 2.6, climb: 0.06 },
  },
  br: {
    id: "br",
    name: "Battle Rifle",
    damage: 18,
    pellets: 1,
    spread: 0.008,
    range: 780,
    // One trigger pull = a 3-round burst; this is pull to pull
    fireRate: 0.5,
    burst: 3,
    burstGap: 0.07,
    zoom: [38],
    reloadTime: 2.35,
    magSize: 36,
    reserveMax: 216,
    automatic: false,
    bloomPerShot: 0.008,
    bloomMax: 0.05,
    headshotMult: 2.5,
    recoil: { pitch: 0.012, yaw: 0.003, recover: 9, push: 2.6, climb: 0.07 },
  },
  sniper: {
    id: "sniper",
    name: "Sniper Rifle",
    damage: 120,
    pellets: 1,
    spread: 0.004,
    range: 1400,
    fireRate: 1.15,
    reloadTime: 2.7,
    magSize: 4,
    reserveMax: 20,
    automatic: false,
    bloomPerShot: 0.05,
    bloomMax: 0.08,
    headshotMult: 3,
    heavy: true,
    // Halo 2 sniper: 5x then 10x; wild from the hip
    zoom: [26, 10],
    scope: true,
    hipSpread: 0.045,
    recoil: { pitch: 0.065, yaw: 0.008, recover: 5, push: 9, climb: 0.32 },
  },
  arc: {
    id: "arc",
    name: "Arc Carbine",
    damage: 26,
    pellets: 1,
    spread: 0.028,
    range: 540,
    fireRate: 0.19,
    reloadTime: 1.9,
    magSize: 20,
    reserveMax: 100,
    automatic: true,
    bloomPerShot: 0.012,
    bloomMax: 0.06,
    headshotMult: 1.6,
    recoil: { pitch: 0.012, yaw: 0.005, recover: 10, push: 3, climb: 0.08 },
  },
  sword: {
    id: "sword",
    name: "Energy Sword",
    // Damage per slash; the "mag" is a battery that drains per swing
    damage: 450,
    pellets: 1,
    spread: 0,
    range: 165,
    fireRate: 0.55,
    reloadTime: 0,
    magSize: 100,
    reserveMax: 0,
    automatic: false,
    headshotMult: 1,
    heavy: true,
    sword: true,
  },
  melee: {
    id: "melee",
    name: "Melee",
    damage: 75,
    pellets: 1,
    spread: 0,
    range: 58,
    fireRate: 0.55,
    reloadTime: 0,
    magSize: 0,
    reserveMax: 0,
    automatic: false,
    shove: true,
    headshotMult: 1,
  },
};

/** Guns carried at once (Halo): picking up a third swaps out the one in hand. */
export const CARRY_MAX = 2;

/** Battery spent per energy sword swing. */
export const SWORD_SWING_COST = 10;

/** Hold the use button this long on a one-handed gun to dual-wield it. */
export const DUAL_HOLD_TIME = 0.4;

/** Throw-button cycle order, and how many of each you can carry. */
export const GRENADE_ORDER: GrenadeKind[] = ["frag", "plasma", "pipe", "molotov"];
export const GRENADE_MAX: Record<GrenadeKind, number> = {
  frag: 4,
  plasma: 4,
  pipe: 2,
  molotov: 2,
};
export const GRENADE_NAME: Record<GrenadeKind, string> = {
  frag: "Frag Grenade",
  plasma: "Plasma Grenade",
  pipe: "Pipe Bomb",
  molotov: "Molotov",
};

/** Camera field of view (degrees): hip, and aiming without a scope zoom. */
export const HIP_FOV = 82;
export const ADS_FOV = 56;

/** FOV when fully aimed with this gun at this zoom level. */
export function aimFov(id: WeaponId, zoomLevel: number): number {
  const zoom = WEAPONS[id].zoom;
  if (!zoom || zoom.length === 0) return ADS_FOV;
  return zoom[Math.min(zoomLevel, zoom.length - 1)]!;
}

/**
 * How much a bot wants each gun (higher is better); 0 = never picks it up.
 * Bots leave the sniper and sword for the player and fall back on a pistol.
 */
export const BOT_WEAPON_RANK: Record<WeaponId, number> = {
  pistol: 1,
  magnum: 2,
  smg: 3,
  shotgun: 5,
  br: 5,
  rifle: 6,
  arc: 6,
  sniper: 0,
  sword: 0,
  melee: 0,
};

/** Shield regen (Halo 3-ish). */
export const SHIELD_MAX = 100;
export const SHIELD_RECHARGE_DELAY = 4.2;
export const SHIELD_RECHARGE_RATE = 38;
export const BLOOM_DECAY = 0.55; // radians / sec
