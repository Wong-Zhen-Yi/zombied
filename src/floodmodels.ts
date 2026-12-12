import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GPU_DETAIL, gpuPreset, type GpuPreset } from "./gpu";
import { membraneVeinTexture, parasiteFleshMaps, suitClothTexture } from "./textures";
import type { InfectedKind } from "./types";

/**
 * Procedural parasite family: a fungal, coral-like growth living through dead hosts.
 *
 * Every form is built at a canonical size (FORM_CANON) and scaled to the requested
 * radius / height. Static geometry is merged per material and cached by kind, preset
 * and growth variant, so instances share buffers and materials. Each instance only owns
 * its animated tubes (tendrils, feelers, quills) and a membrane material for its glow.
 */

export type ParasiteKind = Exclude<InfectedKind, "raider">;
type V3 = [number, number, number];
type Mat = "flesh" | "bone" | "cloth";
type Geo = THREE.BufferGeometry;

/** Canonical radius and height each model is authored at (matches entity stats / FLOOD_HEIGHT). */
export const FORM_CANON: Record<ParasiteKind, { R: number; H: number }> = {
  infection: { R: 7, H: 28 },
  combat: { R: 12, H: 50 },
  stalker: { R: 13, H: 46 },
  whip: { R: 14, H: 50 },
  ranged: { R: 15, H: 56 },
  carrier: { R: 20, H: 58 },
  pure: { R: 30, H: 88 },
};

// ---------- noise and randomness ----------

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux), l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux), uy),
    l(l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux), l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux), uy),
    uz,
  );
}

function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- materials (shared) ----------

interface Materials {
  flesh: THREE.MeshPhysicalMaterial;
  bone: THREE.MeshPhysicalMaterial;
  cloth: THREE.MeshPhysicalMaterial;
  dead: Record<Mat, THREE.MeshPhysicalMaterial>;
  membrane: THREE.MeshPhysicalMaterial;
}
let materialCache: Materials | undefined;

/** Fresnel rim so sacs read as glowing, translucent skin without a transmission pass. */
function membraneRim(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <emissivemap_fragment>",
    `#include <emissivemap_fragment>
    float membraneRim = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.4);
    totalEmissiveRadiance += emissive * membraneRim * 1.8 + vec3(0.04, 0.07, 0.02) * membraneRim;`,
  );
}

function materials(): Materials {
  if (materialCache) return materialCache;
  const { map, roughnessMap, normalMap } = parasiteFleshMaps();
  const flesh = new THREE.MeshPhysicalMaterial({
    vertexColors: true, map, roughnessMap, normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 1, clearcoat: 0.55, clearcoatRoughness: 0.32,
  });
  const bone = new THREE.MeshPhysicalMaterial({
    vertexColors: true, color: 0xe2d8bd, roughness: 0.86, normalMap, normalScale: new THREE.Vector2(0.35, 0.35),
  });
  const cloth = new THREE.MeshPhysicalMaterial({
    vertexColors: true, map: suitClothTexture(), roughness: 0.93, normalMap, normalScale: new THREE.Vector2(0.25, 0.25),
  });
  const darken = (m: THREE.MeshPhysicalMaterial, k: number) => {
    const d = m.clone();
    d.color.multiplyScalar(k);
    d.clearcoat *= 0.25;
    return d;
  };
  const membrane = new THREE.MeshPhysicalMaterial({
    color: 0x9fae62, emissive: 0x78d238, emissiveMap: membraneVeinTexture(), emissiveIntensity: 1,
    roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, transparent: true, opacity: 0.8,
  });
  membrane.onBeforeCompile = membraneRim;
  const dead = { flesh: darken(flesh, 0.42), bone: darken(bone, 0.55), cloth: darken(cloth, 0.5) };
  for (const m of [flesh, bone, cloth, membrane, ...Object.values(dead)]) m.userData.shared = true;
  materialCache = { flesh, bone, cloth, dead, membrane };
  return materialCache;
}

// ---------- geometry ----------

const TEXEL = 22; // model units per texture tile

function paint(geo: Geo, color: number, mottle = 0.22): Geo {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const base = new THREE.Color(color);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const n = noise3(pos.getX(i) * 0.13 + 7, pos.getY(i) * 0.13, pos.getZ(i) * 0.13);
    const k = 1 - mottle + mottle * 2 * n;
    colors[i * 3] = base.r * k;
    colors[i * 3 + 1] = base.g * k;
    colors[i * 3 + 2] = base.b * k;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}

const indexCache = new Map<string, number[]>();
function tubeIndex(segs: number, radial: number): number[] {
  const key = `${segs}:${radial}`;
  let index = indexCache.get(key);
  if (!index) {
    index = [];
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < radial; j++) {
        const a = i * (radial + 1) + j;
        const b = a + radial + 1;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    indexCache.set(key, index);
  }
  return index;
}

const tmpT = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/**
 * Write a tube's rings into position/normal arrays, using parallel-transported frames.
 * `flat` squashes the section along the first frame axis (depth for vertical tubes).
 */
function writeTube(
  pts: THREE.Vector3[], radius: (t: number) => number, radial: number, flat: number,
  pos: Float32Array, nrm: Float32Array, offset: number,
  ridge?: (t: number, angle: number) => number,
): void {
  const segs = pts.length - 1;
  let o = offset * 3;
  tmpN.set(0, 0, 0);
  for (let i = 0; i <= segs; i++) {
    tmpT.subVectors(pts[Math.min(segs, i + 1)]!, pts[Math.max(0, i - 1)]!).normalize();
    if (i === 0) tmpN.crossVectors(tmpT, Math.abs(tmpT.x) < 0.9 ? AXIS_X : AXIS_Z).normalize();
    else {
      tmpN.addScaledVector(tmpT, -tmpN.dot(tmpT));
      if (tmpN.lengthSq() < 1e-8) tmpN.crossVectors(tmpT, AXIS_X);
      tmpN.normalize();
    }
    tmpB.crossVectors(tmpT, tmpN);
    const t = i / segs;
    const r = radius(t);
    const c = pts[i]!;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const k = ridge ? ridge(t, a) : 1;
      const cx = Math.cos(a), sx = Math.sin(a);
      tmpP.copy(tmpN).multiplyScalar(cx * flat).addScaledVector(tmpB, sx);
      pos[o] = c.x + tmpP.x * r * k;
      pos[o + 1] = c.y + tmpP.y * r * k;
      pos[o + 2] = c.z + tmpP.z * r * k;
      tmpP.copy(tmpN).multiplyScalar(cx / flat).addScaledVector(tmpB, sx).normalize();
      nrm[o] = tmpP.x;
      nrm[o + 1] = tmpP.y;
      nrm[o + 2] = tmpP.z;
      o += 3;
    }
  }
}

function tubeUvs(segs: number, radial: number, length: number, girth: number, uv: Float32Array, offset: number): void {
  let o = offset * 2;
  for (let i = 0; i <= segs; i++) {
    for (let j = 0; j <= radial; j++) {
      uv[o++] = (j / radial) * Math.max(0.3, (girth * Math.PI * 2) / TEXEL);
      uv[o++] = (i / segs) * Math.max(0.3, length / TEXEL);
    }
  }
}

interface TubeOpts {
  segs: number;
  radial: number;
  flat?: number;
  /** Lumpy noise as a fraction of the radius. */
  amp?: number;
  /** Ridges around the section: [count, depth]. */
  ridges?: [number, number];
  /** Bulging rings along the length: [count, depth] (segmented tendrils, quills). */
  rings?: [number, number];
}

