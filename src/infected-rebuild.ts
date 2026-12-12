// Throwaway study, rebuilt from scratch: one continuous sculpted body.
// The whole figure is a signed distance field (suit anatomy + infected growth) that is meshed once,
// so flesh, suit and limbs flow into each other. Armour plates are shells offset from that same surface.
// Crevice shading comes from the field itself; fine wrinkles and suit weave are added in the shader.
import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

type Vec = [number, number, number];

// ---------- small maths ----------
function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * .25;
}
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (e0: number, e1: number, v: number) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const lerp = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, z: number) {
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
let seed = 20261212;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const range = (a: number, b: number) => a + (b - a) * random();

// ---------- primitives ----------
interface Prim {
  cone: boolean;
  ax: number; ay: number; az: number; bx: number; by: number; bz: number;
  r1: number; r2: number; rx: number; ry: number; rz: number;
  k: number; flesh: boolean; carve: boolean;
  cx: number; cy: number; cz: number; bound: number;
}
const prims: Prim[] = [];
function ell(c: Vec, r: Vec, k: number, flesh: boolean, carve = false) {
  prims.push({
    cone: false, ax: c[0], ay: c[1], az: c[2], bx: 0, by: 0, bz: 0, r1: 0, r2: 0,
    rx: r[0], ry: r[1], rz: r[2], k, flesh, carve,
    cx: c[0], cy: c[1], cz: c[2], bound: Math.max(...r),
  });
}
function cone(a: Vec, b: Vec, r1: number, r2: number, k: number, flesh: boolean) {
  const c = lerp(a, b, .5);
  prims.push({
    cone: true, ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], r1, r2, rx: 0, ry: 0, rz: 0,
    k, flesh, carve: false, cx: c[0], cy: c[1], cz: c[2],
    bound: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + Math.max(r1, r2),
  });
}
function primDistance(p: Prim, x: number, y: number, z: number) {
  if (p.cone) {
    const dx = p.bx - p.ax, dy = p.by - p.ay, dz = p.bz - p.az;
    const px = x - p.ax, py = y - p.ay, pz = z - p.az;
    const t = clamp01((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz));
    return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (p.r1 + (p.r2 - p.r1) * t);
  }
  const px = x - p.ax, py = y - p.ay, pz = z - p.az;
  const k0 = Math.hypot(px / p.rx, py / p.ry, pz / p.rz);
  const k1 = Math.hypot(px / (p.rx * p.rx), py / (p.ry * p.ry), pz / (p.rz * p.rz));
  return k1 < 1e-9 ? -Math.min(p.rx, p.ry, p.rz) : k0 * (k0 - 1) / k1;
}

// ---------- the figure (metres, facing +z; its right side is -x) ----------
const SUIT = false, FLESH = true;

// Torso and hips
ell([0, .98, -.02], [.17, .11, .12], .04, SUIT);
for (const s of [-1, 1]) ell([s * .075, .95, -.06], [.07, .075, .055], .03, SUIT);
ell([0, 1.14, 0], [.135, .15, .1], .05, SUIT);
for (const y of [1.07, 1.145, 1.22]) {
  const front = .095 + (y - 1.14) * .18;
  for (const s of [-1, 1]) ell([s * .038, y, front - .014], [.036, .033, .022], .014, SUIT);
}
for (const s of [-1, 1]) ell([s * .105, 1.12, 0], [.055, .1, .075], .03, SUIT);
ell([0, 1.35, .04], [.19, .16, .135], .05, SUIT);
ell([0, 1.33, -.06], [.21, .13, .09], .05, SUIT);
for (const s of [-1, 1]) for (const y of [1.26, 1.32]) ell([s * .158, y, .07], [.026, .04, .03], .016, SUIT);
for (const s of [-1, 1]) ell([s * .085, 1.43, .14], [.095, .065, .05], .03, SUIT);

