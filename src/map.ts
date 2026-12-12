import { v } from "./math";
import type { Level, LevelWall, Pickup, Rect, WallStyle, WeaponId } from "./types";
import { WEAPONS } from "./weapons";

function wall(
  x: number,
  y: number,
  w: number,
  h: number,
  style: WallStyle = "building",
): LevelWall {
  return { x, y, w, h, style };
}

function pickup(kind: Pickup["kind"], x: number, y: number): Pickup {
  return {
    id: `p-${kind}-${x}-${y}`,
    kind,
    pos: v(x, y),
    taken: false,
  };
}

/** A gun lying on the map, loaded with a full mag and half its reserve. */
function gun(id: WeaponId, x: number, y: number): Pickup {
  const def = WEAPONS[id];
  return {
    id: `p-gun-${id}-${x}-${y}`,
    kind: "weapon",
    pos: v(x, y),
    taken: false,
    gun: id,
    ammo: { mag: def.magSize, reserve: Math.floor(def.reserveMax * 0.5) },
  };
}

/**
 * Full Halo 2 Outskirts–inspired campaign path through Old Mombasa:
 * courtyard LZ → street courtyards / sniper alleys → Hotel Zanzibar
 * → beach run with towers → NM105 highway tunnel → extraction.
 */
export function createOutskirtsLevel(): Level {
  const width = 6200;
  const height = 3000;
  const beachY = 1750;
  const oceanY = 2450;
  const walls: LevelWall[] = [];

  // Bounds
  walls.push(
    wall(0, 0, width, 48, "building"),
    wall(0, height - 48, width, 48, "building"),
    wall(0, 0, 48, height, "building"),
    wall(width - 48, 0, 48, height, "building"),
  );

  // =====================================================================
  // ZONE 1 — Crash courtyard LZ (“Secure this area! Dig in!”)
  // Open plaza ~280–1300 x, 520–1400 y
  // =====================================================================
  // Hotel Zanzibar west wing visible from LZ (lobby later is ZONE 3)
  walls.push(
    wall(48, 480, 280, 48, "hotel"),
    wall(48, 1320, 280, 48, "hotel"),
    wall(48, 528, 48, 792, "hotel"),
    wall(280, 528, 48, 200, "hotel"),
    wall(280, 1100, 48, 220, "hotel"),
  );

  // Plaza rim buildings
  walls.push(
    wall(360, 220, 260, 140, "building"),
    wall(700, 180, 320, 160, "building"),
    wall(1100, 200, 200, 170, "building"),
    wall(360, 1480, 280, 140, "building"),
    wall(720, 1520, 340, 130, "building"),
    wall(1140, 1460, 180, 160, "building"),
  );
  // East gate towers (wide gap)
  walls.push(
    wall(1320, 380, 160, 220, "building"),
    wall(1320, 1180, 160, 240, "building"),
  );

  walls.push(
    wall(580, 700, 75, 48, "rubble"),
    wall(900, 1220, 85, 55, "rubble"),
    wall(1040, 680, 65, 42, "rubble"),
    wall(820, 940, 260, 85, "wreck"), // crashed Pelican
  );
  walls.push(
    wall(1450, 680, 40, 110, "gate"),
    wall(1450, 1060, 40, 110, "gate"),
  );

  // =====================================================================
  // ZONE 2 — Street courtyards + sniper alleys under overpass
  // =====================================================================
  // Courtyard 2
  walls.push(
    wall(1580, 320, 180, 180, "building"),
    wall(1580, 1280, 180, 200, "building"),
    wall(1920, 280, 220, 200, "building"),
    wall(1920, 1300, 220, 200, "building"),
  );
  walls.push(
    wall(1720, 900, 70, 45, "rubble"),
    wall(1850, 1040, 60, 40, "rubble"),
  );

  // Sniper alley / Liberty Street under elevated highway
  walls.push(
    wall(2240, 240, 360, 260, "building"),
    wall(2240, 1280, 360, 300, "building"),
    wall(2720, 200, 340, 280, "building"),
    wall(2720, 1320, 300, 280, "building"),
  );
  walls.push(
    wall(2180, 780, 1000, 150, "bridge"),
    wall(2360, 760, 52, 190, "pillar"),
    wall(2680, 760, 52, 190, "pillar"),
    wall(3000, 760, 52, 190, "pillar"),
  );
  walls.push(
    wall(2500, 920, 55, 40, "rubble"),
    wall(2850, 900, 60, 45, "rubble"),
  );

  // Courtyard 3 — meetup yard before Hotel Zanzibar (leave approach gap)
  walls.push(
    wall(3180, 260, 200, 200, "building"),
    wall(3180, 1300, 200, 220, "building"),
    wall(3480, 240, 160, 220, "building"),
    wall(3480, 1280, 160, 220, "building"),
  );
  walls.push(
    wall(3350, 880, 80, 50, "rubble"),
    wall(3480, 1000, 55, 40, "rubble"),
  );

  // =====================================================================
  // ZONE 3 — Hotel Zanzibar (playable interior)
  // Enter from west street door, traverse south halls to beach exit
  // =====================================================================
  walls.push(
    wall(3720, 520, 420, 48, "hotel"), // north solid
    wall(3720, 1680, 140, 48, "hotel"), // south west
    wall(4000, 1680, 140, 48, "hotel"), // south east (exit ~3860–4000)
    wall(3720, 568, 48, 280, "hotel"), // west upper
    wall(3720, 1000, 48, 680, "hotel"), // west lower — door gap y 848–1000
    wall(4092, 568, 48, 1112, "hotel"), // east solid
  );
  walls.push(
    wall(3780, 720, 120, 36, "interior"),
    wall(4000, 720, 100, 36, "interior"),
    wall(3780, 900, 100, 200, "interior"),
    wall(4020, 900, 80, 200, "interior"),
    wall(3780, 1200, 100, 180, "interior"),
    wall(4020, 1200, 80, 220, "interior"),
    wall(3780, 1480, 120, 36, "interior"),
    wall(4000, 1480, 100, 36, "interior"),
  );
  walls.push(
    wall(3880, 780, 90, 36, "rubble"),
    wall(3920, 1100, 50, 40, "rubble"),
  );

  // =====================================================================
  // ZONE 4 — Beach (A Day at the Beach)
  // Wide sand south of hotel, run east toward tunnel
  // =====================================================================
  // Seawall / city edge north of sand (leave hotel exit open ~3880–4040)
  walls.push(
    wall(3200, 1680, 520, 60, "building"),
    wall(4140, 1680, 400, 60, "building"),
    wall(4600, 1600, 280, 140, "building"),
    wall(5000, 1560, 260, 160, "building"),
  );

  // Covenant watchtowers
  walls.push(
    wall(3400, 1980, 65, 65, "tower"),
    wall(3900, 2100, 65, 65, "tower"),
    wall(4400, 2000, 65, 65, "tower"),
    wall(4900, 2080, 65, 65, "tower"),
    wall(3700, 2300, 60, 60, "tower"),
  );

  // AA gun pads
  walls.push(
    wall(3550, 1880, 90, 90, "aa"),
    wall(4200, 1920, 90, 90, "aa"),
    wall(4750, 1880, 90, 90, "aa"),
  );

  // Seawall rubble / cover
  walls.push(
    wall(3300, 1850, 160, 40, "rubble"),
    wall(3800, 1860, 140, 40, "rubble"),
    wall(4300, 1840, 150, 40, "rubble"),
    wall(4800, 1860, 130, 40, "rubble"),
    wall(3600, 2200, 110, 42, "rubble"),
    wall(4500, 2240, 120, 42, "rubble"),
  );

  // Beached Pelican
  walls.push(
    wall(4100, 2320, 280, 80, "wreck"),
  );

  // =====================================================================
  // ZONE 5 — NM105 highway tunnel → extraction (Metropolis link)
  // =====================================================================
  // Elevated approach deck
  walls.push(
    wall(5200, 780, 700, 200, "bridge"),
    wall(5320, 760, 55, 240, "pillar"),
    wall(5560, 760, 55, 240, "pillar"),
    wall(5800, 760, 55, 240, "pillar"),
  );

  // Ramp / cut from beach up toward tunnel (side walls)
  walls.push(
    wall(5100, 1680, 80, 400, "building"),
    wall(5100, 980, 80, 400, "building"),
    wall(5100, 1380, 200, 60, "rubble"),
  );

  // Tunnel tube
  walls.push(
    wall(5300, 560, 700, 120, "building"),
    wall(5300, 1100, 520, 140, "building"),
    wall(5820, 1100, 180, 360, "building"),
  );

  // Extraction bunker past tunnel
  walls.push(
    wall(5920, 760, 40, 140, "building"),
    wall(5920, 1040, 40, 160, "building"),
    wall(5920, 720, 220, 40, "building"),
    wall(5920, 1200, 220, 40, "building"),
    wall(6100, 760, 40, 440, "building"),
  );

  const door = wall(5920, 900, 40, 140, "gate");

  const startSaferoom = { x: 70, y: 580, w: 210, h: 480 };
  const endSaferoom = { x: 5970, y: 780, w: 120, h: 400 };

  // Dig-in spawn — look east across plaza
  const spawnPoints = [
    v(420, 960),
    v(300, 900),
    v(280, 1020),
    v(320, 960),
  ];

  const infectedSpawns = [
    // Courtyard 2 / gate
    v(1600, 900),
    v(1750, 800),
    v(1800, 1080),
    // Sniper alley
    v(2400, 880),
    v(2600, 920),
    v(2900, 860),
    v(3100, 900),
    // Pre-hotel yard
    v(3350, 860),
    v(3500, 1000),
    // Hotel interior
    v(3900, 800),
    v(3950, 1100),
    v(3920, 1400),
    // Beach
    v(3500, 2000),
    v(4000, 2100),
    v(4500, 2050),
    v(4800, 2150),
    v(4200, 2300),
    // Tunnel
    v(5400, 900),
    v(5600, 940),
    v(5800, 880),
    v(2500, 700),
    v(3700, 700),
  ];

  const pickups: Pickup[] = [
    // LZ
    pickup("ammo", 200, 1100),
    pickup("medkit", 160, 1100),
    pickup("pills", 200, 700),
    pickup("ammo", 900, 900),
    pickup("pipe", 1100, 1000),
    // Alleys
    pickup("medkit", 1800, 920),
    pickup("ammo", 2550, 900),
    pickup("molotov", 2900, 880),
    pickup("ammo", 3400, 900),
    // Hotel
    pickup("medkit", 3920, 680),
    pickup("ammo", 3960, 1250),
    pickup("pills", 3900, 1550),
    // Beach
    pickup("ammo", 3600, 1950),
    pickup("medkit", 4300, 2050),
    pickup("pipe", 4700, 1980),
    pickup("ammo", 4150, 2250),
    // Tunnel / end
    pickup("ammo", 5450, 920),
    pickup("medkit", 6000, 920),
    pickup("ammo", 6040, 1120),

    // --- Weapons and grenades (Halo 2 sandbox) ---
    // LZ armoury: pick a primary before the push, like an L4D saferoom
    gun("shotgun", 140, 760),
    gun("rifle", 140, 860),
    gun("pistol", 200, 960),
    pickup("frag", 230, 640),
    // Plaza: magnum by the rubble, BR behind the crashed Pelican
    gun("magnum", 620, 800),
    gun("br", 1000, 1100),
    pickup("plasma", 1180, 1060),
    // Courtyard 2: an SMG pair to dual-wield
    gun("smg", 1760, 990),
    gun("smg", 1800, 1010),
    // Sniper alley under the highway: the sniper rifle, of course
    gun("sniper", 2600, 1050),
    pickup("frag", 2960, 980),
    // Pre-hotel yard
    pickup("plasma", 3300, 1050),
    gun("magnum", 3260, 1080),
    // Hotel Zanzibar: the energy sword in the lower hall
    gun("sword", 3950, 1330),
    pickup("frag", 3950, 640),
    // Beach: close-quarters and mid-range options for the long run
    gun("shotgun", 3680, 2060),
    gun("br", 4600, 2080),
    pickup("plasma", 4050, 2000),
    pickup("frag", 4320, 2120),
    // Tunnel: a rifle and a magnum for the last stand
    gun("rifle", 5460, 1000),
    gun("magnum", 5700, 1000),
    pickup("frag", 5480, 940),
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
    oceanY,
    beachY,
  };
}

