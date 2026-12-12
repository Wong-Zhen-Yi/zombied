import type { Vec2 } from "./math";
import type { NavState, P3, World } from "./world";

export type Team = "survivor" | "infected";

export type WeaponId =
  | "pistol"
  | "magnum"
  | "smg"
  | "shotgun"
  | "rifle"
  | "br"
  | "sniper"
  | "arc"
  | "sword"
  | "melee";

/** Thrown explosives. Frag and plasma are Halo grenades; pipe and molotov are L4D. */
export type GrenadeKind = "frag" | "plasma" | "pipe" | "molotov";

export type ItemKind =
  | "medkit"
  | "pills"
  | "ammo"
  | "pipe"
  | "molotov"
  | "frag"
  | "plasma"
  /** A gun lying in the world (placed or dropped); see Pickup.gun. */
  | "weapon";

/** Halo Flood forms (gameplay roles). */
export type InfectedKind =
  | "infection" // leaping pod — infects hosts
  | "combat" // infected combat form
  | "carrier" // bursts into infection forms
  | "stalker" // fast pure-ish leaper
  | "whip" // tendril grab form
  | "ranged" // pure form — spine volley
  | "pure" // pure form — heavy melee
  | "raider"; // Helix squad soldier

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
  | "wreck"
  /** Floor slab: hotel mezzanine, balcony, raised terrace. */
  | "slab"
  /** Waist-high railing along a deck or balcony edge. */
  | "rail";

export interface LevelWall extends Rect {
  style?: WallStyle;
  /** Underside height (0 = standing on the ground). Bodies walk under it if their head clears it. */
  base: number;
  /** Top height. A walkable surface if you can get up there. */
  top: number;
}

/** A sloped walkable surface (or stairs) rising toward one side of its rect. */
export interface Ramp extends Rect {
  /** Side the ramp rises toward: e = +x, w = −x, s = +map y, n = −map y. */
  rise: "e" | "w" | "n" | "s";
  low: number;
  high: number;
  /** Drawn as steps instead of a smooth slope (collision is the same). */
  stairs?: boolean;
  style?: "bridge" | "concrete" | "hotel";
}

/** A waypoint on a walkable surface (map x, y and its height). */
export interface NavPoint {
  x: number;
  y: number;
  elev: number;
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
  /** Rounds fired per trigger pull, one every `burstGap` seconds (BR). */
  burst?: number;
  burstGap?: number;
  /** Can be dual-wielded (Halo 2 one-handed guns). */
  oneHanded?: boolean;
  /** Zoom FOVs (degrees) while aiming; more than one = cycle while scoped. */
  zoom?: number[];
  /** Full-screen scope overlay while zoomed (sniper). */
  scope?: boolean;
  /** Extra spread when fired from the hip (radians, sniper). */
  hipSpread?: number;
  /** Melee power weapon: the trigger lunges and slashes; mag is its battery. */
  sword?: boolean;
}

/** A gun's own rounds, carried or lying in the world. */
export interface GunAmmo {
  mag: number;
  reserve: number;
}

/** Left-hand gun while dual-wielding. */
export interface OffHand extends GunAmmo {
  id: WeaponId;
  fireCooldown: number;
  reloadTimer: number;
}

/** An in-flight melee lunge (Halo melee and the energy sword). */
export interface Lunge {
  targetId: string;
  time: number;
  damage: number;
  sword: boolean;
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
  /** Feet height in the world (World / Body). */
  elev: number;
  /** Vertical velocity for jump/fall. */
  velY: number;
  /** Height of the surface underfoot. */
  ground: number;
  /** Bots: route through the waypoint graph. */
  nav: NavState;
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
  /** A death has already left a body or turned directly into Flood. */
  corpseRecorded?: boolean;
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
  stash: Partial<Record<WeaponId, GunAmmo>>;
  /** Carried guns in slot order (Halo two-weapon carry: at most 2). */
  carry: WeaponId[];
  /** Left-hand gun while dual-wielding, else null. */
  left: OffHand | null;
  /** Rounds still to come in the current burst, and time to the next. */
  burstLeft: number;
  burstTimer: number;
  /** Where a bot's burst is aimed (player bursts follow the camera). */
  burstTarget: P3 | null;
  /** Rounds fired by the right hand / left hand (view reads these for flashes). */
  shots: number;
  leftShots: number;
  /** Scope zoom level while aiming (index into WeaponDef.zoom). */
  zoomLevel: number;
  lunge: Lunge | null;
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
  frags: number;
  plasmas: number;
  /** Grenade type the throw button uses. */
  grenade: GrenadeKind;
  /** Bots: seconds until they may throw another grenade. */
  grenadeCooldown: number;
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
  /** Feet height, vertical speed and the surface underfoot (World / Body). */
  elev: number;
  velY: number;
  ground: number;
  nav: NavState;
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
  gun?: GunAmmo & { id: WeaponId };
  corpse?: {
    hp: number;
    life: number;
    rise: number | null;
    survivorColor?: string;
  };
  /** Each body can be raised once. */
  reanimated?: boolean;
  leap?: { goal: NavPoint; time: number };
  /** Time remaining in the get-up animation, before it can attack. */
  rising?: number;
}

export interface Pickup {
  id: string;
  kind: ItemKind;
  pos: Vec2;
  /** Height of the surface it lies on. */
  elev: number;
  taken: boolean;
  /** Weapon pickups: which gun, and the rounds it holds. */
  gun?: WeaponId;
  ammo?: GunAmmo;
  /** Dropped by someone (cleared away after a while), not placed by the map. */
  dropped?: number;
}

export interface Projectile {
  id: string;
  kind: GrenadeKind | "bile";
  pos: Vec2;
  vel: Vec2;
  life: number;
  radius: number;
  ownerId: string;
  /** Height and vertical speed (thrown grenades fly in an arc). */
  y: number;
  vy: number;
  /** Plasma: the Flood form it is stuck to. */
  stuckTo?: string | null;
  /** Plasma: stuck to the ground or a form (fuse is running). */
  stuck?: boolean;
}

export interface Decal {
  pos: Vec2;
  /** Height of the surface it is drawn on (default 0). */
  elev?: number;
  life: number;
  color: string;
  radius: number;
}

export interface BulletTrace {
  /** World space: x, y=height, z=mapY */
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  life: number;
  plasma?: boolean;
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
  ramps: Ramp[];
  /** 3D collision, raycasts and waypoint navigation. */
  world: World;
  spawnPoints: Vec2[];
  infectedSpawns: NavPoint[];
  highSpawns: NavPoint[];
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
  squadCooldown: number;
  waveCooldown: number;
  tankSpawned: boolean;
  finaleActive: boolean;
}
