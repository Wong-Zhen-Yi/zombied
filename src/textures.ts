import * as THREE from "three";

/** Procedural canvas textures. All are cached and shared, so never disposed per object. */
export type SurfaceKind = "plaster" | "concrete" | "asphalt" | "sand" | "metal" | "flesh";

const SIZE = 256;
const cache = new Map<string, THREE.Texture>();

function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function cached(key: string, build: () => THREE.Texture): THREE.Texture {
  let tex = cache.get(key);
  if (!tex) {
    tex = build();
    tex.userData.shared = true;
    cache.set(key, tex);
  }
  return tex;
}

function canvas2d(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  return [c, c.getContext("2d")!];
}

/** Draw at all wrapped positions so the tile stays seamless. */
function wrapped(x: number, y: number, r: number, draw: (x: number, y: number) => void): void {
  for (const ox of [-SIZE, 0, SIZE]) {
    for (const oy of [-SIZE, 0, SIZE]) {
      const px = x + ox;
      const py = y + oy;
      if (px + r < 0 || px - r > SIZE || py + r < 0 || py - r > SIZE) continue;
      draw(px, py);
    }
  }
}

function blot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rgb: string,
  alpha: number,
): void {
  wrapped(x, y, r, (px, py) => {
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  });
}

const RECIPES: Record<SurfaceKind, { blots: number; dark: number; grain: number; cracks: number }> = {
  plaster: { blots: 60, dark: 0.12, grain: 14, cracks: 4 },
  concrete: { blots: 90, dark: 0.18, grain: 30, cracks: 9 },
  asphalt: { blots: 50, dark: 0.2, grain: 70, cracks: 7 },
  sand: { blots: 80, dark: 0.1, grain: 40, cracks: 0 },
  metal: { blots: 40, dark: 0.22, grain: 18, cracks: 0 },
  flesh: { blots: 150, dark: 0.45, grain: 34, cracks: 22 },
};

/** Near-white grime map; the material colour tints it. */
export function surfaceTexture(kind: SurfaceKind): THREE.Texture {
  return cached(kind, () => {
    const [c, ctx] = canvas2d();
    const r = RECIPES[kind];
    const rand = seeded(kind.length * 7919 + kind.charCodeAt(0));
    ctx.fillStyle = "#e8e8e8";
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < r.blots; i++) {
      const light = rand() > 0.6;
      blot(
        ctx,
        rand() * SIZE,
        rand() * SIZE,
        6 + rand() * 46,
        light ? "255,255,255" : "40,32,24",
        r.dark * (0.4 + rand()),
      );
    }
    const img = ctx.getImageData(0, 0, SIZE, SIZE);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (rand() - 0.5) * r.grain;
      img.data[i] = img.data[i]! + n;
      img.data[i + 1] = img.data[i + 1]! + n;
      img.data[i + 2] = img.data[i + 2]! + n;
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = "rgba(40,30,25,0.35)";
    ctx.lineWidth = 1;
    for (let i = 0; i < r.cracks; i++) {
      let x = rand() * SIZE;
      let y = rand() * SIZE;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 8; k++) {
        x += (rand() - 0.5) * 26;
        y += rand() * 14;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    return tex;
  });
}

/** Tileable wave normal map (whole-number frequencies keep it seamless). */
export function waterNormalTexture(): THREE.Texture {
  return cached("water", () => {
    const [c, ctx] = canvas2d();
    const img = ctx.createImageData(SIZE, SIZE);
    const waves: [number, number, number][] = [
      [3, 1, 0.5],
      [-2, 5, 0.3],
      [7, 4, 0.18],
      [-9, -6, 0.12],
    ];
    const tau = Math.PI * 2;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        let dx = 0;
        let dy = 0;
        for (const [fx, fy, amp] of waves) {
          const slope = Math.cos(((fx * x + fy * y) / SIZE) * tau) * amp;
          const len = Math.hypot(fx, fy);
          dx += (slope * fx) / len;
          dy += (slope * fy) / len;
        }
        const inv = 1 / Math.hypot(dx, dy, 1.6);
        const i = (y * SIZE + x) * 4;
        img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
        img.data[i + 1] = (-dy * inv * 0.5 + 0.5) * 255;
        img.data[i + 2] = (1.6 * inv * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  });
}

/** Ragged splat used for ground decals. */
export function splatTexture(): THREE.Texture {
  return cached("splat", () => {
    const [c, ctx] = canvas2d();
    const rand = seeded(4421);
    const mid = SIZE / 2;
    blot(ctx, mid, mid, mid * 0.75, "255,255,255", 0.85);
    for (let i = 0; i < 70; i++) {
      const a = rand() * Math.PI * 2;
      const d = (0.2 + rand() * 0.65) * mid;
      const r = 4 + rand() * 20 * (1 - d / mid);
      blot(ctx, mid + Math.cos(a) * d, mid + Math.sin(a) * d, r, "255,255,255", 0.9);
    }
    return new THREE.CanvasTexture(c);
  });
}

/** Soft round dot for glows and muzzle flashes. */
export function glowTexture(): THREE.Texture {
  return cached("glow", () => {
    const [c, ctx] = canvas2d();
    const mid = SIZE / 2;
    const g = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.65)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SIZE, SIZE);
    return new THREE.CanvasTexture(c);
  });
}

