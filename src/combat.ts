import { sfx } from "./audio";
import {
  dist,
  fromAngle,
  norm,
  randRange,
  scale,
  sub,
  v,
  type Vec2,
} from "./math";
import { losClear, resolveCircleWalls, segmentHitsWall } from "./map";
import type {
  BulletTrace,
  Decal,
  FloatingText,
  Infected,
  Projectile,
  Rect,
  Survivor,
} from "./types";
import { WEAPONS } from "./weapons";
import { createInfected, uid } from "./entities";

export interface CombatFx {
  traces: BulletTrace[];
  decals: Decal[];
  floats: FloatingText[];
  /** Player hit-marker flash timer. */
  hitMarker: number;
}

export function createFx(): CombatFx {
  return { traces: [], decals: [], floats: [], hitMarker: 0 };
}

export function updateFx(fx: CombatFx, dt: number): void {
  for (const t of fx.traces) t.life -= dt;
  for (const d of fx.decals) d.life -= dt;
  for (const f of fx.floats) {
    f.life -= dt;
    f.pos.y -= 18 * dt;
  }
  fx.hitMarker = Math.max(0, fx.hitMarker - dt);
  fx.traces = fx.traces.filter((t) => t.life > 0);
  fx.decals = fx.decals.filter((d) => d.life > 0);
  fx.floats = fx.floats.filter((f) => f.life > 0);
}

export type FireAim =
  | { mode: "point"; aim: Vec2 }
  | {
      mode: "fps";
      origin: { x: number; y: number; z: number };
      yaw: number;
      pitch: number;
    };