function tubeGeo(points: number[][], opts: TubeOpts, color: number): Geo {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const pts = curve.getPoints(opts.segs);
  const radii = points.map((p) => p[3]!);
  const radius = (t: number) => {
    const f = t * (radii.length - 1);
    const i = Math.min(radii.length - 2, Math.floor(f));
    const r = radii[i]! + (radii[i + 1]! - radii[i]!) * (f - i);
    return opts.rings ? r * (1 + opts.rings[1] * Math.max(0, Math.sin(t * opts.rings[0] * Math.PI * 2))) : r;
  };
  const ridges = opts.ridges;
  const ridge = ridges ? (_t: number, a: number) => 1 + ridges[1] * Math.cos(a * ridges[0]) ** 2 : undefined;
  const count = (opts.segs + 1) * (opts.radial + 1);
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  writeTube(pts, radius, opts.radial, opts.flat ?? 1, pos, nrm, 0, ridge);
  const length = curve.getLength();
  tubeUvs(opts.segs, opts.radial, length, Math.max(...radii), uv, 0);
  if (opts.amp) {
    for (let i = 0; i < count; i++) {
      const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
      const d = (noise3(x * 0.45, y * 0.45, z * 0.45) - 0.5) * 2 * opts.amp * radius(Math.floor(i / (opts.radial + 1)) / opts.segs);
      pos[i * 3] = x + nrm[i * 3]! * d;
      pos[i * 3 + 1] = y + nrm[i * 3 + 1]! * d;
      pos[i * 3 + 2] = z + nrm[i * 3 + 2]! * d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(tubeIndex(opts.segs, opts.radial));
  if (opts.amp) geo.computeVertexNormals();
  return paint(geo, color);
}

/** Noise-displaced ellipsoid. */
function lumpGeo(c: V3, r: V3, w: number, amp: number, seed: number, color: number, rot: V3 = [0, 0, 0]): Geo {
  const geo = new THREE.SphereGeometry(1, w, Math.max(3, Math.round(w * 0.6)));
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = noise3(x * 1.7 + seed, y * 1.7, z * 1.7) * 0.7 + noise3(x * 4.1, y * 4.1 + seed, z * 4.1) * 0.3;
    const k = 1 + amp * (n - 0.5) * 2;
    pos.setXYZ(i, x * k * r[0], y * k * r[1], z * k * r[2]);
  }
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const su = Math.max(0.3, (Math.max(r[0], r[2]) * Math.PI * 2) / TEXEL);
  const sv = Math.max(0.3, (r[1] * Math.PI) / TEXEL);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  geo.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2]).translate(c[0], c[1], c[2]);
  geo.computeVertexNormals();
  return paint(geo, color);
}

// ---------- blueprint ----------

interface SoftState {
  time: number;
  phase: number;
  /** 0 idle → 1 walking. */
  move: number;
  stride: number;
  dead: number;
  lash: number;
  lashTarget: THREE.Vector3;
  charge: number;
  swell: number;
}

interface SoftDef {
  mat: Mat;
  segs: number;
  radial: number;
  radius: (t: number) => number;
  path: (t: number, s: SoftState, out: THREE.Vector3) => void;
}

type Buckets = Record<Mat, Geo[]>;
const buckets = (): Buckets => ({ flesh: [], bone: [], cloth: [] });

interface SacDef {
  at: V3;
  r: V3;
  part?: string;
  pulse: number;
  speed: number;
}

interface Blueprint {
  body: Partial<Record<Mat, Geo>>;
  parts: { name: string; pivot: V3; meshes: Partial<Record<Mat, Geo>> }[];
  legs: { hip: V3; meshes: Partial<Record<Mat, Geo>> }[];
  /** Merged inner shapes that churn inside the carrier's sac. */
  churn?: { at: V3; geo: Geo };
  sacs: SacDef[];
  soft: SoftDef[];
  sacGeo: Geo;
  triangles: number;
}

const C = { pale: 0xfff4e6, ochre: 0xffe0aa, bruise: 0xe6b8d2, olive: 0xeef0cc, dark: 0xb8ab94, suit: 0xb4b8a4, boot: 0x5a564c, scrap: 0x8a9092, marrow: 0xf2dcb0 };

/** Collects geometry for one form while it is being authored. */
class Builder {
  readonly rnd: () => number;
  readonly d: number;
  private body = buckets();
  private target = this.body;
  private inLeg = false;
  readonly parts: { name: string; pivot: V3; geos: Buckets }[] = [];
  readonly legs: { hip: V3; geos: Buckets }[] = [];
  readonly sacs: SacDef[] = [];
  readonly soft: SoftDef[] = [];
  churn?: { at: V3; geos: Geo[] };
  private seedCounter = 0;

  constructor(seed: number, detail: number) {
    this.rnd = rng(seed);
    this.d = detail;
  }

  /** Segment count scaled by the preset. */
  s(n: number, min = 3): number {
    return Math.max(min, Math.round(n * this.d));
  }

  j(v: number, amount: number): number {
    return v + (this.rnd() - 0.5) * amount;
  }

  /** Optional detail, dropped on lower presets. */
  extra(minDetail: number): boolean {
    return this.d >= minDetail;
  }

  part(name: string, pivot: V3, build: () => void): void {
    const geos = buckets();
    const previous = this.target;
    this.target = geos;
    build();
    this.target = previous;
    this.parts.push({ name, pivot, geos });
  }

  leg(hip: V3, build: () => void): void {
    const geos = buckets();
    const previous = this.target;
    this.target = geos;
    this.inLeg = true;
    build();
    this.inLeg = false;
    this.target = previous;
    this.legs.push({ hip, geos });
  }

  lump(mat: Mat, c: V3, r: V3, opts: { w?: number; amp?: number; color?: number; rot?: V3 } = {}): void {
    this.target[mat].push(lumpGeo(c, r, this.s(opts.w ?? 10, 5), opts.amp ?? 0.18, ++this.seedCounter * 13.7,
      opts.color ?? 0xffffff, opts.rot));
  }

  tube(mat: Mat, points: number[][], opts: Partial<TubeOpts> & { color?: number } = {}): void {
    if (this.inLeg && mat === "bone") {
      mat = "flesh";
      opts = { ...opts, color: C.marrow };
    }
    this.target[mat].push(tubeGeo(points, {
      ...opts, segs: this.s(opts.segs ?? 8), radial: this.s(opts.radial ?? 7, 4),
    }, opts.color ?? 0xffffff));
  }

