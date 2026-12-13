/**
 * Survivor callouts: short spoken lines (browser SpeechSynthesis) from the
 * player and bots for key events, with a HUD subtitle. Events are found by
 * watching survivor / Flood / pickup state each frame, so bots and the player
 * are covered the same way without hooks in combat or AI code.
 *
 * Rate-limited: one line at a time, a global gap between lines, and a
 * cooldown per survivor and line. Urgent lines (down, Pure form) cut in.
 */

import { audioSettings } from "./audio";
import { bodyPoint, type World } from "./world";
import type { CombatFx } from "./combat";
import type { GrenadeKind, Infected, Pickup, Survivor } from "./types";

export type CalloutKind =
  | "reload"
  | "grenade"
  | "carrier"
  | "pure"
  | "down"
  | "help"
  | "revive"
  | "heal"
  | "pills"
  | "ammo"
  | "nice";

const LINES: Record<CalloutKind, string[]> = {
  reload: ["Reloading!", "Changing mags!", "Reloading, cover me!"],
  grenade: ["Grenade out!"],
  carrier: ["Carrier!", "Carrier, don't let it pop near you!", "Bloated one, watch it!"],
  pure: ["Pure form!", "Big one coming, light it up!", "That's a Pure form, everybody shoot!"],
  down: ["I'm down!", "I'm hit, I'm down!", "Ahh, I'm down!"],
  help: ["Help me!", "Get it off me!", "Somebody help!"],
  revive: ["Hang on, I've got you.", "Up you get.", "Hold still, I've got you."],
  heal: ["Healing up.", "Patching myself up."],
  pills: ["Taking pills.", "Popping pills."],
  ammo: ["Ammo here!", "Ammo pile over here!", "Grab some ammo!"],
  nice: ["Nice shot!", "Good kill!", "Nice one!"],
};

const GRENADE_LINES: Record<GrenadeKind, string[]> = {
  frag: ["Frag out!", "Grenade out!"],
  plasma: ["Plasma out!", "Sticky out!"],
  pipe: ["Pipe bomb out!"],
  molotov: ["Throwing fire!", "Molotov out!"],
};

/** Higher cuts in over lower. */
const PRIORITY: Record<CalloutKind, number> = {
  down: 3,
  pure: 3,
  help: 2,
  carrier: 2,
  grenade: 2,
  revive: 1,
  reload: 0,
  heal: 0,
  pills: 0,
  ammo: 0,
  nice: 0,
};

/** Seconds before the same survivor says this kind of line again. */
const COOLDOWN: Record<CalloutKind, number> = {
  reload: 12,
  grenade: 5,
  carrier: 14,
  pure: 25,
  down: 2,
  help: 7,
  revive: 8,
  heal: 10,
  pills: 10,
  ammo: 25,
  nice: 10,
};

/** Seconds of quiet after any line (lower priority lines wait this out). */
const GLOBAL_GAP = 1.6;
/** Seconds a subtitle stays up (or until the next line). */
const SUBTITLE_TIME = 2.6;
const SPOT_RANGE = 900;
const AMMO_RANGE = 140;

/** Voice character per survivor (index into the roster as a fallback). */
const VOICE_PROFILE: Record<string, { pitch: number; rate: number; slot: number }> = {
  Bill: { pitch: 0.55, rate: 0.95, slot: 0 },
  Zoey: { pitch: 1.35, rate: 1.1, slot: 1 },
  Louis: { pitch: 1.0, rate: 1.15, slot: 2 },
  Francis: { pitch: 0.75, rate: 1.0, slot: 3 },
};

export interface Subtitle {
  name: string;
  color: string;
  text: string;
  life: number;
}

interface Prev {
  state: Survivor["state"];
  reloading: boolean;
  healing: boolean;
  pills: number;
  medkits: number;
  grabbed: boolean;
  callHelp: boolean;
  reviving: string | null;
  nades: Record<GrenadeKind, number>;
}

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)]!;

