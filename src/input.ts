/** Player look / control settings, kept in this browser's localStorage only. */
export interface LookSettings {
  /** Radians of turn per mouse pixel. */
  mouseSens: number;
  /** Max stick turn speed (radians / second). */
  stickSens: number;
  invertY: boolean;
  /**
   * Ask for raw (unaccelerated) pointer-lock movement where supported.
   * Turn off to A/B test over remote-desktop links.
   */
  rawMouse: boolean;
}

const SETTINGS_KEY = "zombied.look";
export const DEFAULT_LOOK: LookSettings = {
  mouseSens: 0.0015,
  stickSens: 3.2,
  invertY: false,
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

const STICK_DEADZONE = 0.16;
const TRIGGER_THRESHOLD = 0.35;

/** Standard-mapping gamepad buttons → keyboard codes the game already reads. */
const PAD_BUTTON_KEYS: Record<number, string> = {
  0: "Space", // A — jump / call help when pinned
  1: "KeyF", // B — shove
  2: "KeyR", // X — reload
  3: "KeyE", // Y — use / hold to revive
  6: "KeyF", // LT — shove
  10: "ShiftLeft", // L3 — sprint
  12: "KeyQ", // D-pad up — medkit
  13: "KeyG", // D-pad down — pills
  14: "KeyC", // D-pad left — pipe bomb
  15: "KeyV", // D-pad right — molotov
};
const PAD_FIRE = 7; // RT
const PAD_PREV = 4; // LB
const PAD_NEXT = 5; // RB
const PAD_START = 9;

function loadSettings(): LookSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_LOOK, ...(JSON.parse(raw) as Partial<LookSettings>) };
  } catch {
    /* storage blocked or corrupt — use defaults */
  }
  return { ...DEFAULT_LOOK };
}