/** @deprecated Prefer createOutskirtsLevel. */
export function createCityLevel(): Level {
  return createOutskirtsLevel();
}

/** @deprecated Prefer createOutskirtsLevel. */
export function createCampaignLevel(): Level {
  return createOutskirtsLevel();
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

/**
 * Push overlapping survivor circles apart (half each), then re-resolve walls.
 * Keeps AI teammates (and the player) from stacking in the same spot.
 */
export function separateSurvivors(
  survivors: readonly { pos: { x: number; y: number }; radius: number; state: string }[],
  walls: Rect[],
  padding = 4,
): void {
  const list = survivors.filter((s) => s.state !== "dead");
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const dx = a.pos.x - b.pos.x;
        const dy = a.pos.y - b.pos.y;
        const minD = a.radius + b.radius + padding;
        const d = Math.hypot(dx, dy);
        if (d >= minD) continue;
        if (d < 1e-6) {
          a.pos.x += minD * 0.5;
          b.pos.x -= minD * 0.5;
          continue;
        }
        const push = (minD - d) / (2 * d);
        a.pos.x += dx * push;
        a.pos.y += dy * push;
        b.pos.x -= dx * push;
        b.pos.y -= dy * push;
      }
    }
  }
  for (const s of list) {
    const w = resolveCircleWalls(s.pos.x, s.pos.y, s.radius, walls);
    s.pos.x = w.x;
    s.pos.y = w.y;
  }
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
      // Elevated bridge decks are visual-only for top-down collision —
      // players walk under them. Pillars still collide.
      const style = (r as LevelWall).style;
      if (style === "bridge") continue;

      const nearestX = Math.max(r.x, Math.min(px, r.x + r.w));
      const nearestY = Math.max(r.y, Math.min(py, r.y + r.h));
      const dx = px - nearestX;
      const dy = py - nearestY;
      const d2 = dx * dx + dy * dy;
      if (d2 >= radius * radius || d2 === 0) {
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
    if ((r as LevelWall).style === "bridge") continue;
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
