// Bakes the sculpted combat form (src/combatsculpt.ts) into the light mesh the game loads.
// Run: npm run bake:combatform
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";
import { buildPlate, buildStalk, buildTalons, meshBody, nearestPart, PLATES, shadeBody } from "../src/combatsculpt.ts";

const BODY_TRIANGLES = 14_000;
/** Height on the left arm where it can be shot off. */
const SEVER_Y = 1.36;

interface Mesh { positions: Float32Array; normals: Float32Array; colors?: Float32Array; indices: Uint32Array }

/** Join coincident vertices of a triangle soup (or indexed mesh) so it can be simplified. */
function weld(positions: ArrayLike<number>, normals: ArrayLike<number>, colors?: ArrayLike<number>, index?: ArrayLike<number>): Mesh {
  const seen = new Map<string, number>();
  const p: number[] = [], n: number[] = [], c: number[] = [], indices: number[] = [];
  const count = index ? index.length : positions.length / 3;
  for (let i = 0; i < count; i++) {
    const v = index ? index[i]! : i;
    const key = `${Math.round(positions[v * 3]! * 2e4)},${Math.round(positions[v * 3 + 1]! * 2e4)},${Math.round(positions[v * 3 + 2]! * 2e4)}`;
    let at = seen.get(key);
    if (at === undefined) {
      at = p.length / 3;
      seen.set(key, at);
      for (let a = 0; a < 3; a++) {
        p.push(positions[v * 3 + a]!);
        n.push(normals[v * 3 + a]!);
        if (colors) c.push(colors[v * 3 + a]!);
      }
    }
    indices.push(at);
  }
  const clean: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, d] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    if (a !== b && b !== d && a !== d) clean.push(a, b, d);
  }
  return {
    positions: new Float32Array(p), normals: new Float32Array(n),
    colors: colors ? new Float32Array(c) : undefined, indices: new Uint32Array(clean),
  };
}

/** Keep only the listed triangles, renumbering the vertices they use. */
function subset(mesh: Mesh, indices: Uint32Array): Mesh {
  const remap = new Map<number, number>();
  const out = indices.map((v) => {
    let at = remap.get(v);
    if (at === undefined) remap.set(v, (at = remap.size));
    return at;
  });
  const pick = (from: Float32Array) => {
    const to = new Float32Array(remap.size * 3);
    for (const [v, at] of remap) to.set(from.subarray(v * 3, v * 3 + 3), at * 3);
    return to;
  };
  return { positions: pick(mesh.positions), normals: pick(mesh.normals), colors: mesh.colors && pick(mesh.colors), indices: out };
}

function simplify(mesh: Mesh, triangles: number): Mesh {
  if (mesh.indices.length / 3 <= triangles) return mesh;
  const [indices] = MeshoptSimplifier.simplifyWithAttributes(
    mesh.indices, mesh.positions, 3, mesh.normals, 3, [.4, .4, .4], null, triangles * 3, 1,
  );
  return subset(mesh, indices);
}

const smooth = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

await MeshoptSimplifier.ready;

console.log("sculpting body…");
const soup = meshBody();
const body = simplify(weld(soup.positions, soup.normals), BODY_TRIANGLES);
const shading = shadeBody(body.positions, body.normals);
body.colors = shading.colors;

const plates = PLATES.map((plate) => {
  const g = buildPlate(plate);
  const mesh = weld(g.attributes.position!.array, g.attributes.normal!.array, g.attributes.color!.array);
  return simplify(mesh, 240);
});
const bones = (list: THREE.BufferGeometry[]) => list.map((g): Mesh => ({
  positions: g.attributes.position!.array as Float32Array,
  normals: g.attributes.normal!.array as Float32Array,
  colors: g.attributes.color!.array as Float32Array,
  indices: new Uint32Array(g.index!.array),
}));

function join(meshes: Mesh[]): Mesh {
  const total = meshes.reduce((n, m) => n + m.positions.length, 0);
  const out = { positions: new Float32Array(total), normals: new Float32Array(total), colors: new Float32Array(total) };
  const indices: number[] = [];
  let offset = 0;
  for (const m of meshes) {
    out.positions.set(m.positions, offset);
    out.normals.set(m.normals, offset);
    out.colors.set(m.colors!, offset);
    for (const i of m.indices) indices.push(i + offset / 3);
    offset += m.positions.length;
  }
  return { ...out, indices: new Uint32Array(indices) };
}

