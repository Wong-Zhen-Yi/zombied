import { chance, randInt, randRange, v } from "./math";
import { createInfected } from "./entities";
import { armHostile } from "./hostiles";
import { pointInRect } from "./map";
import type { DirectorState, Infected, Level, NavPoint, Survivor } from "./types";
import { bodyPoint } from "./world";

export function createDirector(): DirectorState {
  return {
    intensity: 0.2,
    calmTimer: 6,
    buildTimer: 0,
    peakTimer: 0,
    phase: "calm",
    commonsAlive: 0,
    specialCooldown: 8,
    squadCooldown: 16,
    waveCooldown: 0,
    tankSpawned: false,
    finaleActive: false,
  };
}

/** Flood outbreak director — swarm waves, infection pods, carriers, pure form. */
export function updateDirector(
  d: DirectorState,
  dt: number,
  level: Level,
  survivors: Survivor[],
  infected: Infected[],
): Infected[] {
  const living = survivors.filter((s) => s.state !== "dead");
  if (living.length === 0) return [];

  const avgX = living.reduce((a, s) => a + s.pos.x, 0) / living.length;
  const nearFinale = avgX > level.endSaferoom.x - 420;
  if (nearFinale && !d.finaleActive) {
    d.finaleActive = true;
    d.phase = "peak";
    d.peakTimer = 50;
    d.intensity = 1;
  }

  const combatAlive = infected.filter(
    (i) => (i.kind === "combat" && i.state !== "dead") || i.corpse?.rise != null,
  ).length;
  const raiders = infected.filter((i) => i.kind === "raider" && i.state !== "dead").length;
  const armed = infected.filter((i) => i.kind === "combat" && i.state !== "dead" && i.gun).length;
  const podsAlive = infected.filter(
    (i) => i.kind === "infection" && i.state !== "dead" && i.state !== "exploded",
  ).length;
  d.commonsAlive = combatAlive + podsAlive;
  d.specialCooldown = Math.max(0, d.specialCooldown - dt);
  d.squadCooldown -= dt;
  d.waveCooldown -= dt;
  const waveReady = d.waveCooldown <= 0;
  if (waveReady) d.waveCooldown = d.finaleActive ? 1.25 : 1.8;

  const incapCount = living.filter((s) => s.state === "incap").length;
  const pinned = living.filter((s) => s.pinnedBy || s.smokedBy).length;
  const infectedHosts = living.filter((s) => s.infection > 30).length;
  const pressure =
    incapCount * 0.2 +
    pinned * 0.25 +
    infectedHosts * 0.15 +
    Math.min(1, (d.commonsAlive + raiders * 2) / 24) * 0.3;

  switch (d.phase) {
    case "calm":
      d.calmTimer -= dt;
      d.intensity = Math.max(0.08, d.intensity - dt * 0.015);
      if (d.calmTimer <= 0 || pressure > 0.35) {
        d.phase = "build";
        d.buildTimer = randRange(10, 18);
      }
      break;
    case "build":
      d.buildTimer -= dt;
      d.intensity = Math.min(0.9, d.intensity + dt * 0.05 + pressure * dt * 0.06);
      if (d.buildTimer <= 0) {
        d.phase = "peak";
        d.peakTimer = randRange(12, 20);
      }
      break;
    case "peak":
      d.peakTimer -= dt;
      d.intensity = Math.min(1, d.intensity + dt * 0.025);
      if (d.peakTimer <= 0 && !d.finaleActive) {
        d.phase = "relax";
        d.calmTimer = randRange(8, 14);
      }
      break;
    case "relax":
      d.calmTimer -= dt;
      d.intensity = Math.max(0.12, d.intensity - dt * 0.05);
      if (d.calmTimer <= 0) {
        d.phase = "calm";
        d.calmTimer = randRange(5, 10);
      }
      break;
  }

  const spawned: Infected[] = [];

  if (d.finaleActive) {
    d.intensity = Math.max(0.75, d.intensity);
    if (!d.tankSpawned) {
      const spawn = pickSpawnAwayFromSurvivors(level, living, 230);
      if (spawn) {
        d.tankSpawned = true;
        const pure = createInfected("pure", spawn, spawn.elev);
        pure.alerted = true;
        spawned.push(pure);
      }
    }
  }

  if (waveReady && d.squadCooldown <= 0 && raiders === 0 && !d.finaleActive &&
      d.phase === "build" && incapCount === 0 && pinned === 0 && pressure < 0.3) {
    const spawn = pickSpawnAwayFromSurvivors(level, living, 260, false, 700);
    if (spawn) {
      for (const offset of [0, -42, 42]) {
        const pos = v(spawn.x, spawn.y + offset);
        const elev = level.world.support(pos.x, pos.y, 14, spawn.elev + 18);
        if (Math.abs(elev - spawn.elev) > 18 || level.world.resolve(pos.x, pos.y, 14, elev, 58).pushed) continue;
        spawned.push(armHostile(createInfected("raider", pos, elev)));
      }
      if (spawned.some((i) => i.kind === "raider")) d.squadCooldown = randRange(42, 64);
    }
  }

  // Reserve room for bodies that can get up and scale back during crossfire.
  const squadPressure = (raiders + spawned.filter((i) => i.kind === "raider").length) * 2;
  const maxCombat = (d.finaleActive ? 23 : Math.floor(6 + d.intensity * 15)) - squadPressure - incapCount * 2;
  if (
    waveReady && combatAlive < maxCombat &&
    (d.phase === "build" || d.phase === "peak" || d.finaleActive)
  ) {
    const burst = d.phase === "peak" || d.finaleActive ? randInt(2, 4) : randInt(1, 2);
    for (let i = 0; i < burst; i++) {
      if (combatAlive + spawned.filter((x) => x.kind === "combat").length >= maxCombat)
        break;
      const spawn = pickSpawnAwayFromSurvivors(level, living, 200, true);
      if (spawn) {
        const c = createInfected("combat", spawn, spawn.elev);
        c.alerted = true;
        const maxArmed = d.finaleActive ? 4 : raiders > 0 ? 2 : 3;
        if (armed + spawned.filter((i) => i.kind === "combat" && i.gun).length < maxArmed && chance(0.26)) armHostile(c);
        spawned.push(c);
      }
    }
  }

  // Infection-form pod showers
  const maxPods = d.finaleActive ? 11 : Math.max(2, Math.floor(3 + d.intensity * 7) - squadPressure);
  if (
    waveReady && podsAlive < maxPods &&
    (d.phase === "build" || d.phase === "peak" || d.finaleActive) &&
    chance(d.phase === "peak" ? 0.55 : 0.25)
  ) {
    const n = d.phase === "peak" || d.finaleActive ? randInt(2, 4) : 1;
    for (let i = 0; i < n; i++) {
      if (podsAlive + spawned.filter((x) => x.kind === "infection").length >= maxPods)
        break;
      const spawn = pickSpawnAwayFromSurvivors(level, living, 180, true);
      if (spawn) {
        const pod = createInfected("infection", spawn, spawn.elev);
        pod.alerted = true;
        spawned.push(pod);
      }
    }
  }

  // Ambient Flood in calm
  if (d.phase === "calm" && combatAlive < 5 && chance(0.2 * dt)) {
    const spawn = pickSpawnAwayFromSurvivors(level, living, 280);
    if (spawn) spawned.push(createInfected("combat", spawn, spawn.elev));
  }
  if (d.phase === "calm" && podsAlive < 2 && chance(0.12 * dt)) {
    const spawn = pickSpawnAwayFromSurvivors(level, living, 260);
    if (spawn) {
      const pod = createInfected("infection", spawn, spawn.elev);
      pod.alerted = true;
      spawned.push(pod);
    }
  }

  // Specials: carrier / whip (and stalker packs already covered by pods)
  if (waveReady && d.specialCooldown <= 0 && d.intensity > 0.3 && (d.finaleActive || squadPressure === 0 && incapCount === 0)) {
    const roll = Math.random();
    const kind =
      roll < 0.28
        ? "carrier"
        : roll < 0.48
          ? "stalker"
          : roll < 0.68
            ? "whip"
            : roll < 0.85
              ? "ranged"
              : "infection";
    const existing = infected.filter(
      (i) => i.kind === kind && i.state !== "dead" && i.state !== "exploded",
    ).length;
    const cap =
      kind === "infection" ? 5 : kind === "carrier" ? 2 : kind === "stalker" ? 2 : 1;
    if (existing < cap) {
      const spawn = pickSpawnAwayFromSurvivors(level, living, 240);
      if (spawn) {
        const s = createInfected(kind, spawn, spawn.elev);
        s.alerted = true;
        spawned.push(s);
        d.specialCooldown = d.finaleActive
          ? randRange(6, 11)
          : randRange(10, 20) - d.intensity * 5;
      }
    }
  }

  return spawned;
}

