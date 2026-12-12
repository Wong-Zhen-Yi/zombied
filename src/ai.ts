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
import { losClear, resolveCircleWalls, separateSurvivors } from "./map";
import {
  addInfection,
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
import { BOT_LOB_ELEV, lobSpeed, THROW_LOFT, throwGrenade } from "./grenades";
import { carries, otherGun, refillAmmo, swapTo, takeGun } from "./loadout";
import type { Infected, Level, Pickup, Projectile, Rect, Survivor } from "./types";
import { BOT_WEAPON_RANK, WEAPONS } from "./weapons";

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
  if (player.state === "dead" || player.state === "incap") return false;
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
  _level: Level,
  walls: Rect[],
  dt: number,
  fx: CombatFx,
): Infected[] {
  const living = survivors.filter((s) => s.state !== "dead");
  const born: Infected[] = [];

  // Hive mind — one alerted Flood wakes neighbors
  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    if (!inf.alerted) continue;
    for (const other of infected) {
      if (other.id === inf.id || other.alerted) continue;
      if (other.state === "dead" || other.state === "exploded") continue;
      if (dist(inf.pos, other.pos) < 420) other.alerted = true;
    }
  }

  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    inf.attackCooldown = Math.max(0, inf.attackCooldown - dt);
    inf.specialTimer = Math.max(0, inf.specialTimer - dt);
    inf.stagger = Math.max(0, inf.stagger - dt);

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
      victim.pos.x += dir.x * 60 * dt;
      victim.pos.y += dir.y * 60 * dt;
      const resolved = resolveCircleWalls(
        victim.pos.x,
        victim.pos.y,
        victim.radius,
        walls,
      );
      victim.pos.x = resolved.x;
      victim.pos.y = resolved.y;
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
      inf.pos.x += inf.vel.x * dt;
      inf.pos.y += inf.vel.y * dt;
      const resolved = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
      inf.pos.x = resolved.x;
      inf.pos.y = resolved.y;
      for (const s of living) {
        if (s.state !== "alive") continue;
        if (s.pinnedBy || s.smokedBy) continue;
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
      inf.pos.x += inf.knock.x * dt;
      inf.pos.y += inf.knock.y * dt;
      const resolved = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
      inf.pos.x = resolved.x;
      inf.pos.y = resolved.y;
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

    // Acquire target — spore-marked hosts are highest priority
    let target: Survivor | null = null;
    let best = Infinity;
    for (const s of living) {
      const d = dist(inf.pos, s.pos);
      const visible = losClear(inf.pos, s.pos, walls);
      const spore = s.bileTimer > 0 ? 0.45 : 1;
      const infecting = s.infection > 40 ? 0.7 : 1;
      const score = d * spore * infecting;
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

    if (!target) {
      wander(inf, walls, dt);
      continue;
    }

    inf.alerted = true;
    inf.targetId = target.id;
    inf.facing = angleTo(inf.pos, target.pos);
    const d = dist(inf.pos, target.pos);
    const visible = losClear(inf.pos, target.pos, walls);

    // Infection form — leap onto host
    if (
      inf.kind === "infection" &&
      inf.specialTimer <= 0 &&
      visible &&
      d > 50 &&
      d < 360
    ) {
      const dir = norm(sub(target.pos, inf.pos));
      inf.state = "pounce";
      inf.vel = { x: dir.x * 480, y: dir.y * 480 };
      inf.specialTimer = 0.7;
      continue;
    }

    // Stalker — aggressive pounce pin (not infection convert)
    if (
      inf.kind === "stalker" &&
      inf.specialTimer <= 0 &&
      visible &&
      d > 70 &&
      d < 340
    ) {
      const dir = norm(sub(target.pos, inf.pos));
      inf.state = "pounce";
      inf.vel = { x: dir.x * 440, y: dir.y * 440 };
      inf.specialTimer = 0.8;
      continue;
    }

    // Whip form — tendril grab
    if (
      inf.kind === "whip" &&
      inf.specialTimer <= 0 &&
      visible &&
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
      fireFloodSpines(inf, target, walls, fx);
      inf.specialTimer = 1.4;
      // Strafe while shooting
      const away = norm(sub(inf.pos, target.pos));
      inf.pos.x += away.x * 40 * dt;
      inf.pos.y += away.y * 40 * dt;
      const resolvedR = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
      inf.pos.x = resolvedR.x;
      inf.pos.y = resolvedR.y;
      inf.state = "attack";
      continue;
    }

    // Carrier — rush in and burst near a cluster / marked host
    if (inf.kind === "carrier" && visible && d < 70) {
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
    const desired = norm(sub(target.pos, inf.pos));
    let sepX = 0;
    let sepY = 0;
    // Infection forms / combat forms barely separate — swarm pile-on
    const sepScale = inf.kind === "infection" || inf.kind === "combat" ? 0.15 : 0.55;
    for (const other of infected) {
      if (other.id === inf.id || other.state === "dead") continue;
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
    inf.pos.x += inf.vel.x * dt;
    inf.pos.y += inf.vel.y * dt;
    const resolved = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
    inf.pos.x = resolved.x;
    inf.pos.y = resolved.y;
    inf.state = "chase";

    // Melee — combat forms infect on hit
    const meleeRange =
      inf.kind === "pure" ? 46 : inf.kind === "infection" ? 22 : 30;
    if (d < meleeRange + target.radius && inf.attackCooldown <= 0) {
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
          target.pos.x += knock.x * 58;
          target.pos.y += knock.y * 58;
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

function fireFloodSpines(
  inf: Infected,
  target: Survivor,
  walls: Rect[],
  fx: CombatFx,
): void {
  if (!losClear(inf.pos, target.pos, walls)) return;
  const origin = { x: inf.pos.x, y: 36, z: inf.pos.y };
  const to = {
    x: target.pos.x,
    y: 40,
    z: target.pos.y,
  };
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
    if (o.id === self.id || o.state === "dead" || o.state === "exploded") continue;
    if (dist(self.pos, o.pos) < radius) n++;
  }
  return n;
}

function wander(inf: Infected, walls: Rect[], dt: number): void {
  if (!inf.wanderTarget || chance(0.4 * dt)) {
    inf.wanderTarget = v(
      inf.pos.x + randRange(-160, 160),
      inf.pos.y + randRange(-160, 160),
    );
  }
  const dir = norm(sub(inf.wanderTarget, inf.pos));
  inf.vel.x = dir.x * inf.speed * 0.35;
  inf.vel.y = dir.y * inf.speed * 0.35;
  inf.pos.x += inf.vel.x * dt;
  inf.pos.y += inf.vel.y * dt;
  const resolved = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
  inf.pos.x = resolved.x;
  inf.pos.y = resolved.y;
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
function wantedGun(bot: Survivor, pickups: Pickup[], player: Survivor | undefined): Pickup | null {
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
  walls: Rect[],
  level: Level,
  dt: number,
  fx: CombatFx,
  playerCalledHelp: boolean,
  projectiles: Projectile[],
): void {
  const player = survivors.find((s) => s.isPlayer);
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
      if (pinnedBySpore(bot, infected)) melee(bot, walls, infected, survivors, fx);
      continue;
    }
    if (bot.healTimer > 0) continue;
    // Mid-lunge: the lunge carries the bot (combat.updateLunge)
    if (bot.lunge) continue;

    // Finish a burst already started (BR)
    if (tickBurst(bot, dt) && bot.burstTarget) {
      tryFire(bot, bot.burstTarget, walls, infected, survivors, fx, false, true);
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
      if (p.kind === "ammo" && !p.taken && dist(bot.pos, p.pos) < 50) refillAmmo(bot);
    }

    const slot = Math.max(0, botSlots.findIndex((b) => b.id === bot.id));

    const needHelp = survivors.find(
      (s) =>
        s.id !== bot.id &&
        s.state !== "dead" &&
        (s.pinnedBy || s.smokedBy || s.state === "incap"),
    );

    let moveTarget = player?.pos ?? bot.pos;
    let shootTarget: { x: number; y: number } | null = null;
    let clearingAim = false;

    // Long guns engage from further out
    const held = WEAPONS[bot.weapon];
    let nearest: Infected | null = null;
    let nearestD = held.sword ? 420 : Math.max(420, Math.min(900, held.range * 0.8));
    for (const inf of livingInf) {
      const d = dist(bot.pos, inf.pos);
      if (d < nearestD && losClear(bot.pos, inf.pos, walls)) {
        nearestD = d;
        nearest = inf;
      }
    }

    if (needHelp && (playerCalledHelp || dist(bot.pos, needHelp.pos) < 500)) {
      if (player && player.state !== "dead") {
        const flank = followSlotPoint(player, slot);
        const toHelp = norm(sub(needHelp.pos, flank));
        moveTarget = {
          x: needHelp.pos.x - toHelp.x * 36 + (flank.x - player.pos.x) * 0.15,
          y: needHelp.pos.y - toHelp.y * 36 + (flank.y - player.pos.y) * 0.15,
        };
      } else {
        moveTarget = { ...needHelp.pos };
      }
      if (needHelp.state === "incap" && dist(bot.pos, needHelp.pos) < 45) {
        needHelp.beingRevivedBy = bot.id;
      }
      if (needHelp.pinnedBy) {
        const hunter = livingInf.find((i) => i.id === needHelp.pinnedBy);
        if (hunter) shootTarget = hunter.pos;
      } else if (needHelp.smokedBy) {
        const smoker = livingInf.find((i) => i.id === needHelp.smokedBy);
        if (smoker) shootTarget = smoker.pos;
      }
    } else if (nearest) {
      shootTarget = nearest.pos;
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
      } else if (nearestD > 200) {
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
    if (!needHelp && (!nearest || nearestD > 260)) {
      const gun = wantedGun(bot, level.pickups, player);
      if (gun) {
        moveTarget = gun.pos;
        if (dist(bot.pos, gun.pos) < 28) {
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
      !revivingClose &&
      blocksPlayerAim(player, bot)
    ) {
      moveTarget = clearAimPoint(player, bot, slot);
      clearingAim = true;
    }

    let sepX = 0;
    let sepY = 0;
    for (const other of survivors) {
      if (other.id === bot.id || other.state === "dead") continue;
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

    const to = sub(moveTarget, bot.pos);
    const dMove = Math.hypot(to.x, to.y);
    if (dMove > 8 || sepX || sepY) {
      const desired = dMove > 8 ? norm(to) : { x: 0, y: 0 };
      const mx = desired.x + sepX * 0.85;
      const my = desired.y + sepY * 0.85;
      const mlen = Math.hypot(mx, my) || 1;
      const speed = clearingAim ? 175 : 145;
      bot.pos.x += (mx / mlen) * speed * dt;
      bot.pos.y += (my / mlen) * speed * dt;
    }
    const resolved = resolveCircleWalls(bot.pos.x, bot.pos.y, bot.radius, walls);
    bot.pos.x = resolved.x;
    bot.pos.y = resolved.y;

    if (shootTarget) {
      bot.facing = angleTo(bot.pos, shootTarget);
      const w = WEAPONS[bot.weapon];
      const targetInf = livingInf.find((i) => i.pos === shootTarget) ?? null;
      const d = dist(bot.pos, shootTarget);
      const reach = bot.radius + (targetInf?.radius ?? 12) + 20;
      if (w.sword) {
        if (d < w.range) swordSwing(bot, walls, infected, survivors, fx);
      } else if (d < reach && bot.shoveCooldown <= 0 && targetInf && targetInf.kind !== "pure") {
        // In your face: melee (lunge, or shove a crowd)
        melee(bot, walls, infected, survivors, fx);
      } else if (bot.mag <= 0 && bot.reloadTimer <= 0 && bot.reserve > 0) {
        bot.reloadTimer = w.reloadTime;
      } else if (bot.fireCooldown <= 0 && bot.reloadTimer <= 0) {
        if (chance(w.automatic ? 0.85 : 0.55)) {
          tryFire(bot, shootTarget, walls, infected, survivors, fx, false);
        }
      }
      if (targetInf) botGrenade(bot, targetInf, d, livingInf, survivors, projectiles);
    } else if (player) {
      bot.facing = angleTo(bot.pos, player.pos);
    }

    if (bot.hp + bot.tempHp < 40 && bot.pills > 0 && chance(0.4 * dt)) {
      bot.pills -= 1;
      bot.tempHp = Math.min(50, bot.tempHp + 50);
    }
  }

  separateSurvivors(survivors, walls);
}

/**
 * Bots lob a grenade into a pack of Flood (or stick a plasma on a big form)
 * when it is far enough away and no survivor is near the blast.
 */
function botGrenade(
  bot: Survivor,
  target: Infected,
  d: number,
  livingInf: Infected[],
  survivors: Survivor[],
  projectiles: Projectile[],
): void {
  if (bot.grenadeCooldown > 0 || d < 160 || d > 420) return;
  if (bot.frags <= 0 && bot.plasmas <= 0) return;
  const big = target.kind === "pure" || target.kind === "ranged" || target.kind === "whip";
  const pack = livingInf.filter((i) => dist(i.pos, target.pos) < 110).length;
  if (pack < 3 && !big) return;
  if (survivors.some((s) => s.state !== "dead" && dist(s.pos, target.pos) < 150)) return;
  const kind = bot.plasmas > 0 && (big || bot.frags <= 0) ? "plasma" : "frag";
  const dir = norm(sub(target.pos, bot.pos));
  // Frags roll on after landing; plasmas stick where they land
  const lob = lobSpeed(kind === "frag" ? d * 0.8 : d, BOT_LOB_ELEV);
  throwGrenade(bot, kind, dir, BOT_LOB_ELEV - THROW_LOFT, projectiles, lob);
  bot.grenadeCooldown = 9 + Math.random() * 4;
}
