import * as THREE from "three";
import type { InfectedKind, ItemKind, WeaponId } from "./types";

const gunMat = (color: number, rough = 0.55): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.35 });

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function cyl(
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, 8), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
}

/** First-person gun from boxes/cylinders. Local +Z points toward the muzzle tip. */
export function makeViewmodel(weapon: WeaponId): THREE.Group {
  const g = new THREE.Group();
  g.name = `vm-${weapon}`;
  const body = gunMat(0x2a2e32);
  const dark = gunMat(0x1a1c1e, 0.7);
  const accent = gunMat(0x4a5560);

  // Shared right-hand block (simple shape)
  g.add(box(5, 4, 7, dark, -2.5, -3.5, -2));

  switch (weapon) {
    case "pistol": {
      g.add(box(4.5, 5.5, 10, body, 0, 0, 0));
      g.add(box(3.2, 8, 3.5, dark, 0, -5.5, -2));
      g.add(cyl(1.1, 1.1, 10, accent, 0, 1.2, 8, Math.PI / 2, 0, 0));
      g.add(box(2.2, 2.2, 2.2, dark, 0, 3.2, -2));
      break;
    }
    case "magnum": {
      g.add(box(5.5, 6.5, 12, body, 0, 0, 0));
      g.add(box(3.6, 9, 4, dark, 0, -6, -2));
      g.add(cyl(1.35, 1.35, 14, accent, 0, 1.4, 10, Math.PI / 2, 0, 0));
      g.add(box(3, 2.5, 3, dark, 0, 3.8, -1)); // scope stub
      g.add(box(2.4, 2.4, 2.4, accent, 0, 3.5, 4));
      break;
    }
    case "smg": {
      g.add(box(5, 6, 16, body, 0, 0, 2));
      g.add(box(3.5, 10, 4, dark, 0, -6, -2));
      g.add(box(3, 8, 2.5, accent, 0, -5, 4));
      g.add(cyl(1.2, 1.2, 14, accent, 0, 1.5, 14, Math.PI / 2, 0, 0));
      g.add(box(3, 4, 6, dark, 0, 1, -8));
      break;
    }
    case "shotgun": {
      g.add(box(5.5, 5, 18, body, 0, 0, 2));
      g.add(box(4, 5, 8, dark, 0, -1, -2));
      g.add(box(3.5, 9, 4, dark, 0, -5.5, -4));
      g.add(cyl(1.4, 1.4, 22, accent, 0, 1.8, 16, Math.PI / 2, 0, 0));
      g.add(cyl(1.0, 1.0, 18, dark, 0, -0.5, 12, Math.PI / 2, 0, 0));
      g.add(box(4, 4, 10, dark, 0, 0.5, -12));
      break;
    }
    case "rifle": {
      g.add(box(5, 6.5, 20, body, 0, 0, 2));
      g.add(box(3.5, 10, 4, dark, 0, -6, -1));
      g.add(box(3.2, 10, 3, accent, 0, -5.5, 5));
      g.add(cyl(1.15, 1.15, 26, accent, 0, 1.8, 18, Math.PI / 2, 0, 0));
      g.add(box(4, 4.5, 12, dark, 0, 0.5, -12));
      g.add(box(2, 2, 4, dark, 0, 4, 6));
      break;
    }
    case "br": {
      g.add(box(5.2, 6, 22, body, 0, 0, 2));
      g.add(box(3.4, 10, 4, dark, 0, -6, -1));
      g.add(box(3, 9, 2.8, accent, 0, -5.2, 4));
      g.add(cyl(1.1, 1.1, 28, accent, 0, 1.6, 20, Math.PI / 2, 0, 0));
      g.add(box(4.2, 4.2, 11, dark, 0, 0.4, -12));
      // Scope
      g.add(cyl(1.6, 1.6, 8, dark, 0, 4.2, 2, Math.PI / 2, 0, 0));
      g.add(box(2.2, 2.8, 6, accent, 0, 4.5, 2));
      break;
    }
    case "sniper": {
      g.add(box(4.8, 5.5, 28, body, 0, 0, 4));
      g.add(box(3.2, 9, 4, dark, 0, -5.5, -4));
      g.add(box(2.8, 8, 2.5, accent, 0, -4.8, 2));
      g.add(cyl(1.05, 1.05, 36, accent, 0, 1.4, 24, Math.PI / 2, 0, 0));
      g.add(box(3.8, 4, 14, dark, 0, 0.2, -14));
      // Long scope
      g.add(cyl(2.0, 2.0, 14, dark, 0, 4.5, 4, Math.PI / 2, 0, 0));
      g.add(cyl(1.4, 1.4, 4, accent, 0, 4.5, 12, Math.PI / 2, 0, 0));
      break;
    }
    default: {
      g.add(cyl(1.4, 1.4, 22, accent, 0, 0, 6, Math.PI / 2, 0, 0));
      g.add(box(3.5, 3.5, 6, dark, 0, 0, -4));
      break;
    }
  }

  // Rest pose: bottom-right of FOV, muzzle along -camera Z (forward)
  g.scale.setScalar(1);
  g.rotation.set(0.08, Math.PI, 0.12);
  g.position.set(14, -12, -26);
  return g;
}

