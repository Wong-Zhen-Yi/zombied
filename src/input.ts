export class Input {
  keys = new Set<string>();
  justPressed = new Set<string>();
  justReleased = new Set<string>();
  /** Accumulated mouse deltas while pointer-locked (pixels). */
  mouseDelta = { x: 0, y: 0 };
  pointerLocked = false;
  /** Legacy click flag for UI / non-lock fallback. */
  mouse = { down: false, justPressed: false };

  private canvas: HTMLCanvasElement;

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
      if (!this.keys.has(e.code)) this.justPressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      this.justReleased.add(e.code);
    });

    document.addEventListener("pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });

    document.addEventListener("mousemove", (e) => {
      if (!this.pointerLocked) return;
      this.mouseDelta.x += e.movementX;
      this.mouseDelta.y += e.movementY;
    });

    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 0) {
        this.mouse.down = true;
        this.mouse.justPressed = true;
        if (!this.pointerLocked) {
          void this.canvas.requestPointerLock();
        }
      }
    });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.down = false;
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  requestLock(): void {
    if (!this.pointerLocked) void this.canvas.requestPointerLock();
  }

  exitLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  endFrame(): void {
    this.justPressed.clear();
    this.justReleased.clear();
    this.mouse.justPressed = false;
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  pressed(code: string): boolean {
    return this.justPressed.has(code);
  }
}
