/**
 * Action-based input with modern shooter defaults.
 *
 * Keyboard + mouse              Controller (standard / Xbox layout)
 * WASD   move                   LS  move         L3  sprint (toggle)
 * Mouse  look                   RS  look         R3  melee
 * LMB    fire (right gun)       RT  fire (right gun)
 * RMB    aim / zoom · fire      LT  aim / zoom · fire left gun when dual-wielding
 *        left gun (dual)        A   jump         B   crouch (toggle)
 * Space  jump                   X   reload · use / pick up when prompted
 * Shift  sprint (hold)              (hold on a one-handed gun to dual-wield)
 * C      crouch (toggle)        Y   swap weapon (2nd scope zoom while scoped)
 * Ctrl   crouch (hold)          RB  throw grenade
 * R      reload                 LB  next grenade type
 * E / F  use · pick up · hold   D-pad ↑ medkit  ↓ pills  ← → swap weapon
 *        to revive / dual-wield View  call for help
 * V      melee (lunge / shove)  Start pause
 * G      throw grenade
 * Q      next grenade type
 * 3–6    frag / plasma / pipe / molotov
 * H / X  medkit / pills
 * 1–2, wheel  weapon slots (wheel = 2nd zoom while scoped)
 * Z, MMB call for help
 * B      AI takeover (toggle)
 * Esc / P pause
 */

export type Action =
  | "fire"
  | "ads"
  | "jump"
  | "sprint"
  | "crouchHold"
  | "crouchToggle"
  | "reload"
  | "use"
  /** Controller X: use when something is in reach, otherwise reload. */
  | "useOrReload"
  | "melee"
  /** Throw the selected grenade. */
  | "grenade"
  /** Select the next grenade type. */
  | "grenadeCycle"
  | "grenadeFrag"
  | "grenadePlasma"
  | "grenadePipe"
  | "grenadeMolotov"
  | "medkit"
  | "pills"
  | "callHelp"
  /** Hand the player's survivor to the AI, or take it back. */
  | "takeover"
  | "weapon1"
  | "weapon2"
  | "nextWeapon"
  | "prevWeapon"
  | "pause"
  | "moveF"
  | "moveB"
  | "moveL"
  | "moveR";

export type Device = "mouse" | "pad";

/** Player control settings, kept in this browser's localStorage only. */
export interface ControlSettings {
  /** Radians of turn per mouse pixel. */
  mouseSens: number;
  /** Max stick turn speed (radians / second). */
  stickSens: number;
  /** Look speed multiplier while aiming down sights (both devices). */
  adsMult: number;
  invertY: boolean;
  /** Controller aim assist (slowdown over targets, snap on aim). */
  aimAssist: boolean;
  vibration: boolean;
  /**
   * Ask for raw (unaccelerated) pointer-lock movement where supported.
   * Turn off to A/B test over remote-desktop links.
   */
  rawMouse: boolean;
}

const SETTINGS_KEY = "zombied.controls";
export const DEFAULT_SETTINGS: ControlSettings = {
  mouseSens: 0.0015,
  stickSens: 3.4,
  adsMult: 0.7,
  invertY: false,
  aimAssist: true,
  vibration: true,
  rawMouse: true,
};

/*
 * Pointer-lock spike filter. See docs/remote-mouse-spikes.md.
 *
 * Browsers that implement pointer lock by warping the cursor back to the
 * centre can leak that warp as one huge movementX/Y (often about half the
 * window), mostly right after the lock changes. A real flick ramps up over
 * several events, so instead of a fixed cut-off an event is only dropped when
 * it is both large and far bigger than the motion just before it.
 */
/** Ignore movement for this long after the lock is gained. */
const LOCK_SETTLE_MS = 100;
/** Events at or under this size (px on either axis) are always kept. */
const SPIKE_MIN_PX = 200;
/** A larger event is a spike if it is this many times the previous one. */
const SPIKE_RATIO = 4;
/** Motion older than this no longer counts as "the motion just before". */
const SPIKE_HISTORY_MS = 50;

/** `?mouselog` in the URL logs every pointer-lock mousemove to the console. */
const MOUSE_LOG =
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).has("mouselog");

const STICK_DEADZONE = 0.12;
const STICK_OUTER = 0.95;
const TRIGGER_THRESHOLD = 0.3;
/** Extra turn speed when the look stick is held at its edge (modern "turn boost"). */
const TURN_BOOST_MAX = 1.7;
const TURN_BOOST_DELAY = 0.15;
const TURN_BOOST_RAMP = 0.35;

