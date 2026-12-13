/**
 * AI takeover: drives the player's own survivor when the player hands over
 * control. It leads the squad toward the end saferoom, fights what it sees
 * through the first-person camera (aim turns at a human-ish rate, so the
 * view stays watchable), revives and frees teammates, heals, reloads and
 * picks up useful gear. It shoots the most dangerous form first, keeps
 * moving while it fights and dodges pounces, blasts and crowds. The bots keep
 * following it as they follow a player.
 */
import { botGrenade, seesForm, wantedGun } from "./ai";
import {
  beginRevive,
  melee,
  pinnedBySpore,
  swordSwing,
  tickBurst,
  tryFire,
  useMedkit,
  usePills,
  type CombatFx,
  type FireAim,
} from "./combat";
import { addGrenades, grenadeCount } from "./grenades";
import { FLOOD_HEIGHT, torsoCenterY } from "./hitzones";
import { otherGun, refillAmmo, reloadAll, swapTo, takeGun } from "./loadout";
import { OUTSKIRTS_ROUTE } from "./map";
import { clamp, dist, norm, sub, type Vec2 } from "./math";
import type { DirectorState, Infected, Level, Pickup, Projectile, Survivor } from "./types";
import { GRENADE_MAX, WEAPONS } from "./weapons";
import { bodyPoint, JUMP_CLIMB, onGround, SURVIVOR_HEIGHT, type World } from "./world";

/** How fast the camera turns toward a target (rad/s). */
const TURN_RATE = 7.5;
/** Pause between spotting a new target and the first shot. */
const REACTION = 0.18;
/** Squadmates further than this make the leader wait. */
const WAIT_FOR_SQUAD = 280;
/** Detour this far for gear in a quiet moment. */
const GEAR_RANGE = 240;
/** Seconds to wait for a straggler before pressing on (they regroup on their own). */
const WAIT_PATIENCE = 6;
const WALK = 195;
/** A player's sprint: used to get out of the way. */
const SPRINT = WALK * 1.65;
const JUMP_SPEED = 290;
/** How long one evasive burst lasts, and how long before the next hop. */
const EVADE_TIME = 0.32;
const HOP_COOLDOWN = 1.1;
/** Heading candidates tried when steering around danger. */
const HEADINGS = 16;
/** How far ahead a heading is judged. */
const PROBE = 55;

export interface AutopilotState {
  targetId: string | null;
  react: number;
  /** Progress watchdog: seconds trying to move without getting anywhere. */
  stuck: number;
  lastPos: Vec2;
  /** Sidestep while unsticking (−1 / 1), and how long it lasts. */
  dodge: number;
  dodgeTimer: number;
  /** Which way it circles a fight (−1 / 1), and seconds until it switches. */
  strafe: number;
  strafeTimer: number;
  /** An evasive burst under way: map direction and time left. */
  evade: Vec2;
  evadeTimer: number;
  hopTimer: number;
  /** Last heading walked, so steering doesn't flicker between options. */
  heading: Vec2;
  /** Seconds spent waiting on a straggler (gives up after WAIT_PATIENCE). */
  waited: number;
  /** Gear being walked to, for how long, and gear given up on. */
  gearId: string | null;
  gearTime: number;
  skipGear: Set<string>;
  /** Next point of the course to walk to (-1: pick the nearest). */
  leg: number;
}

export function createAutopilot(): AutopilotState {
  return { targetId: null, react: 0, stuck: 0, lastPos: { x: 0, y: 0 }, dodge: 1, dodgeTimer: 0, strafe: 1, strafeTimer: 0, evade: { x: 0, y: 0 }, evadeTimer: 0, hopTimer: 0, heading: { x: 0, y: 0 }, waited: 0, gearId: null, gearTime: 0, skipGear: new Set(), leg: -1 };
}

export interface AutopilotCtx {
  survivors: Survivor[];
  infected: Infected[];
  world: World;
  level: Level;
  director: DirectorState;
  projectiles: Projectile[];
  fx: CombatFx;
}

