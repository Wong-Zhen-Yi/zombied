// Turntable preview of the sculpted combat form at full resolution (see combatsculpt.ts).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { bodyMaterial, boneMaterial, plateMaterial } from "./combatmaterials";
import { buildPlate, buildStalk, buildTalons, meshBody, PLATES, shadeBody, type Vec } from "./combatsculpt";

// ---------- scene ----------
const canvas = document.querySelector("canvas")!;
const status = document.querySelector<HTMLElement>("#status")!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .26;
scene.add(new THREE.HemisphereLight(0xb9c8da, 0x2c2a27, .45));
const key = new THREE.DirectionalLight(0xf4eee2, 3.6);
key.position.set(-2.2, 3.2, 2.6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 2.4, bottom: -.4, near: .5, far: 9 });
key.shadow.normalBias = .02;
const rimRight = new THREE.DirectionalLight(0xa6c8f2, 5);
rimRight.position.set(2.4, 2.6, -2.4);
const rimLeft = new THREE.DirectionalLight(0x93b4dc, 2.6);
rimLeft.position.set(-2.8, 1.8, -2);
const fill = new THREE.DirectionalLight(0xa8bfd8, .5);
fill.position.set(2.5, 1.2, 2.5);
scene.add(key, rimRight, rimLeft, fill);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: .4 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const camera = new THREE.PerspectiveCamera(28, 1, .05, 30);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const views: Record<string, [Vec, Vec]> = {
  three: [[-1.6, 1.25, 4.1], [.1, 1.02, .05]],
  front: [[0, 1.15, 4.6], [.1, 1.02, 0]],
  side: [[4.5, 1.2, .4], [.05, 1.02, .05]],
  back: [[.8, 1.35, -4.4], [.1, 1.02, 0]],
  close: [[-.65, 1.6, 1.75], [.06, 1.42, .1]],
};
function setView(name: string) {
  const [position, target] = views[name];
  camera.position.set(...position);
  controls.target.set(...target);
  controls.update();
  document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === name)));
}
document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view!)));
setView(new URLSearchParams(location.search).get("view") ?? "three");

function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

function build() {
  const started = performance.now();
  const figure = new THREE.Group();
  const { positions, normals } = meshBody();
  const { colors, flesh, ao } = shadeBody(positions, normals);
  const body = new THREE.BufferGeometry();
  body.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  body.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  body.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  body.setAttribute("flesh", new THREE.BufferAttribute(flesh, 1));
  body.setAttribute("ao", new THREE.BufferAttribute(ao, 1));
  figure.add(new THREE.Mesh(body, bodyMaterial));
  for (const plate of PLATES) figure.add(new THREE.Mesh(buildPlate(plate), plateMaterial));
  for (const bone of [...buildTalons(), buildStalk()]) figure.add(new THREE.Mesh(bone, boneMaterial));
  figure.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true;
  });
  scene.add(figure);
  status.textContent = `Built in ${((performance.now() - started) / 1000).toFixed(1)} s`;
  document.body.dataset.ready = "true";
}
requestAnimationFrame(() => setTimeout(build, 30));
