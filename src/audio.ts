/**
 * Procedural SFX via Web Audio, plus the shared context and buses that the
 * music (music.ts) and callouts use. SFX master is 10% at the default SFX
 * volume (100%); music has its own bus. Volumes live in localStorage.
 * Call unlock() from a user gesture (Start) before first play.
 */

import type { InfectedKind } from "./types";

/** SFX master gain at 100% SFX volume (the original fixed level). */
const MASTER = 0.1;
/** Music bus gain at 100% music volume. */
const MUSIC_MAX = 0.11;

type NoiseKind = "white" | "brown";

/** Player audio settings, kept in this browser's localStorage only. */
export interface AudioSettings {
  /** 0–1. */
  musicVolume: number;
  /** 0–2; 1 is the original SFX level. */
  sfxVolume: number;
  /** Spoken survivor callouts + subtitles. */
  callouts: boolean;
}

const AUDIO_KEY = "zombied.audio";
export const DEFAULT_AUDIO: AudioSettings = { musicVolume: 0.7, sfxVolume: 1, callouts: true };

function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(AUDIO_KEY);
    if (raw) return { ...DEFAULT_AUDIO, ...(JSON.parse(raw) as Partial<AudioSettings>) };
  } catch {
    /* storage blocked or corrupt — use defaults */
  }
  return { ...DEFAULT_AUDIO };
}

export const audioSettings: AudioSettings = loadAudioSettings();

/** Flood vocal moments. */
export type FloodCry = "idle" | "alert" | "attack" | "die";

/** Layered gun voice: crack (transient) + body (band noise) + thump (sub) + tail. */
interface GunVoice {
  /** High-passed noise snap: cutoff Hz, seconds, gain. */
  crack: [number, number, number];
  /** Band-passed noise body: centre Hz (sweeps down to half), Q, seconds, gain. */
  body: [number, number, number, number];
  /** Pitch-dropping sine thump through drive: start Hz, end Hz, seconds, gain. */
  thump: [number, number, number, number];
  /** Low-passed rumble tail: cutoff Hz, seconds, gain. */
  tail: [number, number, number];
  /** Optional tonal character: Hz, end Hz, seconds, gain, wave. */
  ring?: [number, number, number, number, OscillatorType];
}