  /** Branching coral growth. */
  coral(base: V3, dir: V3, length: number, radius: number, depth: number, color = C.ochre): void {
    const d = new THREE.Vector3(...dir).normalize();
    const side = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : AXIS_X).normalize();
    const at = (t: number): V3 => {
      const bend = Math.sin(t * 2.2) * length * 0.12;
      return [base[0] + d.x * length * t + side.x * bend, base[1] + d.y * length * t + side.y * bend, base[2] + d.z * length * t + side.z * bend];
    };
    this.tube("flesh", [[...base, radius], [...at(0.4), radius * 0.8], [...at(0.75), radius * 0.62], [...at(1), radius * 0.3]],
      { segs: 4, radial: 5, amp: 0.2, color });
    this.lump("flesh", at(1), [radius * 0.55, radius * 0.55, radius * 0.55], { w: 6, color: C.marrow });
    if (depth <= 0) return;
    for (const sign of [-1, 1]) {
      const branch = d.clone().applyAxisAngle(side, sign * (0.55 + this.rnd() * 0.4))
        .applyAxisAngle(d, this.rnd() * 2);
      this.coral(at(0.62), [branch.x, branch.y, branch.z], length * 0.58, radius * 0.6, depth - 1, color);
    }
  }

  /** Bracket-fungus shelves stacked on a surface. */
  shelves(at: V3, yaw: number, size: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const s = size * (1 - i * 0.22);
      const out = s * 0.55;
      this.lump("flesh", [at[0] + Math.sin(yaw) * out, at[1] - i * s * 0.55, at[2] + Math.cos(yaw) * out],
        [s, s * 0.22, s * 0.72], { w: 9, amp: 0.15, color: C.marrow, rot: [this.j(0, 0.3), yaw, this.j(0, 0.2)] });
    }
  }

  sac(at: V3, r: V3, opts: { part?: string; pulse?: number; speed?: number } = {}): void {
    this.sacs.push({ at, r, part: opts.part, pulse: opts.pulse ?? 0.06, speed: opts.speed ?? 1.6 });
  }

  churnLump(c: V3, r: V3): void {
    this.churn ??= { at: [0, 0, 0], geos: [] };
    this.churn.geos.push(lumpGeo(c, r, this.s(8, 5), 0.3, ++this.seedCounter * 9.1, C.dark));
  }

  finish(): Blueprint {
    const merge = (b: Buckets, shift?: V3) => {
      const out: Partial<Record<Mat, Geo>> = {};
      for (const mat of ["flesh", "bone", "cloth"] as Mat[]) {
        if (!b[mat].length) continue;
        const geo = mergeGeometries(b[mat], false);
        b[mat].forEach((g) => g.dispose());
        if (shift) geo.translate(-shift[0], -shift[1], -shift[2]);
        geo.computeBoundingSphere();
        geo.userData.shared = true;
        out[mat] = geo;
      }
      return out;
    };
    const sacGeo = lumpGeo([0, 0, 0], [1, 1, 1], this.s(16, 8), 0.12, 3.3, 0xffffff);
    sacGeo.userData.shared = true;
    let churn: Blueprint["churn"];
    if (this.churn) {
      const geo = mergeGeometries(this.churn.geos, false);
      geo.userData.shared = true;
      churn = { at: this.churn.at, geo };
    }
    const bp: Blueprint = {
      body: merge(this.body),
      parts: this.parts.map((p) => ({ name: p.name, pivot: p.pivot, meshes: merge(p.geos, p.pivot) })),
      legs: this.legs.map((l) => ({ hip: l.hip, meshes: merge(l.geos, l.hip) })),
      churn,
      sacs: this.sacs,
      soft: this.soft,
      sacGeo,
      triangles: 0,
    };
    const tris = (g?: Geo) => (g ? (g.index ? g.index.count : g.attributes.position!.count) / 3 : 0);
    const all = [bp.body, ...bp.parts.map((p) => p.meshes), ...bp.legs.map((l) => l.meshes)];
    bp.triangles = all.reduce((sum, m) => sum + tris(m.flesh) + tris(m.bone) + tris(m.cloth), 0)
      + bp.sacs.length * tris(sacGeo) + tris(churn?.geo)
      + bp.soft.reduce((sum, s) => sum + s.segs * s.radial * 2, 0);
    return bp;
  }
}

// ---------- path helpers for animated tubes ----------

function bezier(a: V3, b: V3, c: V3, d: V3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
  return out.set(
    a[0] * w0 + b[0] * w1 + c[0] * w2 + d[0] * w3,
    a[1] * w0 + b[1] * w1 + c[1] * w2 + d[1] * w3,
    a[2] * w0 + b[2] * w1 + c[2] * w2 + d[2] * w3,
  );
}

/** Tapered radius with an optional bulb near the tip. */
const taper = (root: number, tip: number, bulb = 0) => (t: number) =>
  root + (tip - root) * t + bulb * Math.exp(-(((t - 0.88) / 0.07) ** 2));

// ---------- forms ----------

function infection(b: Builder): void {
  // A bladder on a fleshy collar, carried by five jointed feelers of uneven length.
  b.sac([0, 9, 0.4], [5.6, 4.7, 6.3], { part: "part:sac", pulse: 0.09, speed: 5.5 });
  b.lump("flesh", [0, 5.9, -0.4], [5.1, 2.7, 5.6], { w: 13, amp: 0.25, color: C.ochre });
  b.coral([-1.6, 11.6, -2.2], [-0.3, 1, -0.5], 4, 0.75, 1);
  if (b.extra(0.6)) b.coral([2.4, 11, -0.8], [0.6, 1, 0.1], 2.6, 0.5, 0, C.bruise);
  for (const side of [-1, 0, 1]) {
    b.tube("bone", [[side * 1.2, 5.6, 4.2, 0.45], [side * 1.6, 4.4, 6.2, 0.3], [side * 1.4, 3.6, 6.9, 0.04]],
      { segs: 4, radial: 4 });
  }
  const feet = [[0.5, 1.15], [1.45, 0.9], [2.4, 1.05], [3.6, 0.85], [4.9, 1.2]];
  feet.forEach(([angle, reach], i) => {
    const ca = Math.cos(angle!), sa = Math.sin(angle!);
    const knee = new THREE.Vector3();
    b.soft.push({
      mat: "flesh", segs: b.s(9, 5), radial: b.s(5, 4), radius: taper(1, 0.22, 0.25),
      path: (t, s, out) => {
        const gait = s.stride * 2.2 + i * 1.9;
        const lift = Math.max(0, Math.sin(gait)) * 2.4 * s.move;
        const step = Math.cos(gait) * 2.2 * s.move;
        const quiver = Math.sin(s.time * 31 + i * 2) * 0.25 * (1 - s.dead);
        const root: V3 = [ca * 3, 6, sa * 3];
        const tipR = 10.5 * reach! * (1 - s.dead * 0.25);
        const tip: V3 = [ca * tipR, 0.3 + lift, sa * tipR + step];
        knee.set(ca * 7.2 * reach!, 9.5 + lift * 0.6 + quiver - s.dead * 5, sa * 7.2 * reach! + step * 0.5);
        return bezier(root, [knee.x, knee.y, knee.z], [knee.x * 1.1, knee.y * 0.7, knee.z * 1.1], tip, t, out);
      },
    });
  });
}

