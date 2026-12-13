import {
  angleTo,
  chance,
  dist,
  dot,
  norm,
  randRange,
  sub,
  v,
  type Vec2,
} from "./math";
import { separateSurvivors } from "./map";
import {
  addInfection,
  beginRevive,
  CHEST_HEIGHT,
  corpseCenter,
  MELEE_HEIGHT,
  damageSurvivor,
  explodeBoomer,
  melee,
  pinnedBySpore,
  releasePin,
  releaseTongue,
  swordSwing,
  tickBurst,
  tryFire,
  tryFloodConvert,
  type CombatFx,
} from "./combat";
import { engageOpponent, nearestOpponent, scavengeGun, seekBody } from "./hostiles";
import { BOT_LOB_ELEV, lobSpeed, THROW_LOFT, throwGrenade } from "./grenades";
import { carries, otherGun, refillAmmo, swapTo, takeGun } from "./loadout";
import { FLOOD_HEIGHT, torsoCenterY } from "./hitzones";
import type { Infected, Level, NavPoint, Pickup, Projectile, Survivor } from "./types";
import { BOT_WEAPON_RANK, WEAPONS } from "./weapons";
import {
  bodyPoint,
  GRAVITY,
  JUMP_CLIMB,
  LEAP_CLIMB,
  onGround,
  STEP,
  SURVIVOR_HEIGHT,
  type World,
} from "./world";

/** Flood leapers hop onto ledges and pounce up or down short drops. */
function climbOf(inf: Infected): number {
  return inf.kind === "stalker" || inf.kind === "infection" || inf.kind === "combat" ? LEAP_CLIMB : STEP;
}

/** Where a Flood form looks from, and a survivor's chest. */
function floodEye(inf: Infected) {
  return bodyPoint(inf, FLOOD_HEIGHT[inf.kind] * 0.8);
}

/** Can this survivor see this form (3D, eye to body)? */
export function seesForm(s: Survivor, inf: Infected, world: World): boolean {
  return world.los(bodyPoint(s, 52), bodyPoint(inf, FLOOD_HEIGHT[inf.kind] * 0.55));
}

/**
 * Pounce velocity: horizontal `speed` toward the target, plus the vertical
 * speed to arc onto its height (leaping up a ledge or down off one).
 */
function pounceVelY(dh: number, d: number, speed: number): number {
  const t = Math.max(0.15, d / speed);
  return Math.max(70, Math.min(560, (dh + 0.5 * GRAVITY * t * t) / t));
}

/** Player look direction in map XZ (pos.y = world Z). Matches FPS forward. */
function playerForward(player: Survivor): Vec2 {
  return {
    x: -Math.sin(player.facing),
    y: -Math.cos(player.facing),
  };
}

function playerRight(forward: Vec2): Vec2 {
  return { x: -forward.y, y: forward.x };
}

/** True if bot sits in the player's forward aim cone (blocking shots). */
function blocksPlayerAim(
  player: Survivor,
  bot: Survivor,
  maxDist = 240,
  halfAngleCos = 0.78, // ~38° half-angle
): boolean {
  if (player.state !== "alive" || Math.abs(player.elev - bot.elev) > 40) return false;
  const to = sub(bot.pos, player.pos);
  const d = Math.hypot(to.x, to.y);
  if (d < bot.radius + player.radius + 4 || d > maxDist) return false;
  return dot(playerForward(player), norm(to)) >= halfAngleCos;
}

/**
 * Flank / rear hold points relative to player facing.
 * along < 0 = behind, side = left/right.
 */
const FOLLOW_SLOTS: { along: number; side: number }[] = [
  { along: -28, side: -58 },
  { along: -28, side: 58 },
  { along: -62, side: 0 },
];

function followSlotPoint(player: Survivor, slot: number): Vec2 {
  const f = playerForward(player);
  const r = playerRight(f);
  const s = FOLLOW_SLOTS[slot] ?? FOLLOW_SLOTS[2]!;
  return {
    x: player.pos.x + f.x * s.along + r.x * s.side,
    y: player.pos.y + f.y * s.along + r.y * s.side,
  };
}

/** Strafe clear of the crosshair: move sideways + slightly back. */
function clearAimPoint(player: Survivor, bot: Survivor, slot: number): Vec2 {
  const f = playerForward(player);
  const r = playerRight(f);
  const to = sub(bot.pos, player.pos);
  const sideDot = dot(to, r);
  const prefer =
    Math.abs(sideDot) < 12 ? (slot === 1 ? 1 : -1) : sideDot >= 0 ? 1 : -1;
  return {
    x: bot.pos.x + r.x * prefer * 100 - f.x * 40,
    y: bot.pos.y + r.y * prefer * 100 - f.y * 40,
  };
}

