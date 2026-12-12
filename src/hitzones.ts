import { FORM_CANON, type ParasiteKind } from "./floodmodels";
import type { Infected, InfectedKind } from "./types";

/**
 * Per-form hit zones, laid out to match the meshes in floodmodels.ts (combat form: combatsculpt.ts).
 * Zones are spheres (optionally squashed vertically) in model space:
 * x = the form's right, y = up, z = the way it faces.
 */
export type HitZone = "head" | "torso" | "arm" | "leg";

export interface ZoneShape {
  zone: HitZone;
  x: number;
  y: number;
  z: number;
  r: number;
  /** Vertical radius when the zone is an ellipsoid (defaults to r). */
  ry?: number;
  /** Shots here can sever this limb (combat form's blade arm). */
  sever?: boolean;
}

export interface ZoneHit {
  t: number;
  zone: HitZone;
  sever: boolean;
  /** World hit point: x, y = height, z = map Y. */
  point: { x: number; y: number; z: number };
}

/** Model heights, shared with View3D so the meshes and zones agree. */
export const FLOOD_HEIGHT: Record<InfectedKind, number> = {
  infection: 28,
  combat: 50,
  carrier: 58,
  stalker: 46,
  whip: 50,
  ranged: 56,
  pure: 88,
  raider: 58,
};

/** Damage scale for limb hits (head uses the weapon's multiplier). */
export const LIMB_MULT = 0.75;

const zoneCache = new Map<string, ZoneShape[]>();

