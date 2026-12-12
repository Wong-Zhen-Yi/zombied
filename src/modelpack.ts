/**
 * Optional enemy model pack: loads the .rmf files from the repo's model folder as they are and
 * uses them in place of the built-in bodies. Kinds without a file, or a missing folder, keep the
 * built-in body. The files hold no textures or animations: materials are made here from each
 * material's name and tint, and the bodies stay in their bind pose.
 */
import * as THREE from "three";
import { parasiteFleshMaps } from "./textures";
import type { InfectedKind } from "./types";

const URLS = import.meta.glob<string>("../*_forms/*.rmf", { query: "?url", import: "default", eager: true });

/** File name endings for each kind. Several endings give several looks. */
const FILES: Partial<Record<InfectedKind, string[]>> = {
  infection: ["infection"],
  combat: ["_human", "_elite", "_brute"],
  stalker: ["stalker"],
  ranged: ["ranged"],
  carrier: ["carrier"],
  pure: ["tank"],
};

interface Part { region: string; base: boolean; geometry: THREE.BufferGeometry; material: THREE.Material }
interface Model { parts: Part[]; height: number; halfWidth: number; hand: THREE.Vector3 }
const models = new Map<InfectedKind, Model[]>();

// ---------- file reading ----------

interface Chunk { tag: string; start: number; end: number }

class Reader {
  readonly buffer: ArrayBuffer;
  readonly view: DataView;
  constructor(buffer: ArrayBuffer) {
    this.buffer = buffer;
    this.view = new DataView(buffer);
  }
  u32(at: number): number { return this.view.getUint32(at, true); }
  i32(at: number): number { return this.view.getInt32(at, true); }
  f32(at: number): number { return this.view.getFloat32(at, true); }
  text(at: number, length: number): string {
    return new TextDecoder().decode(new Uint8Array(this.buffer, at, length));
  }

  /** Each chunk is a 4-character tag, the absolute end offset, then the payload. */
  chunks(start: number, end: number): Chunk[] {
    const out: Chunk[] = [];
    for (let at = start; at + 8 <= end;) {
      const next = this.u32(at + 4);
      if (next < at + 8 || next > end) throw new Error(`bad chunk at ${at}`);
      out.push({ tag: this.text(at, 4), start: at + 8, end: next });
      at = next;
    }
    return out;
  }

  /** Items of the child list of one type ("list" chunks start with the item tag and a count). */
  list(parent: Chunk[], type: string): Chunk[] {
    const list = parent.find((c) => c.tag === "list" && this.text(c.start, 4) === type);
    return list ? this.chunks(list.start + 8, list.end) : [];
  }

  children(chunk: Chunk): Chunk[] { return this.chunks(chunk.start, chunk.end); }
  attr(chunk: Chunk): number { return this.children(chunk).find((c) => c.tag === "ATTR")!.start; }
}

/** Triangle strip with degenerate joins to a triangle list. */
function unstrip(strip: Uint8Array | Uint16Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + 2 < strip.length; i++) {
    const a = strip[i]!, b = strip[i + 1]!, c = strip[i + 2]!;
    if (a === b || b === c || a === c) continue;
    if (i % 2) out.push(b, a, c);
    else out.push(a, b, c);
  }
  return out;
}

const materialCache = new Map<string, THREE.Material>();

function material(name: string, tints: Map<string, THREE.Color>): THREE.Material {
  let found = materialCache.get(name);
  if (found) return found;
  const maps = parasiteFleshMaps();
  const armour = name.includes("armour");
  const growth = name.includes("frond");
  const color = armour ? 0x4d5660 : growth ? 0x5a2620 : name.includes("damaged") ? 0x7d5a44 : 0x8c805a;
  const glow = tints.get("self_illum");
  found = new THREE.MeshStandardMaterial({
    color,
    roughness: armour ? 0.45 : 0.72,
    metalness: armour ? 0.55 : 0,
    normalMap: armour ? null : maps.normalMap,
    emissive: growth && glow ? glow : new THREE.Color(0),
    emissiveIntensity: 0.35,
    side: growth ? THREE.DoubleSide : THREE.FrontSide,
  });
  found.userData.shared = true;
  materialCache.set(name, found);
  return found;
}

