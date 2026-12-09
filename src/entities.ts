import { v, type Vec2 } from "./math";
import type { Infected, InfectedKind, Survivor, WeaponId } from "./types";
import { WEAPONS } from "./weapons";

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
    const weapon: WeaponId = i === 0 ? "smg" : i === 1 ? "shotgun" : i === 2 ? "rifle" : "pistol";
    const defW = WEAPONS[weapon];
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
      hp: 100,
      maxHp: 100,
      tempHp: 0,
      state: "alive",
      incapHp: 300,
      maxIncapHp: 300,
      bleedTimer: 0,
      reviveProgress: 0,
      beingRevivedBy: null,
      pinnedBy: null,
      smokedBy: null,
      bileTimer: 0,
      weapon,
      mag: defW.magSize,
      reserve: Math.floor(defW.reserveMax * 0.5),
      fireCooldown: 0,
      reloadTimer: 0,
      shoveCooldown: 0,
      medkits: i === 0 ? 1 : 0,
      pills: 1,
      pipes: 0,
      molotovs: 0,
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
  common: { hp: 50, speed: 95, radius: 12 },
  hunter: { hp: 250, speed: 160, radius: 14 },
  smoker: { hp: 250, speed: 110, radius: 15 },
  boomer: { hp: 50, speed: 90, radius: 18 },
  tank: { hp: 3000, speed: 130, radius: 28 },
};

export function createInfected(kind: InfectedKind, pos: Vec2): Infected {
  const stats = INFECTED_STATS[kind];
  return {
    id: uid("inf"),
    kind,
    pos: v(pos.x, pos.y),
    vel: v(),
    radius: stats.radius,
    facing: 0,
    hp: stats.hp,
    maxHp: stats.hp,
    speed: stats.speed,
    attackCooldown: 0,
    state: "idle",
    targetId: null,
    specialTimer: kind === "hunter" ? 1.5 : kind === "smoker" ? 2 : 0,
    tongueOrigin: null,
    tongueLength: 0,
    alerted: false,
    wanderTarget: null,
  };
}

export const INFECTED_COLORS: Record<InfectedKind, string> = {
  common: "#6b8f4e",
  hunter: "#3d6b2e",
  smoker: "#5a6b4a",
  boomer: "#8a9a3a",
  tank: "#4a3a2a",
};
