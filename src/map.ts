import { v } from "./math";
import type {
  Level,
  LevelWall,
  NavPoint,
  Pickup,
  Ramp,
  Rect,
  Survivor,
  WallStyle,
  WeaponId,
} from "./types";
import { WEAPONS } from "./weapons";
import { SURVIVOR_HEIGHT, World } from "./world";

/** Storey height the facades are measured in. */
export const WALL_HEIGHT = 130;
/** Elevated highway: underside and walkable top. */
export const BRIDGE_DECK_Y = 110;
export const BRIDGE_THICK = 32;
export const DECK_TOP = BRIDGE_DECK_Y + BRIDGE_THICK;
/** Hotel Zanzibar upper floor (mezzanine and street balcony). */
export const HOTEL_FLOOR = 120;
/** Raised LZ terrace and the courtyard-3 cargo dock. */
const TERRACE = 40;
const DOCK = 34;
const RAIL_H = 20;

function wall(
  x: number,
  y: number,
  w: number,
  h: number,
  style: WallStyle = "building",
  top?: number,
  base?: number,
): LevelWall {
  return { x, y, w, h, style, top: top ?? 0, base: base ?? (style === "bridge" ? BRIDGE_DECK_Y : 0) };
}

/** A floor slab `thick` deep whose walkable top is at `top`. */
function slab(x: number, y: number, w: number, h: number, top: number, thick = 10): LevelWall {
  return { x, y, w, h, style: "slab", top, base: Math.max(0, top - thick) };
}

/** A railing standing on a floor at `floor`. */
function rail(x: number, y: number, w: number, h: number, floor: number): LevelWall {
  return { x, y, w, h, style: "rail", base: floor, top: floor + RAIL_H };
}

function ramp(
  x: number,
  y: number,
  w: number,
  h: number,
  rise: Ramp["rise"],
  high: number,
  style: Ramp["style"] = "concrete",
  stairs = false,
): Ramp {
  return { x, y, w, h, rise, low: 0, high, style, stairs };
}

function pickup(kind: Pickup["kind"], x: number, y: number, elev = 0): Pickup {
  return {
    id: `p-${kind}-${x}-${y}`,
    kind,
    pos: v(x, y),
    elev,
    taken: false,
  };
}

/** A gun lying on the map, loaded with a full mag and half its reserve. */
function gun(id: WeaponId, x: number, y: number, elev = 0): Pickup {
  const def = WEAPONS[id];
  return {
    id: `p-gun-${id}-${x}-${y}`,
    kind: "weapon",
    pos: v(x, y),
    elev,
    taken: false,
    gun: id,
    ammo: { mag: def.magSize, reserve: Math.floor(def.reserveMax * 0.5) },
  };
}