/** Smaller world-space gun parented to a survivor body. */
export function makeWorldGun(weapon: WeaponId): THREE.Group {
  const vm = makeViewmodel(weapon);
  vm.scale.setScalar(0.55);
  vm.position.set(10, 22, 6);
  vm.rotation.set(0.15, Math.PI / 2, 0.05);
  vm.name = `world-${weapon}`;
  return vm;
}

/** Ground pickups as readable primitive shapes. */
export function makePickupMesh(kind: ItemKind): THREE.Object3D {
  const group = new THREE.Group();
  group.name = `pickup-${kind}`;

  switch (kind) {
    case "medkit": {
      const bag = gunMat(0x7dcea0);
      const cross = gunMat(0xf5f5f5);
      group.add(box(16, 10, 12, bag, 0, 5, 0));
      group.add(box(10, 3, 3, cross, 0, 8, 0));
      group.add(box(3, 3, 10, cross, 0, 8, 0));
      break;
    }
    case "pills": {
      const bottle = gunMat(0x6aa8d8);
      const cap = gunMat(0xe8e8e8);
      group.add(cyl(5, 5, 14, bottle, 0, 8, 0));
      group.add(cyl(4, 4, 3, cap, 0, 16, 0));
      break;
    }
    case "ammo": {
      const crate = gunMat(0xc4a35a);
      const stripe = gunMat(0x2a2a2a);
      group.add(box(16, 10, 12, crate, 0, 5, 0));
      group.add(box(16.2, 2, 2, stripe, 0, 5, 0));
      break;
    }
    case "pipe": {
      const metal = gunMat(0xd4d4d4, 0.4);
      const tape = gunMat(0x3a3a3a);
      group.add(cyl(3.5, 3.5, 22, metal, 0, 8, 0, 0, 0, Math.PI / 2));
      group.add(cyl(4, 4, 4, tape, 0, 8, 0, 0, 0, Math.PI / 2));
      break;
    }
    case "molotov": {
      const glass = gunMat(0xd4782a, 0.3);
      const neck = gunMat(0x8a4a18);
      const cloth = gunMat(0xe8dcc8);
      group.add(cyl(4.5, 5.5, 12, glass, 0, 7, 0));
      group.add(cyl(2.2, 2.8, 6, neck, 0, 15, 0));
      group.add(box(3, 8, 3, cloth, 0, 20, 0));
      break;
    }
  }

  return group;
}

/** Blocky survivor body from boxes. */
export function makeCharacterBody(
  radius: number,
  height: number,
  color: string | number,
): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: 0.85,
  });
  const torsoH = height * 0.55;
  const legH = height * 0.35;
  const head = radius * 0.85;
  group.add(box(radius * 1.4, torsoH, radius * 1.1, mat, 0, legH + torsoH / 2, 0));
  group.add(box(radius * 0.55, legH, radius * 0.55, mat, -radius * 0.35, legH / 2, 0));
  group.add(box(radius * 0.55, legH, radius * 0.55, mat, radius * 0.35, legH / 2, 0));
  group.add(
    box(head * 1.6, head * 1.6, head * 1.6, mat, 0, legH + torsoH + head * 0.7, 0),
  );
  group.add(
    box(radius * 0.4, torsoH * 0.85, radius * 0.4, mat, -radius * 0.95, legH + torsoH * 0.55, 0),
  );
  group.add(
    box(radius * 0.4, torsoH * 0.85, radius * 0.4, mat, radius * 0.95, legH + torsoH * 0.55, 0),
  );
  return group;
}

function floodMat(color: number, rough = 0.78, metal = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: rough,
    metalness: metal,
  });
}

