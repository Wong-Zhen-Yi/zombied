import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { glowTexture, surfaceTexture } from "./textures";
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
  const bevel = Math.min(w, h, d) * 0.22;
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, bevel), mat);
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
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, 14), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
}

/** Lumpy organic mass for Flood growths. */
function blob(
  rx: number,
  ry: number,
  rz: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    // Displacement depends only on direction, so shared vertices stay joined
    const lump =
      1 + 0.14 * Math.sin(p.x * 7 + p.y * 3) * Math.sin(p.z * 6 - p.y * 5);
    pos.setXYZ(i, p.x * lump * rx, p.y * lump * ry, p.z * lump * rz);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

/** Leg that swings from the hip; View3D animates `userData.legs`. */
function leg(
  group: THREE.Group,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  boot?: THREE.Material,
): void {
  const hip = new THREE.Group();
  hip.position.set(x, h, 0);
  hip.add(box(w, h, d, mat, 0, -h / 2, 0));
  if (boot) hip.add(box(w * 1.15, h * 0.28, d * 1.4, boot, 0, -h * 0.86, d * 0.15));
  group.add(hip);
  ((group.userData.legs ??= []) as THREE.Object3D[]).push(hip);
}

/** First-person gun from boxes/cylinders. Local +Z points toward the muzzle tip. */
export function makeViewmodel(weapon: WeaponId, hands = true): THREE.Group {
  const g = new THREE.Group();
  g.name = `vm-${weapon}`;
  const body = gunMat(0x2a2e32);
  const dark = gunMat(0x1a1c1e, 0.7);
  const accent = gunMat(0x4a5560);

  if (hands) {
    const glove = new THREE.MeshStandardMaterial({ color: 0x3a3428, roughness: 0.85 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x3f4a34, roughness: 0.92 });
    // Trigger hand and forearm running off the bottom of the screen
    g.add(box(5.5, 5, 6, glove, -0.8, -4.5, -2.5));
    const arm = box(5.5, 5.5, 18, sleeve, -2, -8, -13);
    arm.rotation.set(-0.35, 0.12, 0);
    g.add(arm);
  }

  switch (weapon) {
    case "arc": {
      const shell = gunMat(0x523970);
      const coil = new THREE.MeshStandardMaterial({ color: 0x96eeff, emissive: 0x39cdff, emissiveIntensity: 2 });
      g.add(box(6, 6, 22, shell, 0, 0, 2));
      g.add(box(4, 8, 4, dark, 0, -5, -3));
      g.add(cyl(1.8, 3.3, 16, shell, 0, 0.5, 13, Math.PI / 2, 0, 0));
      g.add(box(2.2, 1.8, 17, coil, 0, 3.3, 7));
      g.add(cyl(1.4, 1.4, 5, coil, 0, 0.5, 22, Math.PI / 2, 0, 0));
      break;
    }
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
    case "sword": {
      // Hilt gripped crosswise, two forked plasma blades running forward
      const hilt = gunMat(0x5a6470, 0.4);
      const blade = new THREE.MeshStandardMaterial({
        color: 0xbfe8ff,
        emissive: 0x58b8ff,
        emissiveIntensity: 2.2,
        roughness: 0.2,
        transparent: true,
        opacity: 0.92,
      });
      g.add(box(4, 8, 5, hilt, 0, -2, 0));
      g.add(box(11, 3, 4, hilt, 0, 2.5, 1));
      for (const side of [-1, 1]) {
        const b = box(1.4, 2.6, 30, blade, side * 4, 2.5, 17);
        b.rotation.y = -side * 0.09;
        b.userData.noShadow = true;
        g.add(b);
        const tip = box(1, 1.8, 8, blade, side * 2.2, 2.5, 33);
        tip.rotation.y = side * 0.2;
        tip.userData.noShadow = true;
        g.add(tip);
      }
      break;
    }
    default: {
      g.add(cyl(1.4, 1.4, 22, accent, 0, 0, 6, Math.PI / 2, 0, 0));
      g.add(box(3.5, 3.5, 6, dark, 0, 0, -4));
      break;
    }
  }

  // Muzzle tip, read by View3D for flashes and tracers
  const bounds = new THREE.Box3().setFromObject(g);
  g.userData.muzzle = new THREE.Vector3(0, 1.5, bounds.max.z + 1);

  // Rest pose: bottom-right of FOV, muzzle along -camera Z (forward)
  g.scale.setScalar(1);
  g.rotation.set(0.08, Math.PI, 0.12);
  g.position.set(14, -12, -26);
  return g;
}

/** Smaller world-space gun parented to a survivor body. */
export function makeWorldGun(weapon: WeaponId): THREE.Group {
  const vm = makeViewmodel(weapon, false);
  vm.scale.setScalar(0.55);
  vm.position.set(10, 22, 6);
  vm.rotation.set(0.15, Math.PI / 2, 0.05);
  vm.name = `world-${weapon}`;
  return vm;
}

/** Left-hand copy of a one-handed gun for dual-wielding (mirrored to the left). */
export function makeLeftViewmodel(weapon: WeaponId): THREE.Group {
  const g = makeViewmodel(weapon);
  g.name = `vm-left-${weapon}`;
  g.scale.x = -1;
  g.position.x = -g.position.x;
  g.rotation.z = -g.rotation.z;
  return g;
}

/** Ground pickups as readable primitive shapes. `gun` is the weapon for "weapon" pickups. */
export function makePickupMesh(kind: ItemKind, gun?: WeaponId): THREE.Object3D {
  const group = new THREE.Group();
  group.name = `pickup-${kind}`;

  switch (kind) {
    case "weapon": {
      if (!gun) break;
      const vm = makeViewmodel(gun, false);
      vm.scale.setScalar(0.85);
      // Lying on its side, a hand-width off the ground
      vm.position.set(0, 5, 0);
      vm.rotation.set(0, 0, Math.PI / 2);
      group.add(vm);
      break;
    }
    case "frag": {
      const shell = gunMat(0x3e5a32, 0.6);
      const band = gunMat(0x1c1e1c);
      for (const x of [-5, 5]) {
        group.add(cyl(3.6, 3.6, 7, shell, x, 4, 0));
        group.add(cyl(3.8, 3.8, 1.4, band, x, 4, 0));
        group.add(cyl(1.4, 1.4, 2.5, band, x, 8.5, 0));
      }
      break;
    }
    case "plasma": {
      const core = new THREE.MeshStandardMaterial({
        color: 0x9fd8ff,
        emissive: 0x3a8cff,
        emissiveIntensity: 1.6,
        roughness: 0.25,
      });
      const shell = gunMat(0x6a5a9a, 0.4);
      for (const x of [-5, 5]) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(3.6, 14, 10), core);
        ball.position.set(x, 4, 0);
        group.add(ball);
        group.add(box(2.4, 2.4, 8, shell, x, 4, 0));
      }
      break;
    }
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

  // Soft halo so pickups read from a distance
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(44, 44),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color:
        kind === "medkit"
          ? 0x60ff90
          : kind === "pills" || kind === "plasma"
            ? 0x60b0ff
            : kind === "weapon"
              ? gun === "sword"
                ? 0x58b8ff
                : 0xd8e0e8
              : 0xffc860,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 2.4;
  halo.userData.noShadow = true;
  group.add(halo);

  return group;
}