/**
 * Flood AI: hive-mind alert, swarm pile-on, infection leaps,
 * carrier pod bursts, whip forms, pure-form smash.
 * Returns newly spawned Flood (pods / converts).
 */
export function updateInfectedAi(
  infected: Infected[],
  survivors: Survivor[],
  level: Level,
  world: World,
  dt: number,
  fx: CombatFx,
): Infected[] {
  const living = survivors.filter((s) => s.state !== "dead");
  const born: Infected[] = [];

  // Hive mind — one alerted Flood wakes neighbors
  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    if (!inf.alerted || inf.kind === "raider") continue;
    for (const other of infected) {
      if (other.id === inf.id || other.alerted || other.kind === "raider") continue;
      if (other.state === "dead" || other.state === "exploded") continue;
      if (dist(inf.pos, other.pos) < 420) other.alerted = true;
    }
  }

  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    inf.attackCooldown = Math.max(0, inf.attackCooldown - dt);
    inf.specialTimer = Math.max(0, inf.specialTimer - dt);
    inf.stagger = Math.max(0, inf.stagger - dt);
    if (inf.rising) {
      inf.rising = Math.max(0, inf.rising - dt);
      settleForm(inf, world, dt);
      continue;
    }

    if (inf.leap) {
      const remaining = inf.leap.time;
      const part = Math.min(1, dt / Math.max(dt, remaining));
      const goal = inf.leap.goal;
      world.moveBody(inf, (goal.x - inf.pos.x) * part, (goal.y - inf.pos.y) * part, dt, FLOOD_HEIGHT[inf.kind]);
      inf.leap.time -= dt;
      if (inf.leap.time <= 0 || onGround(inf) || inf.stagger > 0) inf.leap = undefined;
      continue;
    }

    // Infection form latched onto a host — flood biomass into them
    if (inf.state === "pinning" && inf.targetId) {
      const victim = living.find((s) => s.id === inf.targetId);
      if (!victim || victim.state === "dead") {
        releasePin(inf, survivors);
        continue;
      }
      if (victim.isPlayer && inf.kind === "infection") {
        // Latch in front of the player's view so you can look down and see it
        inf.pos.x = victim.pos.x - Math.sin(victim.facing) * 12;
        inf.pos.y = victim.pos.y - Math.cos(victim.facing) * 12;
      } else {
        inf.pos.x = victim.pos.x;
        inf.pos.y = victim.pos.y - 6;
      }
      inf.elev = victim.elev;
      inf.ground = victim.ground;
      inf.velY = 0;
      if (inf.attackCooldown <= 0) {
        if (inf.kind === "infection") {
          addInfection(victim, 14, fx);
          damageSurvivor(victim, 3, fx, "infect");
          const converted = tryFloodConvert(victim, fx);
          if (converted) {
            born.push(converted);
            inf.state = "dead";
            continue;
          }
        } else {
          damageSurvivor(victim, inf.kind === "pure" ? 24 : 10, fx, "pin");
        }
        inf.attackCooldown = inf.kind === "infection" ? 0.35 : 0.55;
      }
      continue;
    }

    if (inf.state === "tongue" && inf.targetId) {
      const victim = living.find((s) => s.id === inf.targetId);
      if (!victim || victim.state === "dead") {
        releaseTongue(inf, survivors);
        continue;
      }
      const dir = norm(sub(inf.pos, victim.pos));
      world.moveBody(victim, dir.x * 60 * dt, dir.y * 60 * dt, 0, SURVIVOR_HEIGHT);
      settleForm(inf, world, dt);
      inf.tongueLength = dist(inf.pos, victim.pos);
      if (inf.attackCooldown <= 0) {
        addInfection(victim, 4, fx);
        damageSurvivor(victim, 5, fx, "whip");
        inf.attackCooldown = 0.65;
      }
      if (inf.tongueLength < 40) {
        damageSurvivor(victim, 8, fx, "whip-melee");
        addInfection(victim, 8, fx);
        releaseTongue(inf, survivors);
      }
      continue;
    }

    if (inf.state === "pounce") {
      world.moveBody(inf, inf.vel.x * dt, inf.vel.y * dt, dt, FLOOD_HEIGHT[inf.kind], climbOf(inf));
      for (const s of living) {
        if (s.state !== "alive") continue;
        if (s.pinnedBy || s.smokedBy) continue;
        if (Math.abs(inf.elev - s.elev) > MELEE_HEIGHT) continue;
        if (dist(inf.pos, s.pos) < inf.radius + s.radius + 6) {
          inf.state = "pinning";
          inf.targetId = s.id;
          s.pinnedBy = inf.id;
          if (inf.kind === "infection") {
            addInfection(s, 18, fx);
            damageSurvivor(s, 4, fx, "leap");
          } else {
            // stalker / other pounce
            damageSurvivor(s, 14, fx, "pounce");
            addInfection(s, 5, fx);
          }
          break;
        }
      }
      inf.specialTimer -= dt;
      if (inf.specialTimer <= 0 && inf.state === "pounce") {
        inf.state = "chase";
        inf.specialTimer = inf.kind === "infection" ? 1.2 : 2.5;
        inf.vel = v();
      }
      continue;
    }

    // Reeling from a hit: slide with the knockback, no moves or attacks
    if (inf.stagger > 0) {
      world.moveBody(inf, inf.knock.x * dt, inf.knock.y * dt, dt, FLOOD_HEIGHT[inf.kind]);
      const decay = Math.max(0, 1 - dt * 7);
      inf.knock.x *= decay;
      inf.knock.y *= decay;
      inf.vel.x = inf.knock.x;
      inf.vel.y = inf.knock.y;
      if (inf.state === "attack") inf.state = "chase";
      continue;
    }
    inf.knock.x = 0;
    inf.knock.y = 0;

    if (inf.kind === "infection" && seekBody(inf, infected, world, dt)) continue;

    // Acquire target — spore-marked hosts are highest priority
    let target: Survivor | null = null;
    let best = Infinity;
    const eye = floodEye(inf);
    for (const s of living) {
      const d = dist(inf.pos, s.pos);
      const visible = d < 900 && world.los(eye, bodyPoint(s, CHEST_HEIGHT));
      const spore = s.bileTimer > 0 ? 0.45 : 1;
      const infecting = s.infection > 40 ? 0.7 : 1;
      const score = inf.kind === "raider" ? d : d * spore * infecting;
      const hear =
        inf.alerted ||
        s.bileTimer > 0 ||
        s.infection > 20 ||
        d < (inf.kind === "infection" ? 280 : inf.kind === "combat" ? 260 : 380) ||
        (visible && d < 780);
      if (!hear) continue;
      if (score < best) {
        best = score;
        target = s;
      }
    }

    const opponent = nearestOpponent(inf, infected, world, Math.min(600, best * (inf.kind === "raider" ? 1.25 : 0.9)));
    if (opponent || inf.kind === "raider") {
      const enemy = opponent ?? target;
      if (enemy) {
        inf.alerted = true;
        if (opponent && inf.kind === "carrier" && dist(inf.pos, opponent.pos) < 70 &&
            Math.abs(inf.elev - opponent.elev) < MELEE_HEIGHT) {
          born.push(...explodeBoomer(inf, survivors, fx));
        } else {
          engageOpponent(inf, enemy, infected, survivors, world, dt, fx, climbOf(inf));
        }
      } else {
        wander(inf, world, dt);
      }
      continue;
    }
    if (inf.kind === "combat") {
      if ((!target || best > 105) && scavengeGun(inf, level.pickups, world, dt)) continue;
      if (target && inf.gun && inf.gun.mag + inf.gun.reserve > 0) {
        const aim = bodyPoint(target, target.state === "incap" ? 16 : CHEST_HEIGHT);
        const muzzle = bodyPoint(inf, FLOOD_HEIGHT.combat * 0.6);
        const d = Math.hypot(dist(inf.pos, target.pos), aim.y - muzzle.y);
        if (d > 58 && d < Math.min(430, WEAPONS[inf.gun.id].range * 0.8) && world.los(muzzle, aim)) {
          inf.alerted = true;
          engageOpponent(inf, target, infected, survivors, world, dt, fx);
          continue;
        }
      }
    }

    if (!target) {
      wander(inf, world, dt);
      continue;
    }

    inf.alerted = true;
    inf.targetId = target.id;
    inf.facing = angleTo(inf.pos, target.pos);
    const d = dist(inf.pos, target.pos);
    const visible = world.los(eye, bodyPoint(target, CHEST_HEIGHT));
    /** Height of the target above this form (negative: below). */
    const dh = target.elev - inf.elev;
    /** Close enough in height for a leap: up a ledge or down off one. */
    const leapable = dh < LEAP_CLIMB + 20 && dh > -260;

    // Infection form — leap onto host
    if (
      inf.kind === "infection" &&
      inf.specialTimer <= 0 &&
      visible &&
      leapable &&
      onGround(inf) &&
      d > 50 &&
      d < 360
    ) {
      const dir = norm(sub(target.pos, inf.pos));
      inf.state = "pounce";
      inf.vel = { x: dir.x * 480, y: dir.y * 480 };
      inf.velY = pounceVelY(dh, d, 480);
      inf.specialTimer = 0.7 + Math.max(0, -dh) / 600;
      continue;
    }

    // Stalker — aggressive pounce pin (not infection convert)
    if (
      inf.kind === "stalker" &&
      inf.specialTimer <= 0 &&
      visible &&
      leapable &&
      onGround(inf) &&
      d > 70 &&
      d < 340
    ) {
      const dir = norm(sub(target.pos, inf.pos));
      inf.state = "pounce";
      inf.vel = { x: dir.x * 440, y: dir.y * 440 };
      inf.velY = pounceVelY(dh, d, 440);
      inf.specialTimer = 0.8 + Math.max(0, -dh) / 600;
      continue;
    }

    // Whip form — tendril grab
    if (
      inf.kind === "whip" &&
      inf.specialTimer <= 0 &&
      visible &&
      Math.abs(dh) < 120 &&
      d > 90 &&
      d < 400
    ) {
      if (target.state === "alive" && !target.pinnedBy && !target.smokedBy) {
        inf.state = "tongue";
        inf.targetId = target.id;
        target.smokedBy = inf.id;
        inf.tongueOrigin = { ...inf.pos };
        inf.tongueLength = d;
        inf.specialTimer = 9;
        continue;
      }
    }

    // Ranged pure — spine volley (keep distance)
    if (inf.kind === "ranged" && visible && inf.specialTimer <= 0 && d > 80 && d < 420) {
      fireFloodSpines(inf, target, world, fx);
      inf.specialTimer = 1.4;
      // Strafe while shooting
      const away = norm(sub(inf.pos, target.pos));
      world.moveBody(inf, away.x * 40 * dt, away.y * 40 * dt, dt, FLOOD_HEIGHT[inf.kind]);
      inf.state = "attack";
      continue;
    }

    // Carrier — rush in and burst near a cluster / marked host
    if (inf.kind === "carrier" && visible && d < 70 && Math.abs(dh) < MELEE_HEIGHT) {
      born.push(...explodeBoomer(inf, survivors, fx));
      continue;
    }

    // Move toward target — Flood packs tight (weak separation)
    const packBonus =
      inf.kind === "combat" || inf.kind === "infection"
        ? 1.15 + Math.min(0.35, countNearbyFlood(infected, inf, 140) * 0.06)
        : 1;
    const sporeBoost = target.bileTimer > 0 ? 1.3 : 1;
    const speedMult =
      (inf.kind === "pure" ? 1 : sporeBoost) * packBonus;
    // Same floor: straight at them. Another floor: waypoints to a ramp,
    // stairs, a drop or (leapers) a ledge.
    const climb = climbOf(inf);
    const goal = world.navStep(inf, inf.nav, target.pos.x, target.pos.y, target.ground, climb, dt);
    if (climb === LEAP_CLIMB && startTraversalLeap(inf, goal, world)) continue;
    const desired = norm(sub(goal, inf.pos));
    let sepX = 0;
    let sepY = 0;
    // Infection forms / combat forms barely separate — swarm pile-on
    const sepScale = inf.kind === "infection" || inf.kind === "combat" ? 0.15 : 0.55;
    for (const other of infected) {
      if (other.id === inf.id || other.state === "dead" || other.state === "exploded") continue;
      if (Math.abs(other.elev - inf.elev) > 40) continue;
      const dd = dist(inf.pos, other.pos);
      if (dd > 0 && dd < inf.radius + other.radius + 4) {
        sepX += (inf.pos.x - other.pos.x) / dd;
        sepY += (inf.pos.y - other.pos.y) / dd;
      }
    }
    const mx = desired.x + sepX * sepScale;
    const my = desired.y + sepY * sepScale;
    const mlen = Math.hypot(mx, my) || 1;
    inf.vel.x = (mx / mlen) * inf.speed * speedMult;
    inf.vel.y = (my / mlen) * inf.speed * speedMult;
    world.moveBody(inf, inf.vel.x * dt, inf.vel.y * dt, dt, FLOOD_HEIGHT[inf.kind], climb);
    inf.state = "chase";

    // Melee — combat forms infect on hit
    const meleeRange =
      inf.kind === "pure" ? 46 : inf.kind === "infection" ? 22 : 30;
    const sameLevel = Math.abs(target.elev - inf.elev) < MELEE_HEIGHT;
    if (d < meleeRange + target.radius && sameLevel && visible && inf.attackCooldown <= 0) {
      if (inf.kind === "infection") {
        addInfection(target, 10, fx);
        damageSurvivor(target, 2, fx, "pod");
        const converted = tryFloodConvert(target, fx);
        if (converted) born.push(converted);
        inf.attackCooldown = 0.4;
      } else if (inf.kind === "combat") {
        // Without its blade arm it can only flail with the tendril
        damageSurvivor(target, inf.armLost ? 3 : 6, fx, "combat");
        addInfection(target, inf.armLost ? 1 : 3, fx);
        inf.attackCooldown = inf.armLost ? 0.8 : 0.55;
      } else if (inf.kind === "stalker") {
        damageSurvivor(target, 11, fx, "stalker");
        addInfection(target, 4, fx);
        inf.attackCooldown = 0.5;
      } else if (inf.kind === "ranged") {
        damageSurvivor(target, 9, fx, "ranged-melee");
        inf.attackCooldown = 0.75;
      } else if (inf.kind === "pure") {
        damageSurvivor(target, 32, fx, "pure");
        addInfection(target, 6, fx);
        inf.attackCooldown = 0.85;
        if (chance(0.4) && target.state === "alive") {
          const knock = norm(sub(target.pos, inf.pos));
          world.moveBody(target, knock.x * 58, knock.y * 58, 0, SURVIVOR_HEIGHT);
        }
      } else {
        damageSurvivor(target, 12, fx, "melee");
        addInfection(target, 2, fx);
        inf.attackCooldown = 0.7;
      }
    }
  }

  // Passive infection tick + conversion check
  for (const s of survivors) {
    if (s.state === "dead") continue;
    if (s.infection >= 100) {
      const converted = tryFloodConvert(s, fx);
      if (converted) born.push(converted);
    }
  }

  return born;
}

