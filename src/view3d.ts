import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Atmosphere } from "./atmosphere";
import type { CombatFx } from "./combat";
import { Effects } from "./effects";
import {
  autoQuality,
  detectGpu,
  DynamicResolution,
  loadGraphicsSettings,
  QUALITY_PROFILES,
  saveGraphicsSettings,
  type FixedQuality,
  type GpuInfo,
  type GraphicsSettings,
} from "./gpu";
import { FLOOD_FORM_LABEL } from "./entities";
import { FLOOD_HEIGHT } from "./hitzones";
import { RISE_TIME } from "./hostiles";
import { WALL_HEIGHT } from "./map";
import { onGround } from "./world";
import { aimFov, HIP_FOV, WEAPONS } from "./weapons";
import {
  makeCharacterBody,
  makeFloodBody,
  makeLeftViewmodel,
  makePickupMesh,
  makeRaiderBody,
  makeViewmodel,
  makeWorldGun,
} from "./shapes";
import { surfaceTexture, waterNormalTexture, type SurfaceKind } from "./textures";
import type {
  Infected,
  Level,
  LevelWall,
  Projectile,
  Ramp,
  Survivor,
  WeaponId,
} from "./types";

export const EYE_HEIGHT = 56;

type MeshRecord = {
  mesh: THREE.Object3D;
  label?: THREE.Sprite;
  gun?: THREE.Object3D;
  weapon?: WeaponId;
  /** Walk-cycle phase, advanced by distance moved. */
  stride?: number;
  /** Severed limb already hidden. */
  armGone?: boolean;
};

type WallMats = Record<string, THREE.MeshStandardMaterial>;