// Legs: the creature's right (-x) leg is planted forward, the left bears the weight further back.
const legs: { s: number; hip: Vec; knee: Vec; ankle: Vec; toe: Vec }[] = [
  { s: -1, hip: [-.1, .97, -.02], knee: [-.19, .55, .09], ankle: [-.21, .11, 0], toe: [-.225, .045, .155] },
  { s: 1, hip: [.1, .97, -.02], knee: [.18, .55, .03], ankle: [.23, .11, -.07], toe: [.255, .045, .085] },
];
for (const { s, hip, knee, ankle, toe } of legs) {
  cone(hip, knee, .112, .066, .04, SUIT);
  ell(add(lerp(hip, knee, .45), [0, 0, .035]), [.07, .15, .06], .04, SUIT);
  ell(add(lerp(hip, knee, .8), [-s * .028, 0, .03]), [.042, .06, .04], .03, SUIT);
  ell(add(lerp(hip, knee, .45), [0, 0, -.03]), [.06, .14, .045], .04, SUIT);
  ell(knee, [.055, .05, .05], .03, SUIT);
  cone(knee, ankle, .06, .041, .03, SUIT);
  ell(add(lerp(knee, ankle, .28), [0, 0, -.038]), [.062, .12, .056], .035, SUIT);
  ell(ankle, [.048, .055, .055], .03, SUIT);
  ell([ankle[0], .052, ankle[2] - .035], [.05, .05, .05], .03, SUIT);
  cone([ankle[0], .07, ankle[2] - .02], toe, .052, .042, .03, SUIT);
}

// Human right arm (-x), mostly suit, with infection spreading over the hand.
const rS: Vec = [-.27, 1.55, .03], rE: Vec = [-.34, 1.25, .09], rW: Vec = [-.33, 1.02, .2], rH: Vec = [-.32, .95, .24];
ell(rS, [.085, .08, .085], .04, SUIT);
cone(rS, rE, .074, .056, .03, SUIT);
ell(add(lerp(rS, rE, .5), [0, 0, .025]), [.05, .08, .045], .03, SUIT);
cone(rE, rW, .058, .042, .03, SUIT);
ell(lerp(rW, rH, .6), [.042, .05, .032], .02, FLESH);
for (let i = 0; i < 6; i++) ell(add(lerp(rE, rW, .55 + i * .08), [range(-.03, .03), 0, range(-.02, .03)]), [.024, .03, .024], .016, FLESH);
for (let f = 0; f < 4; f++) {
  const b: Vec = [rH[0] - .03 + f * .02, .925, .258];
  const m: Vec = [b[0], .875, .275 - f * .003];
  const t: Vec = [b[0] + .004, .862, .238];
  cone(b, m, .013, .011, .012, FLESH);
  cone(m, t, .011, .007, .01, FLESH);
}

// Infected left arm (+x): one enormous sinewy limb ending in a clawed hand.
const lS: Vec = [.28, 1.56, .02], lE: Vec = [.43, 1.2, .02], lW: Vec = [.52, .87, .2], lH: Vec = [.54, .77, .27];
ell([.28, 1.59, .03], [.17, .15, .16], .04, FLESH);
cone(lS, lE, .11, .085, .04, FLESH);
ell(add(lerp(lS, lE, .45), [0, 0, .04]), [.08, .13, .07], .04, FLESH);
ell(lE, [.08, .08, .08], .03, FLESH);
cone(lE, lW, .095, .068, .04, FLESH);
ell(add(lerp(lE, lW, .35), [.02, 0, 0]), [.09, .13, .085], .04, FLESH);
ell(lerp(lW, lH, .5), [.065, .07, .05], .03, FLESH);
function strands(a: Vec, b: Vec, radius: number, count: number) {
  const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  const u = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 0, 1)).normalize();
  const v = new THREE.Vector3().crossVectors(axis, u);
  for (let i = 0; i < count; i++) {
    let angle = i / count * Math.PI * 2 + range(-.2, .2);
    const twist = range(-.5, .5);
    let previous: Vec | undefined;
    for (let step = 0; step <= 3; step++) {
      const t = step / 3;
      angle += twist / 3;
      const r = radius * (1 - t * .25) * range(.84, .95);
      const point = add(lerp(a, b, t), [
        (u.x * Math.cos(angle) + v.x * Math.sin(angle)) * r,
        (u.y * Math.cos(angle) + v.y * Math.sin(angle)) * r,
        (u.z * Math.cos(angle) + v.z * Math.sin(angle)) * r,
      ]);
      if (previous) cone(previous, point, range(.017, .027), range(.014, .024), .012, FLESH);
      previous = point;
    }
  }
}
strands(lS, lE, .1, 11);
strands(lE, lW, .095, 12);
const talonRoots: Vec[] = [];
for (let i = 0; i < 4; i++) {
  const root: Vec = [lH[0] - .04 + i * .027, .735 + Math.abs(i - 1.5) * .008, lH[2] + .012 - Math.abs(i - 1.5) * .012];
  cone(lH, root, .03, .022, .015, FLESH);
  talonRoots.push(root);
}

