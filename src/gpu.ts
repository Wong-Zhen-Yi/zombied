import type * as THREE from "three";

/** What the browser told us about the GPU WebGL is running on. */
export interface GpuInfo {
  /** Unmasked renderer string, e.g. "ANGLE (NVIDIA, GeForce RTX 3070 ...)". */
  renderer: string;
  vendor: string;
  /** software = CPU rasteriser (no hardware acceleration). */
  tier: "software" | "integrated" | "discrete";
  webgl2: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
}

export type GraphicsQuality = "auto" | "low" | "medium" | "high" | "ultra";
export type FixedQuality = Exclude<GraphicsQuality, "auto">;

export interface QualityProfile {
  /** Cap on devicePixelRatio for the main framebuffer. */
  pixelRatioCap: number;
  shadows: boolean;
  shadowMapSize: number;
  /** MSAA samples on the post-processing target (0 = off). */
  msaa: number;
  bloom: boolean;
}

export const QUALITY_PROFILES: Record<FixedQuality, QualityProfile> = {
  low: { pixelRatioCap: 0.75, shadows: false, shadowMapSize: 1024, msaa: 0, bloom: false },
  medium: { pixelRatioCap: 1, shadows: true, shadowMapSize: 1024, msaa: 0, bloom: true },
  high: { pixelRatioCap: 1.5, shadows: true, shadowMapSize: 2048, msaa: 4, bloom: true },
  ultra: { pixelRatioCap: 2, shadows: true, shadowMapSize: 4096, msaa: 8, bloom: true },
};

const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|microsoft basic|mesa offscreen/i;
const INTEGRATED = /intel|uhd|iris|hd graphics|mali|adreno|powervr|videocore|apple gpu|vega \d+ graphics|radeon\(tm\) graphics|radeon graphics/i;
const DISCRETE = /nvidia|geforce|quadro|rtx|gtx|radeon rx|radeon pro|arc\b|apple m\d/i;

/** Read the GPU name from the live WebGL context and classify it. */
export function detectGpu(renderer: THREE.WebGLRenderer): GpuInfo {
  const gl = renderer.getContext();
  let name = "";
  let vendor = "";
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  if (dbg) {
    name = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "");
    vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) ?? "");
  }
  if (!name) name = String(gl.getParameter(gl.RENDERER) ?? "unknown");
  if (!vendor) vendor = String(gl.getParameter(gl.VENDOR) ?? "unknown");

  const tier: GpuInfo["tier"] = SOFTWARE.test(name)
    ? "software"
    : DISCRETE.test(name)
      ? "discrete"
      : INTEGRATED.test(name)
        ? "integrated"
        : "discrete"; // unknown names are usually newer dedicated cards
  return {
    renderer: name,
    vendor,
    tier,
    webgl2: renderer.capabilities.isWebGL2,
    maxTextureSize: renderer.capabilities.maxTextureSize,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
  };
}

/** Pick a preset for `auto` from the detected GPU. */
export function autoQuality(gpu: GpuInfo): FixedQuality {
  if (gpu.tier === "software") return "low";
  if (gpu.tier === "integrated") return "medium";
  return "high";
}

/** Short, readable GPU label for the settings panel. */
export function gpuLabel(gpu: GpuInfo): string {
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)"
  // "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)"
  let name = gpu.renderer;
  const angle = /^ANGLE \((.*)\)$/.exec(name);
  if (angle) {
    const parts = angle[1]!.split(", ");
    if (parts.length >= 3) name = parts.slice(1, -1).join(", ");
  }
  name = name
    .replace(/\s*\(0x[0-9a-f]+\).*$/i, "")
    .replace(/\s+Direct3D.*$/, "")
    .trim();
  return name.length > 60 ? `${name.slice(0, 57)}…` : name;
}

const GRAPHICS_KEY = "zombied.graphics";

export interface GraphicsSettings {
  quality: GraphicsQuality;
  /** Lower render resolution when frames run long, raise it when there is headroom. */
  dynamicResolution: boolean;
  showFps: boolean;
}

const DEFAULT_GRAPHICS: GraphicsSettings = {
  quality: "auto",
  dynamicResolution: true,
  showFps: false,
};

export function loadGraphicsSettings(): GraphicsSettings {
  try {
    const raw = localStorage.getItem(GRAPHICS_KEY);
    if (raw) return { ...DEFAULT_GRAPHICS, ...(JSON.parse(raw) as Partial<GraphicsSettings>) };
  } catch {
    /* storage blocked or corrupt — use defaults */
  }
  return { ...DEFAULT_GRAPHICS };
}

export function saveGraphicsSettings(s: GraphicsSettings): void {
  try {
    localStorage.setItem(GRAPHICS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/**
 * Adjusts a render-scale multiplier from smoothed frame times. Aims for 60 fps:
 * steps down when frames take > ~20 ms, steps back up under ~13 ms.
 */
export class DynamicResolution {
  scale = 1;
  private avg = 16.7;
  private cooldown = 0;
  static readonly MIN = 0.5;

  /** Returns true when the scale changed (caller should resize). */
  sample(frameMs: number): boolean {
    // Ignore hitches from tab switches / pauses
    if (frameMs > 250) return false;
    this.avg += (frameMs - this.avg) * 0.05;
    if (this.cooldown > 0) {
      this.cooldown -= frameMs;
      return false;
    }
    let next = this.scale;
    if (this.avg > 20) next = Math.max(DynamicResolution.MIN, this.scale - 0.1);
    else if (this.avg < 13) next = Math.min(1, this.scale + 0.05);
    if (Math.abs(next - this.scale) < 1e-3) return false;
    this.scale = next;
    this.cooldown = 1500;
    return true;
  }

  reset(): void {
    this.scale = 1;
    this.avg = 16.7;
    this.cooldown = 0;
  }
}

/**
 * Graphics presets. Pick one with `?gpu=high|medium|low`; otherwise weak or
 * mobile devices get "low" and everything else "high".
 */
export type GpuPreset = "high" | "medium" | "low";

let chosen: GpuPreset | undefined;

export function gpuPreset(): GpuPreset {
  if (chosen) return chosen;
  const asked = new URLSearchParams(location.search).get("gpu");
  if (asked === "high" || asked === "medium" || asked === "low") return (chosen = asked);
  const nav = navigator as Navigator & { deviceMemory?: number };
  const weak = (nav.deviceMemory ?? 8) <= 4 || navigator.hardwareConcurrency <= 4
    || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  return (chosen = weak ? "low" : "high");
}

/** Mesh-detail multiplier for procedural models (segments and optional extras). */
export const GPU_DETAIL: Record<GpuPreset, number> = { high: 1, medium: 0.7, low: 0.45 };

/** Triangle ceiling per parasite form. */
export const FLOOD_TRIANGLE_BUDGET: Record<GpuPreset, number> = { high: 3000, medium: 2000, low: 1100 };