// Split the body into what stays and the arm that can be shot off.
const onArm: boolean[] = [];
for (let v = 0; v < body.positions.length / 3; v++) {
  const [x, y, z] = [body.positions[v * 3]!, body.positions[v * 3 + 1]!, body.positions[v * 3 + 2]!];
  onArm.push(y < SEVER_Y && nearestPart(x, y, z) === "armL");
}
const torsoTriangles: number[] = [], armTriangles: number[] = [];
for (let t = 0; t < body.indices.length; t += 3) {
  const tri = [body.indices[t]!, body.indices[t + 1]!, body.indices[t + 2]!];
  (tri.filter((v) => onArm[v]).length >= 2 ? armTriangles : torsoTriangles).push(...tri);
}
const bodyPart = (triangles: number[]) => {
  const mesh = subset(body, new Uint32Array(triangles));
  // subset() numbers vertices in order of first use: mirror that for the per-vertex shading.
  const order = [...new Set(triangles)];
  return { mesh, flesh: order.map((v) => shading.flesh[v]!), ao: order.map((v) => shading.ao[v]!) };
};
const torso = bodyPart(torsoTriangles), arm = bodyPart(armTriangles);

/** Signed leg weight per vertex: negative swings with the right hip, positive with the left. */
function legWeights({ positions }: Mesh): number[] {
  return Array.from({ length: positions.length / 3 }, (_, v) => {
    const [x, y, z] = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    const part = y < 1.02 ? nearestPart(x, y, z) : "body";
    if (y >= 1.02 || part === "armR" || part === "armL") return 0;
    return Math.sign(x) * (1 - smooth(.78, 1.02, y)) * smooth(0, .06, Math.abs(x));
  });
}

const stalk = join(bones([buildStalk(12, 6)]));
const talons = join(bones(buildTalons(14, 6)));
const torsoPlates = join(plates);

// File layout: u32 header length, JSON header, then 4-byte aligned arrays.
const chunks: Uint8Array[] = [];
let size = 0;
function add(array: Int16Array | Uint16Array | Int8Array | Uint8Array): number {
  const at = size;
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  padded.set(bytes);
  chunks.push(padded);
  size += padded.length;
  return at;
}
const POSITION_SCALE = 2.5 / 32767;
function pack(name: string, mesh: Mesh, extra: { flesh?: number[]; ao?: number[]; leg?: number[] } = {}) {
  const byte = (list?: number[]) => list && add(Uint8Array.from(list, (v) => Math.round(v * 255)));
  return {
    name,
    vertices: mesh.positions.length / 3,
    indices: mesh.indices.length,
    position: add(Int16Array.from(mesh.positions, (v) => Math.round(v / POSITION_SCALE))),
    normal: add(Int8Array.from(mesh.normals, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 127))),
    color: add(Uint16Array.from(mesh.colors!, (v) => Math.round(Math.max(0, Math.min(1, v)) * 65535))),
    index: add(Uint16Array.from(mesh.indices)),
    flesh: byte(extra.flesh),
    ao: byte(extra.ao),
    leg: extra.leg && add(Int8Array.from(extra.leg, (v) => Math.round(v * 127))),
  };
}
const meshes = [
  pack("torso-body", torso.mesh, { flesh: torso.flesh, ao: torso.ao, leg: legWeights(torso.mesh) }),
  pack("torso-plate", torsoPlates, { leg: legWeights(torsoPlates) }),
  pack("torso-bone", stalk, { leg: legWeights(stalk) }),
  pack("arm-body", arm.mesh, { flesh: arm.flesh, ao: arm.ao }),
  pack("arm-bone", talons),
];
let header = JSON.stringify({ positionScale: POSITION_SCALE, meshes });
header += " ".repeat((4 - (header.length % 4)) % 4);
const length = new Uint8Array(new Uint32Array([header.length]).buffer);
const file = Buffer.concat([length, Buffer.from(header), ...chunks]);
writeFileSync(new URL("../src/combatform.bin", import.meta.url), file);
for (const m of meshes) console.log(`${m.name}: ${m.indices / 3} triangles, ${m.vertices} vertices`);
console.log(`src/combatform.bin ${(file.length / 1024).toFixed(0)} KB`);