const GUN_VOICES: Record<string, GunVoice> = {
  // Snappy, mid-weight sidearm
  pistol: {
    crack: [3800, 0.025, 0.55],
    body: [1500, 1.2, 0.07, 0.5],
    thump: [190, 60, 0.08, 0.45],
    tail: [900, 0.22, 0.18],
    ring: [1250, 900, 0.05, 0.06, "triangle"],
  },
  // Hand cannon: hard crack, big low boom
  magnum: {
    crack: [3000, 0.035, 0.7],
    body: [900, 1.0, 0.12, 0.6],
    thump: [150, 38, 0.16, 0.75],
    tail: [600, 0.45, 0.32],
  },
  // Tight, bright, light buzz
  smg: {
    crack: [4800, 0.015, 0.4],
    body: [2200, 1.6, 0.045, 0.38],
    thump: [240, 90, 0.045, 0.28],
    tail: [1400, 0.12, 0.1],
    ring: [520, 380, 0.03, 0.05, "square"],
  },
  // Wide wall of noise and a chest punch
  shotgun: {
    crack: [2600, 0.04, 0.75],
    body: [700, 0.7, 0.2, 0.8],
    thump: [120, 34, 0.22, 0.85],
    tail: [520, 0.6, 0.4],
  },
  // Mid punch, slightly metallic
  rifle: {
    crack: [3600, 0.02, 0.5],
    body: [1200, 1.1, 0.07, 0.5],
    thump: [170, 55, 0.07, 0.5],
    tail: [800, 0.25, 0.2],
    ring: [880, 700, 0.04, 0.04, "sawtooth"],
  },
  // Clipped, ringing precision burst
  br: {
    crack: [4200, 0.02, 0.5],
    body: [1700, 2.2, 0.06, 0.42],
    thump: [200, 70, 0.06, 0.4],
    tail: [1000, 0.2, 0.15],
    ring: [1650, 1500, 0.07, 0.07, "triangle"],
  },
  arc: {
    crack: [2900, 0.018, 0.22],
    body: [1700, 3.4, 0.09, 0.35],
    thump: [260, 70, 0.1, 0.26],
    tail: [1200, 0.17, 0.1],
    ring: [1900, 480, 0.13, 0.34, "triangle"],
  },
  // Supersonic snap and a long rolling tail
  sniper: {
    crack: [5200, 0.03, 0.85],
    body: [800, 0.8, 0.16, 0.6],
    thump: [110, 30, 0.25, 0.85],
    tail: [450, 1.1, 0.42],
    ring: [2400, 1400, 0.08, 0.05, "sawtooth"],
  },
};

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noiseBufs: Partial<Record<NoiseKind, AudioBuffer>> = {};
  private driveCurve: Float32Array<ArrayBuffer> | null = null;
  private unlocked = false;
  /** Rate-limit spammy loops (bot SMG, hit spam, etc.). */
  private lastShotAt = 0;
  private lastHitAt = 0;
  private lastMarkerAt = 0;
  private lastMarkerKind = "";
  private lastFloodAt = 0;

  unlock(): void {
    const ctx = this.ensure();
    if (ctx.state === "suspended") void ctx.resume();
    this.unlocked = true;
  }

  get ready(): boolean {
    return this.unlocked;
  }

  /** The shared context, once unlocked (music and speech timing use it). */
  context(): AudioContext | null {
    return this.unlocked ? this.ensure() : null;
  }

  /** Where music connects: its own bus, scaled by the music volume. */
  musicOut(): AudioNode {
    this.ensure();
    return this.musicBus!;
  }

  /** Apply audioSettings to the buses (and save them). */
  applyVolumes(save = true): void {
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.master!.gain.setTargetAtTime(MASTER * audioSettings.sfxVolume, t, 0.03);
      this.musicBus!.gain.setTargetAtTime(MUSIC_MAX * audioSettings.musicVolume, t, 0.03);
    }
    if (!save) return;
    try {
      localStorage.setItem(AUDIO_KEY, JSON.stringify(audioSettings));
    } catch {
      /* ignore */
    }
  }

  private ensure(): AudioContext {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = MASTER * audioSettings.sfxVolume;
      // Gentle limiter so stacked gunfire and explosions don't clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = MUSIC_MAX * audioSettings.musicVolume;
      this.musicBus.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private dest(): AudioNode {
    this.ensure();
    return this.master!;
  }

  private now(): number {
    return this.ensure().currentTime;
  }

  /** Two seconds of looping noise, made once per kind. */
  private noiseBuffer(kind: NoiseKind): AudioBuffer {
    const cached = this.noiseBufs[kind];
    if (cached) return cached;
    const ctx = this.ensure();
    const n = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "brown") {
        last = (last + 0.02 * w) / 1.02;
        data[i] = last * 3.5;
      } else {
        data[i] = w;
      }
    }
    this.noiseBufs[kind] = buf;
    return buf;
  }

  private drive(): WaveShaperNode {
    const ctx = this.ensure();
    if (!this.driveCurve) {
      const n = 1024;
      const curve = new Float32Array(new ArrayBuffer(n * 4));
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 3) / Math.tanh(3);
      }
      this.driveCurve = curve;
    }
    const ws = ctx.createWaveShaper();
    ws.curve = this.driveCurve;
    return ws;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    gain = 0.8,
    freqEnd?: number,
    out?: AudioNode,
  ): void {
    if (!this.unlocked) return;
    const ctx = this.ensure();
    const t0 = this.now();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, freqEnd),
        t0 + dur,
      );
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(out ?? this.dest());
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, kind: NoiseKind, gain = 0.5, filterFreq = 1800): void {
    this.band(kind, "lowpass", filterFreq, 0.7, dur, gain, 0.001);
  }

  /** Filtered slice of cached noise with a fast attack and exponential decay. */
  private band(
    kind: NoiseKind,
    type: BiquadFilterType,
    freq: number,
    q: number,
    dur: number,
    gain: number,
    attack = 0.002,
    freqEnd?: number,
    out?: AudioNode,
    delay = 0,
  ): void {
    if (!this.unlocked || gain <= 0) return;
    const ctx = this.ensure();
    const t0 = this.now() + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(kind);
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t0 + dur);
    }
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(out ?? this.dest());
    const offset = Math.random() * 1.5;
    src.start(t0, offset);
    src.stop(t0 + dur + 0.02);
  }

  /** Sine thump with a fast pitch drop, pushed through soft clipping. */
  private thump(f0: number, f1: number, dur: number, gain: number): void {
    if (!this.unlocked) return;
    const ctx = this.ensure();
    const t0 = this.now();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur * 0.6);
    const pre = ctx.createGain();
    pre.gain.value = 1.8;
    const ws = this.drive();
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(pre);
    pre.connect(ws);
    ws.connect(g);
    g.connect(this.dest());
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  shoot(weapon: string, fromPlayer: boolean): void {
    const t = performance.now();
    // Bots: throttle so automatic fire isn't a wall of noise
    if (!fromPlayer && t - this.lastShotAt < 70) return;
    this.lastShotAt = t;
    const v = GUN_VOICES[weapon] ?? GUN_VOICES.smg!;
    // Teammates' guns sit back in the mix, with less low end
    const k = fromPlayer ? 1 : 0.45;
    const jitter = 0.94 + Math.random() * 0.12;
    this.band("white", "highpass", v.crack[0] * jitter, 0.7, v.crack[1], v.crack[2] * k, 0.001);
    this.band(
      "white",
      "bandpass",
      v.body[0] * jitter,
      v.body[1],
      v.body[2],
      v.body[3] * k,
      0.002,
      v.body[0] * 0.5,
    );
    this.thump(v.thump[0] * jitter, v.thump[1], v.thump[2], v.thump[3] * (fromPlayer ? 1 : 0.3));
    this.band("brown", "lowpass", v.tail[0], 0.6, v.tail[1], v.tail[2] * k, 0.01);
    if (v.ring) {
      const [f0, f1, dur, g, wave] = v.ring;
      this.tone(f0 * jitter, dur, wave, g * k, f1);
    }
  }

  /**
   * A Flood form's voice. `vol` is 0–1 (distance falloff, done by the caller).
   * Each form has its own register and texture.
   */
  flood(kind: InfectedKind, cry: FloodCry, vol: number): void {
    if (!this.unlocked || vol < 0.04) return;
    const t = performance.now();
    // Dying and attacking forms win; idle chatter waits its turn
    const gap = cry === "idle" ? 160 : 45;
    if (t - this.lastFloodAt < gap) return;
    this.lastFloodAt = t;
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const loud = cry === "attack" || cry === "alert" ? 1 : cry === "die" ? 0.9 : 0.6;
    const g = vol * loud;
    switch (kind) {
      case "infection": {
        // Chittering squeak: quick high chirps
        const n = cry === "die" ? 1 : cry === "idle" ? 2 : 3;
        for (let i = 0; i < n; i++) {
          const f = r(1900, 3200);
          this.voice(f, f * r(0.6, 1.4), r(0.04, 0.08), "square", g * 0.12, i * 0.06, [2600, 8], 30);
        }
        if (cry === "die") this.band("white", "bandpass", 2600, 3, 0.12, g * 0.35, 0.002, 900);
        break;
      }
      case "combat": {
        // Raspy human-ish growl through a mouth formant
        const f = cry === "attack" ? r(150, 190) : cry === "die" ? r(120, 140) : r(85, 120);
        const end = cry === "die" ? f * 0.45 : cry === "attack" ? f * 1.5 : f * r(0.8, 1.1);
        const dur = cry === "attack" ? 0.32 : cry === "die" ? 0.55 : r(0.4, 0.7);
        this.voice(f, end, dur, "sawtooth", g * 0.35, 0, [r(500, 800), 5], 18);
        this.band("white", "bandpass", r(900, 1400), 2, dur * 0.8, g * 0.18, 0.04);
        break;
      }
      case "carrier": {
        // Wet bloated gurgle and a low moan
        this.voice(r(60, 75), r(45, 55), r(0.7, 1.0), "sawtooth", g * 0.3, 0, [320, 4], 30);
        for (let i = 0; i < 4; i++) {
          this.voice(r(180, 420), r(90, 200), 0.06, "sine", g * 0.15, i * r(0.08, 0.15), [500, 3], 0);
        }
        break;
      }
      case "stalker": {
        // Thin rising screech
        const f = r(520, 700);
        this.voice(f, f * (cry === "die" ? 0.5 : 2.2), cry === "attack" ? 0.35 : 0.5, "sawtooth", g * 0.22, 0, [r(1600, 2200), 6], 40);
        this.band("white", "highpass", 3000, 0.7, 0.3, g * 0.12, 0.02);
        break;
      }
      case "whip": {
        // Dry rattle and hiss
        for (let i = 0; i < 6; i++) {
          this.band("white", "bandpass", r(2500, 4500), 6, 0.04, g * 0.25, 0.002, undefined, undefined, i * 0.035);
        }
        this.voice(r(240, 300), r(140, 180), 0.4, "sawtooth", g * 0.16, 0.05, [900, 5], 25);
        break;
      }
      case "ranged": {
        // Clicking spines and a hollow moan
        for (let i = 0; i < 4; i++) {
          this.voice(r(1100, 1600), 800, 0.025, "square", g * 0.1, i * 0.05, [1800, 4], 0);
        }
        this.voice(r(110, 140), r(80, 100), 0.6, "triangle", g * 0.3, 0.1, [420, 4], 12);
        break;
      }
      case "pure": {
        // Huge roar: sub, gritty saw and a breath of noise
        const dur = cry === "idle" ? 0.9 : 1.3;
        this.voice(r(48, 58), r(34, 40), dur, "sawtooth", g * 0.55, 0, [260, 3], 20);
        this.voice(r(95, 110), r(70, 80), dur * 0.9, "square", g * 0.2, 0.03, [700, 4], 25);
        this.band("brown", "lowpass", 900, 0.8, dur, g * 0.55, 0.08, 300);
        break;
      }
    }
  }

  /**
   * One vocal sound: an oscillator with pitch glide and jitter, driven, then
   * a single formant band-pass. `formant` is [Hz, Q]. `wobble` is ± cents.
   */
  private voice(
    f0: number,
    f1: number,
    dur: number,
    wave: OscillatorType,
    gain: number,
    delay: number,
    formant: [number, number],
    wobble: number,
  ): void {
    const ctx = this.ensure();
    const t0 = this.now() + delay;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    if (wobble > 0) {
      const steps = 8;
      const curve = new Float32Array(steps);
      for (let i = 0; i < steps; i++) curve[i] = (Math.random() * 2 - 1) * wobble;
      osc.detune.setValueCurveAtTime(curve, t0, dur);
    }
    const ws = this.drive();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = formant[0];
    bp.Q.value = formant[1];
    // Some of the raw signal too, so it isn't just a whistle
    const dry = ctx.createBiquadFilter();
    dry.type = "lowpass";
    dry.frequency.value = formant[0] * 1.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.05, dur * 0.2));
    g.gain.setValueAtTime(Math.max(0.0002, gain), t0 + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(ws);
    ws.connect(bp);
    ws.connect(dry);
    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    dry.connect(mix);
    bp.connect(g);
    mix.connect(g);
    g.connect(this.dest());
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  emptyClick(): void {
    this.tone(180, 0.04, "square", 0.2);
  }

  reloadStart(): void {
    this.tone(220, 0.05, "triangle", 0.2);
    this.noise(0.08, "brown", 0.25, 900);
  }

  reloadDone(): void {
    this.tone(520, 0.06, "triangle", 0.28);
    this.tone(780, 0.05, "sine", 0.18);
  }

  shove(): void {
    // Halo melee whoosh + impact
    this.noise(0.08, "white", 0.35, 1800);
    this.noise(0.12, "brown", 0.6, 650);
    this.tone(110, 0.1, "sawtooth", 0.38, 45);
    this.tone(90, 0.14, "triangle", 0.22, 40);
  }

  hit(): void {
    const t = performance.now();
    if (t - this.lastHitAt < 40) return;
    this.lastHitAt = t;
    this.tone(900, 0.03, "square", 0.18, 400);
    this.noise(0.04, "white", 0.2, 4000);
  }

  /** Hit-marker tick: plain hit, brighter ping on a headshot, heavier on a kill. */
  hitMarker(kind: "hit" | "head" | "kill" = "hit"): void {
    const t = performance.now();
    // Shotgun pellets and bursts land together: one tick, the strongest kind
    if (t - this.lastMarkerAt < 45 && kind === this.lastMarkerKind) return;
    this.lastMarkerAt = t;
    this.lastMarkerKind = kind;
    if (kind === "head") {
      this.tone(2400, 0.035, "triangle", 0.2, 2100);
      this.tone(3200, 0.05, "sine", 0.12, 2900);
    } else if (kind === "kill") {
      this.tone(1500, 0.03, "square", 0.16, 1000);
      this.tone(520, 0.09, "triangle", 0.22, 300);
    } else {
      this.tone(1400, 0.025, "square", 0.14, 900);
    }
  }

  /** Energy shield absorbing a hit. */
  shieldHit(): void {
    this.tone(880, 0.04, "sine", 0.22, 420);
    this.noise(0.05, "white", 0.12, 5000);
  }

  /** Shields dropping to zero. */
  shieldBreak(): void {
    this.noise(0.18, "white", 0.35, 4200);
    this.tone(520, 0.12, "sawtooth", 0.28, 90);
    this.tone(180, 0.2, "triangle", 0.2, 60);
  }

  hurt(): void {
    this.tone(160, 0.12, "sawtooth", 0.35, 70);
    this.noise(0.1, "brown", 0.3, 500);
  }

  /** Energy sword: rising hum and a hiss. */
  swordSwing(fromPlayer: boolean): void {
    if (!fromPlayer) return;
    this.tone(160, 0.22, "sawtooth", 0.18, 420);
    this.tone(320, 0.18, "sine", 0.16, 900);
    this.noise(0.12, "white", 0.18, 5200);
  }

  swordHit(): void {
    this.noise(0.1, "white", 0.35, 4200);
    this.tone(240, 0.16, "sawtooth", 0.3, 70);
  }

  /** Scope zoom step. */
  zoom(): void {
    this.tone(1400, 0.03, "square", 0.08);
    this.tone(900, 0.04, "square", 0.06);
  }

  throwGrenade(fromPlayer: boolean): void {
    if (!fromPlayer) return;
    this.noise(0.09, "white", 0.2, 1400);
  }

  bounce(): void {
    this.tone(900, 0.03, "triangle", 0.12, 600);
  }

  /** Plasma grenade sticking: a sizzling whine. */
  plasmaStick(loud: boolean): void {
    this.tone(700, 0.5, "sine", loud ? 0.2 : 0.1, 1800);
    this.noise(0.4, "white", loud ? 0.12 : 0.06, 6000);
  }

  incap(): void {
    this.tone(120, 0.35, "sine", 0.4, 40);
  }

  pickup(): void {
    this.tone(660, 0.06, "sine", 0.3);
    this.tone(990, 0.08, "sine", 0.22);
  }

  heal(): void {
    this.tone(440, 0.1, "sine", 0.25);
    this.tone(660, 0.12, "sine", 0.22);
  }

  explode(): void {
    // Crack, chest-thump, debris hiss and a long low rumble
    this.band("white", "highpass", 2200, 0.7, 0.06, 0.6, 0.001);
    this.thump(110, 28, 0.5, 0.9);
    this.band("white", "bandpass", 900, 0.8, 0.5, 0.45, 0.005, 200);
    this.band("brown", "lowpass", 600, 0.7, 1.2, 0.75, 0.02, 120);
  }

  door(): void {
    this.noise(0.25, "brown", 0.4, 400);
    this.tone(200, 0.2, "triangle", 0.25, 90);
  }

  win(): void {
    this.tone(523, 0.12, "sine", 0.3);
    setTimeout(() => this.tone(659, 0.12, "sine", 0.3), 120);
    setTimeout(() => this.tone(784, 0.22, "sine", 0.35), 240);
  }

  lose(): void {
    this.tone(300, 0.2, "sawtooth", 0.35, 100);
    setTimeout(() => this.tone(180, 0.35, "sawtooth", 0.3, 60), 160);
  }

  uiClick(): void {
    this.tone(480, 0.04, "triangle", 0.2);
  }
}

export const sfx = new Sfx();
