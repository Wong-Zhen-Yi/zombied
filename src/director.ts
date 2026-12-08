import { chance, randInt, randRange, v } from "./math";
import { createInfected } from "./entities";
import { losClear, pointInRect } from "./map";
import type { DirectorState, Infected, Level, Survivor } from "./types";

export function createDirector(): DirectorState {
  return {
    intensity: 0.15,
    calmTimer: 8,
    buildTimer: 0,
    peakTimer: 0,
    phase: "calm",
    commonsAlive: 0,
    specialCooldown: 12,
    tankSpawned: false,
    finaleActive: false,
  };
}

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
  const nearFinale = avgX > 2300;
  if (nearFinale && !d.finaleActive) {
    d.finaleActive = true;
    d.phase = "peak";
    d.peakTimer = 45;
    d.intensity = 1;
  }

  d.commonsAlive = infected.filter((i) => i.kind === "common" && i.state !== "dead").length;
  d.specialCooldown = Math.max(0, d.specialCooldown - dt);

  // Intensity drifts with pressure
  const incapCount = living.filter((s) => s.state === "incap").length;
  const pinned = living.filter((s) => s.pinnedBy || s.smokedBy).length;
  const pressure = incapCount * 0.2 + pinned * 0.25 + Math.min(1, d.commonsAlive / 20) * 0.3;

  switch (d.phase) {
    case "calm":
      d.calmTimer -= dt;
      d.intensity = Math.max(0.05, d.intensity - dt * 0.02);
      if (d.calmTimer <= 0 || pressure > 0.4) {
        d.phase = "build";
        d.buildTimer = randRange(12, 22);
      }
      break;
    case "build":
      d.buildTimer -= dt;
      d.intensity = Math.min(0.85, d.intensity + dt * 0.04 + pressure * dt * 0.05);
      if (d.buildTimer <= 0) {
        d.phase = "peak";
        d.peakTimer = randRange(10, 18);
      }
      break;
    case "peak":
      d.peakTimer -= dt;
      d.intensity = Math.min(1, d.intensity + dt * 0.02);
      if (d.peakTimer <= 0 && !d.finaleActive) {
        d.phase = "relax";
        d.calmTimer = randRange(10, 18);
      }
      break;
    case "relax":
      d.calmTimer -= dt;
      d.intensity = Math.max(0.1, d.intensity - dt * 0.06);
      if (d.calmTimer <= 0) {
        d.phase = "calm";
        d.calmTimer = randRange(6, 12);
      }
      break;
  }

  if (d.finaleActive) {
    d.intensity = Math.max(0.7, d.intensity);
    if (!d.tankSpawned) {
      d.tankSpawned = true;
      const spawn = pickSpawnAwayFromSurvivors(level, living, 280);
      if (spawn) return [createInfected("tank", spawn)];
    }
  }

  const spawned: Infected[] = [];
  const maxCommons = d.finaleActive ? 28 : Math.floor(6 + d.intensity * 18);
  if (d.commonsAlive < maxCommons && (d.phase === "build" || d.phase === "peak" || d.finaleActive)) {
    const burst = d.phase === "peak" || d.finaleActive ? randInt(2, 5) : 1;
    for (let i = 0; i < burst; i++) {
      if (d.commonsAlive + spawned.length >= maxCommons) break;
      const spawn = pickSpawnAwayFromSurvivors(level, living, 220);
      if (spawn) spawned.push(createInfected("common", spawn));
    }
  }

  // Wandering commons in calm
  if (d.phase === "calm" && d.commonsAlive < 4 && chance(0.15 * dt)) {
    const spawn = pickSpawnAwayFromSurvivors(level, living, 300);
    if (spawn) spawned.push(createInfected("common", spawn));
  }

  if (d.specialCooldown <= 0 && d.intensity > 0.35 && !d.finaleActive) {
    const kinds = ["hunter", "smoker", "boomer"] as const;
    const kind = kinds[randInt(0, kinds.length - 1)]!;
    const existing = infected.filter((i) => i.kind === kind && i.state !== "dead").length;
    if (existing < 1) {
      const spawn = pickSpawnAwayFromSurvivors(level, living, 260);
      if (spawn) {
        spawned.push(createInfected(kind, spawn));
        d.specialCooldown = randRange(14, 28) - d.intensity * 6;
      }
    }
  } else if (d.finaleActive && d.specialCooldown <= 0) {
    const kinds = ["hunter", "smoker", "boomer"] as const;
    const kind = kinds[randInt(0, kinds.length - 1)]!;
    const spawn = pickSpawnAwayFromSurvivors(level, living, 240);
    if (spawn) {
      spawned.push(createInfected(kind, spawn));
      d.specialCooldown = randRange(8, 14);
    }
  }

  return spawned;
}

function pickSpawnAwayFromSurvivors(
  level: Level,
  survivors: Survivor[],
  minDist: number,
): { x: number; y: number } | null {
  const walls = level.doorOpen ? level.walls : [...level.walls, level.door];
  for (let attempt = 0; attempt < 24; attempt++) {
    const base = level.infectedSpawns[randInt(0, level.infectedSpawns.length - 1)]!;
    const pos = v(base.x + randRange(-40, 40), base.y + randRange(-40, 40));
    if (pointInRect(pos.x, pos.y, level.startSaferoom)) continue;
    if (level.doorOpen && pointInRect(pos.x, pos.y, level.endSaferoom)) continue;
    const tooClose = survivors.some((s) => {
      const dx = s.pos.x - pos.x;
      const dy = s.pos.y - pos.y;
      return dx * dx + dy * dy < minDist * minDist;
    });
    if (tooClose) continue;
    // Prefer spawns without LOS to player when possible
    const player = survivors.find((s) => s.isPlayer);
    if (player && losClear(pos, player.pos, walls) && attempt < 12) continue;
    return pos;
  }
  return null;
}