/** Collision top for walls that don't set one (matches how View3D draws them). */
function defaultTop(w: LevelWall, index: number): number {
  switch (w.style ?? "building") {
    case "hotel":
      return WALL_HEIGHT * 2.35;
    case "interior":
      return WALL_HEIGHT * 0.95;
    case "pillar":
      return BRIDGE_DECK_Y;
    case "bridge":
      return DECK_TOP;
    case "tower":
      return 230;
    case "aa":
      return 46;
    case "rubble":
      return 26 + (index % 3) * 6;
    case "gate":
      return WALL_HEIGHT * 0.9;
    case "wreck":
      return 56;
    default: {
      const area = w.w * w.h;
      // Vary height hard so the skyline isn't a flat roof line
      const stories = area > 70000 ? 5 : area > 45000 ? 4 : area > 25000 ? 3 : 2;
      const jitter = ((index * 17) % 5) * 0.12;
      return WALL_HEIGHT * (0.7 + stories * 0.38 + jitter);
    }
  }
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
  const ramps: Ramp[] = [];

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
    wall(820, 940, 260, 85, "wreck"), // crashed Pelican
  );
  // Raised terrace on the plaza's north-east corner, steps on its west side.
  // Its other edges are a jump up (40): too tall to step, low enough to vault.
  walls.push(
    slab(1000, 560, 320, 200, TERRACE, TERRACE),
    wall(1060, 650, 65, 42, "rubble", TERRACE + 30, TERRACE),
  );
  ramps.push(ramp(940, 600, 60, 120, "e", TERRACE, "concrete", true));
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
  // Walkable highway deck: ramps up from courtyard 2 and down into
  // courtyard 3, rails along both edges, and a collapsed span you can drop
  // through into the underpass (or jump across).
  walls.push(
    wall(2180, 780, 360, 150, "bridge", DECK_TOP, BRIDGE_DECK_Y),
    wall(2620, 780, 560, 150, "bridge", DECK_TOP, BRIDGE_DECK_Y),
    rail(2180, 780, 360, 8, DECK_TOP),
    rail(2180, 922, 360, 8, DECK_TOP),
    rail(2620, 780, 560, 8, DECK_TOP),
    rail(2620, 922, 560, 8, DECK_TOP),
    wall(2360, 760, 52, 190, "pillar"),
    wall(2680, 760, 52, 190, "pillar"),
    wall(3000, 760, 52, 190, "pillar"),
  );
  ramps.push(
    ramp(1880, 780, 300, 150, "e", DECK_TOP, "bridge"),
    ramp(3180, 780, 260, 150, "w", DECK_TOP, "bridge"),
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
    wall(3330, 1000, 80, 50, "rubble"),
    wall(3260, 1120, 55, 40, "rubble"),
  );
  // Cargo dock (raised courtyard) with steps on its north side
  walls.push(slab(3460, 1060, 180, 160, DOCK, DOCK));
  ramps.push(ramp(3500, 1000, 100, 60, "s", DOCK, "concrete", true));
  // Outside stairs up to the hotel's street balcony
  walls.push(
    slab(3640, 580, 80, 180, HOTEL_FLOOR),
    rail(3640, 580, 80, 8, HOTEL_FLOOR),
    rail(3640, 752, 80, 8, HOTEL_FLOOR),
  );
  ramps.push(ramp(3460, 600, 180, 80, "e", HOTEL_FLOOR, "hotel", true));

  // =====================================================================
  // ZONE 3 — Hotel Zanzibar (playable interior)
  // Enter from west street door, traverse south halls to beach exit
  // =====================================================================
  walls.push(
    wall(3720, 520, 420, 48, "hotel"), // north solid
    wall(3720, 1680, 140, 48, "hotel"), // south west
    wall(4000, 1680, 140, 48, "hotel"), // south east (exit ~3860–4000)
    // West upper wall, with a doorway from the balcony into the mezzanine
    wall(3720, 568, 48, 52, "hotel"),
    wall(3720, 620, 48, 140, "hotel", HOTEL_FLOOR),
    wall(3720, 620, 48, 140, "hotel", WALL_HEIGHT * 2.35, HOTEL_FLOOR + 90),
    wall(3720, 760, 48, 88, "hotel"),
    wall(3720, 1000, 48, 680, "hotel"), // west lower — door gap y 848–1000
    wall(4092, 568, 48, 1112, "hotel"), // east solid
  );
  // Upper floor: a mezzanine over the north end on two columns, railed
  // along its open edge, with stairs down the east wall into the lobby.
  walls.push(
    slab(3768, 568, 324, 252, HOTEL_FLOOR),
    rail(3768, 812, 252, 8, HOTEL_FLOOR),
    wall(3860, 800, 20, 20, "pillar", HOTEL_FLOOR - 10),
    wall(3990, 800, 20, 20, "pillar", HOTEL_FLOOR - 10),
  );
  ramps.push(ramp(4020, 820, 72, 260, "n", HOTEL_FLOOR, "hotel", true));
  walls.push(
    wall(3780, 900, 100, 200, "interior"),
    wall(3780, 1200, 100, 180, "interior"),
    wall(4020, 1200, 80, 220, "interior"),
    wall(3780, 1480, 120, 36, "interior"),
    wall(4000, 1480, 100, 36, "interior"),
  );
  walls.push(
    wall(3800, 640, 90, 36, "rubble"),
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

  const at = (x: number, y: number, elev = 0): NavPoint => ({ x, y, elev });
  const highSpawns: NavPoint[] = [
    at(1090, 730, TERRACE),
    at(1210, 710, TERRACE),
    at(2510, 850, DECK_TOP),
    at(2660, 855, DECK_TOP),
    at(2900, 855, DECK_TOP),
    at(3690, 680, HOTEL_FLOOR),
    at(3950, 760, HOTEL_FLOOR),
    at(5490, 900, DECK_TOP),
  ];
  const infectedSpawns: NavPoint[] = [
    // Courtyard 2 / gate
    at(1600, 900),
    at(1750, 800),
    at(1800, 1080),
    // Sniper alley
    at(2425, 880),
    at(2600, 920),
    at(2900, 860),
    at(3100, 900),
    // Pre-hotel yard
    at(3300, 960),
    at(3420, 1080),
    // Hotel interior
    at(3900, 800),
    at(3950, 1100),
    at(3920, 1400),
    // Beach
    at(3500, 2000),
    at(4000, 2100),
    at(4500, 2050),
    at(4800, 2150),
    at(4200, 2300),
    // Tunnel
    at(5400, 900),
    at(5600, 940),
    at(5800, 880),
    at(2500, 700),
    // Plaza and adjoining street
    at(770, 835),
    at(880, 1110),
    at(1140, 850),
    at(1210, 1090),
    at(1480, 880),
    at(3700, 950),
    at(5260, 1820),
    at(5250, 2050),
    at(6000, 965),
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
    pickup("ammo", 3460, 960),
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
    pickup("frag", 1200, 640, TERRACE),
    // Courtyard 2: an SMG pair to dual-wield
    gun("smg", 1760, 990),
    gun("smg", 1800, 1010),
    // Sniper rifle on the east span of the highway
    gun("sniper", 2900, 855, DECK_TOP),
    pickup("frag", 2960, 980),
    // Pre-hotel yard
    pickup("plasma", 3300, 1080),
    gun("magnum", 3550, 1140, DOCK),
    // Hotel Zanzibar: the energy sword in the lower hall
    gun("sword", 3950, 1330),
    pickup("frag", 3950, 640, HOTEL_FLOOR),
    gun("br", 3850, 700, HOTEL_FLOOR),
    pickup("ammo", 3690, 640, HOTEL_FLOOR),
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

  walls.forEach((w, i) => {
    if (!w.top) w.top = defaultTop(w, i);
  });
  door.top = WALL_HEIGHT * 0.9;
  door.base = 0;

  const navPoints = outskirtsNav();
  return {
    width,
    height,
    walls,
    ramps,
    world: new World(width, height, walls, ramps, door, navPoints),
    spawnPoints,
    infectedSpawns,
    highSpawns,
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

/**
 * Waypoints around everything above street level. Links between them are
 * found by walking (World.walkTest), so only the points need placing: the
 * foot and head of each ramp or stair, spots on each raised floor, a few
 * street points around them, and the ledges Flood leapers and bots can
 * jump onto.
 */
function outskirtsNav(): NavPoint[] {
  const p = (x: number, y: number, elev = 0): NavPoint => ({ x, y, elev });
  return [
    // LZ terrace: stairs west, vault-up points south and west
    p(420, 865),
    p(730, 860),
    p(1040, 860),
    p(1320, 935),
    p(1540, 900),
    p(900, 660),
    p(1030, 660, TERRACE),
    p(1160, 610, TERRACE),
    p(1180, 720, TERRACE),
    p(1160, 800),
    p(960, 790),
    p(1280, 720, TERRACE),
    // Courtyard 2 → west ramp → deck A
    p(1700, 855),
    p(1840, 855),
    p(1840, 720),
    p(1840, 1000),
    p(2040, 855, 76),
    p(2220, 855, DECK_TOP),
    p(2400, 855, DECK_TOP),
    p(2520, 855, DECK_TOP),
    // The collapsed span and the underpass below it
    p(2580, 855),
    p(2580, 1000),
    p(2580, 720),
    p(2300, 1010),
    p(2300, 700),
    p(2850, 1010),
    p(2850, 700),
    // Deck B → east ramp → courtyard 3
    p(2640, 855, DECK_TOP),
    p(2900, 855, DECK_TOP),
    p(3160, 855, DECK_TOP),
    p(3310, 855, 71),
    p(3480, 855),
    p(3480, 720),
    p(3300, 960),
    p(3200, 720),
    // Cargo dock and its steps
    p(3550, 960),
    p(3550, 1100, DOCK),
    p(3560, 1190, DOCK),
    p(3420, 1140),
    p(3680, 1140),
    // Outside stairs to the hotel balcony
    p(3420, 640),
    p(3550, 640, 60),
    p(3680, 650, HOTEL_FLOOR),
    p(3680, 720, HOTEL_FLOOR),
    // Mezzanine, its stairs, the lobby below
    p(3800, 690, HOTEL_FLOOR),
    p(3950, 690, HOTEL_FLOOR),
    p(4056, 760, HOTEL_FLOOR),
    p(4056, 950, 60),
    p(4056, 1110),
    p(3950, 1000),
    p(3930, 700),
    p(3740, 924),
    p(3640, 924),
    p(3990, 1165),
    p(3940, 1190),
    p(3940, 1435),
    p(3950, 1650),
    p(3950, 1785),
    p(3995, 1950),
    p(4250, 1820),
    p(4560, 1790),
    p(4890, 1780),
    p(5040, 1830),
    p(5040, 2130),
    p(5220, 2130),
    p(5260, 1810),
    p(5350, 1490),
    p(5350, 1290),
    p(5260, 1280),
    p(5260, 1160),
    p(5250, 1020),
    p(5520, 1040),
    p(5800, 1030),
    p(5880, 1030),
    p(5880, 965),
    p(6000, 960),
  ];
}
/**
 * The street-level course from the start saferoom to the end saferoom, in
 * order (courtyards → underpass → hotel lobby → beach → tunnel). The AI
 * takeover leads the squad along it; the waypoint graph handles the short
 * hops between neighbouring points.
 */
export const OUTSKIRTS_ROUTE: readonly NavPoint[] = [
  [423, 960], [730, 860], [1040, 860], [1320, 935], [1540, 900], [1700, 855],
  [1840, 1000], [2300, 1010], [2580, 1000], [2850, 1010], [3300, 960], [3640, 924],
  [3740, 924], [3950, 1000], [3990, 1165], [3940, 1190], [3940, 1435], [3950, 1650],
  [3950, 1785], [3995, 1950], [4250, 1820], [4560, 1790], [4890, 1780], [5040, 1830],
  [5260, 1810], [5350, 1490], [5350, 1290], [5260, 1280], [5260, 1160], [5250, 1020],
  [5520, 1040], [5800, 1030], [5880, 1030], [6000, 960], [6030, 980],
].map(([x, y]) => ({ x: x!, y: y!, elev: 0 }));

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/**
 * Push overlapping survivors apart (half each), then back out of solids.
 * Keeps AI teammates (and the player) from stacking in the same spot.
 * Survivors on different floors (deck above, street below) don't push.
 */
export function separateSurvivors(survivors: readonly Survivor[], world: World, padding = 4): void {
  const list = survivors.filter((s) => s.state !== "dead");
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (Math.abs(a.elev - b.elev) > SURVIVOR_HEIGHT * 0.8) continue;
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
  for (const s of list) world.unstick(s, SURVIVOR_HEIGHT);
}