/** Hitscan fire. Map uses XZ horizontal (pos.y → world Z). */
export function tryFire(
  shooter: Survivor,
  aim: FireAim | Vec2,
  walls: Rect[],
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
  friendlyFire = true,
): void {
  if (shooter.state !== "alive") return;
  // A latched infection spore doesn't stop you shooting it off; bigger pins do
  if (shooter.smokedBy) return;
  if (shooter.pinnedBy && !pinnedBySpore(shooter, infected)) return;
  if (shooter.healTimer > 0) return;
  if (shooter.reloadTimer > 0) return;
  if (shooter.fireCooldown > 0) return;

  const weapon = WEAPONS[shooter.weapon];
  if (shooter.mag <= 0) {
    if (shooter.isPlayer) sfx.emptyClick();
    startReload(shooter);
    return;
  }

  // BR fires a 3-round burst per trigger pull
  const ammoCost = shooter.weapon === "br" ? Math.min(3, shooter.mag) : 1;
  shooter.mag -= ammoCost;
  // Add (not set) so leftover frame time carries into the next shot and
  // automatic fire keeps its real rate instead of rounding up to whole frames.
  shooter.fireCooldown = Math.max(shooter.fireCooldown, -0.05) + weapon.fireRate;
  sfx.shoot(shooter.weapon, shooter.isPlayer);

  const bloomAdd = weapon.bloomPerShot ?? 0.01;
  const bloomMax = weapon.bloomMax ?? 0.12;
  shooter.bloom = Math.min(bloomMax, shooter.bloom + bloomAdd);
  // Moving / airborne add a little extra cone (Halo accuracy model, light)
  const moving =
    Math.hypot(shooter.vel.x, shooter.vel.y) > 40 || shooter.height > 2;
  const moveBloom = moving ? 0.018 : 0;
  // Aiming down sights and crouching tighten the cone
  const stance = (1 - 0.6 * shooter.ads) * (1 - 0.25 * shooter.crouch);
  const spread = (weapon.spread + shooter.bloom + moveBloom * (1 - 0.7 * shooter.ads)) * stance;

  const fireAim: FireAim =
    "mode" in (aim as FireAim)
      ? (aim as FireAim)
      : { mode: "point", aim: aim as Vec2 };

  // Camera kick: a temporary offset that settles back, so sustained fire
  // doesn't walk your aim up into the sky.
  if (shooter.isPlayer && fireAim.mode === "fps") {
    const kick =
      shooter.weapon === "shotgun"
        ? 0.045
        : shooter.weapon === "sniper"
          ? 0.06
          : shooter.weapon === "magnum" || shooter.weapon === "pistol"
            ? 0.022
            : shooter.weapon === "br"
              ? 0.024
              : 0.009;
    shooter.recoil = Math.min(0.12, shooter.recoil + kick);
  }

  let origin: { x: number; y: number; z: number };
  let baseYaw: number;
  let basePitch: number;

  if (fireAim.mode === "fps") {
    origin = fireAim.origin;
    baseYaw = fireAim.yaw;
    basePitch = fireAim.pitch;
  } else {
    origin = { x: shooter.pos.x, y: 44, z: shooter.pos.y };
    const dx = fireAim.aim.x - shooter.pos.x;
    const dz = fireAim.aim.y - shooter.pos.y;
    baseYaw = Math.atan2(-dx, -dz);
    // Bots aim at the target's body height, not straight ahead at eye level
    // (a level ray passed over every short Flood form).
    const target = infected.find(
      (i) =>
        i.state !== "dead" &&
        i.state !== "exploded" &&
        Math.hypot(i.pos.x - fireAim.aim.x, i.pos.y - fireAim.aim.y) < 24,
    );
    const aimY = target ? infectedHitCenterY(target) : 30;
    basePitch = Math.atan2(aimY - origin.y, Math.max(1, Math.hypot(dx, dz)));
  }

  let scoredHit = false;
  for (let p = 0; p < weapon.pellets; p++) {
    const yaw = baseYaw + randRange(-spread, spread);
    const pitch = basePitch + randRange(-spread * 0.45, spread * 0.45);
    // Three.js camera forward with Euler(pitch, yaw, 0, 'YXZ')
    const cosP = Math.cos(pitch);
    const dir = {
      x: -Math.sin(yaw) * cosP,
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * cosP,
    };
    const end = {
      x: origin.x + dir.x * weapon.range,
      y: origin.y + dir.y * weapon.range,
      z: origin.z + dir.z * weapon.range,
    };

    // Horizontal wall test on XZ projection
    const wallHit = segmentHitsWall(
      origin.x,
      origin.z,
      end.x,
      end.z,
      walls,
    );
    let bestT = wallHit.t;
    let hitPos = {
      x: origin.x + dir.x * weapon.range * bestT,
      y: origin.y + dir.y * weapon.range * bestT,
      z: origin.z + dir.z * weapon.range * bestT,
    };
    // If wall hit, also reject if ray height is above walls
    if (wallHit.hit && hitPos.y > 120) {
      bestT = 1;
      hitPos = { ...end };
    }

    let hitInf: Infected | null = null;
    let hitSurv: Survivor | null = null;

    for (const inf of infected) {
      if (inf.state === "dead" || inf.state === "exploded") continue;
      const chest = {
        x: inf.pos.x,
        y: infectedHitCenterY(inf),
        z: inf.pos.y,
      };
      const t = raySphereT(origin, end, chest, infectedHitRadius(inf));
      if (t !== null && t < bestT) {
        bestT = t;
        hitInf = inf;
        hitSurv = null;
        hitPos = {
          x: origin.x + (end.x - origin.x) * t,
          y: origin.y + (end.y - origin.y) * t,
          z: origin.z + (end.z - origin.z) * t,
        };
      }
    }

    if (friendlyFire) {
      for (const s of survivors) {
        if (s.id === shooter.id || s.state === "dead") continue;
        const chest = { x: s.pos.x, y: 40, z: s.pos.y };
        const t = raySphereT(origin, end, chest, s.radius * 1.1);
        if (t !== null && t < bestT) {
          bestT = t;
          hitSurv = s;
          hitInf = null;
          hitPos = {
            x: origin.x + (end.x - origin.x) * t,
            y: origin.y + (end.y - origin.y) * t,
            z: origin.z + (end.z - origin.z) * t,
          };
        }
      }
    }

    fx.traces.push({ from: { ...origin }, to: { ...hitPos }, life: 0.05 });

    if (hitInf) {
      infected.push(...damageInfected(hitInf, weapon.damage, fx, survivors));
      scoredHit = true;
    } else if (hitSurv) {
      damageSurvivor(hitSurv, Math.ceil(weapon.damage * 0.3), fx, "ff");
    } else {
      fx.decals.push({
        pos: { x: hitPos.x, y: hitPos.z },
        life: 0.35,
        color: "#555",
        radius: 3,
      });
    }
  }
  if (scoredHit && shooter.isPlayer) {
    fx.hitMarker = 0.12;
    sfx.hitMarker();
  }
}