export class View3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;

  private wallGroup = new THREE.Group();
  private oceanNormal = waterNormalTexture();
  private atmosphere: Atmosphere;
  private effects: Effects;
  private lastFrame = performance.now();
  /** Shot counters last frame: a rise means that hand fired. */
  private lastShots = 0;
  private lastLeftShots = 0;
  private lastShooter: string | null = null;
  /** Viewmodel recoil spring: push-back (units) and muzzle climb (radians). */
  private vmPush = 0;
  private vmClimb = 0;
  private vmRoll = 0;
  private lastEye = new THREE.Vector2();
  private bob = 0;
  private bobAmount = 0;
  private doorMesh: THREE.Object3D | null = null;
  private pickupMeshes = new Map<string, THREE.Object3D>();
  private survivorMeshes = new Map<string, MeshRecord>();
  private infectedMeshes = new Map<string, MeshRecord>();
  private projectileMeshes = new Map<string, THREE.Mesh>();
  private levelBuiltFor: Level | null = null;
  private yaw = 0;
  private pitch = 0;
  private viewmodel: THREE.Group | null = null;
  private viewmodelWeapon: WeaponId | null = null;
  /** Left-hand gun while dual-wielding. */
  private leftViewmodel: THREE.Group | null = null;
  private leftWeapon: WeaponId | null = null;
  private vmLeftPush = 0;
  private viewmodelBasePos = new THREE.Vector3(14, -12, -26);
  private viewmodelBaseRot = new THREE.Euler(0.08, Math.PI, 0.12);

  /** GPU WebGL is running on, read once at startup. */
  readonly gpu: GpuInfo;
  readonly graphics: GraphicsSettings = loadGraphicsSettings();
  /** Preset actually in use (resolves `auto`). */
  activeQuality: FixedQuality = "high";
  /** True while the GPU has dropped the WebGL context (driver reset, sleep, etc.). */
  contextLost = false;
  /** Smoothed frames per second, for the optional counter. */
  fps = 60;
  private dynRes = new DynamicResolution();
  private lastRender = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    // Three.js calls preventDefault on loss so the browser will try to restore it
    canvas.addEventListener("webglcontextlost", () => {
      this.contextLost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this.applyGraphics();
    });
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.gpu = detectGpu(this.renderer);
    // Old Mombasa coastal daylight — bright equatorial sky
    this.renderer.setClearColor(0x9ad0ec, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(82, 1, 3, 7500);
    this.scene.add(this.camera);

    this.atmosphere = new Atmosphere(this.renderer, this.scene, this.camera);
    this.effects = new Effects(this.scene);

    this.scene.add(this.wallGroup);
    this.applyGraphics();
  }

  /** Re-read graphics settings: preset, pixel ratio and post stack. */
  applyGraphics(): void {
    const g = this.graphics;
    this.activeQuality = g.quality === "auto" ? autoQuality(this.gpu) : g.quality;
    this.atmosphere.applyQuality(QUALITY_PROFILES[this.activeQuality]);
    this.dynRes.reset();
    this.resize();
  }

  saveGraphics(): void {
    saveGraphicsSettings(this.graphics);
    this.applyGraphics();
  }

  /** Current render scale from dynamic resolution (1 = full). */
  get renderScale(): number {
    return this.dynRes.scale;
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w;
    this.canvas.height = h;
    const cap = QUALITY_PROFILES[this.activeQuality].pixelRatioCap;
    const scale = this.graphics.dynamicResolution ? this.dynRes.scale : 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap) * scale);
    this.renderer.setSize(w, h, false);
    this.atmosphere.setSize(w, h);
    this.effects.setViewportHeight(h * this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resetLevel(level: Level): void {
    this.clearDynamic();
    while (this.wallGroup.children.length) {
      const c = this.wallGroup.children[0]!;
      this.wallGroup.remove(c);
      disposeObject(c);
    }
    if (this.doorMesh) {
      this.scene.remove(this.doorMesh);
      disposeObject(this.doorMesh);
      this.doorMesh = null;
    }
    for (const m of this.pickupMeshes.values()) {
      this.scene.remove(m);
      disposeObject(m);
    }
    this.pickupMeshes.clear();

    const ground = new THREE.Group();
    const flat = (
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
    ) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y, z);
      ground.add(mesh);
    };

    // Street / courtyard concrete
    flat(level.width, level.height, level.width / 2, 0, level.height / 2, surface("concrete", 0xa2957c, 0.95));
    // Liberty Street asphalt (gate → hotel), not through the LZ plaza
    flat(3400, 170, 3100, 1.1, 880, surface("asphalt", 0x4a4844, 0.85));
    const paint = surface("plaster", 0xd8bc50, 0.6);
    flat(3200, 6, 3100, 1.35, 880, paint);
    const curb = surface("concrete", 0xc2baa8, 0.9);
    flat(3400, 10, 3100, 1.3, 880 - 90, curb);
    flat(3400, 10, 3100, 1.3, 880 + 90, curb);

    // Beach sand
    const beachH = Math.max(40, level.oceanY - level.beachY);
    flat(level.width - 80, beachH, level.width / 2, 1.2, level.beachY + beachH / 2, surface("sand", 0xdcc290, 1));

    // Zone floors: crash plaza, side yards, hotel lobby
    const zoneFloors: [number, number, number, number, number][] = [
      [900, 960, 1100, 1000, 0x8a8272], // LZ courtyard
      [1750, 900, 500, 700, 0x7a7262], // courtyard 2
      [3400, 900, 450, 700, 0x7a7262], // courtyard 3
      [3930, 1100, 340, 1100, 0x4c443a], // Hotel Zanzibar interior
      [5550, 900, 600, 280, 0x3a3832], // tunnel floor
    ];
    for (const [px, pz, pw, ph, color] of zoneFloors) {
      flat(pw, ph, px, 1.05, pz, surface("concrete", color, 0.92));
    }

    const mats: WallMats = {
      building: surface("plaster", 0xdccaa2, 0.9),
      building2: surface("plaster", 0xc29a7c, 0.9),
      building3: surface("plaster", 0xaeb4a4, 0.88),
      hotel: surface("plaster", 0xeadcc0, 0.82),
      interior: surface("plaster", 0x8a7c68, 0.92),
      bridge: surface("concrete", 0x77746a, 0.7, 0.15),
      pillar: surface("concrete", 0x96917f, 0.8),
      tower: surface("metal", 0x66745a, 0.5, 0.4),
      aa: surface("metal", 0x56604f, 0.45, 0.55),
      rubble: surface("concrete", 0xa89572, 0.95),
      wreck: surface("metal", 0x66805c, 0.45, 0.45),
      gate: surface("metal", 0x8c7450, 0.55, 0.4),
      window: new THREE.MeshStandardMaterial({
        color: 0x27424f,
        roughness: 0.08,
        metalness: 0.85,
      }),
      trim: surface("concrete", 0xb0a084, 0.75),
      plinth: surface("concrete", 0x7a6a54, 0.9),
      billboard: surface("plaster", 0xe8d494, 0.65),
      trunk: surface("concrete", 0x8a6c48, 0.9),
      leaf: new THREE.MeshStandardMaterial({
        color: 0x4c8a3c,
        roughness: 0.75,
        side: THREE.DoubleSide,
      }),
    };

    let bi = 0;
    for (const w of level.walls) {
      this.wallGroup.add(meshForWall(w, mats, bi++));
    }

    for (const ramp of level.ramps) this.wallGroup.add(meshForRamp(ramp, mats));

    // Signs + dig-in props
    this.wallGroup.add(makeBillboard(1200, 520, mats));
    this.wallGroup.add(makeBillboard(3860, 480, mats)); // Hotel Zanzibar street face
    this.wallGroup.add(makeSandbagNest(620, 820, mats));

    // Distant skyline props
    for (const [sx, sz, sw, sh, stories] of [
      [400, 120, 180, 100, 4],
      [900, 80, 220, 90, 5],
      [1600, 60, 200, 80, 6],
      [2400, 100, 240, 100, 4],
      [3200, 80, 180, 90, 5],
      [4500, 100, 200, 100, 4],
      [5400, 120, 220, 90, 5],
    ] as const) {
      this.wallGroup.add(
        makeSkylineBlock(sx, sz, sw, sh, stories, mats, bi++),
      );
    }

    const startMat = surface("concrete", 0x68705f, 0.9);
    const endMat = surface("concrete", 0x557050, 0.9);
    for (const [r, mat] of [
      [level.startSaferoom, startMat],
      [level.endSaferoom, endMat],
    ] as const) {
      flat(r.w, r.h, r.x + r.w / 2, 1.3, r.y + r.h / 2, mat);
    }

    this.doorMesh = meshForWall(level.door, mats, 0);
    setShadows(this.doorMesh);
    this.scene.add(this.doorMesh);

    for (const p of level.pickups) this.addPickupMesh(p);

    // Beach palms along the full coast run
    const palmPositions = [
      [3300, 1920],
      [3500, 2100],
      [3750, 1980],
      [4050, 2200],
      [4300, 1950],
      [4550, 2150],
      [4800, 2000],
      [5000, 2180],
      [3600, 2280],
      [4450, 2350],
      [4900, 2300],
      [3850, 2400],
      [4650, 1880],
      [5150, 2050],
    ] as const;
    for (const [px, pz] of palmPositions) {
      if (pz < level.beachY) continue;
      this.wallGroup.add(makePalm(px, pz, mats));
    }

    // Collapse thousands of static boxes into one mesh per material
    const walls = mergeByMaterial(this.wallGroup, true);
    const floors = mergeByMaterial(ground, false);
    this.wallGroup.clear();
    this.wallGroup.add(...walls, ...floors);

    // Ocean beyond the sand
    const oceanH = Math.max(40, level.height - level.oceanY - 20);
    const oceanW = level.width + 600;
    this.oceanNormal.repeat.set(oceanW / 320, (oceanH + 280) / 320);
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(oceanW, oceanH + 280),
      new THREE.MeshStandardMaterial({
        color: 0x1f6c88,
        roughness: 0.18,
        metalness: 0.3,
        normalMap: this.oceanNormal,
        envMapIntensity: 1.8,
      }),
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(level.width / 2, 1.6, level.oceanY + oceanH / 2 + 140);
    ocean.receiveShadow = true;
    this.wallGroup.add(ocean);

    this.effects.clear();
    this.levelBuiltFor = level;
  }

  private addPickupMesh(p: Level["pickups"][number]): THREE.Object3D {
    const mesh = makePickupMesh(p.kind, p.gun);
    mesh.position.set(p.pos.x, p.elev, p.pos.y);
    setShadows(mesh);
    this.scene.add(mesh);
    this.pickupMeshes.set(p.id, mesh);
    return mesh;
  }

  setLook(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = pitch;
  }

  sync(
    level: Level,
    survivors: Survivor[],
    infected: Infected[],
    projectiles: Projectile[],
    fx: CombatFx,
    localId: string | null,
  ): void {
    if (this.levelBuiltFor !== level) this.resetLevel(level);

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.oceanNormal.offset.x = (now / 60000) % 1;
    this.oceanNormal.offset.y = (now / 45000) % 1;

    if (this.doorMesh) this.doorMesh.visible = !level.doorOpen;

    // Pickups come and go (dropped guns), so meshes follow the list
    const seenPickups = new Set<string>();
    for (const p of level.pickups) {
      seenPickups.add(p.id);
      const mesh = this.pickupMeshes.get(p.id) ?? this.addPickupMesh(p);
      mesh.visible = !p.taken;
      if (mesh.visible) mesh.rotation.y += p.kind === "weapon" ? 0.008 : 0.02;
    }
    for (const [id, mesh] of this.pickupMeshes) {
      if (seenPickups.has(id)) continue;
      this.scene.remove(mesh);
      disposeObject(mesh);
      this.pickupMeshes.delete(id);
    }

    // Survivors
    const seenS = new Set<string>();
    for (const s of survivors) {
      seenS.add(s.id);
      let rec = this.survivorMeshes.get(s.id);
      if (!rec) {
        const group = makeCharacterBody(s.radius, 56, s.color);
        const gun = makeWorldGun(s.weapon);
        group.add(gun);
        setShadows(group);
        this.scene.add(group);
        rec = {
          mesh: group,
          label: makeLabel(s.name),
          gun,
          weapon: s.weapon,
        };
        rec.label!.position.y = 72;
        group.add(rec.label!);
        this.survivorMeshes.set(s.id, rec);
      } else if (rec.weapon !== s.weapon) {
        if (rec.gun) {
          rec.mesh.remove(rec.gun);
          disposeObject(rec.gun);
        }
        rec.gun = makeWorldGun(s.weapon);
        setShadows(rec.gun);
        rec.mesh.add(rec.gun);
        rec.weapon = s.weapon;
      }
      if (rec.gun) rec.gun.visible = s.state === "alive";
      const hideLocal = s.id === localId && s.state !== "dead";
      rec.mesh.visible = !hideLocal && s.state !== "dead";
      if (s.state === "dead") {
        rec.mesh.visible = !s.corpseRecorded;
        rec.mesh.rotation.z = Math.PI / 2;
      } else if (s.state === "incap") {
        rec.mesh.rotation.z = Math.PI / 2;
        rec.mesh.visible = s.id !== localId;
      } else {
        rec.mesh.rotation.z = 0;
      }
      animateLegs(rec, s.pos.x, s.pos.y, s.state === "alive");
      rec.mesh.position.set(s.pos.x, s.elev, s.pos.y);
      rec.mesh.scale.y = 1 - s.crouch * 0.32;
      rec.mesh.rotation.y = -s.facing + Math.PI / 2;
    }
    for (const [id, rec] of this.survivorMeshes) {
      if (!seenS.has(id)) {
        this.scene.remove(rec.mesh);
        disposeObject(rec.mesh);
        this.survivorMeshes.delete(id);
      }
    }

    // Infected
    const seenI = new Set<string>();
    for (const inf of infected) {
      if (inf.state === "exploded" || (inf.state === "dead" && !inf.corpse)) continue;
      seenI.add(inf.id);
      let rec = this.infectedMeshes.get(inf.id);
      if (!rec) {
        const h = FLOOD_HEIGHT[inf.kind];
        const group = inf.corpse?.survivorColor
          ? makeCharacterBody(inf.radius, h, inf.corpse.survivorColor)
          : inf.kind === "raider" ? makeRaiderBody(inf.radius, h) : makeFloodBody(inf.kind, inf.radius, h);
        // Yaw first, then lean in the body's own frame (stagger)
        group.rotation.order = "YXZ";
        if (inf.kind !== "combat" && inf.kind !== "infection") {
          const label = makeLabel(FLOOD_FORM_LABEL[inf.kind]);
          label.position.y = h + 10;
          group.add(label);
          rec = { mesh: group, label };
        } else {
          rec = { mesh: group };
        }
        setShadows(group);
        this.scene.add(group);
        this.infectedMeshes.set(inf.id, rec);
      }
      const weapon = inf.gun?.id;
      if (rec.weapon !== weapon) {
        if (rec.gun) {
          rec.mesh.remove(rec.gun);
          disposeObject(rec.gun);
        }
        rec.gun = weapon ? makeWorldGun(weapon) : undefined;
        if (rec.gun) {
          const mount = rec.mesh.userData.gunMount as THREE.Vector3 | undefined;
          if (mount) rec.gun.position.copy(mount);
          else rec.gun.position.set(inf.radius * 0.85, FLOOD_HEIGHT[inf.kind] * 0.59, 9);
          rec.gun.rotation.set(0, 0, -0.16);
          setShadows(rec.gun);
          rec.mesh.add(rec.gun);
        }
        rec.weapon = weapon;
      }
      const down = !!inf.corpse;
      if (rec.label) rec.label.visible = !down;
      animateLegs(rec, inf.pos.x, inf.pos.y, !down && !inf.rising);
      if (inf.kind === "carrier" || inf.kind === "infection") {
        const swell = Math.sin(now / 260 + rec.mesh.id) * 0.05;
        rec.mesh.scale.set(1 + swell, 1 - swell, 1 + swell);
      }
      if (inf.armLost && !rec.armGone) {
        const arm = rec.mesh.getObjectByName("blade-arm");
        if (arm) arm.visible = false;
        const stump = rec.mesh.getObjectByName("arm-stump");
        if (stump) stump.visible = true;
        rec.armGone = true;
      }
      rec.mesh.position.set(inf.pos.x, inf.elev, inf.pos.y);
      rec.mesh.rotation.y = -inf.facing + Math.PI / 2;
      // Stagger: rock back hard on a heavy hit, twitch on a flinch
      const reel = inf.staggerMax > 0 ? inf.stagger / inf.staggerMax : 0;
      const heavyReel = inf.staggerMax > 0.3;
      rec.mesh.rotation.x = -Math.sin(reel * Math.PI) * (heavyReel ? 0.45 : 0.14);
      rec.mesh.rotation.z = heavyReel ? Math.sin(reel * Math.PI * 3) * 0.08 * reel : 0;
      if (down) {
        const imminent = inf.corpse?.rise;
        const twitch = imminent != null ? 0.04 + 0.12 * Math.max(0, 1 - imminent / 4) : 0;
        rec.mesh.rotation.x = Math.PI / 2 + twitch * Math.sin(now / 47 + rec.mesh.id);
        rec.mesh.rotation.z = twitch * Math.sin(now / 66);
        rec.mesh.position.y += 7;
      } else if (inf.rising) {
        rec.mesh.rotation.x = Math.PI / 2 * (inf.rising / RISE_TIME) ** 1.6;
        rec.mesh.position.y += 7 * inf.rising / RISE_TIME;
      } else if (inf.leap) {
        rec.mesh.rotation.x = 0.3;
      }
    }
    for (const [id, rec] of this.infectedMeshes) {
      if (!seenI.has(id)) {
        this.scene.remove(rec.mesh);
        disposeObject(rec.mesh);
        this.infectedMeshes.delete(id);
      }
    }

    // Projectiles
    const seenP = new Set<string>();
    for (const p of projectiles) {
      seenP.add(p.id);
      let mesh = this.projectileMeshes.get(p.id);
      if (!mesh) {
        if (p.kind === "frag") {
          mesh = new THREE.Mesh(
            new THREE.SphereGeometry(3.6, 12, 8),
            new THREE.MeshStandardMaterial({ color: 0x3e5a32, roughness: 0.6, metalness: 0.3 }),
          );
        } else if (p.kind === "plasma") {
          mesh = new THREE.Mesh(
            new THREE.SphereGeometry(3.8, 14, 10),
            new THREE.MeshStandardMaterial({
              color: 0xa8dcff,
              emissive: 0x3a8cff,
              emissiveIntensity: 2.4,
              roughness: 0.2,
            }),
          );
        } else if (p.kind === "pipe") {
          mesh = new THREE.Mesh(
            new THREE.CylinderGeometry(4, 4, 14, 8),
            new THREE.MeshStandardMaterial({
              color: 0xd4d4d4,
              metalness: 0.5,
              roughness: 0.35,
            }),
          );
          mesh.rotation.z = Math.PI / 2;
        } else {
          mesh = new THREE.Mesh(
            new THREE.CylinderGeometry(4, 5, 12, 8),
            new THREE.MeshStandardMaterial({
              color: 0xd4782a,
              emissive: 0xd4782a,
              emissiveIntensity: 0.35,
              roughness: 0.4,
            }),
          );
        }
        setShadows(mesh);
        this.scene.add(mesh);
        this.projectileMeshes.set(p.id, mesh);
      }
      mesh.position.set(p.pos.x, p.y, p.pos.y);
      if (p.kind === "plasma") {
        // Stuck plasma pulses faster as the fuse runs down
        const pulse = 1 + 0.25 * Math.sin(now / (p.stuck ? 40 : 90));
        mesh.scale.setScalar(pulse);
      } else if (!p.stuck && Math.hypot(p.vel.x, p.vel.y) > 5) {
        mesh.rotation.x = now / 90;
      }
    }
    for (const [id, mesh] of this.projectileMeshes) {
      if (!seenP.has(id)) {
        this.scene.remove(mesh);
        disposeObject(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    // Camera + first-person viewmodel from local survivor
    const local = survivors.find((s) => s.id === localId);
    if (local) {
      const eye =
        local.state === "incap"
          ? 18
          : local.state === "dead"
            ? 12
            : EYE_HEIGHT - local.crouch * 20;
      this.camera.position.set(local.pos.x, local.elev + eye, local.pos.y);
      const euler = new THREE.Euler(this.pitch, this.yaw, 0, "YXZ");
      this.camera.quaternion.setFromEuler(euler);
      const aimed = aimFov(local.weapon, local.zoomLevel);
      const fov = HIP_FOV + (aimed - HIP_FOV) * (local.state === "alive" ? local.ads : 0);
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }

      // Walk bob follows how far the player actually moved this frame
      const moved = Math.hypot(local.pos.x - this.lastEye.x, local.pos.y - this.lastEye.y);
      this.lastEye.set(local.pos.x, local.pos.y);
      const walking = moved > 0.2 && moved < 40 && onGround(local);
      if (walking) this.bob += moved * 0.055;
      this.bobAmount += ((walking ? 1 : 0) - this.bobAmount) * Math.min(1, dt * 8);

    }

    // Each hand counts its rounds fired: a rise since last frame is a shot
    const same = !!local && local.id === this.lastShooter;
    const fired = same && local!.shots > this.lastShots;
    const firedLeft = same && local!.leftShots > this.lastLeftShots;
    if (local) {
      this.lastShots = local.shots;
      this.lastLeftShots = local.leftShots;
      this.lastShooter = local.id;
      this.syncViewmodel(local, fired, dt);
      this.syncLeftViewmodel(local, firedLeft, dt);
    } else {
      this.clearViewmodel();
      this.clearLeftViewmodel();
    }

    const muzzle = this.muzzlePosition();
    if (muzzle && fired) this.effects.muzzleFlash(muzzle, 9);
    if (firedLeft && this.leftViewmodel?.visible) {
      this.camera.updateMatrixWorld(true);
      const leftMuzzle = this.leftViewmodel.localToWorld(
        (this.leftViewmodel.userData.muzzle as THREE.Vector3).clone(),
      );
      this.effects.muzzleFlash(leftMuzzle, 9);
    }
    this.atmosphere.follow(this.camera.position);
    this.effects.update(fx, dt, this.camera.position, muzzle);
  }

  private muzzlePosition(): THREE.Vector3 | null {
    if (!this.viewmodel?.visible || this.viewmodelWeapon === "melee") return null;
    if (this.viewmodelWeapon && WEAPONS[this.viewmodelWeapon].sword) return null;
    this.camera.updateMatrixWorld(true);
    return this.viewmodel.localToWorld(
      (this.viewmodel.userData.muzzle as THREE.Vector3).clone(),
    );
  }

  private syncViewmodel(local: Survivor, fired: boolean, dt: number): void {
    // Recoil spring: each shot shoves the gun back and up, then it settles
    const rec = WEAPONS[local.weapon].recoil;
    if (fired && rec) {
      const steady = 1 - 0.4 * local.ads;
      this.vmPush = Math.min(rec.push * 2.2, this.vmPush + rec.push * steady);
      this.vmClimb = Math.min(rec.climb * 2, this.vmClimb + rec.climb * steady);
      this.vmRoll += (Math.random() - 0.5) * rec.climb * 0.5;
    }
    const settle = Math.min(1, dt * (rec?.recover ?? 9) * 1.4);
    this.vmPush -= this.vmPush * settle;
    this.vmClimb -= this.vmClimb * settle;
    this.vmRoll -= this.vmRoll * settle;

    // A full scope overlay replaces the gun on screen
    const scoped = !!WEAPONS[local.weapon].scope && local.ads > 0.8;
    const show =
      local.state === "alive" && !local.pinnedBy && !local.smokedBy && !scoped;
    if (!show) {
      if (this.viewmodel) this.viewmodel.visible = false;
      return;
    }

    if (this.viewmodelWeapon !== local.weapon || !this.viewmodel) {
      this.clearViewmodel();
      this.viewmodel = makeViewmodel(local.weapon);
      this.viewmodelBasePos.copy(this.viewmodel.position);
      this.viewmodelBaseRot.copy(this.viewmodel.rotation);
      setShadows(this.viewmodel, false);
      this.camera.add(this.viewmodel);
      this.viewmodelWeapon = local.weapon;
    }

    this.viewmodel.visible = true;
    const kick = this.vmPush;
    const meleeKick =
      local.shoveCooldown > 0.55
        ? (local.shoveCooldown - 0.55) / 0.3
        : 0;
    const reloadDip = local.reloadTimer > 0 ? 8 : 0;
    const swayX = Math.cos(this.bob) * 0.7 * this.bobAmount;
    const swayY =
      -Math.abs(Math.sin(this.bob)) * 0.8 * this.bobAmount +
      Math.sin(this.lastFrame / 700) * 0.15;
    // Aiming brings the gun to the centre line and up toward the eye
    const ads = local.ads;
    const hipSway = 1 - ads * 0.85;
    this.viewmodel.position.set(
      this.viewmodelBasePos.x * (1 - ads) + meleeKick * 4 + swayX * hipSway,
      this.viewmodelBasePos.y + (-6 - this.viewmodelBasePos.y) * ads * 0.55 - reloadDip + meleeKick * 6 + swayY * hipSway + this.vmClimb * 3,
      this.viewmodelBasePos.z + kick * (1 - ads * 0.5) - meleeKick * 10 + ads * 4,
    );
    this.viewmodel.rotation.set(
      this.viewmodelBaseRot.x + (reloadDip ? 0.35 : 0) - this.vmClimb * (1 - ads * 0.5) - meleeKick * 0.4,
      this.viewmodelBaseRot.y + meleeKick * 0.15,
      this.viewmodelBaseRot.z + meleeKick * 0.25 + this.vmRoll,
    );
  }

  /** Left-hand gun while dual-wielding: mirrors the right, with its own kick. */
  private syncLeftViewmodel(local: Survivor, fired: boolean, dt: number): void {
    const id = local.left?.id ?? null;
    const show = !!id && local.state === "alive" && !local.pinnedBy && !local.smokedBy;
    if (!show) {
      this.clearLeftViewmodel();
      return;
    }
    if (this.leftWeapon !== id || !this.leftViewmodel) {
      this.clearLeftViewmodel();
      this.leftViewmodel = makeLeftViewmodel(id!);
      setShadows(this.leftViewmodel, false);
      this.camera.add(this.leftViewmodel);
      this.leftWeapon = id;
    }
    const rec = WEAPONS[id!].recoil;
    if (fired && rec) this.vmLeftPush = Math.min(rec.push * 2.2, this.vmLeftPush + rec.push);
    this.vmLeftPush -= this.vmLeftPush * Math.min(1, dt * (rec?.recover ?? 9) * 1.4);
    const reloadDip = (local.left?.reloadTimer ?? 0) > 0 ? 8 : 0;
    const swayX = Math.cos(this.bob) * 0.7 * this.bobAmount;
    const swayY = -Math.abs(Math.sin(this.bob)) * 0.8 * this.bobAmount;
    // Mirror the right-hand rest pose
    this.leftViewmodel.position.set(
      -this.viewmodelBasePos.x - swayX,
      this.viewmodelBasePos.y - reloadDip + swayY,
      this.viewmodelBasePos.z + this.vmLeftPush,
    );
    this.leftViewmodel.rotation.set(
      this.viewmodelBaseRot.x + (reloadDip ? 0.35 : 0) - this.vmLeftPush * 0.03,
      this.viewmodelBaseRot.y,
      -this.viewmodelBaseRot.z,
    );
  }

  private clearLeftViewmodel(): void {
    if (!this.leftViewmodel) return;
    this.camera.remove(this.leftViewmodel);
    disposeObject(this.leftViewmodel);
    this.leftViewmodel = null;
    this.leftWeapon = null;
  }

  private clearViewmodel(): void {
    if (!this.viewmodel) return;
    this.camera.remove(this.viewmodel);
    disposeObject(this.viewmodel);
    this.viewmodel = null;
    this.viewmodelWeapon = null;
  }

  render(): void {
    const now = performance.now();
    const ms = this.lastRender ? now - this.lastRender : 16.7;
    this.lastRender = now;
    if (ms > 0 && ms < 250) this.fps += (1000 / ms - this.fps) * 0.05;
    if (this.contextLost) return;
    if (this.graphics.dynamicResolution && this.dynRes.sample(ms)) this.resize();
    this.atmosphere.render();
  }

  clearDynamic(): void {
    this.clearViewmodel();
    this.clearLeftViewmodel();
    for (const rec of this.survivorMeshes.values()) {
      this.scene.remove(rec.mesh);
      disposeObject(rec.mesh);
    }
    this.survivorMeshes.clear();
    for (const rec of this.infectedMeshes.values()) {
      this.scene.remove(rec.mesh);
      disposeObject(rec.mesh);
    }
    this.infectedMeshes.clear();
    for (const m of this.projectileMeshes.values()) {
      this.scene.remove(m);
      disposeObject(m);
    }
    this.projectileMeshes.clear();
  }

  dispose(): void {
    this.clearDynamic();
    this.effects.clear();
    this.atmosphere.dispose();
    this.renderer.dispose();
  }
}

function boxFromRect(
  r: { x: number; y: number; w: number; h: number },
  height: number,
  mat: THREE.Material,
  yBase = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(r.w, height, r.h), mat);
  mesh.position.set(r.x + r.w / 2, yBase + height / 2, r.y + r.h / 2);
  return mesh;
}