const KEY_BINDINGS: Record<string, Action> = {
  KeyW: "moveF",
  ArrowUp: "moveF",
  KeyS: "moveB",
  ArrowDown: "moveB",
  KeyA: "moveL",
  ArrowLeft: "moveL",
  KeyD: "moveR",
  ArrowRight: "moveR",
  Space: "jump",
  ShiftLeft: "sprint",
  ShiftRight: "sprint",
  KeyC: "crouchToggle",
  ControlLeft: "crouchHold",
  ControlRight: "crouchHold",
  KeyR: "reload",
  KeyE: "use",
  KeyF: "use",
  KeyV: "melee",
  KeyG: "grenade",
  KeyQ: "grenadeCycle",
  KeyH: "medkit",
  KeyX: "pills",
  KeyZ: "callHelp",
  KeyT: "callHelp",
  KeyB: "takeover",
  Digit1: "weapon1",
  Digit2: "weapon2",
  Digit3: "grenadeFrag",
  Digit4: "grenadePlasma",
  Digit5: "grenadePipe",
  Digit6: "grenadeMolotov",
  KeyP: "pause",
  Escape: "pause",
};

const MOUSE_BINDINGS: Record<number, Action> = {
  0: "fire",
  1: "callHelp",
  2: "ads",
  3: "melee", // thumb back
  4: "nextWeapon", // thumb forward
};

/** Standard Gamepad mapping indices. */
const PAD_BINDINGS: Record<number, Action> = {
  0: "jump", // A
  1: "crouchToggle", // B
  2: "useOrReload", // X
  3: "nextWeapon", // Y
  4: "grenadeCycle", // LB
  5: "grenade", // RB
  6: "ads", // LT
  7: "fire", // RT
  8: "callHelp", // View / Back
  9: "pause", // Start / Menu
  10: "sprint", // L3 (toggle handled in game)
  11: "melee", // R3
  12: "medkit", // D-pad up
  13: "pills", // D-pad down
  14: "prevWeapon", // D-pad left
  15: "nextWeapon", // D-pad right
};

function loadSettings(): ControlSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<ControlSettings>) };
  } catch {
    /* storage blocked or corrupt — use defaults */
  }
  return { ...DEFAULT_SETTINGS };
}

/** Radial deadzone + outer threshold, then an exponential response curve. */
function shapeStick(x: number, y: number, exponent: number): { x: number; y: number; mag: number } {
  const mag = Math.hypot(x, y);
  if (mag < STICK_DEADZONE) return { x: 0, y: 0, mag: 0 };
  const scaled = Math.min(1, (mag - STICK_DEADZONE) / (STICK_OUTER - STICK_DEADZONE));
  const curved = Math.pow(scaled, exponent);
  return { x: (x / mag) * curved, y: (y / mag) * curved, mag: scaled };
}

export class Input {
  /** Actions held per source (so keyboard and pad don't release each other). */
  private kbHeld = new Set<Action>();
  private mouseHeld = new Set<Action>();
  private padHeld = new Set<Action>();
  private pressedNow = new Set<Action>();
  private releasedNow = new Set<Action>();

  /** Mouse look this frame, radians (sensitivity applied, ADS scale not). */
  mouseLook = { yaw: 0, pitch: 0 };
  /** Stick look this frame, radians (sensitivity + boost applied, ADS scale not). */
  stickLook = { yaw: 0, pitch: 0 };
  /** Analog move from the left stick (x = strafe right, y = forward). */
  move = { x: 0, y: 0 };
  /** Net weapon cycle requests this frame from the mouse wheel. */
  wheel = 0;
  pointerLocked = false;
  gamepadConnected = false;
  /** Device the player last used — drives prompts and aim assist. */
  lastDevice: Device = "mouse";
  settings: ControlSettings = loadSettings();

  /** Called on Start / A while in menus. */
  onMenuButton: (() => void) | null = null;
  /** Called when pointer lock is lost (Esc) — game pauses. */
  onLockLost: (() => void) | null = null;

  private canvas: HTMLCanvasElement;
  private padPrev: boolean[] = [];
  private boostTime = 0;
  private pad: Gamepad | null = null;
  /** Spike filter state (see SPIKE_* constants). */
  private lockedAt = 0;
  private lastMoveAt = 0;
  private lastMoveMag = 0;
  /** Delta of the previous event if it was dropped as a spike, else null. */
  private lastSpike: { dx: number; dy: number } | null = null;