/** Hit-sphere centre height, matched to each form's model. */
export function infectedHitCenterY(inf: Infected): number {
  if (inf.kind === "pure") return 42;
  // Spore body sits at ~1.2 × radius (blob) up to ~2.4 × radius (glow)
  if (inf.kind === "infection") return Math.max(inf.radius, 7) * 1.4;
  return 30;
}

/** Hit-sphere radius; spores get a generous one so they're fair to hit. */
export function infectedHitRadius(inf: Infected): number {
  if (inf.kind === "infection") return Math.max(inf.radius * 1.7, 12);
  return inf.radius * 1.1;
}

/** Is this survivor held by a small infection spore (which they can fight off)? */
export function pinnedBySpore(s: Survivor, infected: Infected[]): Infected | null {
  if (!s.pinnedBy) return null;
  const inf = infected.find((i) => i.id === s.pinnedBy);
  return inf && inf.kind === "infection" && inf.state !== "dead" ? inf : null;
}

/** Halo-style melee: lunge + hard hit. */
export function shove(
  survivor: Survivor,
  walls: Rect[],
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
): void {
  if (survivor.state !== "alive" || survivor.shoveCooldown > 0) return;
  if (survivor.smokedBy) return;
  if (survivor.pinnedBy) {
    // Shove rips a latched spore off and kills it; other pins need help
    const spore = pinnedBySpore(survivor, infected);
    if (!spore) return;
    survivor.shoveCooldown = 0.85;
    if (survivor.isPlayer) {
      sfx.shove();
      fx.hitMarker = 0.14;
      sfx.hitMarker();
    }
    infected.push(...damageInfected(spore, Math.max(WEAPONS.melee.damage, spore.hp), fx, survivors));
    return;
  }
  survivor.shoveCooldown = 0.85;
  if (survivor.isPlayer) sfx.shove();
  const dir = survivor.isPlayer
    ? { x: -Math.sin(survivor.facing), y: -Math.cos(survivor.facing) }
    : fromAngle(survivor.facing, 1);
  const reach = 62;
  const lunge = 34;

  // Melee lunge toward best target in cone
  let best: Infected | null = null;
  let bestD = Infinity;
  for (const inf of infected) {
    if (inf.state === "dead" || inf.state === "exploded") continue;
    const to = sub(inf.pos, survivor.pos);
    const d = Math.hypot(to.x, to.y);
    if (d > reach + inf.radius + 28) continue;
    const nd = norm(to);
    if (nd.x * dir.x + nd.y * dir.y < 0.35) continue;
    if (!losClear(survivor.pos, inf.pos, walls)) continue;
    if (d < bestD) {
      bestD = d;
      best = inf;
    }
  }
  if (best) {
    const nd = norm(sub(best.pos, survivor.pos));
    survivor.pos.x += nd.x * lunge;
    survivor.pos.y += nd.y * lunge;
  } else {
    survivor.pos.x += dir.x * (lunge * 0.45);
    survivor.pos.y += dir.y * (lunge * 0.45);
  }
  {
    const resolved = resolveCircleWalls(
      survivor.pos.x,
      survivor.pos.y,
      survivor.radius,
      walls,
    );
    survivor.pos.x = resolved.x;
    survivor.pos.y = resolved.y;
  }

  for (const inf of infected) {
    if (inf.state === "dead") continue;
    const to = sub(inf.pos, survivor.pos);
    const d = Math.hypot(to.x, to.y);
    if (d > reach + inf.radius) continue;
    const nd = norm(to);
    if (nd.x * dir.x + nd.y * dir.y < 0.15) continue;
    if (!losClear(survivor.pos, inf.pos, walls)) continue;

    const meleeDmg = WEAPONS.melee.damage;
    infected.push(...damageInfected(inf, meleeDmg, fx, survivors));
    if (survivor.isPlayer) {
      fx.hitMarker = 0.14;
      sfx.hitMarker();
    }
    inf.pos.x += nd.x * 56;
    inf.pos.y += nd.y * 56;
    inf.attackCooldown = Math.max(inf.attackCooldown, 0.7);
    if (inf.state === "pounce") {
      inf.state = "chase";
      inf.specialTimer = 2;
    }
    if (inf.state === "pinning") {
      releasePin(inf, survivors);
      inf.state = "chase";
      inf.specialTimer = 2.5;
    }
    if (inf.state === "tongue" && inf.targetId === survivor.id) {
      releaseTongue(inf, survivors);
    }
  }
}

