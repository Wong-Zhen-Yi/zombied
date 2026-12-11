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