/** Halo Flood forms from simple boxes/cylinders. */
export function makeFloodBody(
  kind: InfectedKind,
  radius: number,
  height: number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `flood-${kind}`;

  const flesh = floodMat(0x5a6b3a);
  const membrane = floodMat(0x8a4a68, 0.55, 0.1);
  const bone = floodMat(0xc8c0a8, 0.65, 0.15);
  const pod = floodMat(0x3a5030, 0.7);
  const carapace = floodMat(0x4a5840, 0.6, 0.2);
  const glow = new THREE.MeshStandardMaterial({
    color: 0x70a040,
    roughness: 0.4,
    metalness: 0.2,
    emissive: 0x305018,
    emissiveIntensity: 0.35,
  });

  switch (kind) {
    case "infection": {
      const r = Math.max(radius, 7);
      group.add(cyl(r * 0.85, r * 1.05, r * 1.6, membrane, 0, r * 1.1, 0));
      group.add(cyl(r * 0.45, r * 0.55, r * 0.9, glow, 0, r * 2.0, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        group.add(
          cyl(1.2, 0.5, r * 2.2, flesh, Math.cos(a) * r * 0.6, r * 0.55, Math.sin(a) * r * 0.6, 0.9, 0, a),
        );
      }
      group.add(cyl(1.0, 0.4, r * 1.8, bone, 0, r * 1.4, r * 0.9, Math.PI / 2.4, 0, 0));
      break;
    }
    case "stalker": {
      const legH = height * 0.22;
      const torsoH = height * 0.42;
      group.add(box(radius * 1.5, torsoH, radius * 1.6, carapace, 0, legH + torsoH / 2, 4));
      group.add(box(radius * 0.45, legH, radius * 1.1, flesh, -radius * 0.45, legH / 2, 0));
      group.add(box(radius * 0.45, legH, radius * 1.1, flesh, radius * 0.45, legH / 2, 0));
      group.add(cyl(2.5, 1.2, height * 0.6, glow, 0, height * 0.72, -radius * 0.4, 0.55, 0, 0));
      group.add(box(radius * 0.4, radius * 0.35, radius * 2.2, bone, -radius, legH + torsoH * 0.5, radius));
      group.add(box(radius * 0.4, radius * 0.35, radius * 2.2, bone, radius, legH + torsoH * 0.5, radius));
      group.add(box(radius * 1.2, radius * 0.8, radius * 1.1, pod, 0, legH + torsoH + 6, 2));
      break;
    }
    case "whip": {
      const legH = height * 0.32;
      const torsoH = height * 0.5;
      group.add(box(radius * 1.3, torsoH, radius * 1.1, flesh, 0, legH + torsoH / 2, 0));
      group.add(box(radius * 0.5, legH, radius * 0.5, flesh, -radius * 0.35, legH / 2, 0));
      group.add(box(radius * 0.5, legH, radius * 0.5, flesh, radius * 0.35, legH / 2, 0));
      group.add(box(radius * 1.2, radius * 1.2, radius * 1.2, pod, 0, legH + torsoH + radius * 0.5, 0));
      group.add(
        cyl(2.2, 1.0, radius * 3.2, membrane, 0, legH + torsoH * 0.85, radius * 1.4, Math.PI / 2, 0, 0),
      );
      group.add(cyl(1.6, 1.6, 8, glow, 0, legH + torsoH * 0.85, radius * 2.8));
      group.add(cyl(1.4, 0.7, height * 0.45, membrane, -radius * 0.8, height * 0.75, -2, 0.3, 0, 0.4));
      group.add(cyl(1.4, 0.7, height * 0.45, membrane, radius * 0.8, height * 0.75, -2, 0.3, 0, -0.4));
      break;
    }
    case "carrier": {
      const bodyR = radius * 1.35;
      group.add(cyl(bodyR, bodyR * 1.1, height * 0.7, membrane, 0, height * 0.4, 0));
      group.add(box(radius * 0.7, height * 0.25, radius * 0.7, flesh, -radius * 0.5, height * 0.12, 0));
      group.add(box(radius * 0.7, height * 0.25, radius * 0.7, flesh, radius * 0.5, height * 0.12, 0));
      group.add(cyl(6, 7, 10, glow, 0, height * 0.45, radius * 0.7));
      group.add(cyl(4, 5, 8, pod, -radius * 0.6, height * 0.55, radius * 0.4));
      group.add(cyl(4, 5, 8, pod, radius * 0.6, height * 0.55, radius * 0.4));
      group.add(cyl(3.5, 4, 7, pod, 0, height * 0.62, -radius * 0.35));
      group.add(box(radius * 0.9, radius * 0.9, radius * 0.9, flesh, 0, height * 0.85, radius * 0.2));
      group.add(cyl(1.5, 0.8, height * 0.35, glow, 0, height * 1.05, -radius * 0.2, 0.5, 0, 0));
      break;
    }
    case "ranged": {
      const legH = height * 0.3;
      const torsoH = height * 0.5;
      group.add(box(radius * 1.4, torsoH, radius * 1.2, carapace, 0, legH + torsoH / 2, 0));
      group.add(box(radius * 0.55, legH, radius * 0.6, flesh, -radius * 0.4, legH / 2, 0));
      group.add(box(radius * 0.55, legH, radius * 0.6, flesh, radius * 0.4, legH / 2, 0));
      // Spine launcher mound
      group.add(cyl(radius * 0.55, radius * 0.7, height * 0.28, pod, 0, legH + torsoH + 6, -radius * 0.15));
      group.add(cyl(2, 1.2, radius * 2.4, bone, 0, legH + torsoH + 10, radius * 0.8, Math.PI / 2.1, 0, 0));
      group.add(cyl(2, 1.2, radius * 2.2, bone, -radius * 0.35, legH + torsoH + 8, radius * 0.7, Math.PI / 2.2, 0, 0.15));
      group.add(cyl(2, 1.2, radius * 2.2, bone, radius * 0.35, legH + torsoH + 8, radius * 0.7, Math.PI / 2.2, 0, -0.15));
      group.add(cyl(1.8, 0.8, height * 0.4, glow, 0, height * 0.9, -radius * 0.35, 0.4, 0, 0));
      break;
    }
    case "pure": {
      const legH = height * 0.28;
      const torsoH = height * 0.55;
      group.add(box(radius * 1.8, torsoH, radius * 1.5, carapace, 0, legH + torsoH / 2, 0));
      group.add(box(radius * 0.7, legH, radius * 0.8, flesh, -radius * 0.5, legH / 2, 0));
      group.add(box(radius * 0.7, legH, radius * 0.8, flesh, radius * 0.5, legH / 2, 0));
      group.add(cyl(radius * 0.7, radius * 0.9, height * 0.35, pod, 0, legH + torsoH + 8, -radius * 0.2));
      group.add(cyl(4, 2, height * 0.5, glow, 0, height * 0.95, -radius * 0.4, 0.35, 0, 0));
      for (const side of [-1, 1] as const) {
        group.add(
          box(radius * 0.55, radius * 0.55, radius * 2.4, bone, side * radius * 1.1, legH + torsoH * 0.55, radius * 0.6),
        );
        group.add(
          cyl(3, 1.5, radius * 1.8, membrane, side * radius * 1.3, legH + torsoH * 0.4, radius * 1.5, Math.PI / 2.2, 0, side * 0.2),
        );
      }
      group.add(box(radius * 0.3, height * 0.4, radius * 0.3, bone, -radius * 0.4, height * 0.75, -radius * 0.5));
      group.add(box(radius * 0.3, height * 0.5, radius * 0.3, bone, radius * 0.3, height * 0.8, -radius * 0.55));
      break;
    }
    default: {
      // combat
      const legH = height * 0.32;
      const torsoH = height * 0.48;
      group.add(box(radius * 1.35, torsoH, radius * 1.05, flesh, 0, legH + torsoH / 2, 0));
      group.add(box(radius * 0.5, legH, radius * 0.55, flesh, -radius * 0.35, legH / 2, 0));
      group.add(box(radius * 0.5, legH, radius * 0.55, flesh, radius * 0.35, legH / 2, 0));
      group.add(
        box(radius * 0.4, torsoH * 0.9, radius * 0.4, flesh, -radius * 0.95, legH + torsoH * 0.5, 0),
      );
      group.add(
        box(radius * 0.35, radius * 0.3, radius * 1.1, bone, -radius * 0.95, legH + torsoH * 0.25, radius * 0.5),
      );
      group.add(
        cyl(2, 1, torsoH * 0.95, membrane, radius * 0.95, legH + torsoH * 0.55, 0, 0.25, 0, -0.2),
      );
      group.add(box(radius * 1.0, radius * 0.85, radius * 0.95, pod, 0, legH + torsoH + radius * 0.35, 0));
      group.add(
        cyl(2.2, 1.0, height * 0.42, glow, 0, legH + torsoH + radius * 0.9, -radius * 0.15, 0.45, 0, 0),
      );
      group.add(cyl(4, 5, 6, membrane, 0, legH + torsoH * 0.55, radius * 0.45));
      break;
    }
  }

  return group;
}