export function startReload(s: Survivor): void {
  const w = WEAPONS[s.weapon];
  if (s.reloadTimer > 0) return;
  if (s.mag >= w.magSize) return;
  if (s.reserve <= 0 && !w.infiniteReserve) return;
  s.reloadTimer = w.reloadTime;
  if (s.isPlayer) sfx.reloadStart();
}

export function finishReload(s: Survivor): void {
  const w = WEAPONS[s.weapon];
  const need = w.magSize - s.mag;
  const take = w.infiniteReserve ? need : Math.min(need, s.reserve);
  s.mag += take;
  if (!w.infiniteReserve) s.reserve -= take;
  s.reloadTimer = 0;
  if (s.isPlayer) sfx.reloadDone();
}

export function damageInfected(
  inf: Infected,
  amount: number,
  fx: CombatFx,
  survivors: Survivor[],
): Infected[] {
  if (inf.state === "dead" || inf.state === "exploded") return [];
  inf.hp -= amount;
  inf.alerted = true;
  sfx.hit();
  fx.floats.push({
    pos: v(inf.pos.x, inf.pos.y - inf.radius),
    text: `${Math.round(amount)}`,
    life: 0.5,
    color: "#ffe08a",
  });
  fx.decals.push({
    pos: { ...inf.pos },
    life: 0.35,
    color: "#3a5a20",
    radius: 6,
  });

  if (inf.hp <= 0) {
    if (inf.kind === "carrier") {
      return explodeBoomer(inf, survivors, fx);
    }
    if (inf.state === "pinning") releasePin(inf, survivors);
    if (inf.state === "tongue") releaseTongue(inf, survivors);
    inf.state = "dead";
  }
  return [];
}

/** Carrier burst: spore-mark survivors + spawn infection forms. */
export function explodeBoomer(
  inf: Infected,
  survivors: Survivor[],
  fx: CombatFx,
): Infected[] {
  inf.state = "exploded";
  sfx.explode();
  inf.hp = 0;
  fx.decals.push({
    pos: { ...inf.pos },
    life: 1.2,
    color: "#6a8a3a",
    radius: 80,
  });
  fx.floats.push({
    pos: v(inf.pos.x, inf.pos.y - 24),
    text: "POD BURST",
    life: 1.1,
    color: "#a0d060",
  });
  for (const s of survivors) {
    if (s.state === "dead") continue;
    if (dist(s.pos, inf.pos) < 100) {
      s.bileTimer = Math.max(s.bileTimer, 14);
      addInfection(s, 28, fx);
      damageSurvivor(s, 6, fx, "spores");
    }
  }
  const pods: Infected[] = [];
  const n = 4 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const pod = createInfected("infection", {
      x: inf.pos.x + Math.cos(a) * 28,
      y: inf.pos.y + Math.sin(a) * 28,
    });
    pod.alerted = true;
    pods.push(pod);
  }
  return pods;
}

export function addInfection(s: Survivor, amount: number, fx: CombatFx): void {
  if (s.state === "dead") return;
  s.infection = Math.min(100, s.infection + amount);
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 26),
    text: `INFECT +${Math.round(amount)}`,
    life: 0.55,
    color: "#8bc34a",
  });
}

/** If infection completes or host dies infected, birth a combat form. */
export function tryFloodConvert(
  s: Survivor,
  fx: CombatFx,
  force = false,
): Infected | null {
  if (s.state === "dead" && !force && s.infection < 25) return null;
  if (!force && s.infection < 100) return null;
  if (s.state !== "dead") {
    killSurvivor(s, fx);
  }
  s.infection = 0; // consumed — prevents double convert
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 32),
    text: "COMBAT FORM",
    life: 1.6,
    color: "#c5e1a5",
  });
  fx.decals.push({
    pos: { ...s.pos },
    life: 1.4,
    color: "#4a6a28",
    radius: 36,
  });
  const born = createInfected("combat", { ...s.pos });
  born.alerted = true;
  born.hp = Math.floor(born.maxHp * 1.15);
  return born;
}