/** Shortcuts over broken spans and onto reachable ledges. */
function startTraversalLeap(inf: Infected, goal: NavPoint, world: World): boolean {
  if (!onGround(inf) || (inf.elev < STEP && goal.elev < inf.elev + STEP)) return false;
  const arc = world.floodLeap(inf, goal, FLOOD_HEIGHT[inf.kind]);
  if (!arc || world.walkTest(inf.pos.x, inf.pos.y, inf.elev, goal.x, goal.y, goal.elev, STEP) >= 0) return false;
  inf.leap = { goal, time: arc.time };
  inf.velY = arc.vy;
  inf.state = "chase";
  inf.facing = angleTo(inf.pos, goal);
  return true;
}

function fireFloodSpines(
  inf: Infected,
  target: Survivor,
  world: World,
  fx: CombatFx,
): void {
  const origin = bodyPoint(inf, 36);
  const to = bodyPoint(target, CHEST_HEIGHT);
  if (!world.los(origin, to)) return;
  fx.traces.push({ from: origin, to, life: 0.08 });
  damageSurvivor(target, 8, fx, "spine");
  addInfection(target, 2, fx);
}

function countNearbyFlood(
  infected: Infected[],
  self: Infected,
  radius: number,
): number {
  let n = 0;
  for (const o of infected) {
    if (o.kind === "raider") continue;
    if (o.id === self.id || o.state === "dead" || o.state === "exploded") continue;
    if (dist(self.pos, o.pos) < radius) n++;
  }
  return n;
}

