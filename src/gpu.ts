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
