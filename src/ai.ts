import {
  angleTo,
  chance,
  dist,
  norm,
  randRange,
  sub,
  v,
} from "./math";
import { losClear, resolveCircleWalls } from "./map";
import {
  damageSurvivor,
  explodeBoomer,
  releasePin,
  releaseTongue,
  tryFire,
  type CombatFx,
} from "./combat";
import type { Infected, Level, Rect, Survivor } from "./types";
import { WEAPONS } from "./weapons";

export function updateInfectedAi(
  infected: Infected[],
  survivors: Survivor[],
  _level: Level,
  walls: Rect[],
  dt: number,
  fx: CombatFx,
): void {
  const living = survivors.filter((s) => s.state !== "dead");

  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    inf.attackCooldown = Math.max(0, inf.attackCooldown - dt);
    inf.specialTimer = Math.max(0, inf.specialTimer - dt);

    // Maintain pins / tongues
    if (inf.state === "pinning" && inf.targetId) {
      const victim = living.find((s) => s.id === inf.targetId);
      if (!victim || victim.state === "dead") {
        releasePin(inf, survivors);
        continue;
      }
      inf.pos.x = victim.pos.x;
      inf.pos.y = victim.pos.y - 8;
      if (inf.attackCooldown <= 0) {
        damageSurvivor(victim, inf.kind === "tank" ? 24 : 10, fx, "pin");
        inf.attackCooldown = 0.55;
      }
      continue;
    }

    if (inf.state === "tongue" && inf.targetId) {
      const victim = living.find((s) => s.id === inf.targetId);
      if (!victim || victim.state === "dead") {
        releaseTongue(inf, survivors);
        continue;
      }
      // Drag toward smoker
      const dir = norm(sub(inf.pos, victim.pos));
      victim.pos.x += dir.x * 55 * dt;
      victim.pos.y += dir.y * 55 * dt;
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
        damageSurvivor(victim, 6, fx, "tongue");
        inf.attackCooldown = 0.7;
      }
      if (inf.tongueLength < 40) {
        // Close enough — claw
        damageSurvivor(victim, 8, fx, "smoker-melee");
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
        if (dist(inf.pos, s.pos) < inf.radius + s.radius + 4) {
          inf.state = "pinning";
          inf.targetId = s.id;
          s.pinnedBy = inf.id;
          damageSurvivor(s, 12, fx, "pounce");
          break;
        }
      }
      inf.specialTimer -= dt;
      if (inf.specialTimer <= 0 && inf.state === "pounce") {
        inf.state = "chase";
        inf.specialTimer = 2.5;
        inf.vel = v();
      }
      continue;
    }

    // Acquire target
    let target: Survivor | null = null;
    let best = Infinity;
    for (const s of living) {
      const d = dist(inf.pos, s.pos);
      const visible = losClear(inf.pos, s.pos, walls);
      const bilePriority = s.bileTimer > 0 ? 0.55 : 1;
      const score = d * bilePriority;
      const hear =
        inf.alerted ||
        s.bileTimer > 0 ||
        d < (inf.kind === "common" ? 220 : 360) ||
        (visible && d < 700);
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

    if (inf.kind === "hunter" && inf.specialTimer <= 0 && visible && d > 80 && d < 320) {
      const dir = norm(sub(target.pos, inf.pos));
      inf.state = "pounce";
      inf.vel = { x: dir.x * 420, y: dir.y * 420 };
      inf.specialTimer = 0.85;
      continue;
    }

    if (inf.kind === "smoker" && inf.specialTimer <= 0 && visible && d > 90 && d < 380) {
      if (target.state === "alive" && !target.pinnedBy && !target.smokedBy) {
        inf.state = "tongue";
        inf.targetId = target.id;
        target.smokedBy = inf.id;
        inf.tongueOrigin = { ...inf.pos };
        inf.tongueLength = d;
        inf.specialTimer = 8;
        continue;
      }
    }

    if (inf.kind === "boomer" && d < 55 && visible) {
      explodeBoomer(inf, survivors, fx);
      continue;
    }

    // Move toward target
    const speedMult =
      inf.kind === "tank" ? 1 : target.bileTimer > 0 ? 1.25 : 1;
    const desired = norm(sub(target.pos, inf.pos));
    // Simple separation
    let sepX = 0;
    let sepY = 0;
    for (const other of infected) {
      if (other.id === inf.id || other.state === "dead") continue;
      const dd = dist(inf.pos, other.pos);
      if (dd > 0 && dd < inf.radius + other.radius + 6) {
        sepX += (inf.pos.x - other.pos.x) / dd;
        sepY += (inf.pos.y - other.pos.y) / dd;
      }
    }
    const mx = desired.x + sepX * 0.6;
    const my = desired.y + sepY * 0.6;
    const mlen = Math.hypot(mx, my) || 1;
    inf.vel.x = (mx / mlen) * inf.speed * speedMult;
    inf.vel.y = (my / mlen) * inf.speed * speedMult;
    inf.pos.x += inf.vel.x * dt;
    inf.pos.y += inf.vel.y * dt;
    const resolved = resolveCircleWalls(inf.pos.x, inf.pos.y, inf.radius, walls);
    inf.pos.x = resolved.x;
    inf.pos.y = resolved.y;
    inf.state = "chase";

    // Melee
    const meleeRange = inf.kind === "tank" ? 42 : 28;
    if (d < meleeRange + target.radius && inf.attackCooldown <= 0) {
      if (target.pinnedBy || target.smokedBy) {
        // still hit
      }
      const dmg =
        inf.kind === "tank" ? 28 : inf.kind === "common" ? 5 : 12;
      damageSurvivor(target, dmg, fx, "melee");
      inf.attackCooldown = inf.kind === "tank" ? 0.9 : 0.7;
      if (inf.kind === "tank" && chance(0.35) && target.state === "alive") {
        const knock = norm(sub(target.pos, inf.pos));
        target.pos.x += knock.x * 50;
        target.pos.y += knock.y * 50;
      }
    }
  }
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