function combat(b: Builder): void {
  // Host legs in a torn work suit.
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 4.2, 17, -0.5];
    b.leg(hip, () => {
      b.tube("cloth", [[...hip, 3.3], [side * 4.6, 13, 0.8, 3], [side * 4.9, 9.2, 1.8, 2.4],
        [side * 4.8, 5.4, -0.4, 2.4], [side * 4.7, 2.2, -0.5, 1.8]], { segs: 8, radial: 8, amp: 0.08, color: C.suit });
      b.lump("cloth", [side * 4.8, 1.6, 0.9], [2.1, 1.7, 3.3], { w: 9, amp: 0.1, color: C.boot });
      if (side < 0) {
        b.lump("cloth", [side * 4.9, 9.4, 3.5], [2.2, 2.4, 1], { w: 8, amp: 0.05, color: C.scrap });
      } else {
        b.lump("flesh", [side * 5, 12.8, 2.6], [1.7, 2.4, 1.3], { w: 8, color: C.bruise });
        b.tube("bone", [[side * 5, 12, 2.8, 0.5], [side * 5.4, 13.2, 4, 0.3], [side * 5.6, 14.6, 4.4, 0.05]], { segs: 3, radial: 4 });
      }
    });
  }
  // Hunched torso.
  b.tube("cloth", [[0, 17.2, -0.6, 4.7], [0, 22, 0.2, 4.2], [0, 28, 1.8, 5.5], [0, 33.4, 3.3, 5.9], [0, 36.6, 4.3, 4]],
    { segs: 9, radial: 10, flat: 0.74, amp: 0.06, color: C.suit });
  b.lump("flesh", [0.6, 32.5, -1.2], [5, 5.4, 3.4], { w: 11, amp: 0.25, color: C.bruise });
  // Spine pushing through the back.
  for (let v = 0; v < 6; v++) {
    const t = v / 5;
    b.lump("bone", [b.j(0, 0.4), 22 + t * 13, -3.3 + t * 3.1 - Math.sin(t * Math.PI) * 1.6], [1.1 - t * 0.2, 0.8, 0.9], { w: 6, amp: 0.1 });
  }
  // Belly tear with ribs.
  b.lump("flesh", [-1.4, 25, 4.6], [2.8, 3.2, 1.7], { w: 10, amp: 0.3, color: C.ochre });
  for (let r = 0; r < 3; r++) {
    const y = 26.5 + r * 1.6;
    b.tube("bone", [[1, y, 5.2, 0.42], [3, y - 0.4, 5, 0.36], [4.5, y - 1.2, 3.8, 0.22]], { segs: 3, radial: 4 });
  }
  // Sensory stalks sprouting from the chest, all leaning to the form's right.
  const stalks: [V3, number, number][] = [[[1.6, 31, 6.3], 9, 0], [[-0.6, 29.6, 6.6], 7, 1.7], [[3, 28.6, 5.9], 6, 3.1]];
  for (const [root, length, phase] of stalks) {
    b.soft.push({
      mat: "flesh", segs: b.s(7, 4), radial: b.s(5, 4), radius: taper(0.6, 0.12, 0.45),
      path: (t, s, out) => {
        const sway = Math.sin(s.time * 1.7 + phase + s.phase) * (1 - s.dead);
        const droop = s.dead * length * 0.8;
        return bezier(root, [root[0] + 1, root[1] + length * 0.3, root[2] + 3],
          [root[0] + 2.5 + sway * 1.4, root[1] + length * 0.75 - droop * 0.6, root[2] + 3.5 + sway],
          [root[0] + 3.5 + sway * 2.4, root[1] + length - droop, root[2] + 2.5 + sway * 1.5], t, out);
      },
    });
  }
  // Withered right arm in a sleeve, with a scrap of shoulder armour.
  b.tube("cloth", [[7.6, 34.6, 2.6, 2.4], [9.6, 27, 3.6, 1.9], [9.2, 21, 6.2, 1.55]], { segs: 7, radial: 7, color: C.suit });
  b.lump("flesh", [9.2, 19.2, 7], [1.4, 2.1, 1], { w: 8, color: C.pale });
  for (let f = 0; f < 3; f++) {
    b.tube("flesh", [[8.6 + f * 0.6, 18, 7.2, 0.36], [8.5 + f * 0.6, 16.4, 7.8, 0.3], [8.7 + f * 0.6, 15.4, 7.2, 0.14]],
      { segs: 3, radial: 4, color: C.pale });
  }
  b.lump("cloth", [8.2, 36.4, 2.6], [3.3, 1.5, 3.5], { w: 9, amp: 0.06, color: C.scrap, rot: [0, 0, -0.35] });
  // Left arm swollen into a ridged club of fused growth (severable).
  b.part("blade-arm", [-7.5, 35, 2.5], () => {
    b.lump("flesh", [-7.6, 35, 2.2], [4.1, 3.9, 4.1], { w: 10, amp: 0.25, color: C.olive });
    b.tube("flesh", [[-8, 34, 2.5, 3.1], [-10.6, 26.5, 5, 3.4], [-11, 21.5, 7, 4.6], [-11, 16, 9.5, 5.9],
      [-10.4, 11.4, 10.4, 3.4], [-10, 9.6, 10.2, 1.2]], { segs: 12, radial: 10, amp: 0.22, ridges: [6, 0.2], color: C.ochre });
    for (let k = 0; k < 4; k++) {
      const t = k / 3;
      b.lump("flesh", [b.j(-11.4, 2), 22 - t * 9, b.j(9, 2)], [2.6, 3, 2.4], { w: 8, amp: 0.35, color: k % 2 ? C.bruise : C.ochre });
    }
    for (let k = 0; k < 4; k++) {
      const y = 21 - k * 3;
      const a = -0.4 + k * 0.9;
      const x = -11 + Math.cos(a) * 5.5, z = 9 + Math.sin(a) * 5.5;
      b.tube("bone", [[x, y, z, 0.8], [x + Math.cos(a) * 2.6, y - 0.6, z + Math.sin(a) * 2.6, 0.45], [x + Math.cos(a) * 4, y - 1.8, z + Math.sin(a) * 4, 0.06]],
        { segs: 3, radial: 4 });
    }
    if (b.extra(0.6)) b.coral([-9.8, 28, 2], [-0.6, 0.4, -0.7], 4, 0.8, 1, C.bruise);
  });
  // Head shoved onto the right shoulder by the growth mass that replaced it.
  b.part("part:head", [1, 37.5, 4.5], () => {
    b.lump("flesh", [5.2, 38.2, 6.4], [2.5, 3, 2.7], { w: 10, amp: 0.12, color: C.pale, rot: [0.2, 0.3, -0.7] });
    b.lump("flesh", [5.9, 36.4, 7.6], [1.4, 0.8, 1.2], { w: 6, color: C.dark });
    b.lump("flesh", [-1.2, 40.6, 4.2], [5.2, 4.6, 4.8], { w: 13, amp: 0.3, color: C.ochre });
    b.lump("flesh", [-3.6, 43, 2.2], [3, 2.8, 3], { w: 9, amp: 0.3, color: C.bruise });
    b.lump("flesh", [1.4, 43.4, 3.4], [2.4, 2.2, 2.4], { w: 8, amp: 0.3, color: C.olive });
    b.coral([-1.4, 44.4, 3], [-0.2, 1, -0.2], 4.6, 0.9, 1);
    b.shelves([-5.6, 40.5, 4], -1.4, 2.2, b.extra(0.6) ? 2 : 1);
  });
  b.sac([-2.4, 41.4, 7.6], [2.5, 2.2, 1.8], { part: "part:head", pulse: 0.07, speed: 2.1 });
  b.sac([-3.6, 30, -3.4], [2.2, 2.6, 1.7], { part: "part:sac", pulse: 0.05, speed: 1.4 });
}