// ---------- Parasite family ----------

/** Seamless value noise on a `period`×`period` lattice (period cells across the tile). */
function periodicNoise(seed: number): (u: number, v: number, period: number) => number {
  const rand = seeded(seed);
  const lattice = new Float32Array(64 * 64).map(() => rand());
  return (u, v, period) => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => lattice[(((j % period) + period) % period) * 64 + (((i % period) + period) % period)]!;
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
    return a + (b - a) * sy;
  };
}

function fbm(noise: (u: number, v: number, p: number) => number, u: number, v: number, base: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(u, v, base << o) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function dataTexture(pixels: Uint8ClampedArray, srgb: boolean): THREE.Texture {
  const [c, ctx] = canvas2d();
  const img = ctx.createImageData(SIZE, SIZE);
  img.data.set(pixels);
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Tangent-space normal map from a height field (wrapping Sobel). */
function normalsFrom(height: Float32Array, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  const h = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]!;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1)) - (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1));
      const dy = (h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1)) - (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1));
      const inv = 1 / Math.hypot(dx * strength, dy * strength, 1);
      const i = (y * SIZE + x) * 4;
      out[i] = (-dx * strength * inv * 0.5 + 0.5) * 255;
      out[i + 1] = (dy * strength * inv * 0.5 + 0.5) * 255;
      out[i + 2] = (inv * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

export interface FleshMaps {
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  normalMap: THREE.Texture;
}

/**
 * Wet parasite flesh: olive/ochre marbling, bruise-purple patches, dark veins,
 * pustules and fine wrinkles. Albedo, roughness (green channel) and normal maps share one height field.
 */
export function parasiteFleshMaps(): FleshMaps {
  const map = cached("parasite-albedo", () => {
    buildParasite();
    return parasiteCache.map!;
  });
  return { map, roughnessMap: parasiteCache.rough!, normalMap: parasiteCache.normal! };
}

const parasiteCache: { map?: THREE.Texture; rough?: THREE.Texture; normal?: THREE.Texture } = {};

function buildParasite(): void {
  const marble = periodicNoise(71);
  const patches = periodicNoise(503);
  const creases = periodicNoise(919);
  const rand = seeded(1337);
  const height = new Float32Array(SIZE * SIZE);
  const albedo = new Uint8ClampedArray(SIZE * SIZE * 4);
  const rough = new Uint8ClampedArray(SIZE * SIZE * 4);
  // Pustules: wrapped domes of a few sizes
  const pustule = new Float32Array(SIZE * SIZE);
  for (let p = 0; p < 30; p++) {
    const cx = rand() * SIZE;
    const cy = rand() * SIZE;
    const r = 3 + rand() ** 2 * 11;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const d = Math.hypot(x - cx, y - cy) / r;
        if (d >= 1) continue;
        const i = ((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE);
        pustule[i] = Math.max(pustule[i]!, Math.sqrt(1 - d * d));
      }
    }
  }
  const olive = [148, 146, 80];
  const ochre = [200, 160, 88];
  const bruise = [138, 84, 108];
  const vein = [84, 36, 56];
  const pus = [230, 210, 140];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const m = fbm(marble, u, v, 4, 4);
      const m2 = fbm(patches, u, v, 3, 3);
      const ridged = 1 - Math.abs(2 * fbm(creases, u, v, 8, 3) - 1);
      const swirl = Math.sin((u * 3 + v * 2 + m * 2.6) * Math.PI * 2);
      const veins = 1 - smoothstep(0, 0.09, Math.abs(swirl));
      const fine = 1 - smoothstep(0, 0.12, Math.abs(Math.sin((v * 7 - u * 4 + m2 * 3.4) * Math.PI * 2)));
      const i = y * SIZE + x;
      const p = pustule[i]!;
      height[i] = m * 0.6 - ridged ** 5 * 0.55 + p * 0.9 - veins * 0.12;
      const t1 = smoothstep(0.35, 0.72, m);
      const t2 = smoothstep(0.52, 0.8, m2) * 0.85;
      const t3 = Math.max(veins * 0.75, fine * 0.35);
      const t4 = p * 0.7;
      for (let c = 0; c < 3; c++) {
        let col = olive[c]! + (ochre[c]! - olive[c]!) * t1;
        col += (bruise[c]! - col) * t2;
        col += (vein[c]! - col) * t3;
        col += (pus[c]! - col) * t4;
        col *= 0.82 + ridged * 0.1 + (rand() - 0.5) * 0.06;
        albedo[i * 4 + c] = col;
      }
      albedo[i * 4 + 3] = 255;
      // Roughness lives in the green channel for three.js
      const r = 0.62 - p * 0.28 - veins * 0.1 + ridged ** 4 * 0.2;
      rough[i * 4] = rough[i * 4 + 1] = rough[i * 4 + 2] = Math.min(1, Math.max(0, r)) * 255;
      rough[i * 4 + 3] = 255;
    }
  }
  parasiteCache.map = dataTexture(albedo, true);
  parasiteCache.rough = dataTexture(rough, false);
  parasiteCache.normal = dataTexture(normalsFrom(height, 1.5), false);
  for (const t of [parasiteCache.rough, parasiteCache.normal]) t.userData.shared = true;
}