export function damageSurvivor(
  s: Survivor,
  amount: number,
  fx: CombatFx,
  _reason: string,
): void {
  if (s.state === "dead") return;

  if (s.state === "incap") {
    s.incapHp -= amount;
    fx.floats.push({
      pos: v(s.pos.x, s.pos.y - 20),
      text: `${Math.round(amount)}`,
      life: 0.45,
      color: "#ff6b5a",
    });
    if (s.incapHp <= 0) {
      killSurvivor(s, fx);
    }
    return;
  }

  s.shieldDelay = 4.2;
  let left = amount;

  // Overshield (pills) → energy shields → health (Halo order)
  if (s.tempHp > 0 && left > 0) {
    const absorb = Math.min(s.tempHp, left);
    s.tempHp -= absorb;
    left -= absorb;
  }
  if (s.shield > 0 && left > 0) {
    const before = s.shield;
    const absorb = Math.min(s.shield, left);
    s.shield -= absorb;
    left -= absorb;
    if (before > 0 && s.shield <= 0 && s.isPlayer) sfx.shieldBreak();
  }
  if (left > 0) {
    s.hp -= left;
    if (s.isPlayer) sfx.hurt();
  } else if (s.isPlayer) {
    sfx.shieldHit();
  }

  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 20),
    text: `${Math.round(amount)}`,
    life: 0.4,
    color: s.shield > 0 ? "#7ec8ff" : "#ff6b5a",
  });

  if (s.hp <= 0) {
    incapSurvivor(s, fx);
  }
}

export function incapSurvivor(s: Survivor, fx: CombatFx): void {
  s.hp = 0;
  s.shield = 0;
  s.shieldDelay = 0;
  s.tempHp = 0;
  s.bloom = 0;
  s.state = "incap";
  s.incapHp = s.maxIncapHp;
  s.bleedTimer = 45;
  s.reviveProgress = 0;
  s.healTimer = 0;
  s.reloadTimer = 0;
  if (s.isPlayer) sfx.incap();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 28),
    text: "INCAP",
    life: 1.2,
    color: "#ff4444",
  });
}

export function killSurvivor(s: Survivor, fx: CombatFx): void {
  s.state = "dead";
  s.hp = 0;
  s.incapHp = 0;
  s.pinnedBy = null;
  s.smokedBy = null;
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 28),
    text: s.infection >= 25 ? "INFECTED" : "DEAD",
    life: 1.5,
    color: s.infection >= 25 ? "#8bc34a" : "#aa2222",
  });
}

export function beginRevive(reviver: Survivor, target: Survivor): void {
  if (reviver.state !== "alive") return;
  if (target.state !== "incap") return;
  if (reviver.pinnedBy || reviver.smokedBy) return;
  if (dist(reviver.pos, target.pos) > 48) return;
  target.beingRevivedBy = reviver.id;
}

export function updateRevive(
  reviver: Survivor,
  target: Survivor,
  dt: number,
  fx: CombatFx,
): void {
  if (target.beingRevivedBy !== reviver.id) return;
  if (reviver.state !== "alive" || target.state !== "incap") {
    target.beingRevivedBy = null;
    target.reviveProgress = 0;
    return;
  }
  if (dist(reviver.pos, target.pos) > 52) {
    target.beingRevivedBy = null;
    target.reviveProgress = 0;
    return;
  }
  target.reviveProgress += dt / 5; // 5 seconds
  if (target.reviveProgress >= 1) {
    target.state = "alive";
    target.hp = 30;
    target.shield = Math.floor(target.maxShield * 0.35);
    target.shieldDelay = 0;
    target.tempHp = 0;
    target.bloom = 0;
    target.incapHp = target.maxIncapHp;
    target.bleedTimer = 0;
    target.reviveProgress = 0;
    target.beingRevivedBy = null;
    fx.floats.push({
      pos: v(target.pos.x, target.pos.y - 24),
      text: "REVIVED",
      life: 1,
      color: "#7dcea0",
    });
  }
}