export function updateSurvivorBots(
  survivors: Survivor[],
  infected: Infected[],
  walls: Rect[],
  level: Level,
  dt: number,
  fx: CombatFx,
  playerCalledHelp: boolean,
): void {
  const player = survivors.find((s) => s.isPlayer);
  const livingInf = infected.filter(
    (i) => i.state !== "dead" && i.state !== "exploded",
  );

  for (const bot of survivors) {
    if (bot.isPlayer) continue;
    if (bot.state === "dead") continue;

    // Incap: wait for revive
    if (bot.state === "incap") continue;

    if (bot.pinnedBy || bot.smokedBy) continue;
    if (bot.healTimer > 0) continue;

    // Help pinned / smoked teammates first
    const needHelp = survivors.find(
      (s) =>
        s.id !== bot.id &&
        s.state !== "dead" &&
        (s.pinnedBy || s.smokedBy || s.state === "incap"),
    );

    let moveTarget = player?.pos ?? bot.pos;
    let shootTarget: { x: number; y: number } | null = null;

    // Engage nearest threat
    let nearest: Infected | null = null;
    let nearestD = 420;
    for (const inf of livingInf) {
      const d = dist(bot.pos, inf.pos);
      if (d < nearestD && losClear(bot.pos, inf.pos, walls)) {
        nearestD = d;
        nearest = inf;
      }
    }

    if (needHelp && (playerCalledHelp || dist(bot.pos, needHelp.pos) < 500)) {
      moveTarget = needHelp.pos;
      if (needHelp.state === "incap" && dist(bot.pos, needHelp.pos) < 45) {
        needHelp.beingRevivedBy = bot.id;
      }
      // Shoot the pin/smoke source
      if (needHelp.pinnedBy) {
        const hunter = livingInf.find((i) => i.id === needHelp.pinnedBy);
        if (hunter) shootTarget = hunter.pos;
      } else if (needHelp.smokedBy) {
        const smoker = livingInf.find((i) => i.id === needHelp.smokedBy);
        if (smoker) shootTarget = smoker.pos;
      }
    } else if (nearest) {
      shootTarget = nearest.pos;
      if (nearestD < 90) {
        // Back up
        const away = norm(sub(bot.pos, nearest.pos));
        moveTarget = {
          x: bot.pos.x + away.x * 80,
          y: bot.pos.y + away.y * 80,
        };
      } else if (nearestD > 200) {
        moveTarget = nearest.pos;
      } else if (player && player.state !== "dead") {
        moveTarget = player.pos;
      }
    } else if (player && player.state !== "dead") {
      // Follow player, stay ahead toward end saferoom a bit
      const ahead = level.endSaferoom.x > player.pos.x ? 40 : -20;
      moveTarget = { x: player.pos.x + ahead, y: player.pos.y };
      if (dist(bot.pos, player.pos) < 70) moveTarget = bot.pos;
    }

    // Movement
    const to = sub(moveTarget, bot.pos);
    const dMove = Math.hypot(to.x, to.y);
    if (dMove > 8) {
      const dir = norm(to);
      const speed = 145;
      bot.pos.x += dir.x * speed * dt;
      bot.pos.y += dir.y * speed * dt;
    }
    const resolved = resolveCircleWalls(bot.pos.x, bot.pos.y, bot.radius, walls);
    bot.pos.x = resolved.x;
    bot.pos.y = resolved.y;

    if (shootTarget) {
      bot.facing = angleTo(bot.pos, shootTarget);
      const w = WEAPONS[bot.weapon];
      if (bot.mag <= 0 && bot.reloadTimer <= 0 && bot.reserve > 0) {
        bot.reloadTimer = w.reloadTime;
      } else if (bot.fireCooldown <= 0 && bot.reloadTimer <= 0) {
        if (chance(w.automatic ? 0.85 : 0.55)) {
          tryFire(bot, shootTarget, walls, infected, survivors, fx, false);
        }
      }
    } else if (player) {
      bot.facing = angleTo(bot.pos, player.pos);
    }

    // Auto pills if low
    if (bot.hp + bot.tempHp < 40 && bot.pills > 0 && chance(0.4 * dt)) {
      bot.pills -= 1;
      bot.tempHp = Math.min(50, bot.tempHp + 50);
    }
  }
}
