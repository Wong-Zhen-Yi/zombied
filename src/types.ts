import type { Vec2 } from "./math";

export type Team = "survivor" | "infected";

export type WeaponId = "pistol" | "smg" | "shotgun" | "rifle" | "melee";

export type ItemKind = "medkit" | "pills" | "ammo" | "pipe" | "molotov";

export type InfectedKind =
  | "common"
  | "hunter"
  | "smoker"
  | "boomer"
  | "tank";

export type SurvivorState = "alive" | "incap" | "dead";

export type GamePhase = "title" | "playing" | "won" | "lost";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  pellets: number;
  spread: number;
  range: number;
  fireRate: number;
  reloadTime: number;
  magSize: number;
  reserveMax: number;
  automatic: boolean;
  shove?: boolean;
}

export interface Survivor {
  id: string;
  name: string;
  color: string;
  isPlayer: boolean;
  pos: Vec2;
  vel: Vec2;
  radius: number;
  facing: number;
  /** First-person pitch (player only; radians). */
  pitch: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  state: SurvivorState;
  incapHp: number;
  maxIncapHp: number;
  bleedTimer: number;
  reviveProgress: number;
  beingRevivedBy: string | null;
  pinnedBy: string | null;
  smokedBy: string | null;
  bileTimer: number;
  weapon: WeaponId;
  mag: number;
  reserve: number;
  fireCooldown: number;
  reloadTimer: number;
  shoveCooldown: number;
  medkits: number;
  pills: number;
  pipes: number;
  molotovs: number;
  healTimer: number;
  healTarget: "self" | null;
  botHold: Vec2 | null;
  callHelpTimer: number;
}

export interface Infected {
  id: string;
  kind: InfectedKind;
  pos: Vec2;
  vel: Vec2;
  radius: number;
  facing: number;
  hp: number;
  maxHp: number;
  speed: number;
  attackCooldown: number;
  state:
    | "idle"
    | "chase"
    | "attack"
    | "pounce"
    | "pinning"
    | "tongue"
    | "exploded"
    | "dead";
  targetId: string | null;
  specialTimer: number;
  tongueOrigin: Vec2 | null;
  tongueLength: number;
  alerted: boolean;
  wanderTarget: Vec2 | null;
}

export interface Pickup {
  id: string;
  kind: ItemKind;
  pos: Vec2;
  taken: boolean;
}

export interface Projectile {
  id: string;
  kind: "pipe" | "molotov" | "bile";
  pos: Vec2;
  vel: Vec2;
  life: number;
  radius: number;
  ownerId: string;
}

export interface Decal {
  pos: Vec2;
  life: number;
  color: string;
  radius: number;
}

export interface BulletTrace {
  /** World space: x, y=height, z=mapY */
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  life: number;
}

export interface FloatingText {
  pos: Vec2;
  text: string;
  life: number;
  color: string;
}

export interface Level {
  width: number;
  height: number;
  walls: Rect[];
  spawnPoints: Vec2[];
  infectedSpawns: Vec2[];
  startSaferoom: Rect;
  endSaferoom: Rect;
  door: Rect;
  doorOpen: boolean;
  pickups: Pickup[];
}

export interface DirectorState {
  intensity: number;
  calmTimer: number;
  buildTimer: number;
  peakTimer: number;
  phase: "calm" | "build" | "peak" | "relax";
  commonsAlive: number;
  specialCooldown: number;
  tankSpawned: boolean;
  finaleActive: boolean;
}