/** Gravity for a form that isn't walking this frame (whip holding a grab). */
function settleForm(inf: Infected, world: World, dt: number): void {
  if (!onGround(inf)) world.settle(inf, dt, FLOOD_HEIGHT[inf.kind]);
}

function wander(inf: Infected, world: World, dt: number): void {
  if (!inf.wanderTarget || chance(0.4 * dt)) {
    inf.wanderTarget = v(
      inf.pos.x + randRange(-160, 160),
      inf.pos.y + randRange(-160, 160),
    );
  }
  const dir = norm(sub(inf.wanderTarget, inf.pos));
  inf.vel.x = dir.x * inf.speed * 0.35;
  inf.vel.y = dir.y * inf.speed * 0.35;
  world.moveBody(inf, inf.vel.x * dt, inf.vel.y * dt, dt, FLOOD_HEIGHT[inf.kind]);
  inf.facing = angleTo(inf.pos, inf.wanderTarget);
  inf.state = "idle";
}

/** How much a bot wants the gun it holds right now (an empty gun counts for nothing). */
function heldRank(bot: Survivor): number {
  const w = WEAPONS[bot.weapon];
  const empty = w.sword ? bot.mag <= 0 : !w.infiniteReserve && bot.mag + bot.reserve <= 0;
  return empty ? 0 : BOT_WEAPON_RANK[bot.weapon];
}