  private readonly canCaptureMouse: () => boolean;

  constructor(canvas: HTMLCanvasElement, canCaptureMouse: () => boolean) {
    this.canvas = canvas;
    this.canCaptureMouse = canCaptureMouse;

    window.addEventListener("keydown", (e) => {
      const action = KEY_BINDINGS[e.code];
      if (e.code === "Space" || e.code.startsWith("Arrow") || e.code.startsWith("Control")) {
        e.preventDefault();
      }
      this.lastDevice = "mouse";
      if (!action || e.repeat) return;
      this.press(this.kbHeld, action);
    });
    window.addEventListener("keyup", (e) => {
      const action = KEY_BINDINGS[e.code];
      if (action) this.release(this.kbHeld, action);
    });
    // Losing focus (alt-tab, remote window) never delivers keyup: clear held
    // input so you don't keep running or firing.
    window.addEventListener("blur", () => {
      this.kbHeld.clear();
      this.mouseHeld.clear();
    });

    document.addEventListener("pointerlockchange", () => {
      const was = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) this.mouseHeld.clear();
      this.lockedAt = performance.now();
      this.lastMoveMag = 0;
      this.lastSpike = null;
      if (was && !this.pointerLocked && this.onLockLost) this.onLockLost();
    });

    document.addEventListener("mousemove", (e) => {
      if (!this.pointerLocked) return;
      const dx = e.movementX;
      const dy = e.movementY;
      const now = performance.now();
      const mag = Math.max(Math.abs(dx), Math.abs(dy));
      const recent = now - this.lastMoveAt <= SPIKE_HISTORY_MS;
      const prev = recent ? this.lastMoveMag : 0;
      const spike = recent ? this.lastSpike : null;
      let drop: "" | "settle" | "spike" | "warp-back" = "";
      if (now - this.lockedAt < LOCK_SETTLE_MS) drop = "settle";
      else if (mag > SPIKE_MIN_PX) {
        if (spike) {
          // Right after a dropped spike: the same direction again is a fast
          // flick (keep it); the opposite direction is the warp snapping back.
          if (dx * spike.dx + dy * spike.dy < 0) drop = "warp-back";
        } else if (mag > prev * SPIKE_RATIO) {
          drop = "spike";
        }
      }
      if (MOUSE_LOG) {
        console.debug(
          `[mouse] dx=${dx} dy=${dy} dt=${(now - this.lastMoveAt).toFixed(1)}ms` +
            (drop ? ` DROP(${drop})` : ""),
        );
      }
      this.lastMoveAt = now;
      this.lastMoveMag = mag;
      // A genuinely fast flick that starts from rest loses only its first
      // event: the next one in the same direction is kept.
      this.lastSpike = drop === "spike" ? { dx, dy } : null;
      if (drop) return;
      if (dx !== 0 || dy !== 0) this.lastDevice = "mouse";
      const s = this.settings;
      this.mouseLook.yaw -= dx * s.mouseSens;
      this.mouseLook.pitch -= dy * s.mouseSens * (s.invertY ? -1 : 1);
    });