/** First-person eye height of a survivor (matches game.ts). */
function eye(p: Survivor, eyeHeight: number): number {
  return p.elev + eyeHeight - p.crouch * 20;
}

function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/** Turn the camera toward yaw / pitch at a capped rate. Returns the error left. */
function turnToward(p: Survivor, yaw: number, pitch: number, dt: number, rate = TURN_RATE): number {
  const dy = angleDiff(yaw, p.facing);
  const dp = pitch - p.pitch;
  const step = rate * dt;
  p.facing += clamp(dy, -step, step);
  p.pitch = clamp(p.pitch + clamp(dp, -step * 0.7, step * 0.7), -1.4, 1.4);
  return Math.hypot(angleDiff(yaw, p.facing), pitch - p.pitch);
}

/** Yaw / pitch from the eye to a world point (FPS convention: forward = −sin, −cos). */
function lookAt(p: Survivor, eyeY: number, x: number, y: number, z: number) {
  const dx = x - p.pos.x;
  const dz = z - p.pos.y;
  const horiz = Math.hypot(dx, dz);
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(y - eyeY, Math.max(1, horiz)), horiz };
}

function living(i: Infected): boolean {
  return i.state !== "dead" && i.state !== "exploded";
}

/** How urgently a form needs shooting, as distance units knocked off. */
function urgency(p: Survivor, inf: Infected, d: number): number {
  // Already in the air at us
  if (inf.state === "pounce" && d < 300) return 400;
  switch (inf.kind) {
    // Grabs and pins from range: kill before the cooldown ends
    case "whip":
      return 260;
    case "stalker":
      return 220;
    case "ranged":
      return 180;
    case "infection":
      return d < 200 ? 120 : 0;
    // Safe to pop from a distance, a disaster up close
    case "carrier":
      return d > 130 ? 150 : -100;
    case "raider":
      return 90;
    default:
      return (inf.gun && inf.gun.mag + inf.gun.reserve > 0 ? 80 : 0) + (inf.targetId === p.id && d < 90 ? 120 : 0);
  }
}

/** The thing to shoot: whatever holds a teammate, else the most dangerous visible form. */
function pickTarget(p: Survivor, ap: AutopilotState, ctx: AutopilotCtx): { inf: Infected; d: number } | null {
  const range = WEAPONS[p.weapon].sword ? 420 : Math.max(450, Math.min(950, WEAPONS[p.weapon].range * 0.85));
  for (const s of ctx.survivors) {
    if (s.id === p.id || s.state === "dead") continue;
    const holder = s.pinnedBy ?? s.smokedBy;
    if (!holder) continue;
    const inf = ctx.infected.find((i) => i.id === holder && living(i));
    if (inf && dist(p.pos, inf.pos) < range && seesForm(p, inf, ctx.world)) {
      return { inf, d: dist(p.pos, inf.pos) };
    }
  }
  let best: Infected | null = null;
  let bestScore = Infinity;
  for (const inf of ctx.infected) {
    if (!living(inf)) continue;
    const d = dist(p.pos, inf.pos);
    if (d > range) continue;
    // Then what is closest to the crosshair; stay on the current target
    const { yaw } = lookAt(p, 0, inf.pos.x, 0, inf.pos.y);
    const score = d - urgency(p, inf, d) + Math.abs(angleDiff(yaw, p.facing)) * 60 - (inf.id === ap.targetId ? 50 : 0);
    if (score >= bestScore || !seesForm(p, inf, ctx.world)) continue;
    best = inf;
    bestScore = score;
  }
  return best ? { inf: best, d: dist(p.pos, best.pos) } : null;
}

interface Threat {
  x: number;
  y: number;
  /** Stay at least this far away if possible. */
  keep: number;
  weight: number;
}

