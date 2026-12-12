import type { Infected, InfectedKind } from "./types";

/**
 * Per-form hit zones, laid out to match `makeFloodBody` in shapes.ts.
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

function legs(R: number, legH: number, spacing: number, r: number): ZoneShape[] {
  return [-1, 1].map((side) => ({
    zone: "leg" as const,
    x: side * R * spacing,
    y: legH * 0.5,
    z: 0,
    r,
  }));
}

function buildZones(kind: InfectedKind, R: number, H: number): ZoneShape[] {
  switch (kind) {
    case "infection": {
      // One generous blob: pods die to any hit anyway
      const r = Math.max(R, 7);
      return [{ zone: "torso", x: 0, y: r * 1.4, z: 0, r: Math.max(r * 1.7, 12) }];
    }
    case "stalker": {
      const legH = H * 0.22;
      const torsoH = H * 0.42;
      return [
        { zone: "head", x: 0, y: legH + torsoH + 6, z: 2, r: R * 0.55 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.5, z: 4, r: R * 0.85 },
        { zone: "arm", x: -R, y: legH + torsoH * 0.5, z: R, r: R * 0.35 },
        { zone: "arm", x: R, y: legH + torsoH * 0.5, z: R, r: R * 0.35 },
        ...legs(R, legH, 0.45, R * 0.42),
      ];
    }
    case "whip": {
      const legH = H * 0.32;
      const torsoH = H * 0.5;
      return [
        { zone: "head", x: 0, y: legH + torsoH + R * 0.5, z: 0, r: R * 0.62 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.28, z: 0, r: R * 0.68 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.72, z: 0, r: R * 0.68 },
        { zone: "arm", x: 0, y: legH + torsoH * 0.85, z: R * 1.6, r: R * 0.32 },
        { zone: "arm", x: -R * 0.8, y: H * 0.75, z: -2, r: R * 0.3 },
        { zone: "arm", x: R * 0.8, y: H * 0.75, z: -2, r: R * 0.3 },
        ...legs(R, legH, 0.35, R * 0.4),
      ];
    }
    case "carrier": {
      return [
        { zone: "head", x: 0, y: H * 0.85, z: R * 0.2, r: R * 0.48 },
        { zone: "torso", x: 0, y: H * 0.46, z: 0, r: R * 1.45, ry: H * 0.37 },
        ...legs(R, H * 0.25, 0.5, R * 0.42),
      ];
    }
    case "ranged": {
      const legH = H * 0.3;
      const torsoH = H * 0.5;
      return [
        // Spine-launcher mound is the weak spot
        { zone: "head", x: 0, y: legH + torsoH + 6, z: -R * 0.15, r: R * 0.6 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.25, z: 0, r: R * 0.7 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.72, z: 0, r: R * 0.7 },
        ...legs(R, legH, 0.4, R * 0.42),
      ];
    }
    case "pure": {
      const legH = H * 0.28;
      const torsoH = H * 0.55;
      return [
        { zone: "head", x: 0, y: legH + torsoH + 8, z: -R * 0.2, r: R * 0.62 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.25, z: 0, r: R * 0.85 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.72, z: 0, r: R * 0.85 },
        { zone: "arm", x: -R * 1.1, y: legH + torsoH * 0.55, z: R * 0.6, r: R * 0.4 },
        { zone: "arm", x: R * 1.1, y: legH + torsoH * 0.55, z: R * 0.6, r: R * 0.4 },
        ...legs(R, legH, 0.5, R * 0.45),
      ];
    }
    case "raider":
      return [
        { zone: "head", x: 0, y: H * 0.86, z: 1, r: 8 },
        { zone: "torso", x: 0, y: H * 0.57, z: 0, r: 12, ry: 15 },
        ...[-1, 1].map((side) => ({ zone: "arm" as const, x: side * 14, y: H * 0.66, z: 1, r: 7 })),
        ...legs(R, H * 0.41, 0.42, 7),
      ];
    default: {
      // combat: blade arm on its left, tendril on its right
      const legH = H * 0.32;
      const torsoH = H * 0.48;
      return [
        { zone: "head", x: 0, y: legH + torsoH + R * 0.35, z: 0, r: R * 0.56 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.28, z: 0, r: R * 0.7 },
        { zone: "torso", x: 0, y: legH + torsoH * 0.72, z: 0, r: R * 0.65 },
        { zone: "arm", x: -R * 0.95, y: legH + torsoH * 0.7, z: 0, r: R * 0.4, sever: true },
        { zone: "arm", x: -R * 0.95, y: legH + torsoH * 0.3, z: R * 0.25, r: R * 0.4, sever: true },
        { zone: "arm", x: R * 0.95, y: legH + torsoH * 0.55, z: 0, r: R * 0.3 },
        ...legs(R, legH, 0.35, R * 0.4),
      ];
    }
  }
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