function stalker(b: Builder): void {
  // Low, forward-leaning hunter on digitigrade legs.
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 4.6, 21, -7];
    b.leg(hip, () => {
      b.tube("flesh", [[...hip, 3.1], [side * 5.2, 14.5, -2.5, 2.2], [side * 5.4, 7, -9.5, 1.5], [side * 5.4, 1.2, -6.4, 1.1],
        [side * 5.6, 0.5, -3, 0.6]], { segs: 10, radial: 7, amp: 0.15, color: side < 0 ? C.olive : C.bruise });
      b.lump("flesh", [side * 4.9, 17.8, -5.2], [2.8, 3.8, 2.6], { w: 9, amp: 0.2, color: C.olive, rot: [0.6, 0, 0] });
      for (let k = -1; k <= 1; k++) {
        b.tube("bone", [[side * 5.6 + k * 0.6, 0.6, -3.2, 0.32], [side * 5.7 + k * 0.9, 0.3, -1.6, 0.22], [side * 5.8 + k * 1.1, 0.05, -0.6, 0.04]],
          { segs: 3, radial: 4 });
      }
    });
  }
  // Long front limbs; they swing with the legs for a loping, four-footed gait.
  const arms: [number, number[][], number][] = [
    [1, [[6, 24, 6, 2.3], [8.6, 15, 8.5, 1.8], [7.8, 3, 11.5, 1.2], [7.4, 0.8, 12.6, 0.9]], C.pale],
    [-1, [[-6, 24.5, 5.5, 2.6], [-9.2, 14, 7, 2.2], [-8.6, 2.6, 10, 1.5], [-8.3, 0.8, 11.2, 1]], C.ochre],
  ];
  for (const [side, points, color] of arms) {
    const shoulder = points[0]! as V3;
    b.leg([shoulder[0], shoulder[1], shoulder[2]], () => {
      b.tube("flesh", points, { segs: 9, radial: 6, amp: 0.18, color });
      const [wx, wy, wz] = points[3]!;
      for (let k = -1; k <= 1; k++) {
        b.tube("bone", [[wx! + k * 0.5, wy!, wz!, 0.35], [wx! + k * 0.9, wy! - 0.4, wz! + 2.2, 0.22], [wx! + k * 1.1, 0.05, wz! + 3.4, 0.04]],
          { segs: 3, radial: 4 });
      }
      if (side < 0) b.coral([-9, 14, 6.2], [-1, 0.5, -0.4], 3.6, 0.7, b.extra(0.6) ? 1 : 0);
    });
  }
  // Torso slung between them.
  b.tube("flesh", [[0, 20.5, -8.8, 3.1], [0, 21.6, -5, 4.2], [0, 23, 0, 3.5], [0, 24.6, 5, 4.7], [0, 25.6, 8.5, 3.6]],
    { segs: 10, radial: 9, flat: 0.82, amp: 0.2, color: C.olive });
  for (let r = 0; r < 4; r++) {
    const z = -3 + r * 2.4;
    for (const side of [-1, 1]) {
      b.tube("bone", [[side * 2.6, 26.4 - r * 0.2, z, 0.34], [side * 4.4, 24.3, z + 0.6, 0.3], [side * 3.6, 21.2, z + 1.2, 0.18]],
        { segs: 3, radial: 4 });
    }
  }
  // Coral spines along the back, raked toward the right.
  for (let k = 0; k < (b.extra(0.6) ? 5 : 3); k++) {
    const z = -6 + k * 3;
    b.tube("bone", [[0, 25.6 + k * 0.4, z, 0.55], [1.2, 28.5 + k * 0.4, z - 1.2, 0.32], [2.6, 30.4 + k * 0.3, z - 2.5, 0.04]],
      { segs: 4, radial: 4 });
  }
  b.sac([-3.6, 22.4, -2], [2.1, 2, 3.2], { part: "part:sac", pulse: 0.07, speed: 2.4 });
  // Narrow, eyeless head with a jaw split down the middle.
  b.part("part:head", [0, 26, 9], () => {
    b.tube("flesh", [[0, 25.4, 7.8, 2], [0, 26.6, 10.8, 1.6], [0, 27, 13, 2]], { segs: 4, radial: 7, color: C.olive });
    b.lump("flesh", [0, 27.2, 14.4], [2.1, 2.3, 4.4], { w: 11, amp: 0.1, color: C.pale, rot: [-0.15, 0, 0] });
    b.lump("bone", [0, 28.9, 14.1], [1.5, 0.6, 3.6], { w: 8, amp: 0.08, rot: [-0.15, 0, 0] });
    for (const side of [-1, 1]) {
      b.tube("bone", [[side * 1, 25.9, 12, 0.7], [side * 2.2, 24.5, 15.6, 0.55], [side * 1.6, 23.6, 18.2, 0.35], [side * 0.5, 23.7, 19.2, 0.05]],
        { segs: 5, radial: 5 });
      for (let tooth = 0; tooth < 3; tooth++) {
        const z = 14.6 + tooth * 1.3;
        b.tube("bone", [[side * 1.7, 24.6 - tooth * 0.2, z, 0.18], [side * 1.1, 25.4, z + 0.2, 0.03]], { segs: 2, radial: 3 });
      }
    }
  });
}

function whip(b: Builder): void {
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 4.2, 15, 0];
    b.leg(hip, () => {
      b.tube("flesh", [[...hip, side < 0 ? 3.8 : 3.3], [side * 5, 8, 2, side < 0 ? 3.2 : 2.7], [side * 4.8, 1.8, -0.4, 2.3]],
        { segs: 7, radial: 7, amp: 0.2, color: C.olive });
      b.lump("flesh", [side * 4.9, 1.4, 1], [2.6, 1.5, 3.4], { w: 8, amp: 0.2, color: C.dark });
      if (side < 0) b.lump("flesh", [-6, 10, 1.4], [2.3, 3, 2.2], { w: 8, amp: 0.3, color: C.bruise });
    });
  }
  // Narrow waist under a massive, fused upper body.
  b.tube("flesh", [[0, 14, 0, 4.4], [0, 19, 0.4, 3.9], [0, 24, 0.6, 6]], { segs: 5, radial: 9, amp: 0.15, color: C.olive });
  b.lump("flesh", [0, 31, 1], [10, 8.8, 8], { w: 15, amp: 0.22, color: C.ochre });
  b.lump("flesh", [8.6, 36, 0.4], [5, 4.4, 5], { w: 10, amp: 0.25, color: C.olive });
  b.lump("flesh", [-8, 37.5, -0.8], [5.6, 5, 5.2], { w: 10, amp: 0.3, color: C.bruise });
  b.lump("flesh", [0.5, 37.6, -5], [7, 5.6, 5], { w: 11, amp: 0.28, color: C.olive });
  b.coral([-3, 42, -3], [-0.3, 1, -0.2], 6.5, 1.3, 1);
  b.coral([4, 41, -4], [0.5, 1, -0.4], 5, 1, b.extra(0.6) ? 1 : 0, C.bruise);
  if (b.extra(0.6)) b.coral([-9, 41.5, -1], [-0.8, 0.9, 0], 3.6, 0.8, 0);
  b.shelves([10.6, 32, 2], 1.4, 2.6, 2);
  b.sac([-3, 27, 7.6], [3, 3.4, 2.2], { part: "part:sac", pulse: 0.06, speed: 1.3 });
  b.sac([3.4, 38.6, -7.4], [3, 3, 2.4], { part: "part:sac", pulse: 0.05, speed: 1.1 });
  b.part("part:head", [1, 39, 5], () => {
    b.lump("flesh", [1, 41, 6.4], [3.3, 3, 3], { w: 10, amp: 0.15, color: C.pale });
    b.tube("bone", [[1, 39.6, 8.6, 1.4], [1, 39.4, 9.4, 1.1]], { segs: 2, radial: 7, ridges: [5, 0.3] });
  });
  // Segmented tendrils; the first one lashes out at prey.
  const roots: [V3, number, number][] = [[[9.6, 37, 3], 44, 0], [[-9.6, 38.5, 1], 34, 2.2], [[2, 42, -6.5], 30, 4.1]];
  roots.forEach(([root, length, phase], i) => {
    const sideX = Math.sign(root[0]) || 1;
    const reach = new THREE.Vector3();
    b.soft.push({
      mat: "flesh", segs: b.s(22, 10), radial: b.s(6, 4),
      radius: (t) => (2.3 * (1 - t) + 0.3) * (1 + 0.2 * Math.max(0, Math.sin(t * Math.PI * 16))),
      path: (t, s, out) => {
        const sway = Math.sin(s.time * 1.3 + phase + s.phase + t * 3) * (1 - s.dead) * (1 + i * 0.3);
        const drop = Math.min(root[1] - 1, length * 0.55);
        bezier(root, [root[0] + sideX * 7, root[1] + 4, root[2] + 2],
          [root[0] + sideX * 9 + sway * 4, root[1] - drop * 0.4, root[2] + 6 + sway * 3],
          [root[0] + sideX * (4 + length * 0.18) + sway * 5, Math.max(0.6, root[1] - drop), root[2] + length * 0.35 + sway * 4], t, out);
        if (i === 0 && s.lash > 0) {
          reach.copy(s.lashTarget);
          const ripple = Math.sin(t * 9 - s.time * 18) * (1 - t) * 1.8 * s.lash;
          bezier(root, [root[0] + 4, root[1] + 7, root[2] + 5], [reach.x, reach.y + 9, reach.z * 0.6],
            [reach.x, reach.y, reach.z], t, tmpP);
          tmpP.y += ripple;
          out.lerp(tmpP, Math.min(1, s.lash));
        }
        return out;
      },
    });
  });
}

