/**
 * Adaptive procedural score (Web Audio, no samples). Original composition in
 * D minor, built from four layers that crossfade with the AI Director:
 *
 * - bed:    pedal drone + sparse glassy plucks (calm / relax)
 * - build:  taiko pulse, shaker, rising filtered drone (build)
 * - peak:   driving drums, string-like ostinato, monk-choir pad (peak)
 * - finale: heavy drum rolls, brass stabs, dark low choir (finale / Pure form)
 *
 * plus one-shot stingers on win / lose. Runs on the shared AudioContext from
 * audio.ts and its music bus (music volume). Call update() every frame.
 */

import { sfx } from "./audio";

type Layer = "bed" | "build" | "peak" | "finale";
const LAYERS: Layer[] = ["bed", "build", "peak", "finale"];

export interface MusicState {
  /** Director phase: calm / build / peak / relax. */
  phase: string;
  intensity: number;
  finale: boolean;
  /** A Pure form (the big one) is alive. */
  pure: boolean;
  /** False while paused (the score ducks). */
  active: boolean;
}

const BPM = 88;
/** One sixteenth note, seconds. */
const STEP = 60 / BPM / 4;
const LOOKAHEAD = 0.15;
/** Crossfade time constant, seconds (~3× this to settle). */
const FADE = 1.4;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A chord as a bass root (MIDI, octave 2) and intervals above it. */
type Chord = { root: number; tones: number[] };
const MIN = [0, 3, 7];
const MAJ = [0, 4, 7];
const ch = (root: number, tones: number[]): Chord => ({ root, tones });
// Four-bar loops. D = 38 (D2).
const CALM_PROG = [ch(38, MIN), ch(34, MAJ), ch(43, MIN), ch(45, MAJ)]; // Dm Bb Gm A
const PEAK_PROG = [ch(38, MIN), ch(34, MAJ), ch(41, MAJ), ch(36, MAJ)]; // Dm Bb F C
const FINALE_PROG = [ch(38, MIN), ch(39, MAJ), ch(34, MAJ), ch(45, MAJ)]; // Dm Eb Bb A
/** D minor pentatonic for the bed's glass plucks. */
const PENTA = [62, 65, 67, 69, 72, 74, 77, 79, 81];

/** Vowel formants (Hz) for the choir. */
const VOWEL_AH: [number, number, number] = [700, 1150, 2600];
const VOWEL_OH: [number, number, number] = [450, 800, 2830];

class Music {
  private ctx: AudioContext | null = null;
  /** Music master (ducks on pause, fades on stingers). */
  private main: GainNode | null = null;
  private layer = {} as Record<Layer, GainNode>;
  private level: Record<Layer, number> = { bed: 0, build: 0, peak: 0, finale: 0 };
  private choirIn = {} as Record<"peak" | "finale", GainNode>;
  private vibrato: GainNode | null = null;
  private buildFilter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private nextTime = 0;
  private step = 0;
  /** Score running (between game start and a stinger / title). */
  private running = false;

