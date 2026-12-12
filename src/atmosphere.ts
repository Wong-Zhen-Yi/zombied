import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { QualityProfile } from "./gpu";

const SUN_DIR = new THREE.Vector3(-0.5, 0.6, 0.45).normalize();
const HORIZON = new THREE.Color(0xd9c6ab);
const SHADOW_HALF = 900;
const SHADOW_MAP = 2048;

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 sunDir;
  uniform vec3 horizon;
  uniform vec3 zenith;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  void main() {
    vec3 d = normalize(vDir);
    float up = max(d.y, 0.0);
    vec3 col = mix(horizon, zenith, pow(up, 0.55));
    float sun = max(dot(d, sunDir), 0.0);
    col += vec3(1.0, 0.72, 0.42) * pow(sun, 8.0) * 0.25;
    col += vec3(1.0, 0.9, 0.7) * pow(sun, 900.0) * 6.0;

    vec2 p = d.xz / (up + 0.18) * 1.7;
    float c = noise(p) * 0.55 + noise(p * 2.7) * 0.3 + noise(p * 6.1) * 0.15;
    float cloud = smoothstep(0.52, 0.82, c) * smoothstep(0.02, 0.22, d.y);
    col = mix(col, vec3(1.0, 0.93, 0.86), cloud * 0.7);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const gradeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma), col, 1.08);
      col = (col - 0.5) * 1.04 + 0.5;
      col *= 1.0 - smoothstep(0.35, 0.9, distance(vUv, vec2(0.5))) * 0.38;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

function makeSky(radius: number): THREE.Mesh {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: {
        sunDir: { value: SUN_DIR },
        horizon: { value: HORIZON },
        zenith: { value: new THREE.Color(0x3f7fbe) },
      },
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

/** Sky, sunlight with a player-following shadow map, and the post stack. */
export class Atmosphere {
  private sky = makeSky(5500);
  private sun = new THREE.DirectionalLight(0xffdfb0, 3.1);
  private composer: EffectComposer;
  private lightRight = new THREE.Vector3();
  private lightUp = new THREE.Vector3();
  private focus = new THREE.Vector3();
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private bloom: UnrealBloomPass;
  private shadowMapSize = SHADOW_MAP;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    scene.fog = new THREE.Fog(HORIZON, 700, 3800);
    scene.add(this.sky);
    scene.add(new THREE.HemisphereLight(0xbfd8f5, 0x8a7050, 0.9));

    // Reflections for metal, glass and water come from the same sky
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = makeSky(100);
    envScene.add(envSky);
    scene.environment = pmrem.fromScene(envScene).texture;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();
    envSky.geometry.dispose();
    (envSky.material as THREE.Material).dispose();

    const shadow = this.sun.shadow;
    this.sun.castShadow = true;
    shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    shadow.camera.left = shadow.camera.bottom = -SHADOW_HALF;
    shadow.camera.right = shadow.camera.top = SHADOW_HALF;
    shadow.camera.near = 100;
    shadow.camera.far = 3200;
    shadow.bias = -0.0003;
    shadow.normalBias = 1.6;
    shadow.radius = 2;
    scene.add(this.sun, this.sun.target);

    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
    this.lightUp.crossVectors(SUN_DIR, this.lightRight).normalize();

    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.4, 0.45, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new ShaderPass(gradeShader));
  }

  setSize(w: number, h: number): void {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  /** Apply a graphics preset: shadows, shadow resolution, MSAA and bloom. */
  applyQuality(q: QualityProfile): void {
    const shadow = this.sun.shadow;
    const shadowsChanged = this.renderer.shadowMap.enabled !== q.shadows;
    this.renderer.shadowMap.enabled = q.shadows;
    this.sun.castShadow = q.shadows;
    if (q.shadowMapSize !== this.shadowMapSize) {
      this.shadowMapSize = q.shadowMapSize;
      shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
    // Shadow on/off changes shader programs; recompile materials once
    if (shadowsChanged) {
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (Array.isArray(m)) for (const x of m) x.needsUpdate = true;
        else if (m) m.needsUpdate = true;
      });
    }
    const samples = Math.min(q.msaa, this.renderer.capabilities.maxSamples);
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== samples) {
        rt.samples = samples;
        rt.dispose(); // reallocated on next use with the new sample count
      }
    }
    this.bloom.enabled = q.bloom;
  }

  follow(eye: THREE.Vector3): void {
    this.sky.position.copy(eye);
    // Snap to shadow texels so edges do not shimmer while walking
    const texel = (SHADOW_HALF * 2) / this.shadowMapSize;
    const r = Math.round(eye.dot(this.lightRight) / texel) * texel;
    const u = Math.round(eye.dot(this.lightUp) / texel) * texel;
    this.focus
      .copy(this.lightRight)
      .multiplyScalar(r)
      .addScaledVector(this.lightUp, u)
      .addScaledVector(SUN_DIR, eye.dot(SUN_DIR));
    this.sun.target.position.copy(this.focus);
    this.sun.position.copy(this.focus).addScaledVector(SUN_DIR, 1600);
  }

  render(): void {
    this.composer.render();
  }

  dispose(): void {
    this.composer.dispose();
  }
}
