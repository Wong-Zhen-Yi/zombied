import * as THREE from "three";
import { PLASMA_BLAST_COLOR, type CombatFx, type Impact } from "./combat";
import { glowTexture, splatTexture } from "./textures";
import type { BulletTrace, Decal } from "./types";

const MAX_PARTICLES = 700;
const UP = new THREE.Vector3(0, 1, 0);

type Particle = {
  life: number;
  max: number;
  vel: THREE.Vector3;
  gravity: number;
};

type Burst = {
  count: number;
  color: number;
  /** HDR multiplier; above 1 blooms. */
  boost?: number;
  speed: number;
  size: number;
  life: number;
  gravity?: number;
  spread?: number;
};

/** Fixed-size ring buffer of soft point sprites. */
class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX_PARTICLES * 3);
  private color = new Float32Array(MAX_PARTICLES * 3);
  private size = new Float32Array(MAX_PARTICLES);
  private alpha = new Float32Array(MAX_PARTICLES);
  private data: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    life: 0,
    max: 1,
    vel: new THREE.Vector3(),
    gravity: 0,
  }));
  private next = 0;
  private tmp = new THREE.Color();
  readonly scale = { value: 400 };

  constructor(additive: boolean) {
    const geo = new THREE.BufferGeometry();
    for (const [name, array, size] of [
      ["position", this.pos, 3],
      ["tint", this.color, 3],
      ["size", this.size, 1],
      ["alpha", this.alpha, 1],
    ] as const) {
      geo.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: glowTexture() }, scale: this.scale },
      vertexShader: /* glsl */ `
        attribute vec3 tint;
        attribute float size;
        attribute float alpha;
        uniform float scale;
        varying vec3 vTint;
        varying float vAlpha;
        void main() {
          vTint = tint;
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = min(size * scale / max(-mv.z, 1.0), 256.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec3 vTint;
        varying float vAlpha;
        void main() {
          float a = texture2D(map, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vTint, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  emit(at: THREE.Vector3, b: Burst): void {
    this.tmp.set(b.color).multiplyScalar(b.boost ?? 1);
    for (let n = 0; n < b.count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_PARTICLES;
      const p = this.data[i]!;
      const spread = b.spread ?? 0;
      this.pos[i * 3] = at.x + (Math.random() - 0.5) * spread;
      this.pos[i * 3 + 1] = at.y;
      this.pos[i * 3 + 2] = at.z + (Math.random() - 0.5) * spread;
      this.tmp.toArray(this.color, i * 3);
      this.size[i] = b.size * (0.6 + Math.random() * 0.8);
      p.vel
        .set(Math.random() - 0.5, Math.random() - 0.25, Math.random() - 0.5)
        .multiplyScalar(b.speed * 2);
      p.max = p.life = b.life * (0.6 + Math.random() * 0.6);
      p.gravity = b.gravity ?? 0;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.data[i]!;
      if (p.life <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      p.life -= dt;
      p.vel.y -= p.gravity * dt;
      this.pos[i * 3] = this.pos[i * 3]! + p.vel.x * dt;
      this.pos[i * 3 + 1] = Math.max(1.5, this.pos[i * 3 + 1]! + p.vel.y * dt);
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + p.vel.z * dt;
      this.alpha[i] = Math.max(0, p.life / p.max);
    }
    for (const attr of Object.values(this.points.geometry.attributes)) {
      attr.needsUpdate = true;
    }
  }

  clear(): void {
    for (const p of this.data) p.life = 0;
    this.update(0);
  }
}

/** Visual-only combat feedback driven by the CombatFx lists. */
export class Effects {
  private glow = new Particles(true);
  private matter = new Particles(false);
  private tracers = new Map<BulletTrace, THREE.Mesh>();
  private decals = new Map<Decal, THREE.Mesh>();
  private tracerGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
  private decalGeo = new THREE.PlaneGeometry(2, 2);
  // Lights stay in the scene at zero intensity so shaders never recompile mid-fight
  private muzzleLight = new THREE.PointLight(0xffb45a, 0, 320, 1);
  private blastLight = new THREE.PointLight(0xff8a30, 0, 520, 1);
  private flash: THREE.Sprite;
  private flashTime = 0;
  private impactsSeen = new WeakSet<Impact>();
  private blastTime = 0;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private scene: THREE.Scene;
  /** View-only splats left by flung parasite parts. */
  private splats: { mesh: THREE.Mesh; life: number }[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: new THREE.Color(0xffc060).multiplyScalar(4),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.flash.visible = false;
    scene.add(this.glow.points, this.matter.points, this.muzzleLight, this.blastLight, this.flash);
  }

  setViewportHeight(px: number): void {
    this.glow.scale.value = this.matter.scale.value = px * 0.55;
  }

  muzzleFlash(at: THREE.Vector3, size: number): void {
    this.flash.position.copy(at);
    this.flash.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    this.flash.material.rotation = Math.random() * Math.PI;
    this.muzzleLight.position.copy(at);
    this.flashTime = 0.05;
  }

  /**
   * Parasite gore: a spray of ichor and spores, and (when `ground` is given) a fading splat.
   * Used when parts are torn off or land.
   */
  gib(at: THREE.Vector3, ground: number | null, size: number): void {
    this.matter.emit(at, { count: Math.round(6 + size), color: 0x5d6a32, speed: 30 + size * 3, size: 7 + size * 0.4, life: 0.7, gravity: 300 });
    this.matter.emit(at, { count: Math.round(3 + size * 0.5), color: 0x6e3f58, speed: 25 + size * 2, size: 6, life: 0.6, gravity: 280 });
    this.glow.emit(at, { count: Math.round(3 + size * 0.4), color: 0x9ce048, boost: 1.6, speed: 35, size: 5, life: 0.35 });
    if (ground === null) return;
    if (this.splats.length > 24) this.removeSplat(0);
    const mesh = new THREE.Mesh(this.decalGeo, new THREE.MeshBasicMaterial({
      map: splatTexture(), color: 0x4c5426, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    }));
    mesh.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    mesh.position.set(at.x, ground + 1.6, at.z);
    mesh.scale.setScalar(4 + size * 0.9);
    this.scene.add(mesh);
    this.splats.push({ mesh, life: 14 });
  }

  private removeSplat(i: number): void {
    const [splat] = this.splats.splice(i, 1);
    if (!splat) return;
    this.scene.remove(splat.mesh);
    (splat.mesh.material as THREE.Material).dispose();
  }

  /**
   * `eye`/`muzzle` let the local player's tracers leave the gun barrel
   * instead of the centre of the screen.
   */
  update(fx: CombatFx, dt: number, eye: THREE.Vector3, muzzle: THREE.Vector3 | null): void {
    this.updateTracers(fx.traces, eye, muzzle);
    this.updateDecals(fx.decals, dt);
    this.updateImpacts(fx.impacts);

    // Test before decrementing so a flash survives at least one slow frame
    this.flash.visible = this.flashTime > 0;
    this.muzzleLight.intensity = this.flashTime > 0 ? 130 : 0;
    this.flashTime -= dt;
    this.blastTime = Math.max(0, this.blastTime - dt);
    this.blastLight.intensity = this.blastTime * 900;

    this.glow.update(dt);
    this.matter.update(dt);
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const splat = this.splats[i]!;
      splat.life -= dt;
      (splat.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.85, splat.life / 3);
      if (splat.life <= 0) this.removeSplat(i);
    }
  }

  private updateTracers(traces: BulletTrace[], eye: THREE.Vector3, muzzle: THREE.Vector3 | null): void {
    const live = new Set(traces);
    for (const [t, mesh] of this.tracers) {
      if (live.has(t)) continue;
      this.scene.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.tracers.delete(t);
    }
    for (const t of traces) {
      let mesh = this.tracers.get(t);
      if (!mesh) {
        this.from.set(t.from.x, t.from.y, t.from.z);
        this.to.set(t.to.x, t.to.y, t.to.z);
        const color = t.plasma ? 0x56dfff : 0xffd080;
        if (muzzle && this.from.distanceTo(eye) < 12) this.from.copy(muzzle);
        else this.glow.emit(this.from, { count: 3, color, boost: 3, speed: 12, size: 12, life: 0.07 });

        mesh = new THREE.Mesh(
          this.tracerGeo,
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(color).multiplyScalar(2.5),
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        const dir = this.to.clone().sub(this.from);
        const length = dir.length();
        const width = t.plasma ? 0.85 : 0.35;
        mesh.scale.set(width, length, width);
        mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
        mesh.position.copy(this.from).addScaledVector(dir, length / 2);
        this.scene.add(mesh);
        this.tracers.set(t, mesh);
        this.glow.emit(this.to, { count: 7, color, boost: 2.5, speed: 55, size: 4, life: 0.22, gravity: 220 });
        this.matter.emit(this.to, { count: 3, color: 0x9a8c78, speed: 16, size: 11, life: 0.4 });
      }
      (mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.8, t.life * 14);
    }
  }

  /** Headshot pop (bright spark ring + spore mist) and severed-limb gore. */
  private updateImpacts(impacts: Impact[]): void {
    for (const i of impacts) {
      if (this.impactsSeen.has(i)) continue;
      this.impactsSeen.add(i);
      const at = this.from.set(i.pos.x, i.pos.y, i.pos.z);
      if (i.kind === "head") {
        this.glow.emit(at, { count: 16, color: 0xfff0a0, boost: 3.5, speed: 90, size: 6, life: 0.22 });
        this.matter.emit(at, { count: 10, color: 0x8fbf4a, speed: 45, size: 9, life: 0.5, gravity: 200 });
      } else {
        this.matter.emit(at, { count: 16, color: 0x56703c, speed: 70, size: 11, life: 0.8, gravity: 320 });
        this.glow.emit(at, { count: 6, color: 0x90d040, boost: 1.5, speed: 40, size: 6, life: 0.3 });
      }
    }
  }

  private updateDecals(decals: Decal[], dt: number): void {
    const live = new Set(decals);
    for (const [d, mesh] of this.decals) {
      if (live.has(d)) continue;
      this.scene.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.decals.delete(d);
    }
    for (const d of decals) {
      let mesh = this.decals.get(d);
      const blast = d.radius >= 80;
      const fire = blast && d.color === "#d4782a";
      const plasma = blast && d.color === PLASMA_BLAST_COLOR;
      const elev = d.elev ?? 0;
      const at = this.to.set(d.pos.x, elev + 4, d.pos.y);
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.decalGeo,
          new THREE.MeshBasicMaterial({
            map: splatTexture(),
            // Explosions leave a scorch mark; everything else keeps its colour
            color: blast ? 0x14100c : new THREE.Color(d.color),
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
          }),
        );
        mesh.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
        mesh.position.set(d.pos.x, elev + 1.8, d.pos.y);
        mesh.scale.setScalar(d.radius);
        this.scene.add(mesh);
        this.decals.set(d, mesh);

        const up = at.clone().setY(elev + 24);
        if (blast) {
          this.glow.emit(up, { count: 70, color: plasma ? 0x60b8ff : 0xff8a2a, boost: 2.5, speed: 130, size: 22, life: 0.5, gravity: 90 });
          this.matter.emit(up, { count: 26, color: 0x75685a, speed: 55, size: 44, life: 1.4, gravity: -25 });
          this.blastLight.position.copy(up);
          this.blastTime = 0.45;
        } else {
          this.matter.emit(up, {
            count: 9,
            color: new THREE.Color(d.color).getHex(),
            speed: 40,
            size: 6,
            life: 0.4,
            gravity: 260,
          });
        }
      }
      (mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(blast ? 0.8 : 0.9, d.life);

      if (fire && Math.random() < dt * 45) {
        this.glow.emit(at, {
          count: 3,
          color: 0xff6a18,
          boost: 2,
          speed: 10,
          size: 24,
          life: 0.55,
          gravity: -90,
          spread: d.radius * 1.3,
        });
        this.blastLight.position.set(d.pos.x, elev + 40, d.pos.y);
        this.blastTime = Math.max(this.blastTime, 0.1 + Math.random() * 0.08);
      }
    }
  }

  clear(): void {
    while (this.splats.length) this.removeSplat(0);
    this.updateTracers([], this.from, null);
    this.updateDecals([], 0);
    this.glow.clear();
    this.matter.clear();
    this.flashTime = this.blastTime = 0;
    this.flash.visible = false;
    this.muzzleLight.intensity = this.blastLight.intensity = 0;
  }
}