  /** Start the score for a new round. */
  start(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const l of LAYERS) {
      this.layer[l].gain.cancelScheduledValues(t);
      this.layer[l].gain.setValueAtTime(0, t);
      this.level[l] = 0;
    }
    this.main!.gain.cancelScheduledValues(t);
    this.main!.gain.setTargetAtTime(1, t, 0.3);
    this.step = 0;
    this.nextTime = t + 0.1;
    this.running = true;
  }

  /** Fade everything out (back to the title). */
  stop(): void {
    this.running = false;
    if (!this.ctx || !this.main) return;
    this.main.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
  }

  update(state: MusicState): void {
    if (!this.running) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Layer targets from the Director
    const target: Record<Layer, number> = { bed: 0, build: 0, peak: 0, finale: 0 };
    const i = Math.max(0, Math.min(1, state.intensity));
    if (state.finale || state.pure) {
      Object.assign(target, { bed: 0.12, build: 0.45, peak: 0.3, finale: 1 });
    } else if (state.phase === "peak") {
      Object.assign(target, { bed: 0.2, build: 0.55, peak: 1 });
    } else if (state.phase === "build") {
      Object.assign(target, { bed: 0.55, build: 0.35 + 0.65 * i });
    } else if (state.phase === "relax") {
      Object.assign(target, { bed: 0.9, build: 0.2 * i });
    } else {
      target.bed = 1;
    }
    for (const l of LAYERS) {
      if (Math.abs(target[l] - this.level[l]) > 0.001) {
        this.layer[l].gain.setTargetAtTime(target[l], t, FADE);
      }
      // Rough follower of the fade so scheduling can skip silent layers:
      // on at once when rising, ~6 s to die away when falling
      this.level[l] =
        target[l] > this.level[l] ? target[l] : this.level[l] * 0.99 + target[l] * 0.01;
    }
    this.main!.gain.setTargetAtTime(state.active ? 1 : 0.35, t, 0.2);
    // The build drone opens up as pressure rises
    this.buildFilter!.frequency.setTargetAtTime(160 + i * i * 1400, t, 0.8);

    // Fell behind (tab hidden, long pause): pick up from now
    if (this.nextTime < t - 0.2) this.nextTime = t + 0.05;
    while (this.nextTime < t + LOOKAHEAD) {
      this.playStep(this.step, this.nextTime, i);
      this.step++;
      this.nextTime += STEP;
    }
  }

  /** One-shot end cue; the score stops after it. */
  stinger(kind: "win" | "lose"): void {
    const ctx = this.ensure();
    if (!ctx) return;
    this.running = false;
    const t = ctx.currentTime + 0.05;
    for (const l of LAYERS) this.layer[l].gain.setTargetAtTime(0, t, 0.25);
    this.main!.gain.cancelScheduledValues(t);
    this.main!.gain.setValueAtTime(1, t);
    // Stingers go through the finale layer's reverb path at full level
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(this.main!);
    const bank = this.formantBank(kind === "win" ? VOWEL_AH : VOWEL_OH, out);
    if (kind === "win") {
      // Rising bright major cadence: Bb → C → D, choir swell and bells
      this.choir(t, [46, 50, 53, 58], 1.1, 0.5, bank);
      this.choir(t + 1.0, [48, 52, 55, 60], 1.1, 0.55, bank);
      this.choir(t + 2.0, [50, 54, 57, 62, 66], 4.5, 0.7, bank);
      this.drum(t + 2.0, 90, 40, 1.2, 0.9, 0.5, out);
      [74, 78, 81, 86].forEach((m, k) => this.bell(t + 2.1 + k * 0.18, m, 0.25, out));
    } else {
      // Sinking low cluster and a last heavy drum
      this.drum(t, 70, 30, 1.6, 1, 0.7, out);
      this.choir(t, [38, 45, 50, 53], 4.5, 0.6, bank, -200);
      this.choir(t + 0.4, [51], 4, 0.25, bank, -200);
      this.pluck(t + 1.5, 26, 3, 0.5, "sawtooth", 200, out);
    }
  }

  // --- Graph ---------------------------------------------------------------

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const ctx = sfx.context();
    if (!ctx) return null;
    this.ctx = ctx;

    this.main = ctx.createGain();
    this.main.gain.value = 0;
    // Dry plus a long hall: the "big room" the choir lives in
    const reverb = ctx.createConvolver();
    reverb.buffer = this.impulse(3.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    const dry = ctx.createGain();
    dry.gain.value = 0.85;
    this.main.connect(dry);
    this.main.connect(reverb);
    reverb.connect(wet);
    dry.connect(sfx.musicOut());
    wet.connect(sfx.musicOut());

    for (const l of LAYERS) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.main);
      this.layer[l] = g;
    }

    // Shared choir vibrato (cents)
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.1;
    this.vibrato = ctx.createGain();
    this.vibrato.gain.value = 9;
    lfo.connect(this.vibrato);
    lfo.start();

    this.choirIn.peak = this.formantBank(VOWEL_AH, this.layer.peak);
    this.choirIn.finale = this.formantBank(VOWEL_OH, this.layer.finale);

    // Bed: soft pedal D with a slowly breathing filter
    const bedLp = ctx.createBiquadFilter();
    bedLp.type = "lowpass";
    bedLp.frequency.value = 420;
    const bedLfo = ctx.createOscillator();
    bedLfo.frequency.value = 0.07;
    const bedLfoAmt = ctx.createGain();
    bedLfoAmt.gain.value = 180;
    bedLfo.connect(bedLfoAmt);
    bedLfoAmt.connect(bedLp.frequency);
    bedLfo.start();
    const bedG = ctx.createGain();
    bedG.gain.value = 0.22;
    bedLp.connect(bedG);
    bedG.connect(this.layer.bed);
    for (const [midi, wave, det] of [
      [38, "sine", 0],
      [45, "triangle", 4],
      [50, "sine", -5],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = wave;
      o.frequency.value = hz(midi);
      o.detune.value = det;
      o.connect(bedLp);
      o.start();
    }

    // Build: dark detuned saw drone whose filter follows intensity
    this.buildFilter = ctx.createBiquadFilter();
    this.buildFilter.type = "lowpass";
    this.buildFilter.frequency.value = 200;
    this.buildFilter.Q.value = 4;
    const buildG = ctx.createGain();
    buildG.gain.value = 0.12;
    this.buildFilter.connect(buildG);
    buildG.connect(this.layer.build);
    for (const det of [-9, 0, 8]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(26);
      o.detune.value = det;
      o.connect(this.buildFilter);
      o.start();
    }
    return ctx;
  }

  /** Three parallel vowel band-passes; returns the input node. */
  private formantBank(f: [number, number, number], dest: AudioNode): GainNode {
    const ctx = this.ctx!;
    const input = ctx.createGain();
    const gains = [1, 0.55, 0.2];
    f.forEach((freq, k) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = freq;
      bp.Q.value = 5 + k * 3;
      const g = ctx.createGain();
      g.gain.value = gains[k]! * 1.6;
      input.connect(bp);
      bp.connect(g);
      g.connect(dest);
    });
    return input;
  }

  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
      }
    }
    return buf;
  }

  private noise(): AudioBuffer {
    if (this.noiseBuf) return this.noiseBuf;
    const ctx = this.ctx!;
    const n = ctx.sampleRate;
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    return buf;
  }

  // --- Sequencer -------------------------------------------------------------

  private playStep(step: number, t: number, intensity: number): void {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const on = (l: Layer) => this.level[l] > 0.02;
    const L = this.layer;

    // Bed: chord pad on the bar, glass plucks scattered over it
    if (on("bed")) {
      const c = CALM_PROG[bar % 4]!;
      if (s === 0) this.pad(t, c.tones.map((x) => x + c.root + 12), STEP * 16 + 1, 0.06, L.bed);
      if (s % 2 === 0 && Math.random() < 0.1) {
        const m = PENTA[Math.floor(Math.random() * PENTA.length)]!;
        this.bell(t, m, 0.07, L.bed);
      }
    }

    // Build: taiko pulse, shaker, bass pulse on the chord root
    if (on("build")) {
      const c = CALM_PROG[bar % 4]!;
      if (s === 0 || s === 7 || s === 8 || (intensity > 0.6 && s === 10)) {
        this.drum(t, 95, 45, 0.45, s === 0 ? 0.55 : 0.38, 0.35, L.build);
      }
      if (s % 4 === 2) this.hat(t, 0.06, 5000, L.build);
      if (s % 2 === 0 && (s % 8 !== 6 || intensity > 0.5)) {
        this.pluck(t, c.root, STEP * 1.6, 0.16, "sawtooth", 260 + intensity * 600, L.build);
      }
    }

    // Peak: full kit, 16th ostinato, choir pad
    if (on("peak")) {
      const c = PEAK_PROG[bar % 4]!;
      if ([0, 3, 8, 11].includes(s)) this.drum(t, 110, 42, 0.35, 0.6, 0.3, L.peak);
      if (s === 4 || s === 12) this.snare(t, 0.3, L.peak);
      this.hat(t, s % 2 === 0 ? 0.07 : 0.035, 7500, L.peak);
      if (bar % 4 === 3 && s >= 12) this.drum(t, 180 - (s - 12) * 25, 70, 0.22, 0.35, 0.2, L.peak);
      // Driving low strings: root, fifth, octave, fifth
      const pat = [0, 7, 12, 7, 0, 7, 12, 15][s % 8]!;
      const note = c.root + 12 + (c.tones.includes(4) && pat === 15 ? 16 : pat);
      this.pluck(t, note, STEP * 0.9, 0.1, "sawtooth", 900 + intensity * 900, L.peak);
      if (s === 0) {
        // Choir: open voicing of the chord, top voice up an octave
        const v = [c.root + 12, c.root + 12 + c.tones[2]!, c.root + 24 + c.tones[1]!, c.root + 24 + c.tones[2]!];
        this.choir(t, v, STEP * 16 + 0.3, 0.32, this.choirIn.peak);
      }
      // A rising choir answer on the last bar of the loop
      if (bar % 4 === 3 && s === 8) {
        this.choir(t, [c.root + 31], STEP * 8, 0.18, this.choirIn.peak);
      }
    }

    // Finale: drum rolls, brass stabs, low choir
    if (on("finale")) {
      const c = FINALE_PROG[bar % 4]!;
      if (s % 2 === 0) this.drum(t, s % 4 === 0 ? 85 : 120, 38, 0.3, s % 4 === 0 ? 0.65 : 0.35, 0.4, L.finale);
      if (s === 14 || s === 15) this.drum(t, 150, 60, 0.18, 0.3, 0.2, L.finale);
      if (s === 4 || s === 12) this.snare(t, 0.35, L.finale);
      if (s === 0 || s === 10) {
        const stab = c.tones.map((x) => x + c.root + 12);
        this.brass(t, stab, s === 0 ? STEP * 5 : STEP * 3, 0.14, L.finale);
      }
      if (s === 0) {
        this.choir(t, [c.root, c.root + 12, c.root + 12 + c.tones[1]!], STEP * 16 + 0.3, 0.38, this.choirIn.finale);
        this.pluck(t, c.root - 12, STEP * 14, 0.3, "sawtooth", 180, L.finale);
      }
    }
  }

  // --- Instruments -------------------------------------------------------------

  /** Pitch-dropping drum body plus a burst of noise (taiko / kick / tom). */
  private drum(t: number, f0: number, f1: number, dur: number, gain: number, noiseAmt: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
    if (noiseAmt > 0) {
      const n = ctx.createBufferSource();
      n.buffer = this.noise();
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1200;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(gain * noiseAmt, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(dest);
      n.start(t, Math.random() * 0.8);
      n.stop(t + 0.1);
    }
  }

  private snare(t: number, gain: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const n = ctx.createBufferSource();
    n.buffer = this.noise();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    n.connect(bp);
    bp.connect(g);
    g.connect(dest);
    n.start(t, Math.random() * 0.8);
    n.stop(t + 0.2);
    this.drum(t, 220, 150, 0.1, gain * 0.6, 0, dest);
  }

  private hat(t: number, gain: number, cutoff: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const n = ctx.createBufferSource();
    n.buffer = this.noise();
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    n.connect(hp);
    hp.connect(g);
    g.connect(dest);
    n.start(t, Math.random() * 0.8);
    n.stop(t + 0.05);
  }

  /** Short filtered note (bass pulse, string ostinato). */
  private pluck(t: number, midi: number, dur: number, gain: number, wave: OscillatorType, cutoff: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = wave;
    o.frequency.value = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(cutoff * 2, t);
    lp.frequency.exponentialRampToValueAtTime(cutoff * 0.6, t + dur);
    lp.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp);
    lp.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Soft sustained chord (bed). */
  private pad(t: number, midis: number[], dur: number, gain: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    lp.connect(g);
    g.connect(dest);
    for (const m of midis) {
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = hz(m);
      o.detune.value = (Math.random() - 0.5) * 10;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  /** Glassy bell: sine plus an inharmonic partial, long ring. */
  private bell(t: number, midi: number, gain: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    for (const [ratio, amp, dur] of [
      [1, 1, 2.2],
      [2.76, 0.35, 0.9],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = hz(midi) * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain * amp, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(dest);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
  }

  /** Monk choir: detuned saws with vibrato through a vowel formant bank. */
  private choir(t: number, midis: number[], dur: number, gain: number, bank: AudioNode, glideCents = 0): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const attack = Math.min(0.7, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + dur - Math.min(0.8, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    g.connect(bank);
    for (const m of midis) {
      for (const det of [-7, 6]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = hz(m);
        o.detune.setValueAtTime(det, t);
        if (glideCents) o.detune.linearRampToValueAtTime(det + glideCents, t + dur);
        this.vibrato!.connect(o.detune);
        const v = ctx.createGain();
        v.gain.value = 1 / midis.length;
        o.connect(v);
        v.connect(g);
        o.start(t);
        o.stop(t + dur + 0.7);
        o.onended = () => this.vibrato?.disconnect(o.detune);
      }
    }
  }

  /** Brass stab: saws with a filter that blares open then closes. */
  private brass(t: number, midis: number[], dur: number, gain: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 1.5;
    lp.frequency.setValueAtTime(300, t);
    lp.frequency.exponentialRampToValueAtTime(2600, t + 0.06);
    lp.frequency.exponentialRampToValueAtTime(700, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    g.gain.setValueAtTime(gain, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g);
    g.connect(dest);
    for (const m of midis) {
      for (const det of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = hz(m);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.02);
      }
    }
  }
}

export const music = new Music();