function ranged(b: Builder): void {
  // Rooted spore-thrower: slow trunk, roots, and a crown of quills on its back.
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 5.5, 11, 0];
    b.leg(hip, () => {
      b.tube("flesh", [[...hip, 4], [side * 7, 5, 1.5, 3.5], [side * 7.5, 1, 0, 3.6]], { segs: 5, radial: 8, amp: 0.25, color: C.olive });
      const roots = b.extra(0.6) ? 4 : 2;
      for (let k = 0; k < roots; k++) {
        const a = (side > 0 ? -0.6 : Math.PI - 0.6) + k * 0.55 + b.j(0, 0.3);
        const len = b.j(8, 3);
        b.tube("flesh", [[side * 7.5, 1.6, 0, 1.4], [side * 7.5 + Math.cos(a) * len * 0.5, 0.8, Math.sin(a) * len * 0.5, 0.9],
          [side * 7.5 + Math.cos(a) * len, 0.2, Math.sin(a) * len, 0.15]], { segs: 4, radial: 4, color: C.dark });
      }
    });
  }
  b.tube("flesh", [[0, 9, 0, 7], [0, 18, 0.5, 8.6], [0, 28, 0, 8], [0, 35, -1.5, 6.4]],
    { segs: 9, radial: 12, flat: 0.86, amp: 0.2, ridges: [9, 0.12], color: C.ochre });
  b.lump("flesh", [0, 30, 6.4], [3.6, 3, 2], { w: 9, amp: 0.25, color: C.bruise });
  b.tube("bone", [[0, 30.2, 7.6, 1.6], [0, 30, 8.4, 1.2]], { segs: 2, radial: 7, ridges: [6, 0.35] });
  // Stunted arms: a clawed stub on the right, coral on the left.
  b.tube("flesh", [[7.6, 28, 1, 2], [9.6, 23, 3.5, 1.6], [9, 19.4, 5.6, 1]], { segs: 5, radial: 6, color: C.pale });
  b.tube("bone", [[9, 19.6, 5.6, 0.5], [9.4, 18, 7.2, 0.3], [8.8, 17.4, 8.2, 0.05]], { segs: 3, radial: 4 });
  b.coral([-7.5, 26, 1], [-1, 0.2, 0.6], 5.5, 1.1, 1, C.bruise);
  b.shelves([-7.6, 17, -3], -2.2, 2.6, 2);
  b.part("part:head", [0, 38, -4], () => {
    b.lump("flesh", [0, 38, -4.5], [6.6, 5.4, 6], { w: 12, amp: 0.25, color: C.olive });
  });
  b.sac([0, 40.6, -3.2], [4, 3.6, 3.6], { part: "part:head", pulse: 0.08, speed: 1.8 });
  const quills = b.extra(0.6) ? 9 : 6;
  for (let q = 0; q < quills; q++) {
    const fan = (q / (quills - 1) - 0.5) * 2.5;
    const base = new THREE.Vector3(Math.sin(fan) * 4.8, 40.5 + Math.cos(fan) * 2.2, -6.5 - Math.cos(fan) * 1.6);
    const dir = new THREE.Vector3(Math.sin(fan) * 0.9, 1.2, -0.75).normalize();
    const length = 13 + (q % 3) * 2.3 + b.j(0, 2);
    const axis = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const flexed = new THREE.Vector3();
    b.soft.push({
      mat: "bone", segs: b.s(6, 3), radial: b.s(5, 3), radius: taper(1.05, 0.04),
      path: (t, s, out) => {
        const tremble = s.charge * Math.sin(s.time * 40 + q) * 0.05;
        flexed.copy(dir).applyAxisAngle(axis, -s.charge * 0.55 + tremble + s.dead * 0.9)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.sin(fan) * s.charge * 0.35);
        const bow = Math.sin(t * Math.PI) * s.charge * 1.4;
        return out.copy(base).addScaledVector(flexed, length * t).addScaledVector(axis, bow);
      },
    });
  }
}

function carrier(b: Builder): void {
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 8.5, 12, 0];
    b.leg(hip, () => {
      b.tube("flesh", [[...hip, 4.3], [side * 9.6, 6.5, 2, 3.7], [side * 9.5, 1.6, 0.5, 3.3]], { segs: 5, radial: 8, amp: 0.2, color: C.olive });
      b.lump("flesh", [side * 9.6, 1.3, 1.6], [3.6, 1.5, 4.4], { w: 8, amp: 0.2, color: C.dark });
    });
  }
  b.lump("flesh", [0, 13.5, 0], [12, 6, 10], { w: 13, amp: 0.25, color: C.olive });
  // Straps of flesh holding the sac together.
  for (let k = 0; k < (b.extra(0.6) ? 6 : 4); k++) {
    const a = (k / 6) * Math.PI * 2 + b.j(0, 0.3);
    const pts: number[][] = [];
    for (let i = 0; i <= 4; i++) {
      const phi = -0.9 + i * 0.55;
      pts.push([Math.cos(a) * 23.6 * Math.cos(phi), 30 + 20 * Math.sin(phi), Math.sin(a) * 21.6 * Math.cos(phi), 1.1 - i * 0.12]);
    }
    b.tube("flesh", pts, { segs: 8, radial: 5, amp: 0.25, color: C.bruise });
  }
  b.sac([0, 30, 0], [23, 19.5, 21], { part: "part:sac", pulse: 0.03, speed: 0.9 });
  for (let k = 0; k < 4; k++) {
    const a = k * 1.6;
    b.churnLump([Math.cos(a) * 9, 28 + (k % 2) * 6, Math.sin(a) * 8], [5.5, 6.5, 5]);
  }
  b.part("part:head", [0, 46, 4], () => {
    b.lump("flesh", [0, 48.6, 6], [6, 5, 5.6], { w: 11, amp: 0.25, color: C.ochre });
    b.coral([-2, 52.5, 4.5], [-0.4, 1, 0.1], 4.6, 0.9, 1);
    b.lump("flesh", [2.6, 50, 10.2], [1.6, 1.4, 1.2], { w: 6, color: C.pale });
  });
}

