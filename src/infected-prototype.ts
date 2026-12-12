// Throwaway study: which combat form reads most clearly from its silhouette?
import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FLOOD_HEIGHT, zonesFor } from "./hitzones";
import { makeFloodBody } from "./shapes";
import hidePhotoUrl from "./infected-prototype-hide.webp";
import armourPhotoUrl from "./infected-prototype-armour.webp";

function noise(x: number, y: number, cells: number) {
  const hash = (ix: number, iy: number) => {
    const key = (ix % cells) + Math.imul(iy % cells, 89);
    const mixed = Math.imul(key ^ (key >>> 7), 1597334677);
    return ((mixed ^ (mixed >>> 13)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = THREE.MathUtils.smoothstep(x - ix, 0, 1);
  const fy = THREE.MathUtils.smoothstep(y - iy, 0, 1);
  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(hash(ix, iy), hash(ix + 1, iy), fx),
    THREE.MathUtils.lerp(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy,
  );
}

function surfaceMap(grain: "tissue" | "fabric" | "plate") {
  const canvas = document.createElement("canvas");
  const size = 512;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  let seed = 127;
  for (let y = 0; y < size; y++) {
    const v = y / size * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const u = x / size * Math.PI * 2;
      const broad = Math.sin(u * 3 + Math.sin(v * 3)) * Math.cos(v * 4 - u * 2);
      const small = Math.sin(u * 9 - v * 7 + Math.cos(u * 5)) * Math.cos(v * 15 + u * 2);
      const wave = Math.sin(u * 23 + v * 4 + Math.sin(v * 9) * 2 + small);
      const stipple = seed / 4294967296 - 0.5;
      let value = 208 + broad * 23 + small * 16 + stipple * 16;
      if (grain === "tissue") {
        const large = noise(x / size * 10, y / size * 10, 10);
        const fine = noise(x / size * 41, y / size * 41, 41);
        const pores = noise(x / size * 123, y / size * 123, 123);
        value = 190 + large * 42 + fine * 24 + pores * 12 + stipple * 12;
        value -= Math.max(0, wave - 0.7) * 43 * Math.max(0, fine - 0.19);
      } else if (grain === "fabric") {
        const weave = Math.abs(Math.sin(u * 96 + Math.sin(v * 96) * .9)) * Math.abs(Math.sin(v * 168));
        value = 150 + weave * 95 + stipple * 10;
      } else {
        const scratch = Math.sin(u * 56 + v * 3 + broad * 0.32);
        value += Math.max(0, scratch - 0.9) * 190 * Math.max(0, Math.sin(v * 22 + u * 11));
      }
      const i = (y * size + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

const tissueTexture = surfaceMap("tissue");
const fabricTexture = surfaceMap("fabric");
const plateTexture = surfaceMap("plate");

function material(color: number, roughness: number, bumpScale: number, map = tissueTexture) {
  return new THREE.MeshPhysicalMaterial({
    color, roughness, map, bumpMap: map, bumpScale,
    clearcoat: roughness < 0.6 ? 0.18 : 0.04, clearcoatRoughness: 0.46,
  });
}

const skin = material(0x98988e, 0.43, 0.47);
skin.roughnessMap = tissueTexture;
skin.clearcoat = 0.23;
const hide = material(0x1b1f22, 0.48, 0.09, fabricTexture);
hide.clearcoat = 0.32;
hide.clearcoatRoughness = 0.42;
hide.sheen = 0.6;
hide.sheenColor.set(0x5b6873);
hide.sheenRoughness = 0.45;
const sinew = material(0x6f655a, 0.52, 0.32);
const shell = material(0x8b8c75, 0.51, 0.24, tissueTexture);
const blade = material(0x928880, 0.56, 0.42);
const bladeRootTint = new THREE.Color(0x534031);
const bladeEdgeTint = new THREE.Color(0xd3cabe);
const recess = material(0x1c1a17, 0.91, 0.045);
const webbing = material(0x686350, 0.93, 0.2, fabricTexture);
const enamel = material(0x3f6c9c, 0.34, 0.06, plateTexture);
enamel.metalness = 0.45;
enamel.clearcoat = 0.75;
enamel.clearcoatRoughness = 0.22;
const enamelInset = material(0x283b47, 0.72, 0.17, plateTexture);
const edge = material(0x809394, 0.53, 0.13, plateTexture);
const steel = new THREE.MeshStandardMaterial({ color: 0x8b7f6b, roughness: 0.47, metalness: 0.56 });
const bootLeather = material(0x1e1d1a, 0.62, 0.08, fabricTexture);
blade.vertexColors = true;

// Built-in ImageGen prompt for infected-prototype-hide.webp:
// Use case: photorealistic-natural. Asset type: seamless square game material texture for a live 3D creature mesh.
// Create a flat, straight-on macro scan of weathered elephant-like and salamander-like hide for an original science-fiction creature.
// Intricate branching folds of several widths, soft tiny pores, mottled ash-grey and pale warm stone with subdued olive staining,
// and a few fine dark reddish-brown capillary traces. Vary feature spacing like a natural skin sample.
// Edge-to-edge material only, with all four edges tile-matched. Diffuse, even cross-polarized lighting suitable for albedo,
// no directional highlights or deep baked shadows, no character, body part, frame, text, or objects.
// Make the pigmentation and grooves readable on a shoulder-sized patch.
async function loadHide() {
  const albedo = await new THREE.TextureLoader().loadAsync(hidePhotoUrl);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.MirroredRepeatWrapping;
  albedo.anisotropy = 8;
  const relief = albedo.clone();
  relief.colorSpace = THREE.NoColorSpace;
  relief.needsUpdate = true;

  blade.bumpMap = relief;
  blade.map = relief;
  blade.bumpScale = .68;
  blade.needsUpdate = true;
  for (const mat of [skin, shell, sinew]) {
    mat.color.lerp(new THREE.Color(0xe8e5e1), .72);
    mat.map = albedo;
    mat.bumpMap = relief;
    mat.bumpScale = .36;
    mat.roughness = mat === skin ? .46 : .52;
    mat.roughnessMap = null;
    mat.clearcoat = .62;
    mat.clearcoatRoughness = .3;
    mat.sheen = .35;
    mat.sheenColor.set(0x9b7f84);
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
          varying vec3 skinPoint;
          varying vec3 skinNormal;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          skinPoint = position;
          skinNormal = normal;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 skinPoint;
          varying vec3 skinNormal;

          vec3 hideSample(sampler2D tex, vec3 p, vec3 n) {
            vec3 w = pow(abs(normalize(n)), vec3(5.0));
            w /= dot(w, vec3(1.0));
            p /= 17.0;
            return texture2D(tex, p.zy + vec2(0.17, 0.37)).rgb * w.x
              + texture2D(tex, p.xz + vec2(0.51, 0.19)).rgb * w.y
              + texture2D(tex, p.xy).rgb * w.z;
          }`)
        .replace("#include <map_fragment>", `
          vec3 hideColor = hideSample(map, skinPoint, skinNormal);
          float hideValue = dot(hideColor, vec3(0.2126, 0.7152, 0.0722));
          vec3 paleHide = mix(vec3(hideValue), hideColor, 0.64);
          diffuseColor.rgb *= mix(vec3(0.6, 0.6, 0.58), paleHide, 0.42);
        `)
        .replace("#include <roughnessmap_fragment>", `
          float roughnessFactor = clamp(roughness + (hideValue - 0.21) * 0.35, 0.3, 0.78);
        `)
        .replace("#include <bumpmap_pars_fragment>", THREE.ShaderChunk.bumpmap_pars_fragment.replace(
          /vec2 dHdxy_fwd\(\) \{[\s\S]*?\n\t\}/,
          `vec2 dHdxy_fwd() {
            float h = dot(hideSample(bumpMap, skinPoint, skinNormal), vec3(0.2126, 0.7152, 0.0722));
            return bumpScale * vec2(dFdx(h), dFdy(h));
          }`,
        ));
    };
    mat.needsUpdate = true;
  }
}

function mass(
  parent: THREE.Group, mat: THREE.Material,
  x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0, pitch = 0,
) {
  const geometry = new THREE.SphereGeometry(1, 56, 40);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const px = positions.getX(i);
    const py = positions.getY(i);
    const pz = positions.getZ(i);
    const irregularity = 1
      + Math.sin(px * 7 + py * 4) * Math.sin(pz * 6 - py * 4) * 0.075
      + Math.cos(px * 11 - pz * 8) * Math.cos(py * 9) * 0.035
      + Math.sin(px * 26 + py * 21) * Math.sin(pz * 17 - py * 16) * 0.014;
    positions.setXYZ(i, px * irregularity, py * irregularity, pz * irregularity);
  }
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.rotation.set(pitch, 0, tilt);
  parent.add(mesh);
}

/** A smooth, tapered sweep. Points include the radius at each bend. */
function sweep(
  parent: THREE.Group, mat: THREE.Material, points: number[][], crossSection = 1,
) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, "catmullrom");
  const segments = 48;
  const sides = 20;
  const frames = curve.computeFrenetFrames(segments, false);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  const point = new THREE.Vector3();
  for (let ring = 0; ring <= segments; ring++) {
    const t = ring / segments;
    const center = curve.getPointAt(t);
    const position = curve.getUtoTmapping(t, t * curve.getLength()) * (points.length - 1);
    const span = Math.min(Math.floor(position), points.length - 2);
    const left = points[span][3];
    const right = points[span + 1][3];
    const slopeA = (right - points[Math.max(0, span - 1)][3]) * .5;
    const slopeB = (points[Math.min(span + 2, points.length - 1)][3] - left) * .5;
    const f = position - span;
    const radius = Math.max(.016, (2 * f ** 3 - 3 * f ** 2 + 1) * left + (-2 * f ** 3 + 3 * f ** 2) * right
      + (f ** 3 - 2 * f ** 2 + f) * slopeA + (f ** 3 - f ** 2) * slopeB);
    for (let side = 0; side <= sides; side++) {
      const angle = side / sides * Math.PI * 2;
      const clothFold = .011 * Math.sin(53 * t + 3.6 * Math.sin(3 * angle + 7 * t))
        + .008 * Math.sin(91 * t - 3.4 * Math.cos(2 * angle + t * 4));
      const fluting = mat === hide ? 1 + clothFold : mat === blade ? 1 + Math.cos(angle * 4 + t * 6) * .11 + Math.sin(angle * 9 + t * 2) * .035
        : mat === skin || mat === sinew ? 1 + Math.cos(angle * 3 + t * 4) * .064 + Math.sin(angle * 7 - t * 15) * .022 : 1;
      point.copy(center)
        .addScaledVector(frames.normals[ring], Math.cos(angle) * radius * fluting)
        .addScaledVector(frames.binormals[ring], Math.sin(angle) * radius * crossSection * fluting);
      positions.push(point.x, point.y, point.z);
      uvs.push(side / sides, t);
      if (mat === blade) {
        const weathering = THREE.MathUtils.smoothstep(t + Math.sin(angle * 2 + t * 9) * .17, 0, .87);
        const scratches = Math.abs(Math.cos(angle * 3 - t * 10.27));
        tint.copy(bladeRootTint).lerp(bladeEdgeTint, .22 + weathering * .74 - scratches ** 7 * .16);
        colors.push(tint.r, tint.g, tint.b);
      }
      if (ring < segments && side < sides) {
        const a = ring * (sides + 1) + side;
        const b = a + sides + 1;
        indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (mat === blade) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  for (let ring = 0; ring <= segments; ring++) {
    const first = ring * (sides + 1);
    const last = first + sides;
    point.fromBufferAttribute(normals, first)
      .add(new THREE.Vector3().fromBufferAttribute(normals, last)).normalize();
    normals.setXYZ(first, point.x, point.y, point.z);
    normals.setXYZ(last, point.x, point.y, point.z);
  }
  parent.add(new THREE.Mesh(geometry, mat));
}

function panel(parent: THREE.Group, mat: THREE.Material, points: number[][], x: number, y: number, z: number,
  curvature: number, roll = 0, yaw = 0, pitch = 0) {
  const contour = new THREE.Shape();
  points.forEach(([px, py], i) => {
    if (i === 0) contour.moveTo(px, py);
    else contour.lineTo(px, py);
  });
  contour.closePath();
  const geometry = new THREE.ExtrudeGeometry(contour, {
    depth: 0.31, bevelThickness: 0.19, bevelSize: 0.16, bevelSegments: 3,
  });
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    const px = positions.getX(i);
    const py = positions.getY(i);
    positions.setZ(i, positions.getZ(i) - curvature * px * px);
    uv.setXY(i, 0.5 + px / 18, 0.5 + py / 18);
  }
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(pitch, yaw, roll);
  parent.add(mesh);
}

function fastener(parent: THREE.Group, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.28, 0.18, 12), steel);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  parent.add(mesh);
}

function remnants(body: THREE.Group) {
  // A torn harness has slid sideways into the intact shoulder plate.
  sweep(body, hide, [[9.1, 34.6, -2.7, 1.7], [9.28, 35.4, -.3, 2.05], [8.64, 33.9, 3.5, 1.85],
    [7.55, 31.8, 4.59, 1.55], [5, 28.86, 5.14, .7], [3.85, 27.96, 4.94, .05]], .62);
  sweep(body, webbing, [[6.1, 34.38, -1.5, .31], [6.48, 33.94, 2.9, .44], [5.89, 32.02, 5.12, .59],
    [4.36, 29.8, 5.9, .48], [2.85, 27.62, 5.95, .26], [2.37, 26.45, 5.65, .035]], .57);
  panel(body, enamel, [[-1.81, -2.52], [-2.03, -.43], [-1.32, 1.82], [.99, 2.25], [1.92, .75],
    [1.34, -.49], [1.25, -1.81], [.48, -2.85]], 12, 21.45, 4.32, .18, -.31, .31, .46);
  panel(body, edge, [[-.96, -.15], [.91, -.22], [.75, .15], [-.89, .27]], 12.65, 20.8, 4.81, .19, -.43, .52);
  for (let score = 0; score < 3; score++) {
    const y = 22.24 - score * .33;
    sweep(body, enamelInset, [[12.16, y + .15, 4.6, .055], [12.66, y, 4.71, .095],
      [13.2, y - .12, 4.61, .042]], .57);
  }
}

function smoothMin(a: number, b: number, radius: number) {
  const blend = Math.max(radius - Math.abs(a - b), 0) / radius;
  return Math.min(a, b) - blend * blend * radius * 0.25;
}

skin.vertexColors = true;
sinew.vertexColors = true;
shell.vertexColors = true;

function addBoot(body: THREE.Group, x: number, z: number, side: number) {
  const boot = new THREE.Group();
  boot.position.set(x, .01, z);
  boot.rotation.y = side * .16;
  const outline = new THREE.Shape();
  outline.moveTo(-1.54, -.93);
  outline.bezierCurveTo(-2.17, -.15, -1.96, 1.13, -2.2, 3.18);
  outline.bezierCurveTo(-2.26, 5.04, 1.8, 5.11, 2.1, 3.4);
  outline.bezierCurveTo(2.18, 2.06, 1.71, 1.45, 1.55, -.9);
  outline.bezierCurveTo(.99, -1.89, -.96, -1.92, -1.54, -.93);
  const sole = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, {
    depth: .43, bevelSegments: 3, bevelSize: .12, bevelThickness: .1,
  }), recess);
  sole.rotation.x = Math.PI / 2;
  sole.position.y = .55;
  boot.add(sole);
  mass(boot, bootLeather, 0, 1.22, 1.76, 2.12, 1.18, 2.92, 0, -.06);
  mass(boot, bootLeather, .02, 2.32, .22, 1.83, 2.14, 2.15, 0, -.16);
  for (let lace = 0; lace < 5; lace++) {
    const y = 1.86 + lace * .44;
    const lacingZ = 2.93 - lace * .31;
    sweep(boot, webbing, [[-.67, y, lacingZ, .065], [0, y + .02, lacingZ + .24, .08],
      [.64, y + .19, lacingZ - .13, .065]]);
  }
  sweep(boot, webbing, [[-1.5, 1.34, 2.82, .05], [-.9, 1.97, 3.12, .06], [.2, 2.18, 3.26, .065],
    [1.01, 1.86, 3.31, .065], [1.51, 1.35, 3.02, .045]]);
  body.add(boot);
}

// Each row describes the centre, width and depth of a curved, open-backed armour shell.
function guard(body: THREE.Group, rows: number[][]) {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const uv: number[] = [];
  const cuts = 36;
  const tint = new THREE.Color();
  for (const [row, [x, y, z, width, depth]] of rows.entries()) {
    for (let i = 0; i <= cuts; i++) {
      const u = i / cuts;
      const offset = Math.abs(u * 2 - 1);
      const angle = (u - .5) * 3.55;
      const bevel = i === 0 || i === cuts || row === 0 || row === rows.length - 1;
      const groove = Math.abs(offset - .39) < .03;
      const ridge = groove ? -.15 : .28 * Math.max(0, 1 - offset * 5);
      const lip = row === 0 || row === rows.length - 1 ? .7 * offset : 0;
      positions.push(x + width * Math.sin(angle), y + lip, z + depth * Math.cos(angle) + ridge);
      uv.push(u, row / (rows.length - 1));
      const wear = noise(13 * u, row * .7, 25);
      tint.set(bevel ? 0xc0c9c7 : groove ? 0x3d4650 : 0xffffff);
      tint.multiplyScalar(.53 + .47 * wear).toArray(colors, colors.length);
      if (row && i) {
        const a = row * (cuts + 1) + i;
        const b = a - cuts - 1;
        indices.push(b - 1, b, a, a, a - 1, b - 1);
      }
    }
  }
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const plate = enamel.clone();
  plate.color.set(0xffffff);
  plate.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      vec2 p = vMapUv * vec2(230., 180.);
      vec2 cell = floor(p);
      float scuff = fract(sin(dot(cell, vec2(43.17, 11.41))) * 14375.458);
      float rim = max(abs(vMapUv.x - .5), abs(vMapUv.y - .5));
      float wear = smoothstep(.65, 1., scuff) * smoothstep(.31, .49, rim);
      float line = abs(sin(p.y * .61 + p.x * .26 + 3. * sin(p.x * .046)));
      float scratch = (1. - smoothstep(.0, .15, line)) * smoothstep(.44, .97, scuff);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .4, .3), .32 * wear + .2 * scratch);
    `);
  };
  plate.side = THREE.DoubleSide;
  plate.vertexColors = true;
  body.add(new THREE.Mesh(geometry, plate));
}

// These sculpt strokes cut into the implicit surface before the mesh is extracted.
// Each point stores its position and the depth of its crease.
const sculptCreases = [
  [[-7, 38.5, 4.3, .16], [-5.3, 39.8, 5.1, .33], [-2.8, 40.7, 6.5, .32], [.2, 40.5, 7, .18]],
  [[-7.4, 36.9, 4.8, .16], [-5.7, 37.7, 6, .34], [-3.4, 37, 7.2, .28], [-2.8, 35.8, 7.1, .08]],
  [[2.4, 39.1, 6.8, .18], [3.5, 37.4, 6.2, .31], [2.1, 35.3, 7.5, .26], [.4, 34.7, 7.7, .13]],
  [[-5.4, 34.5, 5.7, .12], [-3.6, 32.6, 7.5, .29], [-1.7, 31.4, 7.4, .22], [-.5, 32, 7.4, .06]],
  [[-7.8, 37, 3.2, .08], [-9.1, 35.6, 4.7, .33], [-10.4, 33.2, 4.8, .32], [-11, 31.6, 4, .12]],
  [[-8.8, 36.8, 3.5, .09], [-10.4, 34.8, 4.6, .27], [-11.7, 32.2, 4, .27], [-12.6, 30.7, 3, .07]],
  [[-11.5, 30.4, 3, .12], [-12.7, 29.5, 3.8, .31], [-13.4, 28.4, 3.9, .28], [-13.2, 27.6, 3.7, .08]],
  [[-12.4, 27.8, 3.2, .12], [-13.8, 26, 5.3, .3], [-15.3, 24.5, 7.1, .29], [-16, 21.6, 8, .12]],
  [[-13.6, 27.7, 3.4, .1], [-15.3, 26.2, 5.2, .29], [-16.5, 24.2, 6.7, .28], [-17.2, 21.7, 7.3, .08]],
].flatMap(path => path.slice(1).map((b, i) => {
  const a = path[i];
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  return { a, b, dx, dy, dz, squared: dx * dx + dy * dy + dz * dz };
}));

function mantle(body: THREE.Group) {
  // Overlapping growths follow the collar and converge around a single recessed opening.
  tissueVolume(body, [
    [[4.1, 40.6, 2.65, 2.34], [1.25, 40.8, 4.9, 2.38]],
    [[1.25, 40.8, 4.9, 2.38], [-2.56, 39.45, 6.52, 1.88]],
    [[3.91, 39.51, 4.17, 2.16], [2.18, 37.65, 6.46, 1.79]],
    [[2.18, 37.65, 6.46, 1.79], [.56, 36.24, 7.45, .96]],
    [[-3.85, 38.61, 5.26, 1.77], [-4.21, 36.4, 6.41, 1.17]],
    [[-4.21, 36.4, 6.41, 1.17], [-2.91, 34.76, 7.02, .94]],
    [[-2.91, 34.76, 7.02, .94], [-.06, 34.3, 6.81, 1.03]],
    [[-.06, 34.3, 6.81, 1.03], [3.09, 35.45, 5.42, 1.31]],
  ], 86, 8.8, [0, 38, 4]);
  mass(body, sinew, -1.27, 36.85, 6.58, 2.91, 2.13, 1.58, .18);
  mass(body, recess, -1.28, 36.88, 7.56, 1.92, .83, .78, .22);
  sweep(body, shell, [[-4.39, 38.88, 5.84, .28], [-2.71, 38.12, 7.81, .68],
    [-.31, 38.29, 8.18, .39], [1.3, 38.68, 7.19, .09]], .82);
  sweep(body, skin, [[-4.01, 33.65, 5.53, .38], [-1.54, 32.19, 6.78, 1.11],
    [.33, 32.61, 6.83, 1.02], [2.92, 34.51, 5.73, .31]], .85);
  sweep(body, sinew, [[-3.6, 36.64, 7.51, .05], [-2.18, 35.89, 8.07, .36],
    [-.85, 35.77, 8.06, .32], [.64, 36.6, 7.94, .08]]);
  sweep(body, bootLeather, [[-1.97, 37.08, 7.45, .61], [-2.6, 38.28, 8.37, .54],
    [-3.3, 40.7, 8.61, .33], [-4.4, 44.38, 8.8, .14]]);
  mass(body, shell, -4.4, 44.41, 8.8, .3, .37, .3);
}

function combatBody(chestWidth: number, tilt: number) {
  const body = new THREE.Group();
  sweep(body, hide, [[.25, 16, -.75, 4.3], [.6, 21.7, -.63, 4.55], [.45, 25.7, -.71, chestWidth * .6],
    [-.23, 30, -.36, chestWidth * .76], [-.48, 34.7, -.46, 6.59], [-.4, 36.4, -.06, 3.4]], .78);
  tissueVolume(body, [
    [[-4.44, 35.22, -.43, chestWidth * .37], [-4.32, 38.84, .8, 3.82]],
    [[-4.32, 38.84, .8, 3.82], [-1.48, 40.38, 1.88, 3.37]],
    [[-1.48, 40.38, 1.88, 3.37], [1.88, 39.03, 2.1, 3.03]],
    [[1.88, 39.03, 2.1, 3.03], [5.46, 35.97, .94, 2.72]],
    [[-5.82, 36.61, 2.81, 2.08], [-2.35, 33.57, 4.44, 1.79]],
    [[-2.35, 33.57, 4.44, 1.79], [.96, 33.35, 4.58, 1.28]],
    [[-6.05, 34.83, 1.76, 1.89], [-3.54, 31.4, 3.48, 1.58]],
    [[-3.54, 31.4, 3.48, 1.58], [-2.03, 29.46, 3.88, .75]],
    [[-1.82, 39.99, 4.04, 1.55], [-.11, 39.36, 5.12, 1.41]],
    [[1, 39.3, 4.22, 1.53], [1.51, 36.89, 5.07, 1.45]],
    [[1.51, 36.89, 5.07, 1.45], [-.03, 35.46, 4.9, 1.34]],
    [[-3.19, 36.76, 4.32, 1.02], [-3.47, 34.98, 5.39, 1.15]],
    [[3.13, 37.48, 3.47, 1.85], [4.48, 35.21, 4.05, 1.75]],
    [[4.48, 35.21, 4.05, 1.75], [2.78, 32.6, 4.99, 1.5]],
    [[2.78, 32.6, 4.99, 1.5], [1.48, 31.91, 4.96, .87]],
    [[-5.21, 34.58, 4.73, 1.53], [-3.5, 32.05, 6.62, 1.42]],
    [[-3.5, 32.05, 6.62, 1.42], [-1.84, 30.59, 6.42, .95]],
    [[-1.84, 30.59, 6.42, .95], [-1.31, 29.1, 5.82, .42]],
    [[.77, 35.54, 4.96, 1.08], [1.08, 32.9, 6.4, 1.15]],
    [[1.08, 32.9, 6.4, 1.15], [.13, 31.12, 6.63, .79]],
    [[.13, 31.12, 6.63, .79], [-.44, 29.66, 6.16, .32]],
    [[-5.46, 32.96, 4.27, 1.64], [-3.19, 30.67, 5.17, 1.52]],
    [[-3.19, 30.67, 5.17, 1.52], [-1.73, 29.74, 5.38, 1.03]],
    [[3.93, 35.61, 4.27, 1.82], [3.26, 32.14, 5.1, 1.52]],
    [[3.26, 32.14, 5.1, 1.52], [1.18, 30.36, 5.68, 1.2]],
  ], 92, 12.42, [-.58, 36.1, 1.24]);
  mass(body, hide, .06, 18.5, -.25, 5.3, 3.8, 3.75, tilt);
  for (const side of [-1, 1]) {
    const x = side * (side < 0 ? 4.65 : 5.15);
    const stride = side * 2.8;
    sweep(body, hide, [[x * .76, 21.4, -1, 2.5], [x, 15.8, -.75 + stride, side > 0 ? 2.72 : 3.05],
      [x * 1.16, 10.4, 1.25 + stride, 2.05], [x * 1.23, 6.4, -.95 + stride, 2.1],
      [x * 1.23, 1.7, .85 + stride, 1.12]]);
    addBoot(body, x * 1.23, -.05 + stride, side);
    panel(body, side > 0 ? enamel : bootLeather, [[-1.7, -1.2], [-1.8, .5], [-.9, 1.7], [1.01, 1.54], [1.68, .48],
      [1.45, -1.45], [-.25, -1.67]], x * 1.16, 10.62, 3.2 + stride, .15, side * .21, side * .21, -.14);
    if (side > 0) {
      const cageX = x * 1.23;
      panel(body, enamel, [[-1.27, -2.12], [-1.49, .57], [-1.02, 2.76], [.88, 2.87], [1.62, 1.68],
        [1.56, -.16], [.99, -2.31], [-.42, -2.55]], cageX, 5.18, 1.26 + stride, .15, -.22, .18, -.1);
      panel(body, enamelInset, [[-.51, -1.65], [-.64, .57], [-.03, 1.84], [.67, 1.71], [.56, -.69], [.17, -1.89]],
        cageX + .18, 5.03, 1.72 + stride, .075, -.18, .21, -.13);
      fastener(body, cageX - .76, 6.81, 1.65 + stride);
      fastener(body, cageX + .52, 3.63, 1.74 + stride);
    } else {
      panel(body, hide, [[-1.1, -2.65], [-1.52, .36], [-1.22, 1.85], [1.35, 2.27], [1.52, -.22], [.97, -2.53]],
        x * 1.27, 16.14, 1.7 + stride, .11, .18, -.32, -.25);
      sweep(body, webbing, [[x * 1.27 - 1.23, 17.12, 1.8 + stride, .07],
        [x * 1.27, 17.36, 2.19 + stride, .1], [x * 1.27 + 1.27, 17.55, 1.84 + stride, .06]], .65);
    }
  }

  mantle(body);
  guard(body, [[-5.86, 1.56, -2.4, 2.14, 2.89], [-5.81, 2.42, -2.6, 2.31, 2.78],
    [-5.76, 4.55, -3.32, 2.33, 2.72], [-5.71, 7.7, -2.34, 2.77, 2.89],
    [-5.43, 9.1, -1.62, 2.82, 2.85], [-5.45, 9.48, -1.57, 2.68, 2.74]]);
  guard(body, [[6.17, 10.98, 3.89, 2.91, 3.18], [6.05, 12.04, 3.89, 3.29, 3.59],
    [5.37, 15.02, 2.64, 3.68, 3.94], [4.97, 17.12, 2.09, 3.61, 3.98],
    [4.68, 18.11, 1.88, 3.31, 3.68]]);
  guard(body, [[11.61, 17.94, 5.85, 1.81, 1.9], [11.94, 19.25, 5.53, 2.29, 2.37],
    [12.61, 21.81, 3.69, 2.4, 2.47], [12.79, 22.64, 2.87, 2.17, 2.28]]);
  guard(body, [[8.68, 29.8, .21, 2.84, 3.5], [8.66, 32.37, .48, 3.61, 4.54],
    [7.7, 34.88, .73, 3.75, 4.12], [6.71, 36.4, .46, 2.61, 3.02]]);
  for (let nodule = 0; nodule < 7; nodule++) {
    const t = nodule / 6;
    mass(body, nodule % 3 ? skin : shell, -.6 - t * 3, 29.9 + 8.9 * t, -4.43 - Math.sin(t * Math.PI) * 1.29,
      .68 + t * .48, .76 + t * .46, .95, -.32, -.51);
  }

  sweep(body, skin, [[6.15, 34.3, -.8, 3.17], [8.83, 32.35, -.82, 3.07], [11.52, 27, -.32, 2.21],
    [12.97, 23.41, 1.9, 1.78], [11.91, 19.67, 5.31, 1.62], [11.3, 17.8, 6.1, 1.32]]);
  sweep(body, sinew, [[9.1, 32.65, 1.91, .24], [10.9, 27.4, 1.49, .61],
    [13.01, 23.2, 3.08, .58], [11.77, 19.34, 6, .24]]);
  mass(body, skin, 11.32, 17.61, 6.27, 1.69, 1.8, 1.12, -.29, -.47);
  for (let finger = 0; finger < 4; finger++) {
    const x = 10.21 + finger * .72;
    const offset = Math.abs(finger - 1) * .46;
    sweep(body, skin, [[x, 17.1, 6.61, .41], [x + .01, 15.62 + offset, 7.16, .36],
      [x - .29, 15.11 + offset, 8.1, .3], [x - .58, 15.69 + offset, 8.45, .16]]);
    sweep(body, shell, [[x - .42, 15.49 + offset, 8.32, .18], [x - .63, 15.85 + offset, 8.56, .14],
      [x - .81, 16.24 + offset, 8.48, .025]]);
  }
  remnants(body);
  return body;
}

function surfaceFolds(body: THREE.Group) {
  body.updateMatrixWorld(true);
  const tissue: THREE.Mesh[] = [];
  body.traverse((mesh) => {
    if (mesh instanceof THREE.Mesh && mesh.material === skin) tissue.push(mesh);
  });
  const ray = new THREE.Raycaster();
  const paths = [
    [[-8, 37.8], [-6.7, 39], [-4.5, 40], [-2, 40.3], [.4, 39.6], [2.2, 38.3]],
    [[-7.5, 36.7], [-6, 37.7], [-4, 38.8], [-1.4, 39.1], [.8, 38]],
    [[-7.2, 35.6], [-5.7, 36], [-4.2, 35.7], [-3.4, 34.5], [-2, 33.7]],
    [[4.5, 37.2], [3.9, 35.6], [2.8, 34], [1.6, 33.2], [.4, 32.5]],
    [[4.9, 36.1], [4.4, 34.4], [3, 32.9], [1.3, 32.2]],
    [[-3.5, 32.1], [-2.5, 31], [-1, 30.5], [.6, 30.9]],
    [[-7.9, 35.4], [-8.5, 34], [-9.2, 32.9], [-10.1, 31.8]],
    [[-8.5, 35.6], [-9.2, 34], [-9.7, 32.8], [-10.6, 31.7]],
    [[-10.6, 30.7], [-11.8, 29.5], [-12.1, 28.4], [-11.8, 27.5]],
    [[-11.3, 31.2], [-12.4, 30], [-12.9, 28.8], [-12.6, 27.7]],
    [[-12.4, 27.2], [-13.2, 26], [-14.5, 24.7], [-15.4, 23.2], [-15.7, 21.2]],
    [[-13.4, 27], [-14.4, 25.8], [-15.5, 24.6], [-16.4, 23], [-16.7, 21.1]],
    [[-14.4, 26.3], [-15.5, 25.1], [-16.6, 23.5], [-17.3, 21.8]],
  ];
  for (const [index, path] of paths.entries()) {
    const curve = new THREE.CatmullRomCurve3(path.map(([x, y]) => new THREE.Vector3(x, y, 0)));
    const points: number[][] = [];
    for (let step = 0; step <= 18; step++) {
      const t = step / 18;
      const point = curve.getPoint(t);
      ray.set(new THREE.Vector3(point.x, point.y, 30), new THREE.Vector3(0, 0, -1));
      const hit = ray.intersectObjects(tissue, false)[0];
      if (hit) {
        const thickness = .035 + Math.sin(t * Math.PI) * (index < 6 ? .34 : .25);
        points.push([point.x, point.y, hit.point.z - thickness * .51, thickness]);
      }
    }
    if (points.length > 3) sweep(body, index % 4 === 1 ? sinew : skin, points, .69);
  }
}

function poseModel(model: THREE.Group) {
  // Bake the shared forward lean and hip shift into positions for this static study.
  model.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  model.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
  const meshGroup = new THREE.Group();
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const pale = new THREE.Color(0xc9bba6);
  const mottled = new THREE.Color(0x8d8a5a);
  const bruised = new THREE.Color(0x6d4553);
  const lichen = new THREE.Color(0xb3b24a);
  const crevice = new THREE.Color(0x2e2224);
  const tint = new THREE.Color();
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    geometry.applyMatrix4(mesh.matrixWorld);
    const positions = geometry.attributes.position;
    const normals = geometry.attributes.normal;
    const colored = mesh.material === skin || mesh.material === sinew || mesh.material === shell;
    const colors = colored ? new Float32Array(positions.count * 3) : undefined;
    for (let vertex = 0; vertex < positions.count; vertex++) {
      point.fromBufferAttribute(positions, vertex);
      const y = point.y;
      if (colors) {
        const { x, z } = point;
        const u = (x + 50 + z * .26) * .68;
        const v = (y + 25 + z * .48) * .69;
        const broad = noise(u, v, 173);
        const fine = noise(u * 3.13, v * 3.13, 173);
        const form = Math.sin(x * .66 + y * .77 + z * .51) * Math.sin(z * .56 - y * 1.05);
        const crack = 1 - Math.abs(Math.sin(x * 1.55 + y * 1.13 + z * .77 + form * 2.16));
        const grit = noise(u * 7.1, v * 7.1, 173);
        const density = THREE.MathUtils.smoothstep(broad * .63 + fine * .37, .26, .78);
        const tight = 1 - Math.abs(Math.sin(x * 3.1 - y * 2.4 + z * 1.9 + form * 3.1));
        const patch = THREE.MathUtils.smoothstep(noise(u * 1.7 + 9, v * 1.7, 173) * .7 + grit * .3, .58, .8);
        const bulge = Math.sin(x * 1.07 + z * .41) * Math.sin(y * 1.21 - x * .37) * Math.sin(z * 1.13 + y * .29);
        const cavity = Math.min(1, crack ** 3 * .8 + tight ** 5 * .6 + Math.max(0, bulge) * .45);
        tint.copy(pale).lerp(mottled, density * .62)
          .lerp(bruised, crack ** 3 * (.2 + fine * .25) + THREE.MathUtils.smoothstep(broad, .62, .9) * .35)
          .lerp(lichen, patch * .55)
          .lerp(crevice, cavity * .8);
        tint.toArray(colors, vertex * 3);
      }
      const height = y * .987 + Math.sin(y / 49 * Math.PI) * 2.14;
      const lean = Math.max(0, y - 19);
      const kneeDistance = (y - 10.8) / 6;
      const flex = 2.35 * Math.exp(-kneeDistance * kneeDistance);
      const drift = -Math.sin(y / 49 * Math.PI) * .58 + lean * .061;
      const armWeight = 1 - THREE.MathUtils.smoothstep(point.x, -12, -6);
      const armDrop = Math.max(0, 31 - y);
      const armSpread = armDrop * .12 * armWeight;
      positions.setXYZ(vertex, point.x * 1.045 + drift - armSpread, height, point.z + lean * .286 + flex);
      normal.fromBufferAttribute(normals, vertex);
      const dHeight = .987 + Math.cos(y / 49 * Math.PI) * (2.14 * Math.PI / 49);
      const dDrift = -Math.cos(y / 49 * Math.PI) * (.58 * Math.PI / 49) + (lean > 0 ? .061 : 0);
      const dFlex = -flex * kneeDistance / 3;
      const armU = THREE.MathUtils.clamp((point.x + 12) / 6, 0, 1);
      const dSpreadX = armDrop * .12 * (-armU * (1 - armU));
      normal.x /= 1.045 - dSpreadX;
      normal.y = (normal.y - normal.x * (dDrift + (y < 31 ? .12 * armWeight : 0)) - normal.z * ((lean > 0 ? .286 : 0) + dFlex)) / dHeight;
      normal.normalize();
      normals.setXYZ(vertex, normal.x, normal.y, normal.z);
    }
    if (colors) geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();
    meshGroup.add(new THREE.Mesh(geometry, mesh.material));
  }
  return meshGroup;
}

function tissueVolume(
  body: THREE.Group, segments: number[][][], size: number, extents: number,
  [centerX, centerY, centerZ]: [number, number, number],
) {
  const volume = segments.map(([[x, y, z, radius], [bx, by, bz, endRadius]]) => {
    const dx = bx - x;
    const dy = by - y;
    const dz = bz - z;
    return { x, y, z, radius, deltaRadius: endRadius - radius, dx, dy, dz, lengthSquared: dx * dx + dy * dy + dz * dz };
  });
  const field = new MarchingCubes(size, skin, false, false, 62_000);
  field.isolation = 0;
  let index = 0;
  for (let k = 0; k < size; k++) {
    const z = centerZ + (k / size * 2 - 1) * extents;
    for (let j = 0; j < size; j++) {
      const y = centerY + (j / size * 2 - 1) * extents;
      for (let i = 0; i < size; i++) {
        const x = centerX + (i / size * 2 - 1) * extents;
        let distance = 30;
        for (const c of volume) {
          const px = x - c.x;
          const py = y - c.y;
          const pz = z - c.z;
          const t = THREE.MathUtils.clamp((px * c.dx + py * c.dy + pz * c.dz) / c.lengthSquared, 0, 1);
          const d = Math.hypot(px - c.dx * t, py - c.dy * t, pz - c.dz * t) - c.radius - t * c.deltaRadius;
          distance = smoothMin(distance, d, 1.38);
        }
        const large = Math.sin(x * .66 + y * .77 + z * .51) * Math.sin(z * .56 - y * 1.05);
        const section = Math.sin(x * 1.55 + y * 1.13 + z * .77 + large * 2.16);
        const folds = 1 - Math.abs(section);
        const chips = Math.sin(x * 3.92 - y * 2.82 + z * 1.61) * Math.sin(z * 3.44 + y * 1.93);
        const strand = Math.sin(x * 2.29 + z * 2.21 - y * .32 + Math.sin(y * .75) * 1.33);
        const pores = Math.sin(x * 7.9 + z * 5.02) * Math.sin(y * 5.99 - z * 6.12);
        const tight = 1 - Math.abs(Math.sin(x * 3.1 - y * 2.4 + z * 1.9 + large * 3.1));
        const bulge = Math.sin(x * 1.07 + z * .41) * Math.sin(y * 1.21 - x * .37) * Math.sin(z * 1.13 + y * .29);
        distance += bulge * .26 + large * .1 + folds ** 4 * (.1 + .08 * large) + strand * .04 + chips * .035 + pores * .027 + tight ** 6 * .14;
        if (distance > -1.1 && distance < .8) {
          let incision = 0;
          for (const crease of sculptCreases) {
            const t = THREE.MathUtils.clamp(((x - crease.a[0]) * crease.dx + (y - crease.a[1]) * crease.dy
              + (z - crease.a[2]) * crease.dz) / crease.squared, 0, 1);
            const d = Math.hypot(x - crease.a[0] - crease.dx * t, y - crease.a[1] - crease.dy * t,
              z - crease.a[2] - crease.dz * t);
            const depth = crease.a[3] + t * (crease.b[3] - crease.a[3]);
            incision = Math.max(incision, depth * Math.exp(-d * d / .29));
          }
          distance += incision;
        }
        field.field[index++] = -distance;
      }
    }
  }
  field.update();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(field.positionArray.slice(0, field.count * 3), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(field.normalArray.slice(0, field.count * 3), 3));
  geometry.scale(extents, extents, extents).translate(centerX, centerY, centerZ);
  const positions = geometry.attributes.position;
  const uvs = new Float32Array(positions.count * 2);
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    uvs[i * 2] = .5 + (x + z * .68) / 13;
    uvs[i * 2 + 1] = .5 + y / 16;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  field.geometry.dispose();
  body.add(new THREE.Mesh(geometry, skin));
}

function armVolume(body: THREE.Group, shoulder: number) {
  tissueVolume(body, [
    [[-5.5, 36.22, -.37, 3.24], [-8.64, 35.06, -.13, shoulder]],
    [[-8.64, 35.06, -.13, shoulder], [-10.93, 31.54, .31, 3.26]],
    [[-10.93, 31.54, .31, 3.26], [-12.54, 27.88, 1.03, 2.57]],
    [[-12.54, 27.88, 1.03, 2.57], [-15.09, 23.72, 3.56, 3.66]],
    [[-15.09, 23.72, 3.56, 3.66], [-15.31, 20.35, 5.5, 2.66]],
    [[-9.2, 34.92, 2.4, 2.26], [-11.34, 30.84, 2.82, 1.81]],
    [[-12.81, 26.44, 2.68, 1.54], [-15.16, 23.47, 5.56, 2.22]],
    [[-15.16, 23.47, 5.56, 1.99], [-15.43, 20.57, 6.36, 1.53]],
    [[-13.77, 26.1, 3.8, 1.28], [-16.21, 23.1, 5.19, 1.57]],
    [[-16.21, 23.1, 5.19, 1.57], [-16.5, 20.67, 6.4, 1.11]],
    [[-9.17, 35.6, 2.4, 1.63], [-10.32, 32.13, 3.39, 1.41]],
  ], 94, 13.8, [-11.38, 28.57, 2.35]);
}

function bladeRoot(body: THREE.Group, shoulder: number) {
  armVolume(body, shoulder);
  for (let band = 0; band < 5; band++) {
    const d = band * .52;
    sweep(body, band % 2 ? skin : sinew, [[-7.77 - d * .5, 37.82 - d * .23, 2.53 - d * .53, .11],
      [-9.16 - d * .54, 34.2 - d * .19, 3.55 - d * .1, .66],
      [-9.57 - d * .68, 31.84 - d * .38, 2.78 + d * .17, .54],
      [-10.26 - d * .75, 28.23 - d * .24, 1.63 + d * .38, .32],
      [-10.95 - d * .56, 26.96 - d * .48, 2.89 + d * .54, .07]], .76);
    sweep(body, band % 2 ? sinew : skin, [[-11.97 - d * .45, 27.65 + d * .24, 2.9 - d * .43, .07],
      [-13.18 - d * .63, 25.71 + d * .48, 5.14 - d * .2, .54],
      [-14.68 - d * .7, 23.58 + d * .32, 6.98 - d * .32, .48],
      [-14.95 - d * .59, 20.92 + d * .15, 7.88 - d * .37, .37],
      [-15.33 - d * .41, 19.28 + d * .05, 7.91 - d * .48, .035]], .62);
  }
}

function hook() {
  const body = combatBody(9.7, -.13);
  bladeRoot(body, 4.55);
  const claws = [
    [[-16.62, 22.74, 3.75, 1.68], [-19.78, 19.07, 5.17, 1.15], [-20.91, 15.01, 7.42, .88],
      [-19.06, 10.77, 8.59, .61], [-16.82, 7.84, 8.95, .33], [-14.14, 5.4, 8.41, .027]],
    [[-14.99, 22.32, 5.73, 1.71], [-16.87, 18.73, 7.67, 1.06], [-17.03, 13.62, 10.12, .84],
      [-14.93, 9.82, 11.01, .45], [-11.8, 7.26, 10.24, .025]],
    [[-13.35, 21, 6.64, 1.23], [-13.97, 18.18, 8.71, 1.16], [-13.68, 13.68, 10.34, .77],
      [-11.89, 11.47, 11.15, .45], [-9.08, 9.65, 10.83, .025]],
  ];
  for (const points of claws) sweep(body, blade, points, .69);
  sweep(body, skin, [[-17.08, 22.13, 6.11, .49], [-17.64, 20.39, 6.8, .58],
    [-17.13, 18.37, 7.49, .42], [-16.17, 16.37, 7.94, .09]], .68);
  sweep(body, sinew, [[-15.24, 21.42, 7.34, .41], [-15.1, 19.84, 8.38, .44],
    [-14.53, 18.46, 9.14, .29], [-13.78, 17.52, 9.47, .06]], .63);
  sweep(body, skin, [[-14.37, 21.33, 5.39, 1.61], [-12.86, 18.87, 6.91, 1.25],
    [-11.05, 16.48, 7.81, .88], [-9.51, 16.43, 8.59, .61], [-8.4, 17.09, 8.64, .06]], .83);
  for (const [x, y, z, r] of [[-17.47, 20.55, 5.82, 1.52], [-16.06, 20.24, 7.28, 1.46], [-13.97, 19.63, 7.68, 1.16]]) {
    sweep(body, skin, [[x + .49, y + 2.31, z - 1.28, r * .61], [x, y, z, r],
      [x - .52, y - 1.1, z + .55, r * .83], [x - .75, y - 1.89, z + .88, r * .4]], .87);
  }
  for (let fold = 0; fold < 7; fold++) {
    const t = fold / 6;
    const y = 28.4 + t * 4;
    sweep(body, fold % 3 === 1 ? sinew : skin, [
      [-12.66 + t * 1.44, y - .7, .5, .045],
      [-12.96 + t * 1.23, y - .15, 2.28, .28],
      [-12.13 + t * 1.2, y + .17, 3.46, .36],
      [-10.85 + t * .94, y - .24, 3.75, .19],
      [-10.34 + t * .62, y - .78, 3.29, .045],
    ], .56);
  }
  surfaceFolds(body);
  return body;
}

function fork() {
  const body = combatBody(7.5, -.18);
  bladeRoot(body, 3.65);
  for (const side of [-1, 1]) {
    sweep(body, blade, [[-12 + side * .75, 24.9, 1, 1.6], [-12.2 + side * 1.6, 22.7, 5.8, 1.63],
      [-12.7 + side * 2.1, 21.4 - side * 1.95, 10.2, 1.2],
      [-12.2 + side * 2.8, 19.9 - side * 3.5, 12.7, .56],
      [-11.8 + side * 3.5, 18.1 - side * 4, 14.5, .03]], .64);
    sweep(body, shell, [[side * 2.7, 31.8, -4.8, 1.45], [side * 3.5, 36.7, -7.1, 1.55],
      [side * 4, 40.3 - side * 1.8, -9.1, .82], [side * 4.4, 43.6 - side * 2.3, -10.7, .035]], .64);
  }
  return body;
}

function shield() {
  const body = combatBody(9.3, -.16);
  bladeRoot(body, 4.65);
  for (let i = 0; i < 5; i++) {
    mass(body, shell, -12.6 - Math.sin(i / 4 * Math.PI) * 1.1,
      19.1 + i * 2.35, 5.3 - i * .57, 1.62, 2.7, 3.9 - Math.abs(i - 2) * .66, -.23, -.3);
  }
  sweep(body, blade, [[-13.4, 28, 4.9, .55], [-13.8, 24.9, 7.95, .99], [-13.7, 20.8, 8.9, 1.25],
    [-13.45, 16.5, 8.8, .74], [-13, 14.2, 7.1, .025]], .55);
  mass(body, shell, 7, 34.8, -1.15, 4.1, 3.4, 4.15, .27, -.22);
  return body;
}
const height = FLOOD_HEIGHT.combat;
const radius = 12;
const variants = [
  { key: "hook", name: "Hook", model: poseModel(hook()), description: "Three curved talons grow out of the enlarged forearm." },
  { key: "fork", name: "Fork", model: poseModel(fork()), description: "Two narrow prongs and a lean frame leave more open space around the arm." },
  { key: "shield", name: "Shield", model: poseModel(shield()), description: "A broad shell plate wraps around the blade arm and gives it more weight." },
];

const canvas = document.querySelector("canvas")!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(3, Math.max(2, window.devicePixelRatio)));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setScissorTest(true);
const camera = new THREE.OrthographicCamera();
camera.position.set(0, 36, 120);
camera.lookAt(0, 26, 0);

function gallery(model: THREE.Group) {
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = .42;
  scene.add(new THREE.HemisphereLight(0xc8d4e2, 0x3c3a36, .55));
  const key = new THREE.DirectionalLight(0xf3efe6, 3.3);
  key.position.set(-24, 76, 33);
  key.target.position.y = 22;
  key.castShadow = true;
  key.shadow.camera.left = key.shadow.camera.bottom = -34;
  key.shadow.camera.right = key.shadow.camera.top = 34;
  key.shadow.camera.far = 135;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = 0.12;
  key.shadow.bias = -0.00012;
  key.shadow.radius = 2.5;
  const rim = new THREE.DirectionalLight(0xa9cdf5, 4.6);
  rim.position.set(28, 52, -40);
  const rimLeft = new THREE.DirectionalLight(0x9fbde0, 3.2);
  rimLeft.position.set(-34, 30, -28);
  scene.add(rimLeft);
  const fill = new THREE.DirectionalLight(0xbcd8ee, .82);
  fill.position.set(35, 34, 45);
  const bounce = new THREE.DirectionalLight(0xb6c2d0, .58);
  bounce.position.set(-6, 8, 36);
  scene.add(key, key.target, rim, fill, bounce);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(110, 100), new THREE.ShadowMaterial({ opacity: 0.37 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.05;
  floor.receiveShadow = true;
  scene.add(floor);
  const turntable = new THREE.Group();
  const overlay = new THREE.Group();
  for (const zone of zonesFor("combat", radius)) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(zone.r, 10, 8), new THREE.MeshBasicMaterial({
      color: zone.sever ? 0xffa055 : zone.zone === "head" ? 0xeaff8e : 0x91cce4,
      wireframe: true, transparent: true, opacity: 0.48, depthTest: false,
    }));
    mesh.position.set(zone.x, zone.y, zone.z);
    mesh.scale.y = (zone.ry ?? zone.r) / zone.r;
    mesh.renderOrder = 1;
    overlay.add(mesh);
  }
  turntable.scale.x = -1;
  turntable.add(model, overlay);
  scene.add(turntable);
  return { scene, turntable, overlay };
}

const baseline = makeFloodBody("combat", radius, height);
for (const model of [baseline, ...variants.map(({ model }) => model)]) {
  model.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
}
const current = gallery(baseline);
const proposed = gallery(variants[0].model);
const zoneButton = document.querySelector<HTMLButtonElement>("#zones")!;
const detailButton = document.querySelector<HTMLButtonElement>("#detail")!;
const compareButton = document.querySelector<HTMLButtonElement>("#compare")!;
const currentLabel = document.querySelector<HTMLElement>("#current")!;
const initialKey = new URLSearchParams(location.search).get("variant");
let selection = Math.max(0, variants.findIndex(({ key }) => key === initialKey));
const angles = [0.2, 0, 1.57, Math.PI];
let angleIndex = 0;
let yaw = angles[0];
let showZones = false;
let detail = false;
let compare = false;
let dragX: number | undefined;

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  renderer.setSize(width, height, false);
  camera.lookAt(0, detail ? 36.5 : compare ? 29 : 22.8, 0);
  const split = Math.floor(width / 2);
  const views = compare ? [[current, 0, split], [proposed, split, width - split]] as const : [[proposed, 0, width]] as const;
  for (const [gallery, left, paneWidth] of views) {
    const aspect = paneWidth / height;
    const halfWidth = detail ? Math.max(13, (compare ? 19 : 14) * aspect) : Math.max(21, (compare ? 35 : 25) * aspect);
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfWidth / aspect;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    gallery.turntable.rotation.y = yaw;
    gallery.overlay.visible = showZones;
    renderer.setViewport(left, 0, paneWidth, height);
    renderer.setScissor(left, 0, paneWidth, height);
    renderer.render(gallery.scene, camera);
  }
}

function select(index: number) {
  selection = (index + variants.length) % variants.length;
  const variant = variants[selection];
  for (const { model } of variants) proposed.turntable.remove(model);
  proposed.turntable.add(variant.model);
  document.querySelector("#variant")!.textContent = variant.name;
  document.querySelector("#counter")!.textContent = `${selection + 1} / ${variants.length}`;
  document.querySelector("#description")!.textContent = variant.description;
  draw();
}

function cycle(step: number) {
  select(selection + step);
  if (document.documentElement.dataset.inlinePreview !== undefined) return;
  const url = new URL(location.href);
  url.searchParams.set("variant", variants[selection].key);
  history.replaceState(null, "", url);
}

document.querySelector("#previous")!.addEventListener("click", () => cycle(-1));
document.querySelector("#next")!.addEventListener("click", () => cycle(1));
document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLElement && event.target.matches("input, textarea, [contenteditable]")) return;
  if (event.key === "ArrowLeft") cycle(-1);
  if (event.key === "ArrowRight") cycle(1);
});
document.querySelector("#angle")!.addEventListener("click", () => {
  angleIndex = (angleIndex + 1) % angles.length;
  yaw = angles[angleIndex];
  draw();
});
detailButton.addEventListener("click", () => {
  detail = !detail;
  detailButton.setAttribute("aria-pressed", String(detail));
  draw();
});
compareButton.addEventListener("click", () => {
  compare = !compare;
  compareButton.setAttribute("aria-pressed", String(compare));
  currentLabel.hidden = !compare;
  draw();
});
zoneButton.addEventListener("click", () => {
  showZones = !showZones;
  zoneButton.setAttribute("aria-pressed", String(showZones));
  draw();
});
canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  dragX = event.clientX;
});
canvas.addEventListener("pointermove", (event) => {
  if (dragX === undefined) return;
  yaw += (event.clientX - dragX) * 0.012;
  dragX = event.clientX;
  draw();
});
canvas.addEventListener("lostpointercapture", () => { dragX = undefined; });
new ResizeObserver(draw).observe(canvas);
select(selection);
// Built-in ImageGen prompt for infected-prototype-armour.webp.
// Square seamless albedo scan of distressed desaturated cobalt blue enamel over dull titanium,
// fine scratches, chipped paint, silver grey exposed metal, beige grit in pits, muted olive dirt.
// Broad areas of surviving blue paint, even cross polarized light, no lettering or objects.
async function loadArmour() {
  const map = await new THREE.TextureLoader().loadAsync(armourPhotoUrl);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
  map.anisotropy = 8;
  const relief = map.clone();
  relief.colorSpace = THREE.NoColorSpace;
  relief.needsUpdate = true;
  for (const { model } of variants) model.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const mat = mesh.material;
    if (!(mat instanceof THREE.MeshPhysicalMaterial) || !mat.vertexColors || mat.side !== THREE.DoubleSide) return;
    mat.map = map;
    mat.bumpMap = relief;
    mat.bumpScale = .05;
    mat.roughnessMap = null;
    mat.roughness = .38;
    mat.metalness = .4;
    mat.clearcoat = .8;
    mat.clearcoatRoughness = .18;
    mat.color.set(0x9dc2f0);
    mat.needsUpdate = true;
  });
}
void Promise.all([loadHide(), loadArmour()]).then(draw)
  .catch((error: unknown) => console.warn("Using the procedural fallback material", error));