function meshForWall(
  w: LevelWall,
  mats: WallMats,
  index: number,
): THREE.Object3D {
  const style = w.style ?? "building";
  const base = w.base;
  const height = w.top - base;
  switch (style) {
    case "bridge":
    case "pillar":
    case "interior":
    case "rubble":
    case "gate":
      return boxFromRect(w, height, mats[style]!, base);
    case "slab":
      return boxFromRect(w, height, mats.trim, base);
    case "rail":
      return boxFromRect(w, height, mats.bridge, base);
    case "tower": {
      const group = new THREE.Group();
      const stem = boxFromRect(
        { x: w.x + w.w * 0.32, y: w.y + w.h * 0.32, w: w.w * 0.36, h: w.h * 0.36 },
        190,
        mats.tower,
      );
      const platform = boxFromRect(w, 16, mats.tower, 190);
      const rail = boxFromRect(
        { x: w.x - 6, y: w.y - 6, w: w.w + 12, h: w.h + 12 },
        16,
        mats.tower,
        206,
      );
      // Energy shield shimmer (simple translucent panel)
      const shield = boxFromRect(
        { x: w.x + 4, y: w.y + 4, w: w.w - 8, h: w.h - 8 },
        40,
        new THREE.MeshStandardMaterial({
          color: 0x40c060,
          transparent: true,
          opacity: 0.35,
          roughness: 0.2,
          metalness: 0.6,
          emissive: 0x208040,
          emissiveIntensity: 0.4,
        }),
        222,
      );
      group.add(stem, platform, rail, shield);
      return group;
    }
    case "hotel":
      return base === 0 && height > WALL_HEIGHT
        ? makeFacadeBuilding(w, height, mats.hotel, mats, true)
        : boxFromRect(w, height, mats.hotel, base);
    case "aa":
      return makeAaGun(w, mats);
    case "wreck":
      return makePelicanWreck(w, mats);
    default: {
      const palette = [mats.building, mats.building2, mats.building3];
      return makeFacadeBuilding(w, height, palette[index % palette.length]!, mats, false);
    }
  }
}