// The growth that has swallowed the head, collar and chest.
const growth: [Vec, Vec][] = [
  [[.03, 1.55, .13], [.31, .15, .21]],
  [[0, 1.64, .05], [.27, .09, .17]],
  [[.03, 1.7, .12], [.15, .06, .11]],
  [[.03, 1.38, .17], [.22, .12, .09]],
  [[.02, 1.27, .15], [.16, .08, .07]],
  [[-.2, 1.58, .06], [.14, .12, .14]],
  [[0, 1.6, -.06], [.25, .13, .12]],
  [[.28, 1.59, .03], [.17, .15, .16]],
];
for (const [c, r] of growth) ell(c, r, .05, FLESH);
for (let i = 0; i < 70; i++) {
  const [c, r] = growth[Math.floor(random() * growth.length)];
  const d = new THREE.Vector3(range(-1, 1), range(-.8, .6), range(-.4, 1)).normalize();
  const size = range(.035, .085);
  ell([c[0] + d.x * r[0] * .9, c[1] + d.y * r[1] * .9, c[2] + d.z * r[2] * .9],
    [size * range(.8, 1.3), size * range(.7, 1.1), size * range(.7, 1)], .026, FLESH);
}
// Heavy folds slumping down the front.
for (let i = 0; i < 14; i++) {
  const [c, r] = growth[[0, 3, 4, 6][Math.floor(random() * 4)]];
  const d = new THREE.Vector3(range(-1, 1), range(-.8, .5), range(.2, 1)).normalize();
  const start: Vec = [c[0] + d.x * r[0] * .92, c[1] + d.y * r[1] * .92, c[2] + d.z * r[2] * .92];
  const end = add(start, [range(-.03, .03), -range(.04, .08), range(-.01, .01)]);
  cone(start, end, range(.026, .04), range(.018, .03), .022, FLESH);
}
// A sunken pocket where the host's face used to be.
ell([-.03, 1.63, .35], [.05, .04, .05], .03, FLESH, true);

// ---------- field evaluation ----------
/** Forward hunch: everything above the hips is pushed forward along a curve. */
const bend = (y: number) => y > 1 ? .55 * (y - 1) ** 2 : 0;
const bent = ([x, y, z]: Vec): Vec => [x, y, z + bend(y)];
let lastFlesh = 0;
const allIndices = prims.map((_, i) => i);

function fleshDetail(x: number, y: number, z: number) {
  const wx = x * 34 + (vnoise(x * 7, y * 7, z * 7) - .5) * 7;
  const wy = y * 34 + (vnoise(x * 7 + 11, y * 7, z * 7) - .5) * 7;
  const wz = z * 34 + (vnoise(x * 7, y * 7 + 23, z * 7) - .5) * 7;
  const g1 = 1 - Math.abs(Math.sin(wx * .9 + wy * .6 + Math.sin(wz * .8) * 1.6));
  const g2 = 1 - Math.abs(Math.sin(wy * 1.9 - wz * 1.4 + Math.sin(wx * 1.6) * 1.4));
  const bump = Math.sin(wx * 1.3) * Math.sin(wy * 1.1) * Math.sin(wz * 1.2);
  return g1 ** 6 * .009 + g2 ** 8 * .005 - bump * .004;
}