/** A better gun lying close by (and near the player, so bots don't stray). */
export function wantedGun(bot: Survivor, pickups: Pickup[], player: Survivor | undefined): Pickup | null {
  // Judge against the primary, even while the pistol is out
  const other = otherGun(bot);
  let primaryRank = heldRank(bot);
  if (bot.weapon === "pistol" && other) {
    const a = bot.stash[other];
    primaryRank = a && a.mag + a.reserve > 0 ? BOT_WEAPON_RANK[other] : 0;
  }
  let best: Pickup | null = null;
  let bestRank = primaryRank;
  for (const p of pickups) {
    if (p.taken || p.kind !== "weapon" || !p.gun || carries(bot, p.gun)) continue;
    const rank = BOT_WEAPON_RANK[p.gun];
    if (rank <= bestRank) continue;
    if ((p.ammo?.mag ?? 0) + (p.ammo?.reserve ?? 0) <= 0) continue;
    if (dist(bot.pos, p.pos) > 170) continue;
    if (player && player.state !== "dead" && dist(player.pos, p.pos) > 320) continue;
    best = p;
    bestRank = rank;
  }
  return best;
}

export function updateSurvivorBots(
  survivors: Survivor[],
  infected: Infected[],
  world: World,
  level: Level,
  dt: number,
  fx: CombatFx,
  playerCalledHelp: boolean,
  projectiles: Projectile[],
  aiPlaytest: boolean,
): void {
  const player = survivors.find((s) => s.isPlayer);
  const extracting = aiPlaytest && level.doorOpen;
  const livingInf = infected.filter(
    (i) => i.state !== "dead" && i.state !== "exploded",
  );
  const botSlots = survivors.filter((s) => !s.isPlayer);

  for (const bot of survivors) {
    if (bot.isPlayer) continue;
    if (bot.state === "dead") continue;

    if (bot.state === "incap") continue;

    if (bot.pinnedBy || bot.smokedBy) {
      // A latched spore can be meleed off; anything bigger needs a teammate
      if (pinnedBySpore(bot, infected)) melee(bot, world, infected, survivors, fx);
      continue;
    }
    if (bot.healTimer > 0) continue;
    // Mid-lunge: the lunge carries the bot (combat.updateLunge)
    if (bot.lunge) continue;

    // Finish a burst already started (BR)
    if (tickBurst(bot, dt) && bot.burstTarget) {
      tryFire(bot, { mode: "point", aim: bot.burstTarget }, world, infected, survivors, fx, false, true);
    }

    // Out of rounds (or a dead sword battery): fall back on the other gun
    {
      const w = WEAPONS[bot.weapon];
      const dry = w.sword ? bot.mag <= 0 : !w.infiniteReserve && bot.mag + bot.reserve <= 0;
      const other = otherGun(bot);
      if (dry && other) swapTo(bot, other, level.pickups);
      // Prefer the primary over the pistol once it has rounds again
      if (bot.weapon === "pistol" && other) {
        const a = bot.stash[other];
        if (a && a.mag + a.reserve > 0) swapTo(bot, other, level.pickups);
      }
    }
    // Ammo piles top the bots up as they pass (piles aren't used up by bots)
    for (const p of level.pickups) {
      if (p.kind === "ammo" && !p.taken && dist(bot.pos, p.pos) < 50 && Math.abs(p.elev - bot.elev) < 40 &&
          world.los(bodyPoint(bot, 34), { x: p.pos.x, y: p.elev + 8, z: p.pos.y })) {
        refillAmmo(bot);
      }
    }

    const slot = Math.max(0, botSlots.findIndex((b) => b.id === bot.id));

    const needHelp = survivors.find(
      (s) =>
        s.id !== bot.id &&
        s.state !== "dead" &&
        (s.pinnedBy || s.smokedBy || s.state === "incap"),
    );

    const following = !!player && player.state !== "dead";
    const regroup = following && (dist(bot.pos, player.pos) > 220 || Math.abs(bot.ground - player.ground) > 40);
    let moveTarget = player?.pos ?? bot.pos;
    /** Floor the move target stands on (decides whether to path up / down). */
    let moveRef = following ? player!.ground : bot.ground;
    let shootTarget: Infected | null = null;
    let clearingAim = false;

    // Long guns engage from further out
    const held = WEAPONS[bot.weapon];
    let nearest: Infected | null = null;
    let nearestD = held.sword ? 420 : Math.max(420, Math.min(900, held.range * 0.8));
    for (const inf of livingInf) {
      const d = dist(bot.pos, inf.pos);
      if (d < nearestD && seesForm(bot, inf, world)) {
        nearestD = d;
        nearest = inf;
      }
    }

    if (needHelp && (playerCalledHelp || dist(bot.pos, needHelp.pos) < 500)) {
      if (!extracting && player && player.state !== "dead") {
        const flank = followSlotPoint(player, slot);
        const toHelp = norm(sub(needHelp.pos, flank));
        moveTarget = {
          x: needHelp.pos.x - toHelp.x * 36 + (flank.x - player.pos.x) * 0.15,
          y: needHelp.pos.y - toHelp.y * 36 + (flank.y - player.pos.y) * 0.15,
        };
      } else {
        moveTarget = { ...needHelp.pos };
      }
      moveRef = needHelp.ground;
      const sameFloor = Math.abs(needHelp.elev - bot.elev) < 40;
      if (needHelp.state === "incap" && sameFloor && dist(bot.pos, needHelp.pos) < 45) {
        if (!needHelp.beingRevivedBy && world.los(bodyPoint(bot, 34), bodyPoint(needHelp, 18))) {
          beginRevive(bot, needHelp);
        }
      }
      if (needHelp.pinnedBy) {
        const hunter = livingInf.find((i) => i.id === needHelp.pinnedBy);
        if (hunter) shootTarget = hunter;
      } else if (needHelp.smokedBy) {
        const smoker = livingInf.find((i) => i.id === needHelp.smokedBy);
        if (smoker) shootTarget = smoker;
      }
      if (extracting) shootTarget ??= nearest;
    } else if (extracting) {
      const room = level.endSaferoom;
      // Give each bot a destination inside. Formation offsets can land on
      // the wrong side of the bunker wall as the leader turns to shoot.
      moveTarget = { x: room.x + room.w / 2, y: room.y + room.h / 2 + [-60, 60, 120][slot]! };
      moveRef = 0;
      shootTarget = nearest;
    } else if (regroup) {
      shootTarget = nearest;
    } else if (nearest) {
      shootTarget = nearest;
      // Prioritize shooting infection forms latched on allies / carriers
      if (nearestD < 90) {
        const away = norm(sub(bot.pos, nearest.pos));
        if (player && player.state !== "dead") {
          const r = playerRight(playerForward(player));
          const side = slot === 1 ? 1 : -1;
          moveTarget = {
            x: bot.pos.x + away.x * 50 + r.x * side * 55,
            y: bot.pos.y + away.y * 50 + r.y * side * 55,
          };
        } else {
          moveTarget = {
            x: bot.pos.x + away.x * 80,
            y: bot.pos.y + away.y * 80,
          };
        }
        moveRef = bot.ground;
      } else if (nearestD > 200) {
        moveRef = nearest.ground;
        if (player && player.state !== "dead") {
          const f = playerForward(player);
          const r = playerRight(f);
          const side = slot === 1 ? 1 : slot === 0 ? -1 : 0;
          moveTarget = {
            x: nearest.pos.x + r.x * side * 70 - f.x * 40,
            y: nearest.pos.y + r.y * side * 70 - f.y * 40,
          };
        } else {
          moveTarget = { ...nearest.pos };
        }
      } else if (player && player.state !== "dead") {
        moveTarget = followSlotPoint(player, slot);
      }
    } else if (player && player.state !== "dead") {
      moveTarget = followSlotPoint(player, slot);
      if (dist(bot.pos, moveTarget) < 22) moveTarget = bot.pos;
    }

    // Quiet moment: grab a better gun lying nearby
    if (!extracting && !regroup && !needHelp && (!nearest || nearestD > 260)) {
      const gun = wantedGun(bot, level.pickups, player);
      if (gun) {
        moveTarget = gun.pos;
        moveRef = gun.elev;
        if (dist(bot.pos, gun.pos) < 28 && Math.abs(bot.elev - gun.elev) < 24 &&
            world.los(bodyPoint(bot, 32), { x: gun.pos.x, y: gun.elev + 6, z: gun.pos.y })) {
          // Keep the pistol as the backup: drop the primary instead
          const other = otherGun(bot);
          if (bot.weapon === "pistol" && other) swapTo(bot, other, level.pickups);
          takeGun(bot, gun, level.pickups);
        }
      }
    }

    const revivingClose =
      needHelp &&
      needHelp.state === "incap" &&
      needHelp.beingRevivedBy === bot.id &&
      dist(bot.pos, needHelp.pos) < 50;
    if (
      player &&
      player.state === "alive" &&
      !extracting &&
      !revivingClose &&
      blocksPlayerAim(player, bot)
    ) {
      moveTarget = clearAimPoint(player, bot, slot);
      moveRef = bot.ground;
      clearingAim = true;
    }

    // What the target point actually stands on. A slot point beside a
    // player on the deck can hang in the air: then just go to the player.
    let moveGround = world.support(moveTarget.x, moveTarget.y, 10, moveRef + STEP);
    if (Math.abs(moveGround - moveRef) > STEP && following && moveRef === player!.ground) {
      moveTarget = player!.pos;
      moveGround = player!.ground;
    }

    let sepX = 0;
    let sepY = 0;
    for (const other of survivors) {
      if (other.id === bot.id || other.state === "dead") continue;
      if (Math.abs(other.elev - bot.elev) > 40) continue;
      const dd = dist(bot.pos, other.pos);
      const minD = bot.radius + other.radius + 10;
      if (dd > 0 && dd < minD) {
        sepX += (bot.pos.x - other.pos.x) / dd;
        sepY += (bot.pos.y - other.pos.y) / dd;
      }
    }

    if (player && clearingAim) {
      const clear = norm(sub(moveTarget, bot.pos));
      sepX += clear.x * 1.4;
      sepY += clear.y * 1.4;
    }

    // On another floor: waypoints to the ramp / stairs (jumping small ledges)
    const steer = world.navStep(bot, bot.nav, moveTarget.x, moveTarget.y, moveGround, JUMP_CLIMB, dt);
    const pathing = bot.nav.path.length > 0;
    const to = sub(steer, bot.pos);
    const dMove = Math.hypot(to.x, to.y);
    let stepX = 0;
    let stepY = 0;
    if (!revivingClose && (dMove > 8 || (pathing && dMove > 1) || sepX || sepY)) {
      const desired = dMove > 8 || pathing ? norm(to) : { x: 0, y: 0 };
      const mx = desired.x + sepX * 0.85;
      const my = desired.y + sepY * 0.85;
      const mlen = Math.hypot(mx, my) || 1;
      const speed = extracting || regroup ? 220 : clearingAim ? 175 : 145;
      stepX = (mx / mlen) * speed * dt;
      stepY = (my / mlen) * speed * dt;
    }
    world.moveBody(bot, stepX, stepY, 0, SURVIVOR_HEIGHT, JUMP_CLIMB);

    if (shootTarget) {
      bot.facing = angleTo(bot.pos, shootTarget.pos);
      const w = WEAPONS[bot.weapon];
      const d = dist(bot.pos, shootTarget.pos);
      const reach = bot.radius + shootTarget.radius + 20;
      const inReach = Math.abs(shootTarget.elev - bot.elev) < MELEE_HEIGHT;
      if (w.sword) {
        if (d < w.range && inReach) swordSwing(bot, world, infected, survivors, fx);
      } else if (!extracting && !revivingClose && d < reach && inReach && bot.shoveCooldown <= 0 && shootTarget.kind !== "pure") {
        // In your face: melee (lunge, or shove a crowd)
        melee(bot, world, infected, survivors, fx);
      } else if (bot.mag <= 0 && bot.reloadTimer <= 0 && bot.reserve > 0) {
        bot.reloadTimer = w.reloadTime;
      } else if (bot.fireCooldown <= 0 && bot.reloadTimer <= 0) {
        if (chance(w.automatic ? 0.85 : 0.55)) {
          const aim = { x: shootTarget.pos.x, y: torsoCenterY(shootTarget), z: shootTarget.pos.y };
          tryFire(bot, { mode: "point", aim }, world, infected, survivors, fx, false);
        }
      }
      botGrenade(bot, shootTarget, d, livingInf, survivors, projectiles);
    } else if (player) {
      const body = !needHelp && !regroup && !held.sword && infected.find((i) => {
        if (i.corpse?.rise == null || i.corpse.rise > 3 || dist(bot.pos, i.pos) > 150) return false;
        return world.los(bodyPoint(bot, 44), corpseCenter(i));
      });
      if (body) {
        bot.facing = angleTo(bot.pos, body.pos);
        tryFire(bot, { mode: "point", aim: corpseCenter(body) }, world, infected, survivors, fx, false);
      } else {
        bot.facing = angleTo(bot.pos, player.pos);
      }
    }

    if (bot.hp + bot.tempHp < 40 && bot.pills > 0 && chance(0.4 * dt)) {
      bot.pills -= 1;
      bot.tempHp = Math.min(50, bot.tempHp + 50);
    }
  }

  separateSurvivors(survivors, world);
}

