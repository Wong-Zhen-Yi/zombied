import { v, type Vec2 } from "./math";
import type { Infected, InfectedKind, Survivor, WeaponId } from "./types";
import { WEAPONS } from "./weapons";
import { newNav } from "./world";

let nextId = 1;

export function uid(prefix: string): string {
  return `${prefix}-${nextId++}`;
}

export function resetIds(): void {
  nextId = 1;
}

const SURVIVOR_DEFS = [
  { name: "Bill", color: "#c4a35a" },
  { name: "Zoey", color: "#6aa8d8" },
  { name: "Louis", color: "#4a8f5c" },
  { name: "Francis", color: "#8a6bb8" },
] as const;

export function createSurvivors(spawns: Vec2[]): Survivor[] {
  return SURVIVOR_DEFS.map((def, i) => {
    const spawn = spawns[i] ?? spawns[0] ?? v(100, 100);
    // Everyone carries two guns, Halo style: a primary plus the pistol.
    // The player starts light (SMG); better guns are pickups on the map.
    const loadout: WeaponId[] = ["smg", "br", "shotgun", "rifle"];
    const weapon = loadout[i] ?? "rifle";
    const defW = WEAPONS[weapon];
    const sidearm: WeaponId = "pistol";
    return {
      id: uid("surv"),
      name: def.name,
      color: def.color,
      isPlayer: i === 0,
      pos: v(spawn.x, spawn.y),
      vel: v(),
      radius: 14,
      facing: 0,
      pitch: 0,
      elev: 0,
      velY: 0,
      ground: 0,
      nav: newNav(),
      hp: 100,
      maxHp: 100,
      shield: 100,
      maxShield: 100,
      shieldDelay: 0,
      tempHp: 0,
      bloom: 0,
      state: "alive",
      incapHp: 300,
      maxIncapHp: 300,
      bleedTimer: 0,
      reviveProgress: 0,
      beingRevivedBy: null,
      pinnedBy: null,
      smokedBy: null,
      bileTimer: 0,
      infection: 0,
      weapon,
      mag: defW.magSize,
      reserve: Math.floor(defW.reserveMax * 0.5),
      stash: { [sidearm]: { mag: WEAPONS[sidearm].magSize, reserve: 0 } },
      carry: [weapon, sidearm],
      left: null,
      burstLeft: 0,
      burstTimer: 0,
      burstTarget: null,
      shots: 0,
      leftShots: 0,
      zoomLevel: 0,
      lunge: null,
      recoil: 0,
      recoilYaw: 0,
      ads: 0,
      crouch: 0,
      fireCooldown: 0,
      reloadTimer: 0,
      shoveCooldown: 0,
      medkits: i === 0 ? 1 : 0,
      pills: 1,
      pipes: 0,
      molotovs: 0,
      frags: 2,
      plasmas: i === 0 ? 1 : 0,
      grenade: "frag",
      grenadeCooldown: 6,
      healTimer: 0,
      healTarget: null,
      botHold: null,
      callHelpTimer: 0,
    };
  });
}

interface InfectedStats {
  hp: number;
  speed: number;
  radius: number;
}

const INFECTED_STATS: Record<InfectedKind, InfectedStats> = {
  infection: { hp: 30, speed: 200, radius: 7 },
  combat: { hp: 60, speed: 118, radius: 12 },
  carrier: { hp: 90, speed: 82, radius: 20 },
  stalker: { hp: 180, speed: 170, radius: 13 },
  whip: { hp: 210, speed: 100, radius: 14 },
  ranged: { hp: 240, speed: 95, radius: 15 },
  pure: { hp: 3400, speed: 120, radius: 30 },
  raider: { hp: 105, speed: 112, radius: 14 },
};

export function createInfected(kind: InfectedKind, pos: Vec2, elev = 0): Infected {
  const stats = INFECTED_STATS[kind];
  return {
    id: uid("inf"),
    kind,
    pos: v(pos.x, pos.y),
    vel: v(),
    elev,
    velY: 0,
    ground: elev,
    nav: newNav(),
    radius: stats.radius,
    facing: 0,
    hp: stats.hp,
    maxHp: stats.hp,
    speed: stats.speed,
    attackCooldown: 0,
    state: "idle",
    targetId: null,
    specialTimer:
      kind === "infection"
        ? 0.8
        : kind === "stalker"
          ? 1.2
          : kind === "whip"
            ? 2
            : kind === "ranged"
              ? 1.5
              : 0,
    tongueOrigin: null,
    tongueLength: 0,
    alerted: false,
    wanderTarget: null,
    stagger: 0,
    staggerMax: 0,
    knock: v(),
    armLost: false,
    armDamage: 0,
  };
}

export const INFECTED_COLORS: Record<InfectedKind, string> = {
  infection: "#8a5a70",
  combat: "#5a6b3a",
  carrier: "#7a4a60",
  stalker: "#4a5a28",
  whip: "#6a4a58",
  ranged: "#3a5030",
  pure: "#2a3a20",
  raider: "#572c82",
};

export const FLOOD_FORM_LABEL: Record<InfectedKind, string> = {
  infection: "INFECTION",
  combat: "COMBAT",
  carrier: "CARRIER",
  stalker: "STALKER",
  whip: "WHIP",
  ranged: "RANGED",
  pure: "PURE FORM",
  raider: "HELIX RAIDER",
};