function field(x: number, y: number, z: number, list: ArrayLike<number>, detail: boolean) {
  z -= bend(y);
  let suit = 1e9, flesh = 1e9;
  const carves: Prim[] = [];
  for (let n = 0; n < list.length; n++) {
    const p = prims[list[n]];
    if (p.carve) { carves.push(p); continue; }
    const centre = Math.hypot(x - p.cx, y - p.cy, z - p.cz) - p.bound;
    if (p.flesh) {
      if (centre > flesh + p.k) continue;
      flesh = smin(flesh, primDistance(p, x, y, z), p.k);
    } else {
      if (centre > suit + p.k) continue;
      suit = smin(suit, primDistance(p, x, y, z), p.k);
    }
  }
  for (const p of carves) flesh = smax(flesh, -primDistance(p, x, y, z), p.k);
  const edge = (vnoise(x * 28, y * 28, z * 28) - .5) * .035;
  lastFlesh = smooth(-.012, .012, suit - flesh + edge);
  let d = smin(suit, flesh, .025);
  if (detail && lastFlesh > 0 && Math.abs(d) < .03) d += lastFlesh * fleshDetail(x, y, z);
  return d;
}

// ---------- meshing ----------
const SIZE = 176;
const BLOCK = 8;
const centre: Vec = [.1, 1.01, .16];
const extent: Vec = [.7, 1.04, .52];
const blocks = SIZE / BLOCK;
const step: Vec = [extent[0] * 2 / SIZE, extent[1] * 2 / SIZE, extent[2] * 2 / SIZE];
const blockLists: number[][] = [];

function candidates(x: number, y: number, z: number, reach: number) {
  return allIndices.filter((i) => {
    const p = prims[i];
    return Math.hypot(x - p.cx, y - p.cy, z - p.cz) - p.bound < reach + p.k;
  });
}
function listAt(x: number, y: number, z: number) {
  const bi = Math.floor((x - centre[0] + extent[0]) / step[0] / BLOCK);
  const bj = Math.floor((y - centre[1] + extent[1]) / step[1] / BLOCK);
  const bk = Math.floor((z - centre[2] + extent[2]) / step[2] / BLOCK);
  if (bi < 0 || bj < 0 || bk < 0 || bi >= blocks || bj >= blocks || bk >= blocks) return allIndices;
  return blockLists[bi + bj * blocks + bk * blocks * blocks];
}

function buildBody(material: THREE.Material) {
  const mc = new MarchingCubes(SIZE, material, false, false, 420_000);
  mc.isolation = 0;
  const f = mc.field;
  const half = Math.hypot(step[0], step[1], step[2]) * BLOCK / 2;
  for (let bk = 0; bk < blocks; bk++) for (let bj = 0; bj < blocks; bj++) for (let bi = 0; bi < blocks; bi++) {
    const bx = centre[0] - extent[0] + (bi + .5) * BLOCK * step[0];
    const by = centre[1] - extent[1] + (bj + .5) * BLOCK * step[1];
    const bz = centre[2] - extent[2] + (bk + .5) * BLOCK * step[2];
    const list = candidates(bx, by, bz - bend(by), half + .16);
    blockLists[bi + bj * blocks + bk * blocks * blocks] = list;
    let fill: number | undefined;
    if (!list.length) fill = -.1;
    else {
      const d = field(bx, by, bz, list, false);
      if (Math.abs(d) > half + .03) fill = -d;
    }
    for (let k = bk * BLOCK; k < bk * BLOCK + BLOCK; k++) {
      const z = centre[2] + (k / SIZE * 2 - 1) * extent[2];
      for (let j = bj * BLOCK; j < bj * BLOCK + BLOCK; j++) {
        const y = centre[1] + (j / SIZE * 2 - 1) * extent[1];
        let index = k * SIZE * SIZE + j * SIZE + bi * BLOCK;
        for (let i = bi * BLOCK; i < bi * BLOCK + BLOCK; i++) {
          f[index++] = fill ?? -field(centre[0] + (i / SIZE * 2 - 1) * extent[0], y, z, list, true);
        }
      }
    }
  }
  mc.update();
  const count = mc.count;
  const positions = mc.positionArray.slice(0, count * 3);
  const normals = mc.normalArray.slice(0, count * 3);
  mc.geometry.dispose();
  for (let v = 0; v < count; v++) {
    for (let a = 0; a < 3; a++) {
      positions[v * 3 + a] = centre[a] + positions[v * 3 + a] * extent[a];
      normals[v * 3 + a] /= extent[a];
    }
    const l = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]) || 1;
    for (let a = 0; a < 3; a++) normals[v * 3 + a] /= l;
  }

  // Per-vertex: field-based ambient occlusion, flesh mask and flesh pigment.
  const colors = new Float32Array(count * 3);
  const fleshMask = new Float32Array(count);
  const occlusion = new Float32Array(count);
  const pale = new THREE.Color(0xa99f8d), grey = new THREE.Color(0x7d7b68), lichen = new THREE.Color(0x9c973f);
  const bruise = new THREE.Color(0x6c4553), crevice = new THREE.Color(0x3a2729), tint = new THREE.Color();
  for (let v = 0; v < count; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2];
    let occ = 0, weight = 1, total = 0;
    for (const h of [.008, .018, .032, .05, .075]) {
      const sx = x + nx * h, sy = y + ny * h, sz = z + nz * h;
      const d = field(sx, sy, sz, listAt(sx, sy, sz), true);
      occ += Math.max(0, h - d) / h * weight;
      total += weight;
      weight *= .72;
    }
    occlusion[v] = .22 + .78 * (1 - clamp01(occ / total * 1.5)) ** 1.6;
    field(x, y, z, listAt(x, y, z), false);
    fleshMask[v] = lastFlesh;
    const n1 = vnoise(x * 6, y * 6, z * 6), n2 = vnoise(x * 18 + 3, y * 18, z * 18), n3 = vnoise(x * 9 + 5, y * 9, z * 9);
    const groove = clamp01(fleshDetail(x, y, z) / .009);
    tint.copy(pale).lerp(grey, n1 * .7)
      .lerp(lichen, smooth(.55, .8, n2 * .6 + n1 * .4) * .42)
      .lerp(bruise, smooth(.55, .85, n3) * .45 + (1 - occlusion[v]) * .35)
      .lerp(crevice, groove * .55);
    tint.toArray(colors, v * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("flesh", new THREE.BufferAttribute(fleshMask, 1));
  geometry.setAttribute("ao", new THREE.BufferAttribute(occlusion, 1));
  return new THREE.Mesh(geometry, material);
}