/** Everything worth keeping away from: nearby forms and live explosives. */
function threatsAround(p: Survivor, ctx: AutopilotCtx): Threat[] {
  const out: Threat[] = [];
  for (const inf of ctx.infected) {
    if (!living(inf) || Math.abs(inf.elev - p.elev) > 60 || dist(p.pos, inf.pos) > 320) continue;
    if (!ctx.world.los(bodyPoint(p, 34), bodyPoint(inf, FLOOD_HEIGHT[inf.kind] * 0.55))) continue;
    const keep =
      inf.kind === "pure" ? 260 : inf.kind === "carrier" ? 170 : inf.kind === "stalker" ? 160 : inf.kind === "infection" ? 90 : 120;
    const weight = inf.kind === "pure" || inf.kind === "carrier" ? 3 : inf.kind === "stalker" ? 2 : inf.kind === "infection" ? 0.7 : 1;
    out.push({ x: inf.pos.x, y: inf.pos.y, keep, weight });
  }
  for (const g of ctx.projectiles) {
    // Grenades, ours included: judge by where they are heading
    if (Math.abs(g.y - p.elev) > 130) continue;
    out.push({ x: g.pos.x + g.vel.x * 0.25, y: g.pos.y + g.vel.y * 0.25, keep: 170, weight: 5 });
  }
  return out;
}

/** How bad a spot is, given the threats (0 = clear). */
function danger(at: Vec2, threats: Threat[]): number {
  let total = 0;
  for (const t of threats) {
    const d = Math.hypot(at.x - t.x, at.y - t.y);
    if (d < t.keep) total += t.weight * (1 - d / t.keep) ** 2;
  }
  return total;
}

/**
 * The best direction to walk: toward `want` (zero: nowhere in particular),
 * away from danger, never into a wall or off a ledge. Null: stand still.
 */
function chooseHeading(p: Survivor, ap: AutopilotState, world: World, want: Vec2, threats: Threat[], caution: number): Vec2 | null {
  const wanted = Math.hypot(want.x, want.y) > 0.01;
  // Standing is an option when there is nowhere to go
  let best: Vec2 | null = null;
  let bestScore = wanted ? -Infinity : -danger(p.pos, threats) * caution;
  for (let i = -1; i < HEADINGS; i++) {
    const a = (i / HEADINGS) * Math.PI * 2;
    const dir = i < 0 ? (wanted ? norm(want) : null) : { x: Math.cos(a), y: Math.sin(a) };
    if (!dir) continue;
    const x = p.pos.x + dir.x * PROBE;
    const y = p.pos.y + dir.y * PROBE;
    const floor = world.support(x, y, p.radius, p.ground + JUMP_CLIMB);
    if (floor < p.ground - JUMP_CLIMB || world.walkTest(p.pos.x, p.pos.y, p.ground, x, y, floor, JUMP_CLIMB) < 0) continue;
    const toward = wanted ? dir.x * want.x + dir.y * want.y : 0;
    const steady = dir.x * ap.heading.x + dir.y * ap.heading.y;
    const score = toward - danger({ x, y }, threats) * caution + steady * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = dir;
    }
  }
  return best;
}

/** A pounce, or a leap, coming at us: the direction to get out of its way. */
function incoming(p: Survivor, ctx: AutopilotCtx): Vec2 | null {
  for (const inf of ctx.infected) {
    if (inf.state !== "pounce" || Math.abs(inf.elev - p.elev) > 90) continue;
    const to = sub(p.pos, inf.pos);
    const d = Math.hypot(to.x, to.y);
    const speed = Math.hypot(inf.vel.x, inf.vel.y);
    if (d > 260 || d < 1 || speed < 1) continue;
    if ((inf.vel.x * to.x + inf.vel.y * to.y) / (speed * d) < 0.85) continue;
    // Step off its line, to the side we are already on
    const side = inf.vel.x * to.y - inf.vel.y * to.x >= 0 ? 1 : -1;
    return { x: (-inf.vel.y / speed) * side, y: (inf.vel.x / speed) * side };
  }
  return null;
}