/** Survivor: team-coloured armour over dark fatigues. */
export function makeCharacterBody(
  radius: number,
  height: number,
  color: string | number,
): THREE.Group {
  const group = new THREE.Group();
  const std = (c: THREE.ColorRepresentation, roughness = 0.85, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color: c, roughness, metalness });
  const armour = std(color, 0.6, 0.15);
  const fatigues = std(0x3d4238, 0.95);
  const skin = std(0xb98a68, 0.8);
  const gear = std(0x23261f, 0.8, 0.1);
  const visor = std(0x7fb8c8, 0.08, 0.9);

  const torsoH = height * 0.55;
  const legH = height * 0.35;
  const head = radius * 0.85;
  const headY = legH + torsoH + head * 0.7;
  leg(group, radius * 0.55, legH, radius * 0.6, fatigues, -radius * 0.35, gear);
  leg(group, radius * 0.55, legH, radius * 0.6, fatigues, radius * 0.35, gear);
  group.add(box(radius * 1.35, torsoH, radius, fatigues, 0, legH + torsoH / 2, 0));
  group.add(box(radius * 1.5, torsoH * 0.6, radius * 1.2, armour, 0, legH + torsoH * 0.65, 0));
  group.add(box(radius * 1.4, torsoH * 0.12, radius * 1.1, gear, 0, legH + torsoH * 0.12, 0));
  group.add(box(radius, torsoH * 0.6, radius * 0.55, gear, 0, legH + torsoH * 0.62, -radius * 0.78));
  group.add(box(head * 1.35, head * 1.4, head * 1.35, skin, 0, headY, 0));
  group.add(box(head * 1.65, head * 0.8, head * 1.65, armour, 0, headY + head * 0.6, 0));
  group.add(box(head * 1.15, head * 0.26, head * 0.2, visor, 0, headY + head * 0.08, head * 0.66));
  for (const side of [-1, 1] as const) {
    group.add(box(radius * 0.55, radius * 0.45, radius * 0.7, armour, side * radius, legH + torsoH * 0.92, 0));
    group.add(box(radius * 0.4, torsoH * 0.8, radius * 0.45, fatigues, side * radius * 0.97, legH + torsoH * 0.52, 0));
    group.add(box(radius * 0.42, torsoH * 0.18, radius * 0.5, gear, side * radius * 0.97, legH + torsoH * 0.1, 0));
  }
  return group;
}