/** Bright branching veins on black, for membrane emissive maps. */
export function membraneVeinTexture(): THREE.Texture {
  return cached("parasite-membrane", () => {
    const [c, ctx] = canvas2d();
    const rand = seeded(2024);
    ctx.fillStyle = "#151a0c";
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 26; i++) blot(ctx, rand() * SIZE, rand() * SIZE, 14 + rand() * 40, "120,170,40", 0.25);
    ctx.lineCap = "round";
    const branch = (x: number, y: number, angle: number, width: number, depth: number) => {
      for (let step = 0; step < 14 && width > 0.4; step++) {
        const nx = x + Math.cos(angle) * 7;
        const ny = y + Math.sin(angle) * 7;
        for (const ox of [-SIZE, 0, SIZE]) {
          for (const oy of [-SIZE, 0, SIZE]) {
            ctx.strokeStyle = `rgba(214,255,120,${0.5 + width * 0.12})`;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(x + ox, y + oy);
            ctx.lineTo(nx + ox, ny + oy);
            ctx.stroke();
          }
        }
        x = nx;
        y = ny;
        angle += (rand() - 0.5) * 0.7;
        width *= 0.93;
        if (depth > 0 && rand() < 0.22) branch(x, y, angle + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.6), width * 0.7, depth - 1);
      }
    };
    for (let i = 0; i < 9; i++) branch(rand() * SIZE, rand() * SIZE, rand() * Math.PI * 2, 2.6 + rand() * 2, 3);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  });
}

/** Stained, worn work-suit fabric (generic and unbranded). */
export function suitClothTexture(): THREE.Texture {
  return cached("parasite-cloth", () => {
    const [c, ctx] = canvas2d();
    const rand = seeded(77);
    ctx.fillStyle = "#c9c6b6";
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 60; i++) blot(ctx, rand() * SIZE, rand() * SIZE, 8 + rand() * 40, rand() < 0.7 ? "62,52,34" : "88,96,52", 0.18 + rand() * 0.3);
    const img = ctx.getImageData(0, 0, SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const weave = (x % 4 < 2 ? 1 : -1) * (y % 4 < 2 ? 1 : -1) * 7 + (rand() - 0.5) * 16;
        const i = (y * SIZE + x) * 4;
        for (let k = 0; k < 3; k++) img.data[i + k] = img.data[i + k]! + weave;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    return tex;
  });
}
