/**
 * The in-game combat form: the sculpted body from combatsculpt.ts, baked to combatform.bin.
 * Legs are skinned to two hip bones so it walks; the clawed left arm is its own group so it can
 * be shot off. Geometry and materials are shared by every instance.
 */
import * as THREE from "three";
import combatFormUrl from "./combatform.bin?url";
import { bodyMaterial, boneMaterial, plateMaterial } from "./combatmaterials";

/** Game units per model metre: the growth reaches the combat form's 50-unit height. */
const UNITS = 50 / 1.8;
const CANON_RADIUS = 12;
const CANON_HEIGHT = 50;
/** The hunch puts the chest ahead of the feet; pull the figure back over its collision circle. */
const BACK = 0.08;

interface Entry {
  name: string;
  vertices: number;
  indices: number;
  position: number;
  normal: number;
  color: number;
  index: number;
  flesh?: number;
  ao?: number;
  leg?: number;
}

interface Part { name: string; geometry: THREE.BufferGeometry; material: THREE.Material }

let parts: Part[] | undefined;
let stump: THREE.BufferGeometry | undefined;

export function combatFormReady(): boolean {
  return !!parts;
}

export async function loadCombatForm(): Promise<void> {
  const response = await fetch(combatFormUrl);
  if (!response.ok) throw new Error(`combat form: HTTP ${response.status}`);
  const buffer = await response.arrayBuffer();
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength))) as {
    positionScale: number;
    meshes: Entry[];
  };
  const base = 4 + headerLength;
  const materials: Record<string, THREE.Material> = { body: bodyMaterial, plate: plateMaterial, bone: boneMaterial };
  // Wrinkle heights are authored in metres; the model is drawn UNITS times larger.
  bodyMaterial.bumpScale = UNITS;
  for (const material of Object.values(materials)) material.userData.shared = true;

  parts = header.meshes.map((m) => {
    const geometry = new THREE.BufferGeometry();
    const n = m.vertices;
    const position = Float32Array.from(new Int16Array(buffer, base + m.position, n * 3), (v) => v * header.positionScale);
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(buffer, base + m.normal, n * 3), 3, true));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Uint16Array(buffer, base + m.color, n * 3), 3, true));
    if (m.flesh !== undefined) geometry.setAttribute("flesh", new THREE.BufferAttribute(new Uint8Array(buffer, base + m.flesh, n), 1, true));
    if (m.ao !== undefined) geometry.setAttribute("ao", new THREE.BufferAttribute(new Uint8Array(buffer, base + m.ao, n), 1, true));
    if (m.leg !== undefined) {
      // Bones: 0 root, 1 right hip, 2 left hip.
      const leg = new Int8Array(buffer, base + m.leg, n);
      const skinIndex = new Uint8Array(n * 4);
      const skinWeight = new Float32Array(n * 4);
      for (let v = 0; v < n; v++) {
        const w = Math.abs(leg[v]!) / 127;
        skinIndex[v * 4 + 1] = leg[v]! < 0 ? 1 : 2;
        skinWeight[v * 4] = 1 - w;
        skinWeight[v * 4 + 1] = w;
      }
      geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
      geometry.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
    }
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(buffer, base + m.index, m.indices), 1));
    geometry.userData.shared = true;
    return { name: m.name, geometry, material: materials[m.name.split("-")[1]!]! };
  });
  stump = stumpGeometry();
}

/** Raw flesh hidden inside the shoulder, showing once the arm is gone. */
function stumpGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(0.075, 14, 10);
  geometry.scale(1, 0.7, 1);
  geometry.translate(0.355, 1.37, 0.09);
  const n = geometry.attributes.position!.count;
  const wound = new THREE.Color(0x4a1c1c);
  const color = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) wound.toArray(color, v * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geometry.setAttribute("flesh", new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  geometry.setAttribute("ao", new THREE.BufferAttribute(new Float32Array(n).fill(0.8), 1));
  geometry.userData.shared = true;
  return geometry;
}

export function makeCombatBody(radius: number, height: number): THREE.Group {
  if (!parts || !stump) throw new Error("combat form not loaded");
  const rig = new THREE.Group();
  const root = new THREE.Bone();
  const hips = [-0.1, 0.1].map((x) => {
    const hip = new THREE.Bone();
    hip.position.set(x, 0.97, -0.02);
    root.add(hip);
    return hip;
  });
  rig.add(root);
  const arm = new THREE.Group();
  arm.name = "blade-arm";
  const skinned: THREE.SkinnedMesh[] = [];
  for (const part of parts) {
    if (part.name.startsWith("arm-")) {
      arm.add(new THREE.Mesh(part.geometry, part.material));
      continue;
    }
    const mesh = new THREE.SkinnedMesh(part.geometry, part.material);
    // Covers the whole stride, so three.js never has to measure the posed vertices.
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0.1), 1.5);
    skinned.push(mesh);
    rig.add(mesh);
  }
  rig.add(arm, new THREE.Mesh(stump, bodyMaterial));
  rig.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([root, ...hips]);
  for (const mesh of skinned) mesh.bind(skeleton, mesh.matrixWorld);

  const wide = radius / CANON_RADIUS;
  const tall = height / CANON_HEIGHT;
  const jitter = 0.96 + Math.random() * 0.08;
  rig.scale.set(UNITS * wide * jitter, UNITS * tall * jitter, UNITS * wide * jitter);
  rig.position.z = -BACK * UNITS * wide;

  const group = new THREE.Group();
  group.name = "flood-combat";
  group.add(rig);
  group.userData.legs = hips;
  group.userData.swing = 0.42;
  // Carried guns sit in the human hand, not through the claw arm.
  group.userData.gunMount = new THREE.Vector3(-9.5 * wide, 27 * tall, 7 * wide);
  return group;
}
