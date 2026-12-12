/**
 * Flood vocals: watches each form's state every frame and voices the moments
 * that matter (spotting you, lunging / swinging, dying) plus idle chatter
 * from forms nearby. Volume falls off with distance from the player.
 * The sounds themselves are sfx.flood() in audio.ts.
 */

import { sfx, type FloodCry } from "./audio";
import type { Infected, Survivor } from "./types";

/** Beyond this a form is silent (map units); the Pure form carries further. */
const HEAR_RANGE = 1100;
const PURE_RANGE = 1700;
/** Idle growls per second per nearby form. */
const IDLE_RATE = 0.07;

interface Prev {
  state: Infected["state"];
  alerted: boolean;
  attackCooldown: number;
  kind: Infected["kind"];
  pos: { x: number; y: number };
}

export class FloodVoices {
  private prev = new Map<string, Prev>();

  reset(): void {
    this.prev.clear();
  }

  update(dt: number, infected: Infected[], listener: Survivor | undefined): void {
    if (!listener) return;
    const seen = new Set<string>();
    const vol = (kind: Infected["kind"], pos: { x: number; y: number }) => {
      const range = kind === "pure" ? PURE_RANGE : HEAR_RANGE;
      const d = Math.hypot(pos.x - listener.pos.x, pos.y - listener.pos.y);
      const v = Math.max(0, 1 - d / range);
      return v * v;
    };
    const cry = (kind: Infected["kind"], c: FloodCry, pos: { x: number; y: number }) =>
      sfx.flood(kind, c, vol(kind, pos));

    for (const inf of infected) {
      if (inf.kind === "raider" || inf.corpse?.survivorColor) continue;
      seen.add(inf.id);
      const p = this.prev.get(inf.id);
      const dead = inf.state === "dead" || inf.state === "exploded";
      this.prev.set(inf.id, {
        state: inf.state,
        alerted: inf.alerted,
        attackCooldown: inf.attackCooldown,
        kind: inf.kind,
        pos: { x: inf.pos.x, y: inf.pos.y },
      });
      if (!p) continue;
      if (dead) {
        if (p.state !== "dead" && p.state !== "exploded") cry(inf.kind, "die", inf.pos);
        continue;
      }
      const lunged =
        (inf.state === "pounce" || inf.state === "tongue") && inf.state !== p.state;
      const swung = inf.attackCooldown > p.attackCooldown + 0.1;
      if (lunged || (swung && Math.random() < 0.6)) cry(inf.kind, "attack", inf.pos);
      else if (inf.alerted && !p.alerted && Math.random() < 0.7) cry(inf.kind, "alert", inf.pos);
      else if (Math.random() < IDLE_RATE * dt * (inf.kind === "pure" ? 3 : 1)) {
        cry(inf.kind, "idle", inf.pos);
      }
    }

    // Removed between frames (filtered out after dying): a last cry
    for (const [id, p] of this.prev) {
      if (seen.has(id)) continue;
      if (p.state !== "dead" && p.state !== "exploded") cry(p.kind, "die", p.pos);
      this.prev.delete(id);
    }
  }
}
