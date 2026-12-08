import { v } from "./math";
import type { Level, Pickup, Rect } from "./types";

function wall(x: number, y: number, w: number, h: number): Rect {
  return { x, y, w, h };
}

function pickup(kind: Pickup["kind"], x: number, y: number): Pickup {
  return {
    id: `p-${kind}-${x}-${y}`,
    kind,
    pos: v(x, y),
    taken: false,
  };
}

/** Build a linear campaign: start saferoom → streets → warehouse → finale → end saferoom. */
export function createCampaignLevel(): Level {
  const width = 3200;
  const height = 1400;
  const walls: Rect[] = [];

  // Outer bounds
  walls.push(
    wall(0, 0, width, 40),
    wall(0, height - 40, width, 40),
    wall(0, 0, 40, height),
    wall(width - 40, 0, 40, height),
  );

  // Start saferoom (left)
  walls.push(
    wall(40, 40, 360, 40),
    wall(40, 500, 360, 40),
    wall(40, 80, 40, 420),
  );

  // Corridor out of start
  walls.push(wall(360, 40, 40, 180), wall(360, 360, 40, 180));

  // Street block A
  walls.push(
    wall(520, 160, 220, 40),
    wall(520, 160, 40, 220),
    wall(700, 160, 40, 220),
    wall(520, 340, 220, 40),
  );
  walls.push(
    wall(860, 520, 280, 40),
    wall(860, 520, 40, 260),
    wall(1100, 520, 40, 260),
    wall(860, 740, 280, 40),
  );

  // Mid choke
  walls.push(wall(1200, 40, 40, 420), wall(1200, 620, 40, 400));

  // Warehouse interior
  walls.push(
    wall(1380, 200, 40, 360),
    wall(1380, 200, 520, 40),
    wall(1860, 200, 40, 360),
    wall(1380, 520, 200, 40),
    wall(1700, 520, 200, 40),
  );
  walls.push(
    wall(1480, 700, 40, 280),
    wall(1680, 700, 40, 280),
    wall(1480, 940, 240, 40),
  );

  // Open yard before finale
  walls.push(
    wall(2100, 120, 280, 40),
    wall(2100, 120, 40, 180),
    wall(2340, 120, 40, 180),
    wall(2100, 900, 320, 40),
    wall(2100, 720, 40, 220),
    wall(2380, 720, 40, 220),
  );

  // End saferoom
  walls.push(
    wall(2680, 480, 40, 160),
    wall(2680, 480, 440, 40),
    wall(2680, 760, 440, 40),
    wall(3080, 520, 40, 240),
  );

  // Door blocks entry until survivors reach finale approach
  const door = wall(2680, 640, 40, 120);

  const startSaferoom = { x: 60, y: 80, w: 300, h: 400 };
  const endSaferoom = { x: 2740, y: 540, w: 320, h: 200 };

  const spawnPoints = [
    v(180, 220),
    v(220, 300),
    v(140, 340),
    v(260, 180),
  ];

  const infectedSpawns = [
    v(480, 700),
    v(640, 900),
    v(980, 280),
    v(1050, 1000),
    v(1320, 780),
    v(1560, 360),
    v(1760, 820),
    v(2000, 400),
    v(2200, 600),
    v(2460, 500),
    v(2500, 1000),
    v(1900, 1100),
    v(800, 1100),
    v(600, 500),
  ];

  const pickups: Pickup[] = [
    pickup("ammo", 300, 420),
    pickup("medkit", 200, 420),
    pickup("pills", 250, 140),
    pickup("ammo", 980, 450),
    pickup("medkit", 920, 680),
    pickup("pipe", 1020, 680),
    pickup("ammo", 1600, 420),
    pickup("molotov", 1540, 820),
    pickup("medkit", 1740, 820),
    pickup("pills", 2200, 560),
    pickup("ammo", 2300, 560),
    pickup("medkit", 2440, 840),
    pickup("ammo", 2860, 600),
    pickup("medkit", 2940, 700),
  ];

  return {
    width,
    height,
    walls,
    spawnPoints,
    infectedSpawns,
    startSaferoom,
    endSaferoom,
    door,
    doorOpen: false,
    pickups,
  };
}

export function allWalls(level: Level): Rect[] {
  if (level.doorOpen) return level.walls;
  return [...level.walls, level.door];
}

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

export function circleHitsRect(
  cx: number,
  cy: number,
  radius: number,
  r: Rect,
): boolean {
  const nearestX = Math.max(r.x, Math.min(cx, r.x + r.w));
  const nearestY = Math.max(r.y, Math.min(cy, r.y + r.h));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

/** Resolve circle against AABB walls; returns corrected position. */
export function resolveCircleWalls(
  x: number,
  y: number,
  radius: number,
  walls: Rect[],
): { x: number; y: number } {
  let px = x;
  let py = y;
  for (let pass = 0; pass < 3; pass++) {
    for (const r of walls) {
      const nearestX = Math.max(r.x, Math.min(px, r.x + r.w));
      const nearestY = Math.max(r.y, Math.min(py, r.y + r.h));
      let dx = px - nearestX;
      let dy = py - nearestY;
      const d2 = dx * dx + dy * dy;
      if (d2 >= radius * radius || d2 === 0) {
        // Inside rect: push out along smallest axis
        if (
          px > r.x &&
          px < r.x + r.w &&
          py > r.y &&
          py < r.y + r.h
        ) {
          const left = px - r.x;
          const right = r.x + r.w - px;
          const top = py - r.y;
          const bottom = r.y + r.h - py;
          const m = Math.min(left, right, top, bottom);
          if (m === left) px = r.x - radius;
          else if (m === right) px = r.x + r.w + radius;
          else if (m === top) py = r.y - radius;
          else py = r.y + r.h + radius;
        }
        continue;
      }
      const d = Math.sqrt(d2);
      const push = (radius - d) / d;
      px += dx * push;
      py += dy * push;
    }
  }
  return { x: px, y: py };
}

export function segmentHitsWall(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  walls: Rect[],
): { hit: boolean; x: number; y: number; t: number } {
  let bestT = 1;
  let hx = x2;
  let hy = y2;
  let hit = false;

  for (const r of walls) {
    const edges: [number, number, number, number][] = [
      [r.x, r.y, r.x + r.w, r.y],
      [r.x, r.y + r.h, r.x + r.w, r.y + r.h],
      [r.x, r.y, r.x, r.y + r.h],
      [r.x + r.w, r.y, r.x + r.w, r.y + r.h],
    ];
    for (const [ax, ay, bx, by] of edges) {
      const t = segmentIntersectT(x1, y1, x2, y2, ax, ay, bx, by);
      if (t !== null && t < bestT) {
        bestT = t;
        hx = x1 + (x2 - x1) * t;
        hy = y1 + (y2 - y1) * t;
        hit = true;
      }
    }
  }
  return { hit, x: hx, y: hy, t: bestT };
}

function segmentIntersectT(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
): number | null {
  const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(d) < 1e-8) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
  const u = ((x1 - x3) * (y1 - y2) - (y1 - y3) * (x1 - x2)) / d;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return t;
  return null;
}

export function losClear(
  a: { x: number; y: number },
  b: { x: number; y: number },
  walls: Rect[],
): boolean {
  return !segmentHitsWall(a.x, a.y, b.x, b.y, walls).hit;
}