function floodMat(color: number, rough = 0.78, metal = 0.05): THREE.MeshStandardMaterial {
  const map = surfaceTexture("flesh");
  return new THREE.MeshStandardMaterial({
    color,
    roughness: rough,
    metalness: metal,
    map,
    bumpMap: map,
    bumpScale: 2.5,
  });
}

/** Helix infantry in angular armour with a luminous visor. */
export function makeRaiderBody(radius: number, height: number): THREE.Group {
  const group = makeCharacterBody(radius, height, "#663c8d");
  const plate = floodMat(0x432c64, 0.45, 0.6);
  const visor = new THREE.MeshStandardMaterial({ color: 0xffd29a, emissive: 0xff922e, emissiveIntensity: 1.6 });
  for (const side of [-1, 1]) {
    const pauldron = box(8, 9, 12, plate, side * 13, height * 0.69, 1);
    pauldron.rotation.z = side * 0.32;
    group.add(pauldron);
  }
  group.add(box(14, 10, 13, plate, 0, height * 0.86, 1));
  group.add(box(10, 2.4, 2, visor, 0, height * 0.87, 8));
  return group;
}

/** Halo Flood forms from simple boxes/cylinders. */
export function makeFloodBody(
  kind: InfectedKind,
  radius: number,
  height: number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `flood-${kind}`;

  const flesh = floodMat(0x77853f);
  const membrane = floodMat(0xa85878, 0.4, 0.1);
  const bone = floodMat(0xc8c0a8, 0.65, 0.15);
  const pod = floodMat(0x56703c, 0.45);
  const carapace = floodMat(0x66704a, 0.5, 0.2);
  const glow = new THREE.MeshStandardMaterial({
    color: 0x90c040,
    roughness: 0.35,
    metalness: 0.1,
    emissive: 0x80d020,
    emissiveIntensity: 1.5,
  });

  switch (kind) {
    case "infection": {
      const r = Math.max(radius, 7);
      group.add(blob(r, r * 0.85, r, membrane, 0, r * 1.2, 0));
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
      leg(group, radius * 0.45, legH, radius * 1.1, flesh, -radius * 0.45);
      leg(group, radius * 0.45, legH, radius * 1.1, flesh, radius * 0.45);
      group.add(cyl(2.5, 1.2, height * 0.6, glow, 0, height * 0.72, -radius * 0.4, 0.55, 0, 0));
      group.add(box(radius * 0.4, radius * 0.35, radius * 2.2, bone, -radius, legH + torsoH * 0.5, radius));
      group.add(box(radius * 0.4, radius * 0.35, radius * 2.2, bone, radius, legH + torsoH * 0.5, radius));
      group.add(blob(radius * 0.65, radius * 0.5, radius * 0.6, pod, 0, legH + torsoH + 6, 2));
      break;
    }
    case "whip": {
      const legH = height * 0.32;
      const torsoH = height * 0.5;
      group.add(box(radius * 1.3, torsoH, radius * 1.1, flesh, 0, legH + torsoH / 2, 0));
      leg(group, radius * 0.5, legH, radius * 0.5, flesh, -radius * 0.35);
      leg(group, radius * 0.5, legH, radius * 0.5, flesh, radius * 0.35);
      group.add(blob(radius * 0.7, radius * 0.7, radius * 0.7, pod, 0, legH + torsoH + radius * 0.5, 0));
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
      group.add(blob(bodyR * 1.1, height * 0.38, bodyR * 1.1, membrane, 0, height * 0.46, 0));
      leg(group, radius * 0.7, height * 0.25, radius * 0.7, flesh, -radius * 0.5);
      leg(group, radius * 0.7, height * 0.25, radius * 0.7, flesh, radius * 0.5);
      group.add(blob(6, 7, 5, glow, 0, height * 0.45, radius * 1.4));
      group.add(cyl(4, 5, 8, pod, -radius * 0.6, height * 0.55, radius * 0.4));
      group.add(cyl(4, 5, 8, pod, radius * 0.6, height * 0.55, radius * 0.4));
      group.add(cyl(3.5, 4, 7, pod, 0, height * 0.62, -radius * 0.35));
      group.add(blob(radius * 0.5, radius * 0.5, radius * 0.5, flesh, 0, height * 0.85, radius * 0.2));
      group.add(cyl(1.5, 0.8, height * 0.35, glow, 0, height * 1.05, -radius * 0.2, 0.5, 0, 0));
      break;
    }
    case "ranged": {
      const legH = height * 0.3;
      const torsoH = height * 0.5;
      group.add(box(radius * 1.4, torsoH, radius * 1.2, carapace, 0, legH + torsoH / 2, 0));
      leg(group, radius * 0.55, legH, radius * 0.6, flesh, -radius * 0.4);
      leg(group, radius * 0.55, legH, radius * 0.6, flesh, radius * 0.4);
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
      leg(group, radius * 0.7, legH, radius * 0.8, flesh, -radius * 0.5);
      leg(group, radius * 0.7, legH, radius * 0.8, flesh, radius * 0.5);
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
      leg(group, radius * 0.5, legH, radius * 0.55, flesh, -radius * 0.35);
      leg(group, radius * 0.5, legH, radius * 0.55, flesh, radius * 0.35);
      // Blade arm: View3D hides this group when it's shot off
      const arm = new THREE.Group();
      arm.name = "blade-arm";
      arm.add(
        box(radius * 0.4, torsoH * 0.9, radius * 0.4, flesh, -radius * 0.95, legH + torsoH * 0.5, 0),
      );
      arm.add(
        box(radius * 0.35, radius * 0.3, radius * 1.1, bone, -radius * 0.95, legH + torsoH * 0.25, radius * 0.5),
      );
      group.add(arm);
      group.add(
        cyl(2, 1, torsoH * 0.95, membrane, radius * 0.95, legH + torsoH * 0.55, 0, 0.25, 0, -0.2),
      );
      group.add(blob(radius * 0.55, radius * 0.5, radius * 0.55, pod, 0, legH + torsoH + radius * 0.35, 0));
      group.add(
        cyl(2.2, 1.0, height * 0.42, glow, 0, legH + torsoH + radius * 0.9, -radius * 0.15, 0.45, 0, 0),
      );
      group.add(blob(radius * 0.5, radius * 0.42, radius * 0.3, membrane, 0, legH + torsoH * 0.55, radius * 0.48));
      break;
    }
  }

  return group;
}