function pure(b: Builder): void {
  for (const side of [-1, 1]) {
    const hip: V3 = [side * 12, 26, 0];
    b.leg(hip, () => {
      b.tube("flesh", [[...hip, 7.2], [side * 14, 14, 5, 6], [side * 13.5, 2.5, 0, 5]], { segs: 7, radial: 10, amp: 0.2, color: C.olive });
      b.lump("flesh", [side * 13.6, 2.4, 3], [6, 2.6, 7.4], { w: 9, amp: 0.2, color: C.dark });
      if (side > 0) b.coral([side * 16, 16, 4], [1, 0.4, 0.3], 7, 1.6, b.extra(0.6) ? 1 : 0);
    });
  }
  b.tube("flesh", [[0, 24, 0, 11], [0, 40, 2, 13], [0, 58, 4, 17], [0, 71, 2, 12.5]],
    { segs: 9, radial: 14, flat: 0.8, amp: 0.2, color: C.ochre });
  for (let k = 0; k < 4; k++) {
    const yaw = -1.9 + k * 1.25;
    b.shelves([Math.sin(yaw) * 15, 66 - (k % 2) * 10, Math.cos(yaw) * 10 - 4], yaw, 5.5, 2);
  }
  b.part("blade-arm", [17, 64, 3], () => {
    b.tube("flesh", [[17, 64, 3, 8], [26, 48, 10, 6.8], [27, 33, 18, 8.6]], { segs: 8, radial: 10, amp: 0.25, ridges: [5, 0.15], color: C.olive });
    for (let k = -1; k <= 1; k++) {
      b.tube("bone", [[27 + k * 3, 28, 20, 1.6], [28 + k * 4, 22, 25, 1], [26 + k * 4, 19, 28, 0.1]], { segs: 4, radial: 5 });
    }
  });
  b.tube("flesh", [[-17, 63, 2, 6], [-25, 50, 9, 5], [-26, 38, 16, 4]], { segs: 7, radial: 8, amp: 0.25, color: C.bruise });
  b.coral([-25, 40, 14], [-0.6, -0.2, 1], 7, 1.7, 1);
  if (b.extra(0.6)) b.coral([-22, 55, 6], [-1, 0.6, 0.2], 6, 1.4, 1, C.bruise);
  b.part("part:head", [0, 74, -3], () => {
    b.lump("flesh", [0, 78, -4], [11, 8, 10], { w: 13, amp: 0.25, color: C.olive });
    b.coral([-3, 84, -4], [-0.2, 1, -0.3], 6, 1.5, 1);
    b.coral([4, 83, -6], [0.4, 1, -0.2], 5, 1.2, 0, C.bruise);
  });
  b.sac([0, 82, 3], [6, 5, 5], { part: "part:head", pulse: 0.06, speed: 1.2 });
  b.sac([-8, 50, 12], [4.5, 5, 3.4], { part: "part:sac", pulse: 0.05, speed: 1 });
}

const FORMS: Record<ParasiteKind, (b: Builder) => void> = { infection, combat, stalker, whip, ranged, carrier, pure };
const VARIANTS = 3;
/** Per-form trim so every form lands under the triangle budget at each preset. */
const DETAIL_SCALE: Record<ParasiteKind, number> = { infection: 1, combat: 0.74, stalker: 0.95, whip: 0.88, ranged: 1, carrier: 1, pure: 0.86 };
const blueprintCache = new Map<string, Blueprint>();

function blueprint(kind: ParasiteKind, preset: GpuPreset, variant: number): Blueprint {
  const key = `${kind}:${preset}:${variant}`;
  let bp = blueprintCache.get(key);
  if (!bp) {
    const b = new Builder(1009 * (variant + 1) + kind.length * 31, GPU_DETAIL[preset] * DETAIL_SCALE[kind]);
    FORMS[kind](b);
    bp = b.finish();
    blueprintCache.set(key, bp);
  }
  return bp;
}

/** Triangles a form draws at a preset (dev gallery / budget checks). */
export function parasiteTriangles(kind: ParasiteKind, preset: GpuPreset = gpuPreset()): number {
  return blueprint(kind, preset, 0).triangles;
}

// ---------- instances ----------

interface SoftMesh {
  mesh: THREE.Mesh;
  defs: SoftDef[];
  pts: THREE.Vector3[][];
}

let instanceSeed = 1;

/** A living parasite: `update(dt)` animates it; the hooks below drive gameplay poses. */
export class ParasiteBody extends THREE.Group {
  readonly kind: ParasiteKind;
  /** Everything visible hangs off the rig, so idle motion never fights View3D's transform. */
  private readonly rig = new THREE.Group();
  private readonly state: SoftState;
  private readonly sacs: { mesh: THREE.Mesh; base: THREE.Vector3; def: SacDef; phase: number }[] = [];
  private readonly soft: SoftMesh[] = [];
  private readonly membrane: THREE.MeshPhysicalMaterial;
  private readonly glowBase: number;
  private readonly churn?: THREE.Object3D;
  private readonly lastWorld = new THREE.Vector3();
  private hasLast = false;
  private deadTarget = 0;
  private flicker = 0;

  constructor(kind: ParasiteKind, radius: number, height: number) {
    super();
    this.kind = kind;
    this.name = `flood-${kind}`;
    const seed = instanceSeed++ * 7919 + Math.floor(Math.random() * 1e6);
    const rnd = rng(seed);
    const preset = gpuPreset();
    const bp = blueprint(kind, preset, seed % VARIANTS);
    const mats = materials();
    const canon = FORM_CANON[kind];
    const jitter = 0.96 + rnd() * 0.08;
    this.rig.scale.set((radius / canon.R) * jitter, (height / canon.H) * (0.97 + rnd() * 0.06), (radius / canon.R) * jitter);
    this.rig.rotation.y = (rnd() - 0.5) * 0.16;
    this.add(this.rig);
    this.state = {
      time: rnd() * 100, phase: rnd() * Math.PI * 2, move: 0, stride: 0, dead: 0,
      lash: 0, lashTarget: new THREE.Vector3(), charge: 0, swell: 0,
    };
    this.membrane = mats.membrane.clone();
    this.membrane.userData.shared = false; // one per instance, so View3D disposes it
    this.membrane.onBeforeCompile = membraneRim;
    this.membrane.color.offsetHSL((rnd() - 0.5) * 0.05, 0, 0);
    this.glowBase = 0.8 + rnd() * 0.4;
    const addMeshes = (parent: THREE.Object3D, meshes: Partial<Record<Mat, Geo>>) => {
      for (const mat of ["flesh", "bone", "cloth"] as Mat[]) {
        const geo = meshes[mat];
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, mats[mat]);
        mesh.userData.alive = mats[mat];
        mesh.userData.dead = mats.dead[mat];
        parent.add(mesh);
      }
    };
    addMeshes(this.rig, bp.body);
    const parents = new Map<string, THREE.Object3D>();
    for (const part of bp.parts) {
      const group = new THREE.Group();
      group.name = part.name;
      group.position.set(...part.pivot);
      group.rotation.set((rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.08);
      addMeshes(group, part.meshes);
      this.rig.add(group);
      parents.set(part.name, group);
    }
    const legs: THREE.Object3D[] = [];
    for (const leg of bp.legs) {
      const hip = new THREE.Group();
      hip.position.set(...leg.hip);
      addMeshes(hip, leg.meshes);
      this.rig.add(hip);
      legs.push(hip);
    }
    if (legs.length) this.userData.legs = legs;
    for (const def of bp.sacs) {
      const mesh = new THREE.Mesh(bp.sacGeo, this.membrane);
      mesh.name = def.part === "part:head" ? "part:head-sac" : "part:sac";
      const parent = def.part && def.part !== "part:sac" ? parents.get(def.part) : undefined;
      const scale = new THREE.Vector3(...def.r).multiplyScalar(0.94 + rnd() * 0.12);
      mesh.position.set(...def.at);
      if (parent) mesh.position.sub(parent.position);
      mesh.scale.copy(scale);
      mesh.rotation.set(rnd() * 0.3, rnd() * 6, rnd() * 0.3);
      mesh.renderOrder = 1;
      (parent ?? this.rig).add(mesh);
      this.sacs.push({ mesh, base: scale, def, phase: rnd() * 6 });
    }
    if (bp.churn) {
      const churn = new THREE.Mesh(bp.churn.geo, mats.flesh);
      churn.userData.alive = mats.flesh;
      churn.userData.dead = mats.dead.flesh;
      const pivot = new THREE.Group();
      pivot.position.set(0, 30, 0);
      churn.position.set(0, -30, 0);
      pivot.add(churn);
      this.rig.add(pivot);
      this.churn = pivot;
    }
    this.buildSoft(bp.soft, mats);
    this.update(0);
  }