function meshForRamp(r: Ramp, mats: WallMats): THREE.Object3D {
  const mat = r.style === "bridge" ? mats.bridge : r.style === "hotel" ? mats.interior : mats.trim;
  const xAxis = r.rise === "e" || r.rise === "w";
  const forward = r.rise === "e" || r.rise === "s";
  if (r.stairs) {
    const group = new THREE.Group();
    const count = Math.ceil((r.high - r.low) / 9);
    for (let i = 0; i < count; i++) {
      const step = forward ? i : count - 1 - i;
      const w = xAxis ? r.w / count : r.w;
      const h = xAxis ? r.h : r.h / count;
      const rect = { x: r.x + (xAxis ? w * step : 0), y: r.y + (xAxis ? 0 : h * step), w, h };
      group.add(boxFromRect(rect, r.low + (r.high - r.low) * (i + 0.5) / count, mat));
    }
    return group;
  }
  const mesh = boxFromRect(r, r.high, mat);
  const positions = mesh.geometry.attributes.position!;
  const length = xAxis ? r.w : r.h;
  for (let i = 0; i < positions.count; i++) {
    if (positions.getY(i) <= 0) continue;
    const coord = xAxis ? positions.getX(i) : positions.getZ(i);
    const fraction = 0.5 + (forward ? coord : -coord) / length;
    positions.setY(i, r.low + (r.high - r.low) * fraction - r.high / 2);
  }
  mesh.geometry.computeVertexNormals();
  return mesh;
}

