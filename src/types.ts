import type { Vec2 } from "./math";

export type Team = "survivor" | "infected";

export type WeaponId =
  | "pistol"
  | "magnum"
  | "smg"
  | "shotgun"
  | "rifle"
  | "br"
  | "sniper"
  | "melee";

export type ItemKind = "medkit" | "pills" | "ammo" | "pipe" | "molotov";

/** Halo Flood forms (gameplay roles). */
export type InfectedKind =
  | "infection" // leaping pod — infects hosts
  | "combat" // infected combat form
  | "carrier" // bursts into infection forms
  | "stalker" // fast pure-ish leaper
  | "whip" // tendril grab form
  | "ranged" // pure form — spine volley
  | "pure"; // pure form — heavy melee

export type SurvivorState = "alive" | "incap" | "dead";

export type GamePhase = "title" | "playing" | "paused" | "won" | "lost";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Collision rect plus how View3D should draw it. */
export type WallStyle =
  | "building"
  | "hotel"
  | "interior"
  | "bridge"
  | "pillar"
  | "tower"
  | "aa"
  | "rubble"
  | "gate"
  | "wreck";

export interface LevelWall extends Rect {
  style?: WallStyle;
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
  /** Never runs out of reserve (L4D pistol). */
  infiniteReserve?: boolean;
  automatic: boolean;
  shove?: boolean;
  /** Halo-style bloom added per shot (radians). */
  bloomPerShot?: number;
  /** Max extra bloom from sustained fire. */
  bloomMax?: number;
  /** Damage multiplier on a head-zone hit (precision guns are high). */
  headshotMult: number;
  /** Always staggers what it hits, whatever the damage (magnum, sniper). */
  heavy?: boolean;
  /** Per-shot recoil feel (player only). */
  recoil?: WeaponRecoil;
}

export interface WeaponRecoil {
  /** Camera pitch kick per shot (radians). */
  pitch: number;
  /** Random camera yaw kick per shot, ± (radians). */
  yaw: number;
  /** How fast the camera settles back (per second). */
  recover: number;
  /** Viewmodel push-back per shot (world units). */
  push: number;
  /** Viewmodel muzzle climb per shot (radians). */
  climb: number;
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
  /** Vertical height above ground (jump). */
  height: number;
  /** Vertical velocity for jump/fall. */
  velY: number;
  hp: number;
  maxHp: number;
  /** Halo energy shields — regenerate after delay. */
  shield: number;
  maxShield: number;
  /** Seconds until shield regen starts (set on damage). */
  shieldDelay: number;
  /** Temporary overshield (pills). */
  tempHp: number;
  /** Current weapon bloom (radians). */
  bloom: number;
  state: SurvivorState;
  incapHp: number;
  maxIncapHp: number;
  bleedTimer: number;
  reviveProgress: number;
  beingRevivedBy: string | null;
  pinnedBy: string | null;
  smokedBy: string | null;
  /** Spore mark — Flood swarm prioritizes this survivor (ex-bile). */
  bileTimer: number;
  /** Flood infection 0–100; at 100 (or death while infected) → combat form. */
  infection: number;
  weapon: WeaponId;
  /** Rounds in the equipped weapon's magazine. */
  mag: number;
  /** Spare rounds for the equipped weapon. */
  reserve: number;
  /** Mag / reserve for carried weapons that are not equipped. */
  stash: Partial<Record<WeaponId, { mag: number; reserve: number }>>;
  /** Camera kick from firing (radians, decays back to 0). */
  recoil: number;
  /** Horizontal camera kick from firing (radians, decays back to 0). */
  recoilYaw: number;
  /** Aim-down-sights blend, 0 (hip) – 1 (fully aimed). Player only. */
  ads: number;
  /** Crouch blend, 0 (standing) – 1 (crouched). Player only. */
  crouch: number;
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
  /** Seconds left reeling from a hit: no attacks, little or no movement. */
  stagger: number;
  /** Length of the current stagger (for animation). */
  staggerMax: number;
  /** Knockback velocity, decays quickly. */
  knock: Vec2;
  /** Combat form has had its blade arm shot off. */
  armLost: boolean;
  /** Damage taken on the severable arm so far. */
  armDamage: number;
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
  walls: LevelWall[];
  spawnPoints: Vec2[];
  infectedSpawns: Vec2[];
  startSaferoom: Rect;
  endSaferoom: Rect;
  door: LevelWall;
  doorOpen: boolean;
  pickups: Pickup[];
  /** Southern ocean band start (map Y). */
  oceanY: number;
  /** Beach sand band start (map Y). */
  beachY: number;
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