  private buildSoft(defs: SoftDef[], mats: Materials): void {
    for (const mat of ["flesh", "bone", "cloth"] as Mat[]) {
      const mine = defs.filter((d) => d.mat === mat);
      if (!mine.length) continue;
      const count = mine.reduce((sum, d) => sum + (d.segs + 1) * (d.radial + 1), 0);
      const index: number[] = [];
      const uv = new Float32Array(count * 2);
      const color = new Float32Array(count * 3).fill(1);
      let offset = 0;
      for (const d of mine) {
        for (const i of tubeIndex(d.segs, d.radial)) index.push(i + offset);
        tubeUvs(d.segs, d.radial, 30, 1.5, uv, offset);
        offset += (d.segs + 1) * (d.radial + 1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
      geo.setIndex(index);
      const mesh = new THREE.Mesh(geo, mats[mat]);
      mesh.userData.alive = mats[mat];
      mesh.userData.dead = mats.dead[mat];
      mesh.frustumCulled = false;
      this.rig.add(mesh);
      this.soft.push({ mesh, defs: mine, pts: mine.map((d) => Array.from({ length: d.segs + 1 }, () => new THREE.Vector3())) });
    }
  }

  /** Advance idle motion: breathing sacs, swaying tubes, glow flicker. */
  update(dt: number): void {
    const s = this.state;
    s.time += dt * (1 - s.dead * 0.97);
    s.dead += (this.deadTarget - s.dead) * Math.min(1, dt * 3);
    // Walking intensity from how far the form moved since last frame.
    this.getWorldPosition(tmpP);
    if (this.hasLast && dt > 0) {
      const speed = tmpP.distanceTo(this.lastWorld) / dt;
      s.move += (Math.min(1, speed / 60) - s.move) * Math.min(1, dt * 6);
      s.stride += Math.min(40, speed) * dt * 0.09;
    }
    this.lastWorld.copy(tmpP);
    this.hasLast = true;

    const alive = 1 - s.dead;
    for (const sac of this.sacs) {
      const breath = Math.sin(s.time * sac.def.speed + sac.phase);
      const swell = 1 + (this.kind === "carrier" ? s.swell * 0.24 : 0);
      const tremor = s.swell > 0.6 ? Math.sin(s.time * 55 + sac.phase) * 0.015 * s.swell : 0;
      const k = (1 + breath * sac.def.pulse * alive + tremor) * swell * (1 - s.dead * 0.42);
      sac.mesh.scale.set(sac.base.x * k, sac.base.y * (1 + (k - 1) * 0.8) * (1 - s.dead * 0.2), sac.base.z * k);
    }
    // Slow, slightly random glow; carriers brighten as they swell.
    this.flicker += (Math.random() - 0.5) * dt * 3;
    this.flicker *= 1 - Math.min(1, dt * 1.5);
    const pulse = 0.85 + 0.15 * Math.sin(s.time * 0.9 + s.phase) + this.flicker;
    this.membrane.emissiveIntensity = Math.max(0.02, (this.glowBase * pulse + s.swell * 1.6 + s.charge * 0.8) * (alive * 0.96 + 0.04));
    if (this.kind === "infection") {
      const quiver = Math.sin(s.time * 37) * 0.025 * alive;
      this.rig.position.y = Math.abs(Math.sin(s.stride * 4.4)) * 1.2 * s.move;
      this.rig.rotation.z = quiver;
    } else if (this.kind === "carrier") {
      this.rig.rotation.z = Math.sin(s.stride * 2) * 0.06 * s.move;
    }
    if (this.churn) this.churn.rotation.set(Math.sin(s.time * 0.7) * 0.2, s.time * (0.4 + s.swell * 2), 0);

    for (const soft of this.soft) {
      const pos = soft.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const nrm = soft.mesh.geometry.attributes.normal as THREE.BufferAttribute;
      let offset = 0;
      soft.defs.forEach((def, i) => {
        const pts = soft.pts[i]!;
        for (let k = 0; k <= def.segs; k++) def.path(k / def.segs, s, pts[k]!);
        writeTube(pts, def.radius, def.radial, 1, pos.array as Float32Array, nrm.array as Float32Array, offset);
        offset += (def.segs + 1) * (def.radial + 1);
      });
      pos.needsUpdate = true;
      nrm.needsUpdate = true;
    }
  }

  /** Corpse look: darker, deflated, glow out. Reversible for reanimation. */
  setDead(dead: boolean): void {
    this.deadTarget = dead ? 1 : 0;
    this.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.alive) o.material = dead ? o.userData.dead : o.userData.alive;
    });
    this.membrane.opacity = dead ? 0.92 : 0.8;
    this.membrane.color.multiplyScalar(dead ? 0.5 : 2);
  }

  /** Carrier: 0 calm → 1 about to burst. */
  swell(t: number): void {
    this.state.swell = THREE.MathUtils.clamp(t, 0, 1);
  }

  /** Ranged: 0 relaxed → 1 quills drawn back for a volley. */
  charge(t: number): void {
    this.state.charge = THREE.MathUtils.clamp(t, 0, 1);
  }

  /** Whip: extend the lead tendril toward a world-space point (t = 0 rest → 1 fully reaching). */
  lash(target: THREE.Vector3 | null, t: number): void {
    this.state.lash = target ? THREE.MathUtils.clamp(t, 0, 1) : 0;
    if (target) {
      this.rig.updateWorldMatrix(true, false);
      this.state.lashTarget.copy(target);
      this.rig.worldToLocal(this.state.lashTarget);
    }
  }

  /**
   * Remove named parts (and their sacs) and return them in world space, ready to be flung.
   * Names: "part:head", "blade-arm", "part:sac".
   */
  detach(names: string[]): THREE.Object3D[] {
    this.updateWorldMatrix(true, true);
    const out: THREE.Object3D[] = [];
    const found: THREE.Object3D[] = [];
    this.rig.traverse((o) => { if (names.includes(o.name) && o !== this.rig) found.push(o); });
    for (const o of found) {
      if (!o.parent || out.some((p) => p === o.parent)) continue;
      o.updateWorldMatrix(true, false);
      const world = o.matrixWorld.clone();
      o.removeFromParent();
      world.decompose(o.position, o.quaternion, o.scale);
      const sac = this.sacs.findIndex((s) => s.mesh === o);
      if (sac >= 0) this.sacs.splice(sac, 1);
      // Sacs inside a detached part stop breathing too
      o.traverse((c) => {
        const i = this.sacs.findIndex((s) => s.mesh === c);
        if (i >= 0) this.sacs.splice(i, 1);
      });
      out.push(o);
    }
    return out;
  }
}

export function makeParasiteBody(kind: ParasiteKind, radius: number, height: number): ParasiteBody {
  return new ParasiteBody(kind, radius, height);
}
