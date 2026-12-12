// Materials for the sculpted combat form; wrinkles and suit weave are added in the shader.
import * as THREE from "three";

const shaderNoise = `
  varying float vFlesh;
  varying float vAo;
  varying vec3 vObj;
  float h3(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float weave(vec3 p) {
    vec3 q = p * 560.;
    return abs(sin(q.x + q.z * .7 + q.y * .5)) * abs(sin(q.y - q.x * .3));
  }
  float wrinkles(vec3 p) {
    vec3 q = p * 95. + vec3(vn(p * 24.), vn(p * 24. + 7.), vn(p * 24. + 13.)) * 2.6;
    float h = -pow(1. - abs(sin(q.x + q.y * .7 + q.z * .4)), 5.);
    h -= .5 * pow(1. - abs(sin(q.y * 2.3 - q.z * 1.7 + q.x * .3)), 7.);
    h += (vn(p * 300.) - .5) * .6 + (vn(p * 900.) - .5) * .25;
    return h;
  }
`;
export const bodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, roughness: .45, clearcoat: .85, clearcoatRoughness: .22,
  sheen: .35, sheenColor: new THREE.Color(0x76626b), sheenRoughness: .5,
  bumpMap: new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1), bumpScale: 1,
});
bodyMaterial.bumpMap!.needsUpdate = true;
bodyMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
      attribute float flesh; attribute float ao;
      varying float vFlesh; varying float vAo; varying vec3 vObj;`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
      vFlesh = flesh; vAo = ao; vObj = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${shaderNoise}`)
    .replace("#include <bumpmap_pars_fragment>", THREE.ShaderChunk.bumpmap_pars_fragment.replace(
      /vec2 dHdxy_fwd\(\) \{[\s\S]*?\n\t\}/,
      `vec2 dHdxy_fwd() {
        float h = mix(weave(vObj) * .00035, wrinkles(vObj) * .0016, vFlesh);
        return vec2(dFdx(h), dFdy(h)) * bumpScale;
      }`,
    ))
    .replace("#include <color_fragment>", `
      vec3 suitColour = vec3(.028, .031, .035) * (.75 + .5 * weave(vObj));
      diffuseColor.rgb = mix(suitColour, vColor.rgb, vFlesh) * vAo;
    `)
    .replace("#include <roughnessmap_fragment>", `
      float roughnessFactor = mix(.5 - .16 * weave(vObj), .28 + .3 * vn(vObj * 45.), vFlesh);
    `)
    .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat *= mix(.3, 1., vFlesh) * vAo;
      #endif`)
    .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse *= vAo;
      reflectedLight.indirectSpecular *= vAo * vAo;`);
};
export const plateMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, metalness: .15, roughness: .5, clearcoat: .45, clearcoatRoughness: .3, envMapIntensity: .45,
});
export const boneMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, roughness: .38, clearcoat: .5, clearcoatRoughness: .3,
});