/** Cream Mid-East / Old Mombasa facade with punched windows. */
function makeFacadeBuilding(
  w: Pick<LevelWall, "x" | "y" | "w" | "h">,
  height: number,
  bodyMat: THREE.Material,
  mats: WallMats,
  hotel: boolean,
): THREE.Group {
  const group = new THREE.Group();
  const body = boxFromRect(w, height, bodyMat);
  group.add(body);

  // Roof overhang
  const roof = boxFromRect(
    { x: w.x - 6, y: w.y - 6, w: w.w + 12, h: w.h + 12 },
    10,
    mats.trim,
    height,
  );
  group.add(roof);
  // Darker base course and a mid-height ledge break up the flat faces
  for (const [y, h, grow] of [
    [0, 14, 3],
    [55, 5, 4],
  ] as const) {
    group.add(
      boxFromRect(
        { x: w.x - grow, y: w.y - grow, w: w.w + grow * 2, h: w.h + grow * 2 },
        h,
        mats.plinth,
        y,
      ),
    );
  }

  const winMat = mats.window;
  const cx = w.x + w.w / 2;
  const cz = w.y + w.h / 2;
  const stories = Math.max(2, Math.floor(height / 50));
  const winH = 28;
  const winW = 22;

  // Windows on all four faces — Old Mombasa cream + dark grid read
  const colsX = Math.max(2, Math.floor(w.w / 38));
  const colsZ = Math.max(2, Math.floor(w.h / 38));
  for (let s = 0; s < stories; s++) {
    const wy = 32 + s * 46;
    for (let c = 0; c < colsX; c++) {
      const wx = w.x + 24 + c * ((w.w - 36) / Math.max(1, colsX - 0.2));
      const n = new THREE.Mesh(new THREE.BoxGeometry(winW, winH, 4), winMat);
      n.position.set(wx, wy, w.y - 1.5);
      group.add(n);
      const sFace = n.clone();
      sFace.position.z = w.y + w.h + 1.5;
      group.add(sFace);
      for (const z of [w.y - 2, w.y + w.h + 2]) {
        const sill = new THREE.Mesh(new THREE.BoxGeometry(winW + 8, 4, 8), mats.trim);
        sill.position.set(wx, wy - winH / 2 - 2, z);
        const lintel = sill.clone();
        lintel.position.y = wy + winH / 2 + 2;
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(2, winH, 5), mats.trim);
        mullion.position.set(wx, wy, z);
        group.add(sill, lintel, mullion);
      }
    }
    for (let c = 0; c < colsZ; c++) {
      const wz = w.y + 24 + c * ((w.h - 36) / Math.max(1, colsZ - 0.2));
      const e = new THREE.Mesh(new THREE.BoxGeometry(4, winH, winW), winMat);
      e.position.set(w.x - 1.5, wy, wz);
      group.add(e);
      const west = e.clone();
      west.position.x = w.x + w.w + 1.5;
      group.add(west);
      for (const x of [w.x - 2, w.x + w.w + 2]) {
        const sill = new THREE.Mesh(new THREE.BoxGeometry(8, 4, winW + 8), mats.trim);
        sill.position.set(x, wy - winH / 2 - 2, wz);
        const lintel = sill.clone();
        lintel.position.y = wy + winH / 2 + 2;
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(5, winH, 2), mats.trim);
        mullion.position.set(x, wy, wz);
        group.add(sill, lintel, mullion);
      }
    }
  }

  if (hotel) {
    // Lobby arch hint on east face
    const arch = new THREE.Mesh(
      new THREE.BoxGeometry(8, 52, Math.min(80, w.h * 0.4)),
      mats.window,
    );
    arch.position.set(w.x + w.w + 2, 30, cz);
    group.add(arch);
  }

  void cx;
  return group;
}