function applyDeadzone(x: number, y: number): { x: number; y: number } {
  const mag = Math.hypot(x, y);
  if (mag < STICK_DEADZONE) return { x: 0, y: 0 };
  // Rescale so motion starts at 0 just outside the deadzone, then square it
  // for fine aim near the centre and full speed at the edge.
  const scaled = Math.min(1, (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  const curved = scaled * scaled;
  return { x: (x / mag) * curved, y: (y / mag) * curved };
}

export class Input {
  /** Keyboard keys held. */
  private kbKeys = new Set<string>();
  /** Keys held via gamepad buttons. */
  private padKeys = new Set<string>();
  justPressed = new Set<string>();
  justReleased = new Set<string>();
  /** Look change this frame, radians (mouse + stick, settings applied). */
  look = { yaw: 0, pitch: 0 };
  /** Analog move from the left stick (x = strafe right, y = forward). */
  move = { x: 0, y: 0 };
  /** -1 / +1 weapon cycle requests this frame (wheel, LB/RB). */
  weaponCycle = 0;
  pointerLocked = false;
  /** True while a gamepad is connected and was used recently. */
  gamepadActive = false;
  settings: LookSettings = loadSettings();
  mouse = { down: false, justPressed: false };
  private padFireHeld = false;
  private padFirePressed = false;
  private padPrevButtons: boolean[] = [];
  /** Called on gamepad Start/A when no game is running (menus). */
  onMenuButton: (() => void) | null = null;

  private canvas: HTMLCanvasElement;
  /** Spike filter state (see SPIKE_* constants). */
  private lockedAt = 0;
  private lastMoveAt = 0;
  private lastMoveMag = 0;
  /** Delta of the previous event if it was dropped as a spike, else null. */
  private lastSpike: { dx: number; dy: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    window.addEventListener("keydown", (e) => {
      if (
        ["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
          e.code,
        )
      ) {
        e.preventDefault();
      }
      if (!this.down(e.code)) this.justPressed.add(e.code);
      this.kbKeys.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      this.kbKeys.delete(e.code);
      this.justReleased.add(e.code);
    });
    // Losing focus (alt-tab, remote window) never delivers keyup: clear held
    // input so you don't keep running or firing.
    window.addEventListener("blur", () => {
      this.kbKeys.clear();
      this.mouse.down = false;
    });

    document.addEventListener("pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) this.mouse.down = false;
      this.lockedAt = performance.now();
      this.lastMoveMag = 0;
      this.lastSpike = null;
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
      const s = this.settings;
      this.look.yaw -= dx * s.mouseSens;
      this.look.pitch -= dy * s.mouseSens * (s.invertY ? -1 : 1);
    });

    canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (!this.pointerLocked) {
        // First click only captures the mouse; don't also fire.
        this.requestLock();
        return;
      }
      this.mouse.down = true;
      this.mouse.justPressed = true;
    });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.down = false;
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.pointerLocked) return;
        e.preventDefault();
        if (e.deltaY !== 0) this.weaponCycle += e.deltaY > 0 ? 1 : -1;
      },
      { passive: false },
    );
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
  }

  requestLock(): void {
    if (this.pointerLocked) return;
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

  /** Read the gamepad once per frame, before game logic. */
  poll(dt: number): void {
    this.move.x = 0;
    this.move.y = 0;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected) ?? null;
    if (!pad) {
      this.gamepadActive = false;
      this.releasePad();
      return;
    }

    const btn = (i: number) => {
      const b = pad.buttons[i];
      if (!b) return false;
      return i === 6 || i === PAD_FIRE ? b.value > TRIGGER_THRESHOLD : b.pressed;
    };
    const edge = (i: number) => btn(i) && !this.padPrevButtons[i];

    const ls = applyDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const rs = applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const anyInput =
      ls.x !== 0 || ls.y !== 0 || rs.x !== 0 || rs.y !== 0 ||
      pad.buttons.some((_, i) => btn(i));
    if (anyInput) this.gamepadActive = true;

    this.move.x = ls.x;
    this.move.y = -ls.y;

    const s = this.settings;
    this.look.yaw -= rs.x * s.stickSens * dt;
    this.look.pitch -= rs.y * s.stickSens * 0.7 * dt * (s.invertY ? -1 : 1);

    // Buttons mapped onto keyboard codes
    const nowKeys = new Set<string>();
    for (const [i, code] of Object.entries(PAD_BUTTON_KEYS)) {
      if (btn(Number(i))) nowKeys.add(code);
    }
    for (const code of nowKeys) {
      if (!this.down(code)) this.justPressed.add(code);
    }
    for (const code of this.padKeys) {
      if (!nowKeys.has(code) && !this.kbKeys.has(code)) this.justReleased.add(code);
    }
    this.padKeys = nowKeys;

    const fire = btn(PAD_FIRE);
    this.padFirePressed = fire && !this.padFireHeld;
    this.padFireHeld = fire;

    if (edge(PAD_PREV)) this.weaponCycle -= 1;
    if (edge(PAD_NEXT)) this.weaponCycle += 1;
    if ((edge(PAD_START) || edge(0)) && this.onMenuButton) this.onMenuButton();

    this.padPrevButtons = pad.buttons.map((_, i) => btn(i));
  }

  private releasePad(): void {
    this.padKeys.clear();
    this.padFireHeld = false;
    this.padFirePressed = false;
    this.padPrevButtons = [];
  }

  /** Can the player shoot / look right now (mouse captured or pad in use)? */
  get controlling(): boolean {
    return this.pointerLocked || this.gamepadActive;
  }

  fireHeld(): boolean {
    return (this.mouse.down && this.pointerLocked) || this.padFireHeld;
  }

  firePressed(): boolean {
    return (this.mouse.justPressed && this.pointerLocked) || this.padFirePressed;
  }

  endFrame(): void {
    this.justPressed.clear();
    this.justReleased.clear();
    this.mouse.justPressed = false;
    this.padFirePressed = false;
    this.look.yaw = 0;
    this.look.pitch = 0;
    this.weaponCycle = 0;
  }

  down(code: string): boolean {
    return this.kbKeys.has(code) || this.padKeys.has(code);
  }

  pressed(code: string): boolean {
    return this.justPressed.has(code);
  }
}
