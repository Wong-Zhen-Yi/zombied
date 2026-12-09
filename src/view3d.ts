import * as THREE from "three";
import type { CombatFx } from "./combat";
import { FLOOD_FORM_LABEL } from "./entities";
import {
  makeCharacterBody,
  makeFloodBody,
  makePickupMesh,
  makeViewmodel,
  makeWorldGun,
} from "./shapes";
import type {
  Infected,
  Level,
  LevelWall,
  Projectile,
  Survivor,
  WeaponId,
} from "./types";

export const EYE_HEIGHT = 56;
export const WALL_HEIGHT = 130;
export const BRIDGE_DECK_Y = 110;
export const BRIDGE_THICK = 32;

type MeshRecord = {
  mesh: THREE.Object3D;
  label?: THREE.Sprite;
  gun?: THREE.Object3D;
  weapon?: WeaponId;
};

type WallMats = Record<string, THREE.MeshStandardMaterial>;

export class View3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;

  private wallGroup = new THREE.Group();
  private floorMesh: THREE.Mesh | null = null;
  private saferoomMats: THREE.Mesh[] = [];
  private doorMesh: THREE.Object3D | null = null;
  private pickupMeshes = new Map<string, THREE.Object3D>();
  private survivorMeshes = new Map<string, MeshRecord>();
  private infectedMeshes = new Map<string, MeshRecord>();
  private projectileMeshes = new Map<string, THREE.Mesh>();
  private decalMeshes: THREE.Mesh[] = [];
  private traceLines: THREE.Line[] = [];
  private levelBuiltFor: Level | null = null;
  private yaw = 0;
  private pitch = 0;
  private viewmodel: THREE.Group | null = null;
  private viewmodelWeapon: WeaponId | null = null;
  private viewmodelBasePos = new THREE.Vector3(14, -12, -26);
  private viewmodelBaseRot = new THREE.Euler(0.08, Math.PI, 0.12);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Old Mombasa coastal daylight — bright equatorial sky
    this.renderer.setClearColor(0x9ad0ec, 1);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc8dde8, 1100, 4200);

    this.camera = new THREE.PerspectiveCamera(82, 1, 2, 7500);
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x9a8868, 1.25);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfff2d8, 1.35);
    dir.position.set(180, 620, -120);
    this.scene.add(dir);
    const fill = new THREE.AmbientLight(0xa0b0c0, 0.45);
    this.scene.add(fill);

    this.scene.add(this.wallGroup);
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w;
    this.canvas.height = h;
    this.renderer.setSize(w, h, false);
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
    for (const m of this.saferoomMats) {
      this.scene.remove(m);
      disposeObject(m);
    }
    this.saferoomMats = [];
    if (this.floorMesh) {
      this.scene.remove(this.floorMesh);
      disposeObject(this.floorMesh);
      this.floorMesh = null;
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

    // Street / courtyard concrete
    const floorGeo = new THREE.PlaneGeometry(level.width, level.height);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x8a806c,
      roughness: 0.96,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.set(level.width / 2, 0, level.height / 2);
    this.scene.add(this.floorMesh);

    // Liberty Street asphalt (gate → hotel), not through the LZ plaza
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(3400, 170),
      new THREE.MeshStandardMaterial({ color: 0x3a3834, roughness: 0.92 }),
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(3100, 1.1, 880);
    this.scene.add(road);
    this.saferoomMats.push(road);
    const lane = new THREE.Mesh(
      new THREE.PlaneGeometry(3200, 6),
      new THREE.MeshStandardMaterial({ color: 0xc4b060, roughness: 0.7 }),
    );
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(3100, 1.25, 880);
    this.scene.add(lane);
    this.saferoomMats.push(lane);

    // Beach sand
    const beachH = Math.max(40, level.oceanY - level.beachY);
    const beach = new THREE.Mesh(
      new THREE.PlaneGeometry(level.width - 80, beachH),
      new THREE.MeshStandardMaterial({ color: 0xd0b888, roughness: 1 }),
    );
    beach.rotation.x = -Math.PI / 2;
    beach.position.set(
      level.width / 2,
      1.2,
      level.beachY + beachH / 2,
    );
    this.scene.add(beach);
    this.saferoomMats.push(beach);

    // Ocean beyond the sand
    const oceanH = Math.max(40, level.height - level.oceanY - 20);
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(level.width + 600, oceanH + 280),
      new THREE.MeshStandardMaterial({
        color: 0x2a6e90,
        roughness: 0.3,
        metalness: 0.25,
      }),
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(level.width / 2, 0.4, level.oceanY + oceanH / 2 + 60);
    this.scene.add(ocean);
    this.saferoomMats.push(ocean);

    // Zone floors: crash plaza, side yards, hotel lobby
    const zoneFloors: [number, number, number, number, number][] = [
      [900, 960, 1100, 1000, 0x6a6458], // LZ courtyard
      [1750, 900, 500, 700, 0x5e584c], // courtyard 2
      [3400, 900, 450, 700, 0x5e584c], // courtyard 3
      [3930, 1100, 340, 1100, 0x3a342c], // Hotel Zanzibar interior
      [5550, 900, 600, 280, 0x2a2824], // tunnel floor
    ];
    for (const [px, pz, pw, ph, color] of zoneFloors) {
      const zf = new THREE.Mesh(
        new THREE.PlaneGeometry(pw, ph),
        new THREE.MeshStandardMaterial({ color, roughness: 0.95 }),
      );
      zf.rotation.x = -Math.PI / 2;
      zf.position.set(px, 1.05, pz);
      this.scene.add(zf);
      this.saferoomMats.push(zf);
    }

    const mats: WallMats = {
      building: new THREE.MeshStandardMaterial({ color: 0xd2c4a4, roughness: 0.88 }),
      building2: new THREE.MeshStandardMaterial({ color: 0xb8a888, roughness: 0.9 }),
      building3: new THREE.MeshStandardMaterial({ color: 0xc8b090, roughness: 0.86 }),
      hotel: new THREE.MeshStandardMaterial({ color: 0xe0d4bc, roughness: 0.8 }),
      interior: new THREE.MeshStandardMaterial({ color: 0x6a6054, roughness: 0.92 }),
      bridge: new THREE.MeshStandardMaterial({
        color: 0x5a5850,
        roughness: 0.6,
        metalness: 0.25,
      }),
      pillar: new THREE.MeshStandardMaterial({ color: 0x7a7668, roughness: 0.78 }),
      tower: new THREE.MeshStandardMaterial({
        color: 0x4a5640,
        roughness: 0.55,
        metalness: 0.35,
      }),
      aa: new THREE.MeshStandardMaterial({
        color: 0x3a4038,
        roughness: 0.45,
        metalness: 0.55,
      }),
      rubble: new THREE.MeshStandardMaterial({ color: 0x8a7a60, roughness: 0.95 }),
      wreck: new THREE.MeshStandardMaterial({
        color: 0x4a5c48,
        roughness: 0.45,
        metalness: 0.45,
      }),
      gate: new THREE.MeshStandardMaterial({
        color: 0x6a5a40,
        roughness: 0.5,
        metalness: 0.4,
      }),
      window: new THREE.MeshStandardMaterial({
        color: 0x1a2830,
        roughness: 0.25,
        metalness: 0.55,
        emissive: 0x0a1520,
        emissiveIntensity: 0.15,
      }),
      trim: new THREE.MeshStandardMaterial({ color: 0x9a8a70, roughness: 0.7 }),
      billboard: new THREE.MeshStandardMaterial({
        color: 0xd8c890,
        roughness: 0.65,
      }),
    };

    let bi = 0;
    for (const w of level.walls) {
      this.wallGroup.add(meshForWall(w, mats, bi++));
    }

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

    const startMat = new THREE.MeshStandardMaterial({
      color: 0x4a5048,
      roughness: 0.9,
    });
    const endMat = new THREE.MeshStandardMaterial({
      color: 0x3a5038,
      roughness: 0.9,
    });
    for (const [r, mat] of [
      [level.startSaferoom, startMat],
      [level.endSaferoom, endMat],
    ] as const) {
      const geo = new THREE.PlaneGeometry(r.w, r.h);
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(r.x + r.w / 2, 1.3, r.y + r.h / 2);
      this.scene.add(m);
      this.saferoomMats.push(m);
    }

    this.doorMesh = meshForWall(level.door, mats, 0);
    this.scene.add(this.doorMesh);

    for (const p of level.pickups) {
      const mesh = makePickupMesh(p.kind);
      mesh.position.set(p.pos.x, 0, p.pos.y);
      this.scene.add(mesh);
      this.pickupMeshes.set(p.id, mesh);
    }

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
      this.wallGroup.add(makePalm(px, pz));
    }

    this.levelBuiltFor = level;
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

    if (this.doorMesh) this.doorMesh.visible = !level.doorOpen;

    for (const p of level.pickups) {
      const mesh = this.pickupMeshes.get(p.id);
      if (!mesh) continue;
      mesh.visible = !p.taken;
      if (mesh.visible) mesh.rotation.y += 0.02;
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
        rec.mesh.add(rec.gun);
        rec.weapon = s.weapon;
      }
      if (rec.gun) rec.gun.visible = s.state === "alive";
      const hideLocal = s.id === localId && s.state !== "dead";
      rec.mesh.visible = !hideLocal && s.state !== "dead";
      if (s.state === "dead") {
        rec.mesh.visible = true;
        rec.mesh.rotation.z = Math.PI / 2;
      } else if (s.state === "incap") {
        rec.mesh.rotation.z = Math.PI / 2;
        rec.mesh.visible = s.id !== localId;
      } else {
        rec.mesh.rotation.z = 0;
      }
      rec.mesh.position.set(s.pos.x, 0, s.pos.y);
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
      if (inf.state === "dead" || inf.state === "exploded") continue;
      seenI.add(inf.id);
      let rec = this.infectedMeshes.get(inf.id);
      if (!rec) {
        const h =
          inf.kind === "pure"
            ? 88
            : inf.kind === "carrier"
              ? 58
              : inf.kind === "ranged"
                ? 56
                : inf.kind === "stalker"
                  ? 46
                  : inf.kind === "infection"
                    ? 28
                    : 50;
        const group = makeFloodBody(inf.kind, inf.radius, h);
        if (inf.kind !== "combat" && inf.kind !== "infection") {
          const label = makeLabel(FLOOD_FORM_LABEL[inf.kind]);
          label.position.y = h + 10;
          group.add(label);
          rec = { mesh: group, label };
        } else {
          rec = { mesh: group };
        }
        this.scene.add(group);
        this.infectedMeshes.set(inf.id, rec);
      }
      rec.mesh.position.set(inf.pos.x, 0, inf.pos.y);
      rec.mesh.rotation.y = -inf.facing + Math.PI / 2;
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
        if (p.kind === "pipe") {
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
        this.scene.add(mesh);
        this.projectileMeshes.set(p.id, mesh);
      }
      mesh.position.set(p.pos.x, 40, p.pos.y);
    }
    for (const [id, mesh] of this.projectileMeshes) {
      if (!seenP.has(id)) {
        this.scene.remove(mesh);
        disposeObject(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    // Decals (brief ground blobs)
    for (const d of this.decalMeshes) {
      this.scene.remove(d);
      disposeObject(d);
    }
    this.decalMeshes = [];
    for (const d of fx.decals) {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(d.radius, 10),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(d.color),
          transparent: true,
          opacity: Math.min(1, d.life),
          depthWrite: false,
        }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(d.pos.x, 2, d.pos.y);
      this.scene.add(m);
      this.decalMeshes.push(m);
    }

    // Traces
    for (const t of this.traceLines) {
      this.scene.remove(t);
      disposeObject(t);
    }
    this.traceLines = [];
    for (const t of fx.traces) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(t.from.x, t.from.y, t.from.z ?? 0),
        new THREE.Vector3(t.to.x, t.to.y, t.to.z ?? 0),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({
          color: 0xffe6a0,
          transparent: true,
          opacity: Math.min(1, t.life * 10),
        }),
      );
      this.scene.add(line);
      this.traceLines.push(line);
    }

    // Camera + first-person viewmodel from local survivor
    const local = survivors.find((s) => s.id === localId);
    if (local) {
      const eye =
        local.state === "incap"
          ? 18
          : local.state === "dead"
            ? 12
            : EYE_HEIGHT + local.height;
      this.camera.position.set(local.pos.x, eye, local.pos.y);
      const euler = new THREE.Euler(this.pitch, this.yaw, 0, "YXZ");
      this.camera.quaternion.setFromEuler(euler);
      this.syncViewmodel(local);
    } else {
      this.clearViewmodel();
    }
  }

  private syncViewmodel(local: Survivor): void {
    const show =
      local.state === "alive" && !local.pinnedBy && !local.smokedBy;
    if (!show) {
      if (this.viewmodel) this.viewmodel.visible = false;
      return;
    }

    if (this.viewmodelWeapon !== local.weapon || !this.viewmodel) {
      this.clearViewmodel();
      this.viewmodel = makeViewmodel(local.weapon);
      this.viewmodelBasePos.copy(this.viewmodel.position);
      this.viewmodelBaseRot.copy(this.viewmodel.rotation);
      this.camera.add(this.viewmodel);
      this.viewmodelWeapon = local.weapon;
    }

    this.viewmodel.visible = true;
    const kickScale =
      local.weapon === "shotgun" || local.weapon === "sniper"
        ? 6.5
        : local.weapon === "magnum"
          ? 5.2
          : 4.2;
    const kick =
      local.fireCooldown > 0
        ? Math.min(1, local.fireCooldown * 9) * kickScale
        : 0;
    const meleeKick =
      local.shoveCooldown > 0.55
        ? (local.shoveCooldown - 0.55) / 0.3
        : 0;
    const reloadDip = local.reloadTimer > 0 ? 8 : 0;
    this.viewmodel.position.set(
      this.viewmodelBasePos.x + meleeKick * 4,
      this.viewmodelBasePos.y - reloadDip + meleeKick * 6,
      this.viewmodelBasePos.z + kick - meleeKick * 10,
    );
    this.viewmodel.rotation.set(
      this.viewmodelBaseRot.x + (reloadDip ? 0.35 : 0) - kick * 0.025 - meleeKick * 0.4,
      this.viewmodelBaseRot.y + meleeKick * 0.15,
      this.viewmodelBaseRot.z + meleeKick * 0.25,
    );
  }

  private clearViewmodel(): void {
    if (!this.viewmodel) return;
    this.camera.remove(this.viewmodel);
    disposeObject(this.viewmodel);
    this.viewmodel = null;
    this.viewmodelWeapon = null;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  clearDynamic(): void {
    this.clearViewmodel();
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
  switch (style) {
    case "bridge": {
      const group = new THREE.Group();
      const deck = boxFromRect(w, BRIDGE_THICK, mats.bridge, BRIDGE_DECK_Y);
      group.add(deck);
      // Road surface tint on top of deck
      const roadTop = boxFromRect(
        { x: w.x + 8, y: w.y + 16, w: w.w - 16, h: w.h - 32 },
        2,
        mats.trim,
        BRIDGE_DECK_Y + BRIDGE_THICK,
      );
      group.add(roadTop);
      const railH = 22;
      const railN = boxFromRect(
        { x: w.x, y: w.y, w: w.w, h: 10 },
        railH,
        mats.bridge,
        BRIDGE_DECK_Y + BRIDGE_THICK,
      );
      const railS = boxFromRect(
        { x: w.x, y: w.y + w.h - 10, w: w.w, h: 10 },
        railH,
        mats.bridge,
        BRIDGE_DECK_Y + BRIDGE_THICK,
      );
      group.add(railN, railS);
      return group;
    }
    case "pillar": {
      const h = BRIDGE_DECK_Y + BRIDGE_THICK;
      return boxFromRect(w, h, mats.pillar);
    }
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
      return makeFacadeBuilding(w, WALL_HEIGHT * 2.35, mats.hotel, mats, true);
    case "interior":
      return boxFromRect(w, WALL_HEIGHT * 0.95, mats.interior);
    case "aa":
      return makeAaGun(w, mats);
    case "wreck":
      return makePelicanWreck(w, mats);
    case "rubble":
      return boxFromRect(w, 26 + (index % 3) * 6, mats.rubble);
    case "gate":
      return boxFromRect(w, WALL_HEIGHT * 0.9, mats.gate);
    default: {
      const palette = [mats.building, mats.building2, mats.building3];
      const mat = palette[index % palette.length]!;
      const area = w.w * w.h;
      // Vary height hard so the skyline isn't a flat roof line
      const stories =
        area > 70000 ? 5 : area > 45000 ? 4 : area > 25000 ? 3 : 2;
      const jitter = ((index * 17) % 5) * 0.12;
      const h = WALL_HEIGHT * (0.7 + stories * 0.38 + jitter);
      return makeFacadeBuilding(w, h, mat, mats, false);
    }
  }
}

/** Cream Mid-East / Old Mombasa facade with punched windows. */
function makeFacadeBuilding(
  w: LevelWall,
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
    }
    for (let c = 0; c < colsZ; c++) {
      const wz = w.y + 24 + c * ((w.h - 36) / Math.max(1, colsZ - 0.2));
      const e = new THREE.Mesh(new THREE.BoxGeometry(4, winH, winW), winMat);
      e.position.set(w.x - 1.5, wy, wz);
      group.add(e);
      const west = e.clone();
      west.position.x = w.x + w.w + 1.5;
      group.add(west);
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
    { x, y: z, w, h: d, style: "building" },
    h,
    mat,
    mats,
    false,
  );
}

function makePalm(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x6a5438,
    roughness: 0.9,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0x3a6a38,
    roughness: 0.85,
  });
  const lean = ((x * 0.013 + z * 0.007) % 1) * 0.3 - 0.15;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(4, 7, 80, 6),
    trunkMat,
  );
  trunk.position.set(x, 40, z);
  trunk.rotation.z = lean;
  g.add(trunk);
  for (let i = 0; i < 6; i++) {
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(56, 3, 12),
      leafMat,
    );
    const a = (i / 6) * Math.PI * 2;
    leaf.position.set(
      x + Math.cos(a) * 12 + lean * 30,
      82,
      z + Math.sin(a) * 12,
    );
    leaf.rotation.y = a;
    leaf.rotation.z = -0.5;
    g.add(leaf);
  }
  return g;
}

function makeLabel(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(20, 12, 216, 40);
  ctx.fillStyle = "#f0f0f0";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(60, 15, 1);
  return spr;
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) {
      const m = mat as THREE.Material & { map?: THREE.Texture };
      if (m.map) m.map.dispose();
      m.dispose();
    }
  });
}