export class Callouts {
  subtitle: Subtitle | null = null;
  private prev = new Map<string, Prev>();
  private said = new Map<string, number>();
  private quiet = 0;
  private speakingPriority = -1;
  /** Estimated end of the current line (speech `end` events aren't reliable everywhere). */
  private speakingUntil = 0;
  private clock = 0;
  private spotted = new Set<string>();
  private ammoCalled = new Set<string>();
  private lastInfected = new Map<string, Infected["kind"]>();
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    if (typeof speechSynthesis === "undefined") return;
    const load = () => {
      const all = speechSynthesis.getVoices();
      const en = all.filter((v) => v.lang.toLowerCase().startsWith("en"));
      this.voices = en.length > 0 ? en : all;
    };
    load();
    speechSynthesis.addEventListener?.("voiceschanged", load);
  }

  reset(): void {
    this.prev.clear();
    this.said.clear();
    this.spotted.clear();
    this.ammoCalled.clear();
    this.lastInfected.clear();
    this.subtitle = null;
    // Give the round a few seconds before anyone talks
    this.quiet = 3;
    this.clock = 0;
    this.silence();
  }

  /** Stop any line in progress (pause, restart). */
  silence(): void {
    this.speakingPriority = -1;
    this.speakingUntil = 0;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }

  update(
    dt: number,
    survivors: Survivor[],
    infected: Infected[],
    pickups: Pickup[],
    world: World,
    fx: CombatFx,
  ): void {
    this.clock += dt;
    this.quiet = Math.max(0, this.quiet - dt);
    if (this.subtitle) {
      this.subtitle.life -= dt;
      if (this.subtitle.life <= 0) this.subtitle = null;
    }
    const living = survivors.filter((s) => s.state !== "dead");
    const bots = living.filter((s) => !s.isPlayer && s.state === "alive");

    for (const s of survivors) {
      const now: Prev = {
        state: s.state,
        reloading: s.reloadTimer > 0,
        healing: s.healTimer > 0,
        pills: s.pills,
        medkits: s.medkits,
        grabbed: !!(s.pinnedBy || s.smokedBy),
        callHelp: s.callHelpTimer > 0,
        reviving: survivors.find((o) => o.beingRevivedBy === s.id)?.id ?? null,
        nades: { frag: s.frags, plasma: s.plasmas, pipe: s.pipes, molotov: s.molotovs },
      };
      const p = this.prev.get(s.id);
      this.prev.set(s.id, now);
      if (!p || s.state === "dead") continue;

      if (now.state === "incap" && p.state !== "incap") this.say(s, "down");
      else if (now.grabbed && !p.grabbed) this.say(s, "help");
      else if (now.callHelp && !p.callHelp) this.say(s, "help");
      if (now.reviving && now.reviving !== p.reviving) this.say(s, "revive");
      if (now.healing && !p.healing && now.medkits < p.medkits) this.say(s, "heal");
      if (now.pills < p.pills) this.say(s, "pills");
      // Bots reload all the time: only some of the time out loud
      if (now.reloading && !p.reloading && (s.isPlayer || Math.random() < 0.4)) {
        this.say(s, "reload");
      }
      for (const k of Object.keys(now.nades) as GrenadeKind[]) {
        if (now.nades[k] < p.nades[k]) {
          this.say(s, "grenade", pick(GRENADE_LINES[k]));
          break;
        }
      }
    }

    // Big Flood spotted: the nearest survivor who can see it calls it
    for (const inf of infected) {
      if (inf.kind !== "carrier" && inf.kind !== "pure") continue;
      if (inf.state === "dead" || inf.state === "exploded" || this.spotted.has(inf.id)) continue;
      let best: Survivor | null = null;
      let bestD = SPOT_RANGE;
      for (const s of living) {
        if (s.state !== "alive") continue;
        const d = Math.hypot(s.pos.x - inf.pos.x, s.pos.y - inf.pos.y);
        if (d < bestD && world.los(bodyPoint(s, 56), bodyPoint(inf, 30))) {
          best = s;
          bestD = d;
        }
      }
      if (best) {
        this.spotted.add(inf.id);
        this.say(best, inf.kind);
      }
    }

    // Ammo pile: called once each, by whoever walks up to it (bots first)
    for (const p of pickups) {
      if (p.kind !== "ammo" || p.taken || this.ammoCalled.has(p.id)) continue;
      const near = [...bots, ...living.filter((s) => s.isPlayer)].find(
        (s) => Math.hypot(s.pos.x - p.pos.x, s.pos.y - p.pos.y) < AMMO_RANGE,
      );
      if (near && this.say(near, "ammo")) this.ammoCalled.add(p.id);
    }

    // Nice shot: the player just killed something big (or a headshot kill)
    const playerKill = fx.hitMarker > 0 && fx.hitKind === "kill";
    const present = new Set<string>();
    for (const inf of infected) {
      if (inf.state !== "dead" && inf.state !== "exploded") present.add(inf.id);
    }
    if (playerKill && bots.length > 0) {
      for (const [id, kind] of this.lastInfected) {
        if (present.has(id)) continue;
        const big = kind !== "combat" && kind !== "infection";
        if (big || (kind === "combat" && Math.random() < 0.08)) {
          this.say(pick(bots), "nice");
          break;
        }
      }
    }
    this.lastInfected.clear();
    for (const inf of infected) {
      if (present.has(inf.id)) this.lastInfected.set(inf.id, inf.kind);
    }
  }

  /** Try to say a line; false if rate-limited. */
  say(s: Survivor, kind: CalloutKind, text = pick(LINES[kind])): boolean {
    if (!audioSettings.callouts) return false;
    const key = `${s.id}:${kind}`;
    if (this.clock < (this.said.get(key) ?? -Infinity)) return false;
    const pri = PRIORITY[kind];
    const talking = this.clock < this.speakingUntil;
    const busy = this.quiet > 0 || talking;
    if (busy && pri <= Math.max(talking ? this.speakingPriority : -1, 1)) return false;
    this.said.set(key, this.clock + COOLDOWN[kind]);
    this.quiet = GLOBAL_GAP;
    this.subtitle = { name: s.name, color: s.color, text, life: SUBTITLE_TIME };
    this.speakingPriority = pri;
    this.speakingUntil = this.clock + 0.4 + text.length * 0.06;
    this.speak(s, text);
    return true;
  }

  private speak(s: Survivor, text: string): void {
    if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") {
      return;
    }
    try {
      if (speechSynthesis.speaking) speechSynthesis.cancel();
      const prof = VOICE_PROFILE[s.name] ?? { pitch: 1, rate: 1.05, slot: 0 };
      const u = new SpeechSynthesisUtterance(text);
      if (this.voices.length > 0) {
        // Spread survivors across the installed voices
        u.voice = this.voices[(prof.slot * 3) % this.voices.length]!;
      }
      u.pitch = prof.pitch;
      u.rate = prof.rate;
      // Sit with the SFX level (100% SFX = about half speech volume)
      u.volume = Math.min(1, 0.5 * audioSettings.sfxVolume);
      u.onend = () => {
        this.speakingUntil = 0;
      };
      speechSynthesis.speak(u);
    } catch {
      /* speech unavailable: the subtitle still shows */
    }
  }
}
