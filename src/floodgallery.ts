// Dev page: every parasite form side by side, for screenshots and triangle budgets.
// Open /src/floodgallery.html (add ?gpu=low|medium|high, ?zones=1, ?state=dead|lash|charge|swell, ?view=side).
import * as THREE from "three";
import { makeFloodBody } from "./shapes";
import { FLOOD_HEIGHT, zonesFor } from "./hitzones";
import { loadCombatForm } from "./combatform";
import { loadModelPack } from "./modelpack";
import type { InfectedKind } from "./types";

await loadCombatForm();
await loadModelPack();
const armLost = new URLSearchParams(location.search).has("armlost");

const ALL: [InfectedKind, number][] = [
  ["infection", 7], ["combat", 12], ["stalker", 13], ["whip", 14], ["ranged", 15], ["carrier", 20], ["pure", 30],
];
const focus = new URLSearchParams(location.search).get("focus");
const KINDS = focus ? ALL.filter(([k]) => k === focus) : ALL;
const params = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a2226);
scene.fog = new THREE.Fog(0x1a2226, 700, 1400);
scene.add(new THREE.HemisphereLight(0xc4d2dc, 0x4a4438, 1.1));
const sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
sun.position.set(-160, 260, 220);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 200, bottom: -120, near: 10, far: 900 });
scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0x9ec4e8, 1.4);
rim.position.set(200, 120, -260);
scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshStandardMaterial({ color: 0x3b3a33, roughness: .95 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const camera = new THREE.PerspectiveCamera(24, 1, 5, 3000);
const side = params.get("view") === "side";
const forms: { group: THREE.Object3D; kind: InfectedKind }[] = [];
const labels: HTMLDivElement[] = [];
const hud = document.querySelector("#hud")!;
let x = 0;
for (const [kind, radius] of KINDS) {
  const spacing = Math.max(62, radius * 3.4);
  x += spacing / 2;
  const group = makeFloodBody(kind, radius, FLOOD_HEIGHT[kind]);
  group.position.x = x;
  if (armLost) {
    const arm = group.getObjectByName("blade-arm"), stump = group.getObjectByName("arm-stump");
    if (arm) arm.visible = false;
    if (stump) stump.visible = true;
  }
  group.rotation.y = side ? Math.PI / 2 : -.35;
  group.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
  scene.add(group);
  if (params.get("zones")) {
    for (const z of zonesFor(kind, radius)) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({
        color: z.zone === "head" ? 0xffee66 : z.zone === "torso" ? 0x66ccff : z.zone === "arm" ? 0xff8855 : 0x99ff77,
        wireframe: true, depthTest: false, transparent: true, opacity: .7,
      }));
      s.position.set(z.x, z.y, z.z);
      s.scale.set(z.r, z.ry ?? z.r, z.r);
      s.renderOrder = 2;
      group.add(s);
    }
  }
  let triangles = 0, draws = 0;
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    const g = o.geometry as THREE.BufferGeometry;
    const count = g.index ? g.index.count : g.attributes.position.count;
    const parts = Array.isArray(o.material) ? Math.max(1, g.groups.length) : 1;
    if ((o.material as THREE.MeshBasicMaterial).wireframe) return;
    triangles += count / 3;
    draws += parts;
  });
  const label = document.createElement("div");
  label.style.position = "absolute";
  label.style.transform = "translateX(-50%)";
  labels.push(label);
  label.innerHTML = `<b>${kind}</b>${Math.round(triangles)} tris · ${draws} draws`;
  hud.append(label);
  forms.push({ group, kind });
  x += spacing / 2;
}
for (const { group } of forms) group.position.x -= x / 2;
const span = x;
const mid = 0;
const tall = focus ? FLOOD_HEIGHT[KINDS[0]![0]] : 34;
if (focus) {
  camera.position.set(tall * .5, tall * .75, tall * 3.1);
  camera.lookAt(0, tall * .48, 0);
} else {
  camera.position.set(0, span * .16, span * 1.32);
  camera.lookAt(0, 34, 0);
}
sun.target.position.set(mid, 0, 0);
document.querySelector("#title")!.textContent =
  `Parasite forms — preset: ${params.get("gpu") ?? "auto"}${params.get("state") ? ` — state: ${params.get("state")}` : ""}`;

type Animated = THREE.Object3D & {
  update?: (dt: number) => void;
  setDead?: (dead: boolean) => void;
  swell?: (t: number) => void;
  charge?: (t: number) => void;
  lash?: (target: THREE.Vector3 | null, t: number) => void;
};
const state = params.get("state");
for (const { group } of forms) {
  const a = group as Animated;
  if (state === "dead") a.setDead?.(true);
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(.05, (now - last) / 1000);
  last = now;
  for (const { group } of forms) {
    const a = group as Animated;
    if (state === "swell") a.swell?.(.9);
    if (state === "charge") a.charge?.(.9);
    if (state === "lash") a.lash?.(new THREE.Vector3(group.position.x + 25, 30, 120), .6);
    a.update?.(dt);
  }
  renderer.render(scene, camera);
  forms.forEach(({ group }, i) => {
    const at = group.position.clone().setY(-6).project(camera);
    labels[i].style.left = `${(at.x + 1) / 2 * innerWidth}px`;
    labels[i].style.top = `${(1 - at.y) / 2 * innerHeight}px`;
  });
});