// An armour plate is the shell between two offsets of the body, cut by an ellipsoid region.
interface Plate { c: Vec; r: Vec; inner?: number; outer?: number; groove?: number }
function buildPlate({ c, r, inner = .004, outer = .015, groove }: Plate, material: THREE.Material) {
  const size = 64;
  const reach = Math.max(...r) + .04;
  const list = candidates(c[0], c[1], c[2], reach * 1.8 + .1);
  const region = { ax: c[0], ay: c[1], az: c[2], rx: r[0], ry: r[1], rz: r[2], cone: false } as Prim;
  const regionDistance = (x: number, y: number, z: number) => primDistance(region, x, y, z - bend(y));
  const box = bent(c);
  const plateField = (x: number, y: number, z: number) => {
    const body = field(x, y, z, list, false);
    let top = outer;
    if (groove !== undefined) top -= .007 * (1 - smooth(.002, .006, Math.abs(y - c[1] - groove)));
    const shell = Math.max(body - top, inner - body);
    return smax(shell, regionDistance(x, y, z), .003);
  };
  const mc = new MarchingCubes(size, material, false, false, 60_000);
  mc.isolation = 0;
  let index = 0;
  for (let k = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    mc.field[index++] = -plateField(box[0] + (i / size * 2 - 1) * reach, box[1] + (j / size * 2 - 1) * reach, box[2] + (k / size * 2 - 1) * reach);
  }
  mc.update();
  const count = mc.count;
  const positions = mc.positionArray.slice(0, count * 3);
  const normals = mc.normalArray.slice(0, count * 3);
  mc.geometry.dispose();
  const colors = new Float32Array(count * 3);
  const paint = new THREE.Color(0x325f94), grime = new THREE.Color(0x6b6640), bare = new THREE.Color(0x9ea6aa), tint = new THREE.Color();
  for (let v = 0; v < count; v++) {
    for (let a = 0; a < 3; a++) positions[v * 3 + a] = box[a] + positions[v * 3 + a] * reach;
    const l = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]) || 1;
    for (let a = 0; a < 3; a++) normals[v * 3 + a] /= l;
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const n = vnoise(x * 14, y * 14, z * 14), fine = vnoise(x * 70, y * 70, z * 70);
    const rim = smooth(-.005, 0, regionDistance(x, y, z));
    tint.copy(paint).multiplyScalar(.88 + n * .18)
      .lerp(grime, smooth(.8, .97, n * .6 + fine * .4) * .3)
      .lerp(bare, rim * smooth(.55, .8, fine) * .35);
    tint.toArray(colors, v * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return new THREE.Mesh(geometry, material);
}

