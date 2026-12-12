/**
 * Procedural SFX via Web Audio. Master volume locked at 10%.
 * Call unlock() from a user gesture (Start) before first play.
 */

const MASTER = 0.1;

type NoiseKind = "white" | "brown";

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private unlocked = false;
  /** Rate-limit spammy loops (bot SMG, hit spam, etc.). */
  private lastShotAt = 0;
  private lastHitAt = 0;
  private lastMarkerAt = 0;
  private lastMarkerKind = "";

  unlock(): void {
    const ctx = this.ensure();
    if (ctx.state === "suspended") void ctx.resume();
    this.unlocked = true;
  }

  private ensure(): AudioContext {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = MASTER;
      this.master.connect(this.ctx.destination);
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

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    gain = 0.8,
    freqEnd?: number,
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
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.dest());
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, kind: NoiseKind, gain = 0.5, filterFreq = 1800): void {
    if (!this.unlocked) return;
    const ctx = this.ensure();
    const t0 = this.now();
    const samples = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < samples; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "brown") {
        last = (last + 0.02 * w) / 1.02;
        data[i] = last * 3.5;
      } else {
        data[i] = w;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.dest());
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  shoot(weapon: string, fromPlayer: boolean): void {
    const t = performance.now();
    // Bots: throttle so automatic fire isn't a wall of noise
    if (!fromPlayer && t - this.lastShotAt < 70) return;
    this.lastShotAt = t;

    switch (weapon) {
      case "pistol":
        this.noise(0.05, "white", 0.45, 3200);
        this.tone(420, 0.06, "square", 0.25, 120);
        break;
      case "magnum":
        this.noise(0.08, "white", 0.55, 2400);
        this.tone(200, 0.1, "square", 0.32, 70);
        break;
      case "shotgun":
        this.noise(0.14, "white", 0.7, 2200);
        this.tone(180, 0.12, "sawtooth", 0.35, 60);
        break;
      case "rifle":
        this.noise(0.055, "white", 0.5, 2800);
        this.tone(280, 0.05, "square", 0.28, 90);
        break;
      case "br":
        this.noise(0.07, "white", 0.48, 3000);
        this.tone(310, 0.07, "square", 0.26, 100);
        this.tone(340, 0.05, "square", 0.18, 110);
        break;
      case "sniper":
        this.noise(0.12, "white", 0.6, 1800);
        this.tone(140, 0.16, "sawtooth", 0.38, 50);
        break;
      default: // smg
        this.noise(0.04, "white", 0.4, 3500);
        this.tone(360, 0.035, "square", 0.22, 140);
        break;
    }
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
    this.noise(0.35, "brown", 0.75, 600);
    this.tone(90, 0.3, "sawtooth", 0.45, 30);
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