/** Crashed Pelican — fuselage + stub wings + thruster pods. */
function makePelicanWreck(w: LevelWall, mats: WallMats): THREE.Group {
  const group = new THREE.Group();
  const cx = w.x + w.w / 2;
  const cz = w.y + w.h / 2;
  const longX = w.w >= w.h;
  const olive = mats.wreck;
  const metal = mats.trim;

  // Nose points east (toward gate) so spawn look reads a crashed dropship silhouette
  const fuse = new THREE.Mesh(
    new THREE.BoxGeometry(280, 48, 70),
    olive,
  );
  fuse.position.set(cx, 36, cz);
  fuse.rotation.z = 0.18;
  fuse.rotation.y = 0.08;
  group.add(fuse);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(50, 36, 40), mats.window);
  nose.position.set(cx + 150, 42, cz);
  group.add(nose);

  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(70, 10, 180), metal);
    wing.position.set(cx + 20, 44, cz + side * 90);
    wing.rotation.x = side * 0.35;
    wing.rotation.z = 0.15;
    group.add(wing);
    const pod = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 20, 55, 8),
      olive,
    );
    pod.rotation.z = Math.PI / 2;
    pod.position.set(cx + 10, 32, cz + side * 120);
    group.add(pod);
  }

  const tail = new THREE.Mesh(new THREE.BoxGeometry(110, 22, 30), olive);
  tail.position.set(cx - 160, 50, cz);
  group.add(tail);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(14, 55, 48), metal);
  fin.position.set(cx - 190, 78, cz);
  group.add(fin);

  // Keep a low collision-volume stand-in for the original rect (already in walls)
  void longX;
  void w;
  return group;
}