function pickSpawnAwayFromSurvivors(
  level: Level,
  survivors: Survivor[],
  minDist: number,
  high = false,
  maxDist = 950,
): NavPoint | null {
  const world = level.world;
  const nearby = (points: NavPoint[]) => points.filter((p) => survivors.some((s) =>
    Math.hypot(s.pos.x - p.x, s.pos.y - p.y, s.elev - p.elev) <= maxDist,
  ));
  const ground = nearby(level.infectedSpawns);
  const elevated = high ? nearby(level.highSpawns) : [];
  for (let attempt = 0; attempt < 24; attempt++) {
    const pool = elevated.length && (!ground.length || chance(0.35)) ? elevated : ground;
    if (!pool.length) return null;
    const base = pool[randInt(0, pool.length - 1)]!;
    const jitter = base.elev > 0 ? 20 : 40;
    const pos = v(base.x + randRange(-jitter, jitter), base.y + randRange(-jitter, jitter));
    if (pointInRect(pos.x, pos.y, level.startSaferoom)) continue;
    if (level.doorOpen && pointInRect(pos.x, pos.y, level.endSaferoom)) continue;
    // Stand on whatever is there at the spawn's own height (deck, floor, street)
    const elev = world.support(pos.x, pos.y, 12, base.elev + 18);
    if (Math.abs(elev - base.elev) > 18) continue; // jittered off a ledge
    if (world.resolve(pos.x, pos.y, 14, elev, 62).pushed) continue;
    const tooClose = survivors.some((s) => {
      const dx = s.pos.x - pos.x;
      const dy = s.pos.y - pos.y;
      return dx * dx + dy * dy < minDist * minDist;
    });
    if (tooClose) continue;
    const player = survivors.find((s) => s.isPlayer);
    const seen =
      player && world.los(bodyPoint(player, 56), { x: pos.x, y: elev + 30, z: pos.y });
    if (seen && attempt < 12) continue;
    return { x: pos.x, y: pos.y, elev };
  }
  return null;
}