/** The next point along the course, advancing as each one is reached. */
function courseGoal(p: Survivor, ap: AutopilotState): Vec2 {
  const route = OUTSKIRTS_ROUTE;
  // Join (or rejoin after a detour) at the nearest point, never going back
  let nearest = 0;
  for (let i = 1; i < route.length; i++) {
    if (dist(p.pos, route[i]!) < dist(p.pos, route[nearest]!)) nearest = i;
  }
  ap.leg = Math.max(ap.leg, nearest);
  while (ap.leg < route.length - 1 && dist(p.pos, route[ap.leg]!) < 60 && p.ground < 40) ap.leg++;
  return route[ap.leg]!;
}

/** Gear worth a short detour, if any is close and in reach. */
function wantedGear(p: Survivor, ap: AutopilotState, ctx: AutopilotCtx): Pickup | null {
  // Only what lies on our own floor (a gun on the deck above is not "near")
  const pickups = ctx.level.pickups.filter((it) => !ap.skipGear.has(it.id) && Math.abs(it.elev - p.ground) < 30);
  const gun = wantedGun(p, pickups, undefined);
  if (gun) return gun;
  const w = WEAPONS[p.weapon];
  const lowAmmo = !w.infiniteReserve && !w.sword && p.reserve < w.reserveMax * 0.4;
  let best: Pickup | null = null;
  let bestD = GEAR_RANGE;
  for (const it of pickups) {
    if (it.taken) continue;
    const want =
      (it.kind === "medkit" && p.medkits === 0) ||
      (it.kind === "pills" && p.pills === 0) ||
      (it.kind === "ammo" && lowAmmo) ||
      ((it.kind === "frag" || it.kind === "plasma" || it.kind === "pipe" || it.kind === "molotov") &&
        grenadeCount(p, it.kind) < GRENADE_MAX[it.kind]);
    if (!want) continue;
    const d = dist(p.pos, it.pos);
    if (d >= bestD) continue;
    if (!ctx.world.los(bodyPoint(p, 34), { x: it.pos.x, y: it.elev + 8, z: it.pos.y })) continue;
    best = it;
    bestD = d;
  }
  return best;
}

/** Take a pickup the survivor is standing at (same rules as pressing Use). */
function takeGear(p: Survivor, it: Pickup, pickups: Pickup[]): boolean {
  if (dist(p.pos, it.pos) > 34 || Math.abs(p.elev - it.elev) > 40) return false;
  switch (it.kind) {
    case "weapon": {
      // Keep the pistol as the backup: drop the primary instead
      const other = otherGun(p);
      if (p.weapon === "pistol" && other) swapTo(p, other, pickups);
      takeGun(p, it, pickups);
      return true;
    }
    case "ammo":
      refillAmmo(p);
      break;
    case "medkit":
      p.medkits += 1;
      break;
    case "pills":
      p.pills += 1;
      break;
    case "frag":
    case "plasma":
    case "pipe":
    case "molotov":
      addGrenades(p, it.kind, it.kind === "frag" || it.kind === "plasma" ? Math.min(2, GRENADE_MAX[it.kind] - grenadeCount(p, it.kind)) : 1);
      break;
    default:
      return false;
  }
  it.taken = true;
  return true;
}

/**
 * One frame of AI takeover for the player's survivor. Returns true when it
 * fired this frame (the caller kicks the camera / rumble like a real shot).
 */