function makeSandbagNest(x: number, z: number, mats: WallMats): THREE.Group {
  const g = new THREE.Group();
  const bag = mats.rubble;
  const rings: [number, number, number, number][] = [
    [x - 40, z - 28, 80, 16],
    [x - 40, z + 20, 80, 16],
    [x - 48, z - 20, 16, 56],
  ];
  for (const [bx, bz, bw, bd] of rings) {
    g.add(
      boxFromRect({ x: bx, y: bz, w: bw, h: bd }, 18, bag, 0),
    );
  }
  // Gun tripod
  const gun = new THREE.Mesh(
    new THREE.BoxGeometry(8, 10, 36),
    mats.bridge,
  );
  gun.position.set(x, 24, z);
  g.add(gun);
  return g;
}

/** Beach AA turret — pad + barrel silhouette. */
function makeAaGun(w: LevelWall, mats: WallMats): THREE.Group {
  const g = new THREE.Group();
  const cx = w.x + w.w / 2;
  const cz = w.y + w.h / 2;
  g.add(boxFromRect(w, 14, mats.aa, 0));
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(22, 28, 20, 8),
    mats.aa,
  );
  base.position.set(cx, 24, cz);
  g.add(base);
  const barrel = new THREE.Mesh(
    new THREE.BoxGeometry(70, 10, 12),
    mats.trim,
  );
  barrel.position.set(cx + 20, 40, cz);
  barrel.rotation.z = -0.35;
  g.add(barrel);
  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(24, 16, 24),
    mats.bridge,
  );
  seat.position.set(cx - 10, 28, cz);
  g.add(seat);
  return g;
}