function parse(buffer: ArrayBuffer): Model {
  const r = new Reader(buffer);
  if (r.text(0, 4) !== "RMF!") throw new Error("not an RMF file");
  const top = r.chunks(12, r.u32(4));

  const strings: string[] = [];
  const table = top.find((c) => c.tag === "STRS")!;
  for (let i = 0, at = table.start + 4; i < r.u32(table.start); i++) {
    const length = r.u32(at);
    strings.push(r.text(at + 4, length));
    at += 4 + length;
  }
  const name = (at: number) => strings[r.u32(at)]!;

  const materials = r.list(top, "MATL").map((chunk) => {
    const tints = new Map<string, THREE.Color>();
    for (const tint of r.list(r.children(chunk), "TINT")) {
      const at = r.attr(tint);
      const [red, green, blue] = new Uint8Array(buffer, at + 8, 3);
      tints.set(name(at), new THREE.Color().setRGB(red! / 255, green! / 255, blue! / 255, THREE.SRGBColorSpace));
    }
    return material(name(r.attr(chunk)), tints);
  });

  const vertexBuffers = r.list(top, "VBUF").map((chunk) => {
    const count = r.u32(chunk.start);
    const streams = r.chunks(chunk.start + 4, chunk.end);
    // Stream payloads begin with a 4-byte format id.
    const stream = (tag: string) => streams.find((c) => c.tag === tag)!.start + 4;
    return { count, position: stream("POSN"), normal: stream("NORM"), uv: stream("TEXC") };
  });
  const indexBuffers = r.list(top, "IBUF").map((chunk) => {
    // Layout, then bytes per index (1 for small meshes), then the count.
    const width = r.view.getUint8(chunk.start + 1);
    const data = buffer.slice(chunk.start + 6, chunk.start + 6 + r.u32(chunk.start + 2) * width);
    return width === 1 ? new Uint8Array(data) : new Uint16Array(data);
  });

  const model = r.children(r.list(top, "MODL")[0]!);
  const meshes = r.list(model, "MESH");
  const parts: Part[] = [];
  const bounds = new THREE.Box3();
  const hand = new THREE.Vector3();

  for (const region of r.list(model, "REGN")) {
    const regionName = name(r.attr(region));
    const permutations = r.list(r.children(region), "PERM");
    const baseIndex = Math.max(0, permutations.findIndex((p) => /^(base|standard)$/.test(name(r.attr(p)))));
    permutations.forEach((permutation, index) => {
      const at = r.attr(permutation);
      const first = r.i32(at + 5), count = r.i32(at + 9);
      for (const mesh of meshes.slice(first, first + count)) {
        const info = r.attr(mesh);
        const vb = vertexBuffers[r.u32(info)]!;
        const strip = indexBuffers[r.u32(info + 4)]!;
        // Positions are 0..1 shorts inside a box: three scale rows, then the minimum corner.
        const m = Array.from({ length: 12 }, (_, i) => r.f32(info + 12 + i * 4));
        const scale = [m[0]!, m[4]!, m[8]!], min = [m[9]!, m[10]!, m[11]!];
        const position = new Float32Array(vb.count * 3);
        const normal = new Float32Array(vb.count * 3);
        const uv = new Float32Array(vb.count * 2);
        for (let v = 0; v < vb.count; v++) {
          for (let axis = 0; axis < 3; axis++) {
            // Source axes are x forward, y left, z up; the game wants x left, y up, z forward.
            const to = v * 3 + ((axis + 2) % 3);
            position[to] = min[axis]! + (r.view.getUint16(vb.position + v * 8 + axis * 2, true) / 65535) * scale[axis]!;
            normal[to] = r.view.getInt16(vb.normal + v * 8 + axis * 2, true) / 32767;
          }
          uv[v * 2] = r.view.getUint16(vb.uv + v * 4, true) / 65535;
          uv[v * 2 + 1] = r.view.getUint16(vb.uv + v * 4 + 2, true) / 65535;
        }
        for (const segment of r.list(r.children(mesh), "MSEG")) {
          const s = r.attr(segment);
          const start = r.u32(s), length = r.u32(s + 4);
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
          geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
          geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
          geometry.setIndex(unstrip(strip.subarray(start, start + length)));
          geometry.userData.shared = true;
          parts.push({ region: regionName, base: index === baseIndex, geometry, material: materials[r.u32(s + 8)]! });
        }
        if (index !== baseIndex) continue;
        const point = new THREE.Vector3();
        for (let v = 0; v < vb.count; v++) bounds.expandByPoint(point.fromArray(position, v * 3));
        if (regionName === "r_arm") {
          // The carried-gun mount: the middle of the lowest tenth of the right arm.
          const points = Array.from({ length: vb.count }, (_, v) => new THREE.Vector3().fromArray(position, v * 3));
          points.sort((a, b) => a.y - b.y);
          const low = points.slice(0, Math.ceil(vb.count / 10));
          for (const p of low) hand.addScaledVector(p, 1 / low.length);
        }
      }
    });
  }
  return {
    parts,
    height: bounds.max.y,
    halfWidth: Math.max(bounds.max.x, -bounds.min.x),
    hand,
  };
}

export async function loadModelPack(): Promise<void> {
  const entries = Object.entries(FILES) as [InfectedKind, string[]][];
  await Promise.all(entries.map(async ([kind, endings]) => {
    const loaded: Model[] = [];
    for (const ending of endings) {
      const url = Object.entries(URLS).find(([path]) => path.endsWith(`${ending}.rmf`))?.[1];
      if (!url) continue;
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        loaded.push(parse(await response.arrayBuffer()));
      } catch (error) {
        console.warn(`model pack: ${ending}`, error);
      }
    }
    if (loaded.length) models.set(kind, loaded);
  }));
}

let next = 0;

/** A body from the pack, or undefined when the pack has nothing for this kind. */
export function makePackBody(kind: InfectedKind, radius: number, height: number): THREE.Group | undefined {
  const looks = models.get(kind);
  if (!looks) return undefined;
  const model = looks[next++ % looks.length]!;
  const group = new THREE.Group();
  group.name = `flood-${kind}`;
  const rig = new THREE.Group();
  // Fit the height, but keep wide shapes within reach of their collision circle.
  const scale = Math.min(height / model.height, (radius * 3) / model.halfWidth);
  rig.scale.setScalar(scale);
  group.add(rig);

  // An arm that can be shot off swaps to its damaged variant (see View3D).
  const arm = new THREE.Group();
  arm.name = "blade-arm";
  const stump = new THREE.Group();
  stump.name = "arm-stump";
  stump.visible = false;
  const shootable = model.parts.some((p) => p.region === "l_arm" && !p.base);
  for (const part of model.parts) {
    const mesh = () => new THREE.Mesh(part.geometry, part.material);
    if (part.region === "l_arm" && shootable) (part.base ? arm : stump).add(mesh());
    else if (part.base) rig.add(mesh());
  }
  if (shootable) rig.add(arm, stump);
  if (model.hand.lengthSq() > 0) group.userData.gunMount = model.hand.clone().multiplyScalar(scale);
  return group;
}
