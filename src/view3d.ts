import * as THREE from "three";
import { INFECTED_COLORS } from "./entities";
import type { CombatFx } from "./combat";
import type { Infected, Level, Projectile, Survivor } from "./types";

export const EYE_HEIGHT = 56;
export const WALL_HEIGHT = 120;

type MeshRecord = {
  mesh: THREE.Object3D;
  label?: THREE.Sprite;
};

export class View3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;

  private wallGroup = new THREE.Group();
  private floorMesh: THREE.Mesh | null = null;
  private saferoomMats: THREE.Mesh[] = [];
  private doorMesh: THREE.Mesh | null = null;
  private pickupMeshes = new Map<string, THREE.Mesh>();
  private survivorMeshes = new Map<string, MeshRecord>();
  private infectedMeshes = new Map<string, MeshRecord>();
  private projectileMeshes = new Map<string, THREE.Mesh>();
  private decalMeshes: THREE.Mesh[] = [];
  private traceLines: THREE.Line[] = [];
  private levelBuiltFor: Level | null = null;
  private yaw = 0;
  private pitch = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x0c0e10, 1);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x0c0e10, 400, 1400);

    this.camera = new THREE.PerspectiveCamera(75, 1, 2, 4000);
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xb0c4d4, 0x2a2018, 1.1);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffe6c8, 0.85);
    dir.position.set(200, 400, 100);
    this.scene.add(dir);
    const fill = new THREE.AmbientLight(0x404850, 0.35);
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

    // Floor
    const floorGeo = new THREE.PlaneGeometry(level.width, level.height);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x1a2228,
      roughness: 0.95,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.set(level.width / 2, 0, level.height / 2);
    this.scene.add(this.floorMesh);

    // Grid helper feel via lines
    const grid = new THREE.GridHelper(Math.max(level.width, level.height), 40, 0x243038, 0x1e282e);
    grid.position.set(level.width / 2, 0.5, level.height / 2);
    this.scene.add(grid);
    this.saferoomMats.push(grid as unknown as THREE.Mesh);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x3a4650,
      roughness: 0.85,
    });
    for (const w of level.walls) {
      const mesh = boxFromRect(w, WALL_HEIGHT, wallMat);
      this.wallGroup.add(mesh);
    }

    const safeMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a28,
      roughness: 0.9,
    });
    for (const r of [level.startSaferoom, level.endSaferoom]) {
      const geo = new THREE.PlaneGeometry(r.w, r.h);
      const m = new THREE.Mesh(geo, safeMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(r.x + r.w / 2, 1.2, r.y + r.h / 2);
      this.scene.add(m);
      this.saferoomMats.push(m);
    }

    const doorMat = new THREE.MeshStandardMaterial({ color: 0x8a5a3a });
    this.doorMesh = boxFromRect(level.door, WALL_HEIGHT, doorMat);
    this.scene.add(this.doorMesh);

    for (const p of level.pickups) {
      const color =
        p.kind === "medkit"
          ? 0x7dcea0
          : p.kind === "pills"
            ? 0x6aa8d8
            : p.kind === "ammo"
              ? 0xc4a35a
              : p.kind === "pipe"
                ? 0xd4d4d4
                : 0xd4782a;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(14, 14, 14),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.15 }),
      );
      mesh.position.set(p.pos.x, 10, p.pos.y);
      this.scene.add(mesh);
      this.pickupMeshes.set(p.id, mesh);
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
      if (mesh) mesh.visible = !p.taken;
    }

    // Survivors
    const seenS = new Set<string>();
    for (const s of survivors) {
      seenS.add(s.id);
      let rec = this.survivorMeshes.get(s.id);
      if (!rec) {
        const body = new THREE.Mesh(
          new THREE.CapsuleGeometry(s.radius * 0.7, 36, 4, 8),
          new THREE.MeshStandardMaterial({ color: new THREE.Color(s.color) }),
        );
        body.position.y = 28;
        const group = new THREE.Group();
        group.add(body);
        this.scene.add(group);
        rec = { mesh: group, label: makeLabel(s.name) };
        rec.label!.position.y = 70;
        group.add(rec.label!);
        this.survivorMeshes.set(s.id, rec);
      }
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
        const color = INFECTED_COLORS[inf.kind];
        const h = inf.kind === "tank" ? 70 : 40;
        const body = new THREE.Mesh(
          new THREE.CapsuleGeometry(inf.radius * 0.75, h * 0.45, 4, 8),
          new THREE.MeshStandardMaterial({ color: new THREE.Color(color) }),
        );
        body.position.y = h * 0.45;
        const group = new THREE.Group();
        group.add(body);
        if (inf.kind !== "common") {
          const label = makeLabel(inf.kind.toUpperCase());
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
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(6, 8, 8),
          new THREE.MeshStandardMaterial({
            color: p.kind === "molotov" ? 0xd4782a : 0xd4d4d4,
            emissive: p.kind === "molotov" ? 0xd4782a : 0x444444,
            emissiveIntensity: 0.4,
          }),
        );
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

    // Camera from local survivor
    const local = survivors.find((s) => s.id === localId);
    if (local) {
      const eye =
        local.state === "incap" ? 18 : local.state === "dead" ? 12 : EYE_HEIGHT;
      this.camera.position.set(local.pos.x, eye, local.pos.y);
      const euler = new THREE.Euler(this.pitch, this.yaw, 0, "YXZ");
      this.camera.quaternion.setFromEuler(euler);
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  clearDynamic(): void {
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
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(r.w, height, r.h), mat);
  mesh.position.set(r.x + r.w / 2, height / 2, r.y + r.h / 2);
  return mesh;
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