function makeBillboard(x: number, z: number, mats: WallMats): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.BoxGeometry(10, 120, 10),
    mats.pillar,
  );
  pole.position.set(x, 60, z);
  g.add(pole);
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(160, 50, 6),
    mats.billboard,
  );
  board.position.set(x, 130, z);
  g.add(board);
  // Dark letter strip (reads as signage at distance)
  const letters = new THREE.Mesh(
    new THREE.BoxGeometry(130, 18, 4),
    mats.window,
  );
  letters.position.set(x, 132, z + 4);
  g.add(letters);
  return g;
}

function makeSkylineBlock(
  x: number,
  z: number,
  w: number,
  d: number,
  stories: number,
  mats: WallMats,
  index: number,
): THREE.Group {
  const h = 70 + stories * 42;
  const palette = [mats.building, mats.building2, mats.building3];
  const mat = palette[index % palette.length]!;
  return makeFacadeBuilding(
    { x, y: z, w, h: d },
    h,
    mat,
    mats,
    false,
  );
}

function makePalm(x: number, z: number, mats: WallMats): THREE.Group {
  const g = new THREE.Group();
  const lean = ((x * 0.013 + z * 0.007) % 1) * 0.3 - 0.15;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(4, 7, 100, 10), mats.trunk);
  trunk.position.set(x, 50, z);
  trunk.rotation.z = lean;
  g.add(trunk);
  const topX = x - Math.sin(lean) * 50;
  for (let i = 0; i < 9; i++) {
    // Tapered strip that arches up, then droops
    const geo = new THREE.PlaneGeometry(70, 20, 8, 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const t = (pos.getX(v) + 35) / 70;
      const across = pos.getY(v) * (1 - t * 0.9);
      const rise = Math.sin(t * Math.PI * 0.8) * 16 - t * t * 20;
      pos.setXYZ(v, t * 70, rise - Math.abs(across) * 0.35, across);
    }
    geo.computeVertexNormals();
    const leaf = new THREE.Mesh(geo, mats.leaf);
    leaf.position.set(topX, 98 + (i % 3) * 3, z);
    leaf.rotation.y = (i / 9) * Math.PI * 2 + x;
    g.add(leaf);
  }
  return g;
}

function makeLabel(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.font = "700 28px 'Barlow Condensed', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "rgba(0,0,0,0.75)";
  ctx.strokeText(text, 128, 32);
  ctx.fillStyle = "#f0f0f0";
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(60, 15, 1);
  return spr;
}

function surface(
  kind: SurfaceKind,
  color: number,
  roughness: number,
  metalness = 0,
): THREE.MeshStandardMaterial {
  const map = surfaceTexture(kind);
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    map,
    bumpMap: map,
    bumpScale: 1.5,
  });
}

function setShadows(obj: THREE.Object3D, cast = true): void {
  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.userData.noShadow) return;
    child.castShadow = cast;
    child.receiveShadow = true;
  });
}

function animateLegs(rec: MeshRecord, x: number, z: number, upright: boolean): void {
  const legs = rec.mesh.userData.legs as THREE.Object3D[] | undefined;
  if (!legs) return;
  const moved = Math.hypot(x - rec.mesh.position.x, z - rec.mesh.position.z);
  const walking = upright && moved > 0.15 && moved < 40;
  if (walking) rec.stride = (rec.stride ?? 0) + moved * 0.11;
  const reach = (rec.mesh.userData.swing as number | undefined) ?? 0.65;
  const swing = walking ? Math.sin(rec.stride!) * reach : 0;
  legs.forEach((leg, i) => {
    leg.rotation.x = i % 2 ? -swing : swing;
  });
}

/**
 * Bake a static group into one mesh per material, with world-scale UVs so
 * textures keep the same texel size on every box.
 */
function mergeByMaterial(root: THREE.Object3D, castShadow: boolean): THREE.Mesh[] {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geo = (child.geometry as THREE.BufferGeometry).clone();
    geo.applyMatrix4(child.matrixWorld);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const normal = geo.attributes.normal as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const nx = Math.abs(normal.getX(i));
      const ny = Math.abs(normal.getY(i));
      const nz = Math.abs(normal.getZ(i));
      const u = nx > ny && nx > nz ? pos.getZ(i) : pos.getX(i);
      const v = ny >= nx && ny >= nz ? pos.getZ(i) : pos.getY(i);
      uv.setXY(i, u / 190, v / 190);
    }
    const material = child.material as THREE.Material;
    const list = buckets.get(material);
    if (list) list.push(geo);
    else buckets.set(material, [geo]);
  });
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) child.geometry.dispose();
  });
  return [...buckets].map(([material, list]) => {
    const mesh = new THREE.Mesh(mergeGeometries(list), material);
    list.forEach((g) => g.dispose());
    mesh.castShadow =
      castShadow && !material.transparent && (material as THREE.MeshStandardMaterial).metalness < 0.8;
    mesh.receiveShadow = true;
    return mesh;
  });
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) (child as THREE.SkinnedMesh).skeleton.dispose();
    if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat && !mat.userData.shared) {
      const m = mat as THREE.Material & { map?: THREE.Texture };
      if (m.map && !m.map.userData.shared) m.map.dispose();
      m.dispose();
    }
  });
}