    canvas.addEventListener("mousedown", (e) => {
      this.lastDevice = "mouse";
      if (!this.pointerLocked) {
        // First click only captures the mouse; don't also fire.
        if (e.button === 0) this.requestLock();
        return;
      }
      const action = MOUSE_BINDINGS[e.button];
      if (action) {
        e.preventDefault();
        this.press(this.mouseHeld, action);
      }
    });
    window.addEventListener("mouseup", (e) => {
      // Thumb buttons are bound in-game; stop them navigating back/forward
      if (this.pointerLocked && (e.button === 3 || e.button === 4)) e.preventDefault();
      const action = MOUSE_BINDINGS[e.button];
      if (action) this.release(this.mouseHeld, action);
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.pointerLocked) return;
        e.preventDefault();
        if (e.deltaY !== 0) this.wheel += e.deltaY > 0 ? 1 : -1;
      },
      { passive: false },
    );
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("gamepadconnected", () => {
      this.gamepadConnected = true;
      this.lastDevice = "pad";
    });
  }

  private press(set: Set<Action>, a: Action): void {
    if (!this.held(a)) this.pressedNow.add(a);
    set.add(a);
  }

  private release(set: Set<Action>, a: Action): void {
    set.delete(a);
    if (!this.held(a)) this.releasedNow.add(a);
  }

  /** Swallow this frame's press (e.g. the Start that began a game). */
  consume(a: Action): void {
    this.pressedNow.delete(a);
  }

  held(a: Action): boolean {
    return this.kbHeld.has(a) || this.mouseHeld.has(a) || this.padHeld.has(a);
  }

  pressed(a: Action): boolean {
    return this.pressedNow.has(a);
  }

  released(a: Action): boolean {
    return this.releasedNow.has(a);
  }

  saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
  }

  requestLock(): void {
    if (this.pointerLocked || !this.canCaptureMouse()) return;
    // Raw (unaccelerated) movement where supported; fall back to plain lock.
    const el = this.canvas as HTMLCanvasElement & {
      requestPointerLock(opts?: { unadjustedMovement?: boolean }): Promise<void> | void;
    };
    if (!this.settings.rawMouse) {
      try {
        const q = el.requestPointerLock();
        if (q && typeof q.catch === "function") q.catch(() => {});
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!this.canCaptureMouse()) return;
          try {
            const q = el.requestPointerLock();
            if (q && typeof q.catch === "function") q.catch(() => {});
          } catch {
            /* ignore */
          }
        });
      }
    } catch {
      /* ignore */
    }
  }

  exitLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  /** Can the player act right now (mouse captured, or on a controller)? */
  get controlling(): boolean {
    return this.pointerLocked || (this.gamepadConnected && this.lastDevice === "pad");
  }

  /** Read the gamepad once per frame, before game logic. */
  poll(dt: number): void {
    this.move.x = 0;
    this.move.y = 0;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected) ?? null;
    this.pad = pad;
    this.gamepadConnected = !!pad;
    if (!pad) {
      for (const a of this.padHeld) this.release(this.padHeld, a);
      this.padPrev = [];
      return;
    }

    const btn = (i: number) => {
      const b = pad.buttons[i];
      if (!b) return false;
      return i === 6 || i === 7 ? b.value > TRIGGER_THRESHOLD : b.pressed;
    };

    const ls = shapeStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0, 1.4);
    const rs = shapeStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, 2.2);
    const now = pad.buttons.map((_, i) => btn(i));
    if (ls.mag > 0 || rs.mag > 0 || now.some(Boolean)) this.lastDevice = "pad";

    this.move.x = ls.x;
    this.move.y = -ls.y;

    // Turn boost: holding the look stick at its edge ramps horizontal speed up
    if (rs.mag > 0.97 && Math.abs(rs.x) > 0.7) this.boostTime += dt;
    else this.boostTime = 0;
    const boostT = Math.min(1, Math.max(0, this.boostTime - TURN_BOOST_DELAY) / TURN_BOOST_RAMP);
    const boost = 1 + (TURN_BOOST_MAX - 1) * boostT;

    const s = this.settings;
    this.stickLook.yaw -= rs.x * s.stickSens * boost * dt;
    this.stickLook.pitch -= rs.y * s.stickSens * 0.72 * dt * (s.invertY ? -1 : 1);

    for (const [i, action] of Object.entries(PAD_BINDINGS)) {
      const idx = Number(i);
      const down = now[idx] ?? false;
      const was = this.padPrev[idx] ?? false;
      if (down && !was) this.press(this.padHeld, action);
      else if (!down && was) {
        // Another button may share the action (Y and D-pad right)
        const stillHeld = Object.entries(PAD_BINDINGS).some(
          ([j, a]) => a === action && Number(j) !== idx && now[Number(j)],
        );
        if (!stillHeld) this.release(this.padHeld, action);
      }
    }
    if (((now[9] && !this.padPrev[9]) || (now[0] && !this.padPrev[0])) && this.onMenuButton) {
      this.onMenuButton();
    }
    this.padPrev = now;
  }

  /** Controller rumble (no-op if unsupported or disabled). */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.settings.vibration || !this.pad || this.lastDevice !== "pad") return;
    const act = (this.pad as Gamepad & {
      vibrationActuator?: { playEffect?: (type: string, p: object) => Promise<unknown> };
    }).vibrationActuator;
    act?.playEffect?.("dual-rumble", {
      duration: ms,
      strongMagnitude: Math.min(1, strong),
      weakMagnitude: Math.min(1, weak),
    })?.catch(() => {});
  }

  endFrame(): void {
    this.pressedNow.clear();
    this.releasedNow.clear();
    this.mouseLook.yaw = 0;
    this.mouseLook.pitch = 0;
    this.stickLook.yaw = 0;
    this.stickLook.pitch = 0;
    this.wheel = 0;
  }
}