export function useMedkit(s: Survivor, fx: CombatFx): boolean {
  if (s.state !== "alive" || s.medkits <= 0) return false;
  if (s.healTimer > 0) return false;
  if (s.hp >= s.maxHp && s.tempHp <= 0) return false;
  s.medkits -= 1;
  s.healTimer = 4;
  s.healTarget = "self";
  s.reloadTimer = 0;
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "HEALING…",
    life: 0.8,
    color: "#7dcea0",
  });
  return true;
}

export function finishHeal(s: Survivor, fx: CombatFx): void {
  s.hp = s.maxHp;
  s.tempHp = 0;
  s.healTimer = 0;
  s.healTarget = null;
  if (s.isPlayer) sfx.heal();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "HEALED",
    life: 0.9,
    color: "#7dcea0",
  });
}

export function usePills(s: Survivor, fx: CombatFx): boolean {
  if (s.state !== "alive" || s.pills <= 0) return false;
  s.pills -= 1;
  // Halo overshield — stacks on top of energy shields
  s.tempHp = Math.min(50, s.tempHp + 50);
  if (s.isPlayer) sfx.heal();
  fx.floats.push({
    pos: v(s.pos.x, s.pos.y - 22),
    text: "+OVERSHIELD",
    life: 0.8,
    color: "#8fd0ff",
  });
  return true;
}

export function throwUtility(
  s: Survivor,
  kind: "pipe" | "molotov",
  aim: Vec2,
  projectiles: Projectile[],
): boolean {
  if (s.state !== "alive") return false;
  if (kind === "pipe" && s.pipes <= 0) return false;
  if (kind === "molotov" && s.molotovs <= 0) return false;
  if (kind === "pipe") s.pipes -= 1;
  else s.molotovs -= 1;

  const dir = norm(sub(aim, s.pos));
  projectiles.push({
    id: uid("proj"),
    kind,
    pos: v(s.pos.x + dir.x * 20, s.pos.y + dir.y * 20),
    vel: scale(dir, kind === "pipe" ? 280 : 260),
    life: kind === "pipe" ? 2.2 : 0.9,
    radius: 8,
    ownerId: s.id,
  });
  return true;
}

export function releasePin(inf: Infected, survivors: Survivor[]): void {
  if (inf.targetId) {
    const s = survivors.find((x) => x.id === inf.targetId);
    if (s && s.pinnedBy === inf.id) s.pinnedBy = null;
  }
  inf.targetId = null;
  inf.state = "chase";
}

export function releaseTongue(inf: Infected, survivors: Survivor[]): void {
  if (inf.targetId) {
    const s = survivors.find((x) => x.id === inf.targetId);
    if (s && s.smokedBy === inf.id) {
      s.smokedBy = null;
    }
  }
  inf.targetId = null;
  inf.tongueOrigin = null;
  inf.tongueLength = 0;
  inf.state = "chase";
  inf.specialTimer = 3;
}

function raySphereT(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  center: { x: number; y: number; z: number },
  radius: number,
): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const fx = from.x - center.x;
  const fy = from.y - center.y;
  const fz = from.z - center.z;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  let disc = b * b - 4 * a * c;
  if (disc < 0 || a === 0) return null;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

export function applyExplosion(
  pos: Vec2,
  radius: number,
  damage: number,
  infected: Infected[],
  survivors: Survivor[],
  fx: CombatFx,
  fire = false,
): void {
  sfx.explode();
  fx.decals.push({
    pos: { ...pos },
    life: fire ? 3 : 0.8,
    color: fire ? "#d4782a" : "#d4d4d4",
    radius,
  });
  const born: Infected[] = [];
  for (const inf of infected) {
    if (inf.state === "dead") continue;
    const d = dist(inf.pos, pos);
    if (d < radius + inf.radius) {
      const falloff = 1 - d / (radius + inf.radius);
      born.push(...damageInfected(inf, damage * falloff, fx, survivors));
    }
  }
  infected.push(...born);
  for (const s of survivors) {
    if (s.state === "dead") continue;
    const d = dist(s.pos, pos);
    if (d < radius * 0.7) {
      damageSurvivor(s, damage * 0.25, fx, "explosion");
    }
  }
}