/**
 * Bots lob a grenade into a pack of Flood (or stick a plasma on a big form)
 * when it is far enough away and no survivor is near the blast.
 */
export function botGrenade(
  bot: Survivor,
  target: Infected,
  d: number,
  livingInf: Infected[],
  survivors: Survivor[],
  projectiles: Projectile[],
): void {
  if (bot.grenadeCooldown > 0 || d < 160 || d > 420) return;
  if (Math.abs(target.elev - bot.elev) > 60) return; // lobs are aimed for flat ground
  if (bot.frags <= 0 && bot.plasmas <= 0) return;
  const big = target.kind === "pure" || target.kind === "ranged" || target.kind === "whip";
  const pack = livingInf.filter((i) => Math.hypot(dist(i.pos, target.pos), i.elev - target.elev) < 110).length;
  if (pack < 3 && !big) return;
  if (survivors.some((s) => s.state !== "dead" && Math.hypot(dist(s.pos, target.pos), s.elev - target.elev) < 150)) return;
  const kind = bot.plasmas > 0 && (big || bot.frags <= 0) ? "plasma" : "frag";
  const dir = norm(sub(target.pos, bot.pos));
  // Frags roll on after landing; plasmas stick where they land
  const lob = lobSpeed(kind === "frag" ? d * 0.8 : d, BOT_LOB_ELEV);
  throwGrenade(bot, kind, dir, BOT_LOB_ELEV - THROW_LOFT, projectiles, lob);
  bot.grenadeCooldown = 9 + Math.random() * 4;
}