// Tapered tube with a per-vertex colour ramp from root to tip.
function tube(points: [number, number, number, number][], material: THREE.Material, root: number, tip: number) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z + bend(y))));
  const segments = 64, sides = 18;
  const frames = curve.computeFrenetFrames(segments, false);
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const a = new THREE.Color(root), b = new THREE.Color(tip), tint = new THREE.Color();
  for (let ring = 0; ring <= segments; ring++) {
    const t = ring / segments;
    const centreAt = curve.getPointAt(t);
    const at = t * (points.length - 1);
    const span = Math.min(points.length - 2, Math.floor(at));
    const radius = Math.max(.0015, points[span][3] + (points[span + 1][3] - points[span][3]) * (at - span));
    for (let side = 0; side <= sides; side++) {
      const angle = side / sides * Math.PI * 2;
      const flute = 1 + Math.cos(angle * 3 + t * 5) * .05;
      const p = centreAt.clone()
        .addScaledVector(frames.normals[ring], Math.cos(angle) * radius * flute)
        .addScaledVector(frames.binormals[ring], Math.sin(angle) * radius * .8 * flute);
      positions.push(p.x, p.y, p.z);
      tint.copy(a).lerp(b, smooth(0, .75, t + Math.sin(angle * 2) * .05)).toArray(colors, colors.length);
      if (ring < segments && side < sides) {
        const i = ring * (sides + 1) + side;
        indices.push(i, i + 1, i + sides + 1, i + sides + 1, i + 1, i + sides + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

// ---------- materials ----------
const shaderNoise = `
  varying float vFlesh;
  varying float vAo;
  varying vec3 vObj;
  float h3(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float weave(vec3 p) {
    vec3 q = p * 560.;
    return abs(sin(q.x + q.z * .7 + q.y * .5)) * abs(sin(q.y - q.x * .3));
  }
  float wrinkles(vec3 p) {
    vec3 q = p * 95. + vec3(vn(p * 24.), vn(p * 24. + 7.), vn(p * 24. + 13.)) * 2.6;
    float h = -pow(1. - abs(sin(q.x + q.y * .7 + q.z * .4)), 5.);
    h -= .5 * pow(1. - abs(sin(q.y * 2.3 - q.z * 1.7 + q.x * .3)), 7.);
    h += (vn(p * 300.) - .5) * .6 + (vn(p * 900.) - .5) * .25;
    return h;
  }
`;
const bodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, roughness: .45, clearcoat: .85, clearcoatRoughness: .22,
  sheen: .35, sheenColor: new THREE.Color(0x76626b), sheenRoughness: .5,
  bumpMap: new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1), bumpScale: 1,
});
bodyMaterial.bumpMap!.needsUpdate = true;
bodyMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
      attribute float flesh; attribute float ao;
      varying float vFlesh; varying float vAo; varying vec3 vObj;`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
      vFlesh = flesh; vAo = ao; vObj = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${shaderNoise}`)
    .replace("#include <bumpmap_pars_fragment>", THREE.ShaderChunk.bumpmap_pars_fragment.replace(
      /vec2 dHdxy_fwd\(\) \{[\s\S]*?\n\t\}/,
      `vec2 dHdxy_fwd() {
        float h = mix(weave(vObj) * .00035, wrinkles(vObj) * .0016, vFlesh);
        return vec2(dFdx(h), dFdy(h));
      }`,
    ))
    .replace("#include <color_fragment>", `
      vec3 suitColour = vec3(.028, .031, .035) * (.75 + .5 * weave(vObj));
      diffuseColor.rgb = mix(suitColour, vColor.rgb, vFlesh) * vAo;
    `)
    .replace("#include <roughnessmap_fragment>", `
      float roughnessFactor = mix(.5 - .16 * weave(vObj), .28 + .3 * vn(vObj * 45.), vFlesh);
    `)
    .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat *= mix(.3, 1., vFlesh) * vAo;
      #endif`)
    .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse *= vAo;
      reflectedLight.indirectSpecular *= vAo * vAo;`);
};
const plateMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, metalness: .15, roughness: .5, clearcoat: .45, clearcoatRoughness: .3, envMapIntensity: .45,
});
const boneMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, roughness: .38, clearcoat: .5, clearcoatRoughness: .3,
});

// ---------- scene ----------
const canvas = document.querySelector("canvas")!;
const status = document.querySelector<HTMLElement>("#status")!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .26;
scene.add(new THREE.HemisphereLight(0xb9c8da, 0x2c2a27, .45));
const key = new THREE.DirectionalLight(0xf4eee2, 3.6);
key.position.set(-2.2, 3.2, 2.6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 2.4, bottom: -.4, near: .5, far: 9 });
key.shadow.normalBias = .02;
const rimRight = new THREE.DirectionalLight(0xa6c8f2, 5);
rimRight.position.set(2.4, 2.6, -2.4);
const rimLeft = new THREE.DirectionalLight(0x93b4dc, 2.6);
rimLeft.position.set(-2.8, 1.8, -2);
const fill = new THREE.DirectionalLight(0xa8bfd8, .5);
fill.position.set(2.5, 1.2, 2.5);
scene.add(key, rimRight, rimLeft, fill);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: .4 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(28, 1, .05, 30);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const views: Record<string, [Vec, Vec]> = {
  three: [[-1.6, 1.25, 4.1], [.1, 1.02, .05]],
  front: [[0, 1.15, 4.6], [.1, 1.02, 0]],
  side: [[4.5, 1.2, .4], [.05, 1.02, .05]],
  back: [[.8, 1.35, -4.4], [.1, 1.02, 0]],
  close: [[-.65, 1.6, 1.75], [.06, 1.42, .1]],
};
function setView(name: string) {
  const [position, target] = views[name];
  camera.position.set(...position);
  controls.target.set(...target);
  controls.update();
  document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === name)));
}
document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view!)));
setView(new URLSearchParams(location.search).get("view") ?? "three");

function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

function build() {
  const started = performance.now();
  const figure = new THREE.Group();
  figure.add(buildBody(bodyMaterial));
  const plates: Plate[] = [
    { c: [-.3, 1.6, .03], r: [.11, .1, .13], groove: -.02 },
    { c: [-.335, 1.12, .15], r: [.06, .1, .065], groove: .02 },
    { c: [-.19, .76, .12], r: [.11, .19, .085], outer: .019, groove: .02 },
    { c: [-.19, .55, .13], r: [.06, .06, .05], outer: .017 },
    { c: [-.205, .3, .09], r: [.07, .17, .06], groove: -.03 },
    { c: [.18, .55, .07], r: [.06, .06, .05], outer: .017 },
    { c: [.215, .3, 0], r: [.07, .16, .06], groove: .02 },
    { c: [.22, .82, .02], r: [.06, .12, .08] },
    { c: [-.17, 1.48, .16], r: [.07, .08, .06] },
    ...legs.map(({ toe }): Plate => ({ c: add(toe, [0, .015, -.03]), r: [.065, .045, .085], outer: .016 })),
  ];
  for (const plate of plates) figure.add(buildPlate(plate, plateMaterial));
  talonRoots.forEach((root, i) => {
    const length = [1, 1.18, 1.1, .9][i];
    const spread = (i - 1.5) * .03;
    figure.add(tube([
      [root[0], root[1], root[2], .021],
      [root[0] + spread + .01, root[1] - .12 * length, root[2] + .06, .019],
      [root[0] + spread * 1.6 + .025, root[1] - .27 * length, root[2] + .07, .014],
      [root[0] + spread * 2 + .02, root[1] - .41 * length, root[2] + .03, .008],
      [root[0] + spread * 2.2, root[1] - .5 * length, root[2] - .04, .002],
    ], boneMaterial, 0x4a2c27, 0xdad0bd));
  });
  figure.add(tube([[.05, 1.68, .22, .02], [.09, 1.76, .26, .013], [.13, 1.83, .28, .008], [.16, 1.87, .28, .005]],
    boneMaterial, 0x3a2a2a, 0x6e5a4e));
  figure.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true;
  });
  scene.add(figure);
  status.textContent = `Built in ${((performance.now() - started) / 1000).toFixed(1)} s`;
  document.body.dataset.ready = "true";
}
requestAnimationFrame(() => setTimeout(build, 30));