export function updateAutopilot(
  p: Survivor,
  ap: AutopilotState,
  ctx: AutopilotCtx,
  eyeHeight: number,
  dt: number,
): boolean {
  if (p.state === "dead") return false;
  const { world, survivors, infected, fx, level } = ctx;
  p.ads += (0 - p.ads) * Math.min(1, dt * 14);
  p.crouch += (0 - p.crouch) * Math.min(1, dt * 12);
  p.vel.x = 0;
  p.vel.y = 0;
  let eyeY = eye(p, eyeHeight);
  let fired = false;

  const target = pickTarget(p, ap, ctx);
  if (!target || target.inf.id !== ap.targetId) {
    ap.targetId = target?.inf.id ?? null;
    ap.react = REACTION;
  }
  ap.react = Math.max(0, ap.react - dt);

  const aimAt = (inf: Infected): number => {
    const v = lookAt(p, eyeY, inf.pos.x, torsoCenterY(inf), inf.pos.y);
    return turnToward(p, v.yaw, v.pitch, dt);
  };
  const fireAim = (): FireAim => ({
    mode: "fps",
    origin: { x: p.pos.x, y: eyeY, z: p.pos.y },
    yaw: p.facing + p.recoilYaw,
    pitch: p.pitch + p.recoil,
  });
  const shoot = (): void => {
    const w = WEAPONS[p.weapon];
    if (!target) return;
    const inf = target.inf;
    const err = aimAt(inf);
    if (ap.react > 0) return;
    const window = Math.max(0.035, Math.atan2(inf.radius * 1.1, Math.max(1, target.d)));
    if (err > window) return;
    const reach = p.radius + inf.radius + 20;
    if (w.sword) {
      if (target.d < w.range) swordSwing(p, world, infected, survivors, fx);
      return;
    }
    // Never shove a carrier: it bursts on the spot
    if (target.d < reach && p.shoveCooldown <= 0 && inf.kind !== "pure" && inf.kind !== "carrier") {
      melee(p, world, infected, survivors, fx);
      return;
    }
    if (p.mag <= 0) {
      if (p.reloadTimer <= 0 && (p.reserve > 0 || w.infiniteReserve)) reloadAll(p);
      return;
    }
    for (let n = 0; n < 4 && p.fireCooldown <= 0; n++) {
      const before = p.shots;
      tryFire(p, fireAim(), world, infected, survivors, fx, true);
      if (p.shots === before) break;
      fired = true;
      if (!w.automatic) break;
    }
  };

  // A burst under way finishes along the camera
  if (tickBurst(p, dt)) {
    tryFire(p, fireAim(), world, infected, survivors, fx, true, true);
    fired = true;
  }

  // Downed: shout for help and keep the camera on the nearest threat
  if (p.state === "incap") {
    if (p.callHelpTimer <= 0) p.callHelpTimer = 3;
    if (target) aimAt(target.inf);
    return fired;
  }
  // Held: rip a spore off, else call for help
  if (p.pinnedBy || p.smokedBy) {
    if (p.callHelpTimer <= 0) p.callHelpTimer = 4;
    const spore = pinnedBySpore(p, infected);
    if (spore) {
      aimAt(spore);
      melee(p, world, infected, survivors, fx);
    }
    return fired;
  }
  if (p.lunge) return fired;
  if (p.healTimer > 0) {
    // Healing locks you in place; still watch the threat
    if (target) aimAt(target.inf);
    return fired;
  }

  const threats = threatsAround(p, ctx);
  const nearestThreat = infected.reduce(
    (n, i) => (living(i) && Math.abs(i.elev - p.elev) < 60 ? Math.min(n, dist(p.pos, i.pos)) : n),
    Infinity,
  );

  // --- Loadout upkeep ---
  {
    const w = WEAPONS[p.weapon];
    const dry = w.sword ? p.mag <= 0 : !w.infiniteReserve && p.mag + p.reserve <= 0;
    const other = otherGun(p);
    const spare = other ? p.stash[other] : undefined;
    // Empty with something in our face: the other gun is quicker than a reload
    const swapForSpeed = p.mag <= 0 && !w.sword && nearestThreat < 180 && !!spare && spare.mag > 0;
    if (other && (dry || swapForSpeed)) swapTo(p, other, level.pickups);
    else if (p.weapon === "pistol" && other && !target && spare && spare.mag + spare.reserve > 0) {
      swapTo(p, other, level.pickups);
    }
    const quietReload = !target && p.mag < WEAPONS[p.weapon].magSize * 0.5;
    if ((p.mag <= 0 || quietReload) && p.reloadTimer <= 0 && (p.reserve > 0 || w.infiniteReserve) && !w.sword) {
      reloadAll(p);
    }
  }
  // A medkit roots us for seconds, so only with room to breathe
  const hurt = p.hp / p.maxHp;
  if (p.medkits > 0 && nearestThreat > 260 && (hurt < 0.45 || (hurt < 0.65 && nearestThreat > 600))) useMedkit(p, fx);
  else if (p.hp + p.tempHp < p.maxHp * 0.45 && p.pills > 0) usePills(p, fx);
  if (target) botGrenade(p, target.inf, target.d, infected.filter(living), survivors, ctx.projectiles);

  // --- Where to go ---
  let goal: Vec2 = courseGoal(p, ap);
  let goalGround = 0;
  let speed = WALK;
  let hold = false;

  const squad = survivors.filter((s) => s.id !== p.id && s.state !== "dead");
  const needHelp = squad.find(
    (s) => (s.state === "incap" || s.pinnedBy || s.smokedBy) && dist(s.pos, p.pos) < 700,
  );
  const rushing = ctx.director.finaleActive || level.doorOpen;
  const gear = !needHelp && (!target || target.d > 280) ? wantedGear(p, ap, ctx) : null;
  // Give up on gear we can't reach in a few seconds
  if (gear && gear.id === ap.gearId) {
    ap.gearTime += dt;
    if (ap.gearTime > 5) ap.skipGear.add(gear.id);
  } else {
    ap.gearId = gear?.id ?? null;
    ap.gearTime = 0;
  }

  if (needHelp) {
    goal = needHelp.pos;
    goalGround = needHelp.ground;
    const close = dist(p.pos, needHelp.pos) < 44 && Math.abs(needHelp.elev - p.elev) < 40;
    if (needHelp.state === "incap" && close) {
      // Revive only once nothing is in our face
      if (!target || target.d > 140) beginRevive(p, needHelp);
      hold = true;
    }
  } else if (gear) {
    goal = gear.pos;
    goalGround = gear.elev;
    if (takeGear(p, gear, level.pickups)) hold = true;
  } else {
    const straggler = squad
      .filter((s) => s.state === "alive")
      .sort((a, b) => dist(b.pos, p.pos) - dist(a.pos, p.pos))[0];
    const behind = straggler && (dist(straggler.pos, p.pos) > WAIT_FOR_SQUAD ||
      Math.abs(straggler.ground - p.ground) > 40);
    ap.waited = behind ? ap.waited + dt : 0;
    if (behind && !rushing && ap.waited < WAIT_PATIENCE) {
      // Let the squad catch up; walk back if they are far
      if (dist(straggler!.pos, p.pos) > WAIT_FOR_SQUAD * 1.8) {
        goal = straggler!.pos;
        goalGround = straggler!.ground;
      } else hold = true;
    }
  }
  // Keep the revive alive while we hold over the body
  const reviving = !!needHelp && needHelp.beingRevivedBy === p.id;
  if (reviving) hold = true;

  // --- Move ---
  // Shields gone: give ground until they come back
  const exposed = p.shield <= 0 && p.tempHp <= 0;
  let want: Vec2 = { x: 0, y: 0 };
  if (!hold) {
    const steer = world.navStep(p, p.nav, goal.x, goal.y, goalGround, JUMP_CLIMB, dt);
    const to = sub(steer, p.pos);
    if (Math.hypot(to.x, to.y) > 6 || p.nav.path.length > 0) want = norm(to);
  }

  ap.strafeTimer -= dt;
  if (ap.strafeTimer <= 0) {
    ap.strafe = Math.random() < 0.5 ? -1 : 1;
    ap.strafeTimer = 0.7 + Math.random() * 1.1;
  }
  // Fighting: keep the range open and circle rather than stand and trade
  if (target && !needHelp && !gear && target.d < (exposed ? 450 : 340)) {
    const away = norm(sub(p.pos, target.inf.pos));
    const side = { x: -away.y * ap.strafe, y: away.x * ap.strafe };
    const back = target.d < 180 || exposed ? 1 : 0;
    const onward = hold ? 0 : rushing ? 1 : 0.35;
    want = norm({
      x: want.x * onward + side.x * 0.8 + away.x * back,
      y: want.y * onward + side.y * 0.8 + away.y * back,
    });
    speed = WALK * (back ? 0.9 : 0.75);
  }

  // Unstick sidestep
  if (ap.dodgeTimer > 0) {
    ap.dodgeTimer -= dt;
    want = { x: want.x - want.y * ap.dodge, y: want.y + want.x * ap.dodge };
  }
  // Shared spacing with the squad so the leader doesn't shove through them
  if (want.x || want.y) {
    for (const s of squad) {
      const sd = dist(s.pos, p.pos);
      if (sd > 0 && sd < p.radius + s.radius + 8 && Math.abs(s.elev - p.elev) < 40) {
        want.x += ((p.pos.x - s.pos.x) / sd) * 0.6;
        want.y += ((p.pos.y - s.pos.y) / sd) * 0.6;
      }
    }
    want = norm(want);
  }

  // A pounce on its way: sprint off its line, hop if we can't see room
  ap.hopTimer = Math.max(0, ap.hopTimer - dt);
  ap.evadeTimer = Math.max(0, ap.evadeTimer - dt);
  const pounce = incoming(p, ctx);
  if (pounce && ap.evadeTimer <= 0) {
    ap.evade = chooseHeading(p, ap, world, pounce, threats, 0.5) ?? pounce;
    ap.evadeTimer = EVADE_TIME;
    if (ap.hopTimer <= 0 && onGround(p)) {
      p.velY = JUMP_SPEED;
      ap.hopTimer = HOP_COOLDOWN;
    }
  }

  // Where danger is near, it outweighs the way we meant to go
  const inDanger = danger(p.pos, threats);
  let heading: Vec2 | null = null;
  if (ap.evadeTimer > 0) {
    heading = ap.evade;
    speed = SPRINT;
  } else if (reviving) {
    heading = null;
  } else if (inDanger > 0) {
    heading = chooseHeading(p, ap, world, want, threats, exposed ? 6 : 3.5);
    // Badly crowded: run for it
    if (inDanger > 0.6) speed = SPRINT;
    else if (hold) speed = WALK * 0.8;
  } else if (want.x || want.y) {
    heading = want;
  }

  let moved = false;
  if (heading) {
    ap.heading = heading;
    p.vel.x = heading.x * speed;
    p.vel.y = heading.y * speed;
    world.moveBody(p, p.vel.x * dt, p.vel.y * dt, 0, SURVIVOR_HEIGHT, JUMP_CLIMB);
    moved = true;
    // Unstick: no progress for a while → hop and sidestep
    ap.stuck = dist(p.pos, ap.lastPos) < speed * dt * 0.25 ? ap.stuck + dt : Math.max(0, ap.stuck - dt * 2);
    if (ap.stuck > 0.8) {
      if (onGround(p)) p.velY = JUMP_SPEED;
      ap.dodge = Math.random() < 0.5 ? -1 : 1;
      ap.dodgeTimer = 0.6;
      ap.strafe = -ap.strafe;
      ap.stuck = 0;
      p.nav.timer = 0;
    }
  }
  if (!moved) ap.stuck = 0;
  ap.lastPos = { x: p.pos.x, y: p.pos.y };
  eyeY = eye(p, eyeHeight);

  // --- Look and shoot ---
  if (target) {
    shoot();
  } else if (moved && (Math.abs(p.vel.x) + Math.abs(p.vel.y)) > 1) {
    // Look where we walk, gently, a touch below the horizon
    turnToward(p, Math.atan2(-p.vel.x, -p.vel.y), -0.06, dt, 3.2);
  } else {
    turnToward(p, p.facing, -0.04, dt, 2);
  }
  return fired;
}