export function zonesFor(kind: InfectedKind, radius: number): ZoneShape[] {
  const key = `${kind}:${radius}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = buildZones(kind, radius, FLOOD_HEIGHT[kind]);
    zoneCache.set(key, zones);
  }
  return zones;
}

/**
 * Zones at each parasite form's canonical size (floodmodels.ts FORM_CANON), placed on
 * the meshes: x, z and r scale with the radius, y and ry with the height.
 */
const L = (x: number, y: number, z: number, r: number, ry?: number): ZoneShape => ({ zone: "leg", x, y, z, r, ry });
const CANON_ZONES: Record<ParasiteKind, ZoneShape[]> = {
  // One generous blob: pods die to any hit anyway
  infection: [{ zone: "torso", x: 0, y: 8.5, z: 0, r: 12 }],
  // Sculpted mesh (combatsculpt.ts): the clawed arm is on +x, the human arm on -x
  combat: [
    // The growth that has swallowed the head
    { zone: "head", x: -2.6, y: 45, z: 5, r: 5 },
    { zone: "head", x: 4.6, y: 45, z: 4.4, r: 5 },
    { zone: "torso", x: 0.6, y: 37, z: 3.4, r: 6 },
    { zone: "torso", x: 0, y: 29.5, z: -2, r: 4.6 },
    // Clawed arm (severable): upper arm, elbow, forearm, hand, claws
    { zone: "arm", x: 10.4, y: 38, z: 0, r: 3.8, sever: true },
    { zone: "arm", x: 12, y: 32.8, z: -1, r: 3.6, sever: true },
    { zone: "arm", x: 13.5, y: 27.5, z: 1.4, r: 3.6, sever: true },
    { zone: "arm", x: 14.9, y: 22, z: 5, r: 3.4, sever: true },
    { zone: "arm", x: 15.6, y: 14, z: 6, r: 2.4, ry: 6.5, sever: true },
    { zone: "arm", x: -9, y: 33, z: 1.6, r: 3, ry: 9 },
    L(-4.2, 21, -1, 3.2, 7), L(3.8, 21, -2, 3.2, 7),
    L(-5.6, 8.5, -1.2, 3, 9), L(5.9, 8.5, -3, 3, 9),
  ],
  stalker: [
    { zone: "head", x: 0, y: 27, z: 14.5, r: 4.6 },
    { zone: "torso", x: 0, y: 22, z: -4, r: 6.5 },
    { zone: "torso", x: 0, y: 24.5, z: 4.5, r: 6.5 },
    { zone: "arm", x: 8.3, y: 13, z: 9, r: 3.4, ry: 7.5 },
    { zone: "arm", x: -8.8, y: 13, z: 7.6, r: 3.6, ry: 7.5 },
    L(-5.3, 11, -5.5, 3.8, 8.5), L(5.3, 11, -5.5, 3.8, 8.5),
  ],
  whip: [
    { zone: "head", x: 1, y: 41, z: 6.6, r: 5 },
    { zone: "torso", x: 0, y: 19, z: 0.3, r: 5.5 },
    { zone: "torso", x: 0, y: 32, z: 0.5, r: 10 },
    // Tendril roots
    { zone: "arm", x: 9.6, y: 37, z: 3, r: 4.5 },
    { zone: "arm", x: -9.6, y: 38.5, z: 1, r: 4.8 },
    L(-4.6, 8, 0.7, 3.8, 7.5), L(4.6, 8, 0.7, 3.8, 7.5),
  ],
  ranged: [
    // Quill mound is the weak spot
    { zone: "head", x: 0, y: 40, z: -4, r: 6.8 },
    { zone: "torso", x: 0, y: 15, z: 0.3, r: 8.6 },
    { zone: "torso", x: 0, y: 28, z: -0.2, r: 8.2 },
    L(-6.6, 6, 0.6, 4.6, 6), L(6.6, 6, 0.6, 4.6, 6),
  ],
  carrier: [
    { zone: "head", x: 0, y: 49, z: 5.5, r: 7.5 },
    { zone: "torso", x: 0, y: 30, z: 0, r: 23, ry: 19.5 },
    L(-9.2, 6.5, 1, 4.8, 6.5), L(9.2, 6.5, 1, 4.8, 6.5),
  ],
  pure: [
    { zone: "head", x: 0, y: 79, z: -3, r: 12 },
    { zone: "torso", x: 0, y: 36, z: 1, r: 15 },
    { zone: "torso", x: 0, y: 60, z: 3, r: 17 },
    { zone: "arm", x: 26, y: 47, z: 11, r: 9, ry: 15 },
    { zone: "arm", x: -25, y: 50, z: 9, r: 7.5, ry: 13 },
    L(-13.5, 13, 2.5, 7.5, 13), L(13.5, 13, 2.5, 7.5, 13),
  ],
};

function buildZones(kind: InfectedKind, R: number, H: number): ZoneShape[] {
  if (kind === "raider") {
    return [
      { zone: "head", x: 0, y: H * 0.86, z: 1, r: 8 },
      { zone: "torso", x: 0, y: H * 0.57, z: 0, r: 12, ry: 15 },
      ...[-1, 1].map((side) => ({ zone: "arm" as const, x: side * 14, y: H * 0.66, z: 1, r: 7 })),
      ...[-1, 1].map((side) => L(side * R * 0.42, H * 0.205, 0, 7)),
    ];
  }
  const canon = FORM_CANON[kind];
  const sx = R / canon.R;
  const sy = H / canon.H;
  return CANON_ZONES[kind].map((z) => ({
    ...z,
    x: z.x * sx,
    y: z.y * sy,
    z: z.z * sx,
    r: z.r * sx,
    ry: z.ry !== undefined ? z.ry * sy : undefined,
  }));
}

/** Model-space zone centre → world (x, height, map Y), standing at inf.elev. */
export function zoneWorld(
  inf: Infected,
  zone: ZoneShape,
): { x: number; y: number; z: number } {
  // Mesh yaw is -facing + π/2: model +z → (cos f, sin f), model +x → (sin f, −cos f)
  const c = Math.cos(inf.facing);
  const s = Math.sin(inf.facing);
  return {
    x: inf.pos.x + zone.x * s + zone.z * c,
    y: inf.elev + zone.y,
    z: inf.pos.y - zone.x * c + zone.z * s,
  };
}

/** Closest zone the segment from → to passes through, or null. */
export function rayHitInfected(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  inf: Infected,
): ZoneHit | null {
  // Cheap reject against a bounding sphere around the whole form
  const H = FLOOD_HEIGHT[inf.kind];
  const boundR = Math.max(H * 0.62, inf.radius * 2.2, 16);
  const bound = { x: inf.pos.x, y: inf.elev + H * 0.5, z: inf.pos.y };
  if (raySphereT(from, to, bound, boundR, 1) === null) return null;

  let best: ZoneHit | null = null;
  for (const zone of zonesFor(inf.kind, inf.radius)) {
    if (zone.sever && inf.armLost) continue;
    const c = zoneWorld(inf, zone);
    const t = raySphereT(from, to, c, zone.r, (zone.ry ?? zone.r) / zone.r);
    if (t === null || (best && t >= best.t)) continue;
    best = {
      t,
      zone: zone.zone,
      sever: !!zone.sever,
      point: {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      },
    };
  }
  return best;
}

/** World centre of the form's head zone (or body for pods). */
export function headPoint(inf: Infected): { x: number; y: number; z: number } {
  const zones = zonesFor(inf.kind, inf.radius);
  return zoneWorld(inf, zones.find((z) => z.zone === "head") ?? zones[0]!);
}

/** World height to aim at for centre mass (bots, aim assist). */
export function torsoCenterY(inf: Infected): number {
  const torso = zonesFor(inf.kind, inf.radius).filter((z) => z.zone === "torso");
  return inf.elev + torso.reduce((sum, z) => sum + z.y, 0) / Math.max(1, torso.length);
}

/** Rough radius of the whole form, for aim-assist windows. */
export function bodyRadius(inf: Infected): number {
  if (inf.kind === "infection") return Math.max(inf.radius * 1.7, 12);
  return Math.max(inf.radius * 1.1, FLOOD_HEIGHT[inf.kind] * 0.28);
}

/**
 * Segment–sphere entry parameter in [0, 1]. `squashY` < 1 flattens the
 * sphere into an ellipsoid (vertical radius = r × squashY).
 */
export function raySphereT(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  center: { x: number; y: number; z: number },
  radius: number,
  squashY = 1,
): number | null {
  const dx = to.x - from.x;
  const dy = (to.y - from.y) / squashY;
  const dz = to.z - from.z;
  const fx = from.x - center.x;
  const fy = (from.y - center.y) / squashY;
  const fz = from.z - center.z;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  let disc = b * b - 4 * a * c;
  if (disc < 0 || a === 0) return null;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}
