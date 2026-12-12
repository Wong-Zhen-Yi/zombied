import type { Vec2 } from "./math";
import type { LevelWall, NavPoint, Ramp } from "./types";

/**
 * 3D collision world: axis-aligned solids with a real bottom and top, ramps
 * (and stairs, which are ramps drawn as steps), a ground plane at height 0,
 * and a waypoint graph so the AI can find its way between levels.
 *
 * Coordinates: the map plane is (x, y) as everywhere else (map y = world Z);
 * heights are separate numbers ("elev"). P3 points use the Three.js layout:
 * { x, y = height, z = map y }.
 */

/** Highest ledge a walker steps up without jumping. */
export const STEP = 18;
export const GRAVITY = 820;
/** Collision height of a survivor (eye is a little below). */
export const SURVIVOR_HEIGHT = 62;
/** Ledge a survivor bot will jump onto (a jump reaches ~51). */
export const JUMP_CLIMB = 44;
/** Ledge a combat form, stalker or infection form will leap onto. */
export const LEAP_CLIMB = 92;
const MAX_FALL = 1400;

export type P3 = { x: number; y: number; z: number };

/** Anything that walks: survivors and Flood forms. */
export interface Body {
  pos: Vec2;
  radius: number;
  /** Feet height in the world. */
  elev: number;
  /** Vertical speed (up is +). */
  velY: number;
  /** Height of the surface under the body (== elev when standing). */
  ground: number;
}

/** A body's route through the waypoint graph (see World.navStep). */
export interface NavState {
  path: number[];
  timer: number;
  goal: number;
}

export function newNav(): NavState {
  return { path: [], timer: 0, goal: -1 };
}

export function onGround(b: Body): boolean {
  return b.velY <= 0 && b.elev <= b.ground + 0.01;
}

/** A point `h` above the body's feet, as a P3. */
export function bodyPoint(b: Body, h: number): P3 {
  return { x: b.pos.x, y: b.elev + h, z: b.pos.y };
}

interface Solid {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  base: number;
  top: number;
  ramp: Ramp | null;
  off: boolean;
  stamp: number;
}

interface Edge {
  to: number;
  /** Tallest ledge on the way (≤ STEP: plain walking). */
  climb: number;
  cost: number;
}

export interface Resolved {
  x: number;
  y: number;
  pushed: boolean;
  /** Tallest surface among what blocked (for hopping onto it). */
  blockTop: number;
}

const CELL = 200;

export class World {
  readonly nodes: NavPoint[];
  private cells: Solid[][] = [];
  private cols: number;
  private rows: number;
  private stamp = 0;
  private edges: Edge[][] = [];
  private pathCache = new Map<string, number[]>();
  private door: Solid | null = null;

  constructor(
    width: number,
    height: number,
    walls: LevelWall[],
    ramps: Ramp[],
    door: LevelWall | null,
    nodes: NavPoint[],
  ) {
    this.cols = Math.ceil(width / CELL) + 1;
    this.rows = Math.ceil(height / CELL) + 1;
    for (let i = 0; i < this.cols * this.rows; i++) this.cells.push([]);
    for (const w of walls) this.add(w, null);
    for (const r of ramps) this.add(r, r);
    if (door) this.door = this.add(door, null);
    this.nodes = nodes;
    this.buildGraph();
  }

  private add(r: LevelWall | Ramp, ramp: Ramp | null): Solid {
    const top = ramp ? Math.max(ramp.low, ramp.high) : (r as LevelWall).top;
    const s: Solid = {
      x0: r.x,
      y0: r.y,
      x1: r.x + r.w,
      y1: r.y + r.h,
      base: ramp ? 0 : (r as LevelWall).base,
      top,
      ramp,
      off: false,
      stamp: 0,
    };
    const [c0, r0] = this.cell(s.x0, s.y0);
    const [c1, r1] = this.cell(s.x1, s.y1);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) this.cells[cy * this.cols + cx]!.push(s);
    }
    return s;
  }

  openDoor(): void {
    if (!this.door || this.door.off) return;
    this.door.off = true;
    this.pathCache.clear();
    this.buildGraph();
  }

  private cell(x: number, y: number): [number, number] {
    return [
      Math.max(0, Math.min(this.cols - 1, Math.floor(x / CELL))),
      Math.max(0, Math.min(this.rows - 1, Math.floor(y / CELL))),
    ];
  }

  /** Solids whose footprint may touch the box. */
  private query(x0: number, y0: number, x1: number, y1: number): Solid[] {
    const out: Solid[] = [];
    const stamp = ++this.stamp;
    const [c0, r0] = this.cell(x0, y0);
    const [c1, r1] = this.cell(x1, y1);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        for (const s of this.cells[cy * this.cols + cx]!) {
          if (s.stamp === stamp || s.off) continue;
          s.stamp = stamp;
          if (s.x1 < x0 || s.x0 > x1 || s.y1 < y0 || s.y0 > y1) continue;
          out.push(s);
        }
      }
    }
    return out;
  }

  /** Walkable height of a solid at a map point (ramps slope, boxes are flat). */
  private surface(s: Solid, px: number, py: number): number {
    const r = s.ramp;
    if (!r) return s.top;
    let f: number;
    switch (r.rise) {
      case "e":
        f = (px - s.x0) / (s.x1 - s.x0);
        break;
      case "w":
        f = (s.x1 - px) / (s.x1 - s.x0);
        break;
      case "s":
        f = (py - s.y0) / (s.y1 - s.y0);
        break;
      default:
        f = (s.y1 - py) / (s.y1 - s.y0);
    }
    f = Math.max(0, Math.min(1, f));
    return r.low + (r.high - r.low) * f;
  }

  /**
   * Highest walkable surface under a circle at or below `limit`
   * (0 = the ground). Ramps count at the circle's centre.
   */
  support(x: number, y: number, r: number, limit: number): number {
    let best = 0;
    const rr = r * 0.6;
    for (const s of this.query(x - rr, y - rr, x + rr, y + rr)) {
      const nx = Math.max(s.x0, Math.min(x, s.x1));
      const ny = Math.max(s.y0, Math.min(y, s.y1));
      if ((x - nx) ** 2 + (y - ny) ** 2 > rr * rr) continue;
      const h = this.surface(s, nx, ny);
      if (h <= limit && h > best) best = h;
    }
    return best;
  }

  /** Lowest underside above `head` over the circle (Infinity if open sky). */
  private ceiling(x: number, y: number, r: number, head: number): number {
    let best = Infinity;
    const rr = r * 0.6;
    for (const s of this.query(x - rr, y - rr, x + rr, y + rr)) {
      if (s.ramp || s.base < head - 2) continue;
      const nx = Math.max(s.x0, Math.min(x, s.x1));
      const ny = Math.max(s.y0, Math.min(y, s.y1));
      if ((x - nx) ** 2 + (y - ny) ** 2 > rr * rr) continue;
      best = Math.min(best, s.base);
    }
    return best;
  }

  /**
   * Push a circle out of every solid it overlaps at its height. A solid
   * blocks when it reaches above `feet + step` and starts below the head.
   */
  resolve(
    x: number,
    y: number,
    radius: number,
    feet: number,
    height: number,
    step = STEP,
  ): Resolved {
    let px = x;
    let py = y;
    let pushed = false;
    let blockTop = -Infinity;
    const near = this.query(x - radius - 4, y - radius - 4, x + radius + 4, y + radius + 4);
    for (let pass = 0; pass < 3; pass++) {
      for (const s of near) {
        if (s.base >= feet + height) continue;
        const nearestX = Math.max(s.x0, Math.min(px, s.x1));
        const nearestY = Math.max(s.y0, Math.min(py, s.y1));
        const top = this.surface(s, nearestX, nearestY);
        if (top <= feet + step) continue;
        const dx = px - nearestX;
        const dy = py - nearestY;
        const d2 = dx * dx + dy * dy;
        if (d2 >= radius * radius) continue;
        pushed = true;
        blockTop = Math.max(blockTop, top);
        if (d2 === 0) {
          // Centre inside: leave through the nearest face
          const left = px - s.x0;
          const right = s.x1 - px;
          const up = py - s.y0;
          const down = s.y1 - py;
          const m = Math.min(left, right, up, down);
          if (m === left) px = s.x0 - radius;
          else if (m === right) px = s.x1 + radius;
          else if (m === up) py = s.y0 - radius;
          else py = s.y1 + radius;
          continue;
        }
        const d = Math.sqrt(d2);
        const push = (radius - d) / d;
        px += dx * push;
        py += dy * push;
      }
    }
    return { x: px, y: py, pushed, blockTop };
  }

  /** Keep a body out of solids where it stands (after being shoved, pulled…). */
  unstick(b: Body, height: number): void {
    const r = this.resolve(b.pos.x, b.pos.y, b.radius, b.elev, height);
    b.pos.x = r.x;
    b.pos.y = r.y;
  }

  /**
   * Move a body across the map by (dx, dy), then apply gravity, step up and
   * down ledges and land. `climb` > STEP lets it hop onto ledges that high.
   */
  moveBody(b: Body, dx: number, dy: number, dt: number, height: number, climb = STEP): void {
    // Short increments also handle lunges and knockback against thin rails.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
    for (let i = 0; i < steps; i++) {
      const x = b.pos.x + dx / steps;
      const y = b.pos.y + dy / steps;
      const grounded = onGround(b);
      const step = grounded ? STEP : 0;
      let res = this.resolve(x, y, b.radius, b.elev, height, step);
      if (grounded) {
        const floor = this.support(res.x, res.y, b.radius, b.elev + STEP);
        if (floor > b.elev && this.ceiling(res.x, res.y, b.radius, b.elev + height) < floor + height) {
          res = this.resolve(x, y, b.radius, b.elev, height, 0);
        } else if (floor >= b.elev - STEP) {
          b.elev = b.ground = floor;
        }
        if (res.pushed && res.blockTop > b.elev + STEP && res.blockTop <= b.elev + climb) {
          b.velY = Math.sqrt(2 * GRAVITY * (res.blockTop - b.elev + 10));
        }
      }
      b.pos.x = res.x;
      b.pos.y = res.y;
    }
    if (dt > 0) this.settle(b, dt, height);
  }

  /** Gravity, ceilings and landing for a body that has just moved. */
  settle(b: Body, dt: number, height: number): void {
    const { x, y } = b.pos;
    if (onGround(b)) {
      const sup = this.support(x, y, b.radius, b.elev + STEP);
      if (sup >= b.elev - STEP &&
          (sup <= b.elev || this.ceiling(x, y, b.radius, b.elev + height) >= sup + height)) {
        // Walk up or down a step / ramp without leaving the ground
        b.elev = sup;
        b.ground = sup;
        b.velY = 0;
        return;
      }
    }
    b.velY = Math.max(-MAX_FALL, b.velY - GRAVITY * dt);
    let next = b.elev + b.velY * dt;
    if (b.velY > 0) {
      const ceil = this.ceiling(x, y, b.radius, b.elev + height);
      if (next + height > ceil) {
        next = Math.max(b.elev, ceil - height);
        b.velY = 0;
      }
    }
    const land = this.support(x, y, b.radius, b.elev + 0.01);
    b.ground = land;
    if (next <= land) {
      b.elev = land;
      b.velY = 0;
    } else {
      b.elev = next;
    }
  }

  /**
   * First solid (or the ground) along the segment a → b, as a fraction of
   * the way (1 = clear).
   */
  raycast(a: P3, b: P3): number {
    let best = 1;
    if (b.y < 0 && a.y >= 0) best = a.y / (a.y - b.y);
    const solids = this.query(
      Math.min(a.x, b.x),
      Math.min(a.z, b.z),
      Math.max(a.x, b.x),
      Math.max(a.z, b.z),
    );
    for (const s of solids) {
      const t = this.hitSolid(s, a, b, best);
      if (t !== null && t < best) best = t;
    }
    return best;
  }

  /** Clear line between two points? */
  los(a: P3, b: P3): boolean {
    return this.raycast(a, b) >= 0.999;
  }

  private hitSolid(s: Solid, a: P3, b: P3, maxT: number): number | null {
    let tmin = 0;
    let tmax = maxT;
    const axes: [number, number, number, number][] = [
      [a.x, b.x - a.x, s.x0, s.x1],
      [a.y, b.y - a.y, s.base, s.top],
      [a.z, b.z - a.z, s.y0, s.y1],
    ];
    for (const [o, d, lo, hi] of axes) {
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) return null;
        continue;
      }
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
    if (!s.ramp) return tmin;
    // Ramp: the solid is the wedge under its sloped surface
    const below = (t: number) =>
      a.y + (b.y - a.y) * t - this.surface(s, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
    const f0 = below(tmin);
    if (f0 <= 0) return tmin;
    const f1 = below(tmax);
    if (f1 > 0) return null;
    return tmin + ((tmax - tmin) * f0) / (f0 - f1);
  }

  // --- Navigation -----------------------------------------------------------

  /**
   * Can a walker get from A to B in a straight line? Returns the tallest
   * ledge it has to get onto on the way (≤ STEP means plain walking), or -1.
   * Drops are always fine (no fall damage), so edges can be one-way.
   */
  walkTest(
    ax: number,
    ay: number,
    ae: number,
    bx: number,
    by: number,
    be: number,
    maxClimb: number,
  ): number {
    const R = 14;
    const d = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(d / 12));
    let e = ae;
    let need = 0;
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n;
      const y = ay + ((by - ay) * i) / n;
      const hi = this.support(x, y, R, e + maxClimb);
      if (hi > e + STEP) {
        need = Math.max(need, hi - e);
        e = hi;
      } else {
        e = this.support(x, y, R, e + STEP);
      }
      if (this.resolve(x, y, R, e, SURVIVOR_HEIGHT).pushed) return -1;
    }
    return Math.abs(e - be) <= STEP ? need : -1;
  }

  /**
   * A short ballistic route across a gap or onto a ledge. Validate the
   * whole body's arc against walls and ceilings before committing to it.
   */
  floodLeap(b: Body, goal: NavPoint, height: number): { time: number; vy: number } | null {
    const distance = Math.hypot(goal.x - b.pos.x, goal.y - b.pos.y);
    const rise = goal.elev - b.elev;
    if (distance < 28 || distance > 185 || rise < -35 || rise > LEAP_CLIMB) return null;
    const time = Math.max(0.52, distance / 310, rise > STEP ? 0.72 : 0);
    const vy = rise / time + GRAVITY * (time / 2 + 0.025);
    for (let i = 1; i <= 12; i++) {
      const f = i / 12;
      const t = f * time;
      const x = b.pos.x + (goal.x - b.pos.x) * f;
      const y = b.pos.y + (goal.y - b.pos.y) * f;
      const elev = b.elev + vy * t - GRAVITY * t * t / 2;
      if (this.resolve(x, y, b.radius, elev, height).pushed) return null;
    }
    return { time, vy };
  }

  private buildGraph(): void {
    const nodes = this.nodes;
    this.edges = nodes.map(() => []);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue;
        const a = nodes[i]!;
        const b = nodes[j]!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 440 || b.elev - a.elev > LEAP_CLIMB + STEP) continue;
        const climb = this.walkTest(a.x, a.y, a.elev, b.x, b.y, b.elev, LEAP_CLIMB);
        if (climb >= 0) {
          this.edges[i]!.push({ to: j, climb, cost: d + (climb > STEP ? 60 : 0) });
        } else if (a.elev > STEP && b.elev > STEP &&
                   this.floodLeap({ pos: a, elev: a.elev, radius: 13, ground: a.elev, velY: 0 }, b, 50)) {
          this.edges[i]!.push({ to: j, climb: LEAP_CLIMB, cost: d + 35 });
        }
      }
    }
  }

  /** Number of graph edges (debug / sanity checks). */
  edgeCount(): number {
    return this.edges.reduce((n, e) => n + e.length, 0);
  }

  /** A* over the waypoint graph for a walker that can climb `climb`. */
  findPath(start: number, goal: number, climb: number): number[] {
    const key = `${start}:${goal}:${climb}`;
    const cached = this.pathCache.get(key);
    if (cached) return cached;
    const nodes = this.nodes;
    const g = new Map<number, number>([[start, 0]]);
    const came = new Map<number, number>();
    const open = new Set<number>([start]);
    const h = (i: number) =>
      Math.hypot(nodes[i]!.x - nodes[goal]!.x, nodes[i]!.y - nodes[goal]!.y);
    let path: number[] = [];
    while (open.size) {
      let cur = -1;
      let bestF = Infinity;
      for (const i of open) {
        const f = g.get(i)! + h(i);
        if (f < bestF) {
          bestF = f;
          cur = i;
        }
      }
      if (cur === goal) {
        path = [cur];
        while (came.has(path[0]!)) path.unshift(came.get(path[0]!)!);
        break;
      }
      open.delete(cur);
      for (const e of this.edges[cur]!) {
        if (e.climb > climb) continue;
        const ng = g.get(cur)! + e.cost;
        if (ng < (g.get(e.to) ?? Infinity)) {
          g.set(e.to, ng);
          came.set(e.to, cur);
          open.add(e.to);
        }
      }
    }
    this.pathCache.set(key, path);
    return path;
  }

  /** Nearest node, weighting height differences heavily. */
  private nearestNode(x: number, y: number, elev: number, skip?: (i: number) => boolean): number {
    let best = -1;
    let bestD = Infinity;
    this.nodes.forEach((n, i) => {
      const d = Math.hypot(n.x - x, n.y - y) + Math.abs(n.elev - elev) * 3;
      if (d < bestD && !skip?.(i)) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  /** A node the body can walk to directly (nearest few tried), or the nearest. */
  private startNode(b: Body, climb: number): number {
    const order = this.nodes
      .map((n, i) => ({ i, d: Math.hypot(n.x - b.pos.x, n.y - b.pos.y) + Math.abs(n.elev - b.ground) * 3 }))
      .sort((p, q) => p.d - q.d)
      .slice(0, 5);
    for (const { i } of order) {
      const n = this.nodes[i]!;
      if (this.walkTest(b.pos.x, b.pos.y, b.ground, n.x, n.y, n.elev, climb) >= 0) return i;
    }
    return -1;
  }

  /**
   * Where a body should head next to reach a goal standing on `goalGround`.
   * On the same level it is the goal itself (bodies slide along walls as
   * before); across levels it is the next waypoint toward a ramp, stair,
   * drop or ledge. `nav.path.length > 0` while it follows waypoints.
   */
  navStep(
    b: Body,
    nav: NavState,
    goalX: number,
    goalY: number,
    goalGround: number,
    climb: number,
    dt: number,
  ): NavPoint {
    const goal = { x: goalX, y: goalY, elev: goalGround };
    if (!this.nodes.length) return goal;
    nav.timer -= dt;
    if (nav.timer <= 0) {
      nav.timer = 0.55 + Math.random() * 0.35;
      const d = Math.hypot(goalX - b.pos.x, goalY - b.pos.y);
      const direct = d < 500 &&
        this.walkTest(b.pos.x, b.pos.y, b.ground, goalX, goalY, goalGround, climb) >= 0;
      if (direct) {
        nav.path.length = 0;
      } else {
        const g = this.nearestNode(goalX, goalY, goalGround, (i) => {
          const n = this.nodes[i]!;
          return Math.hypot(n.x - goalX, n.y - goalY) > 340 ||
            this.walkTest(n.x, n.y, n.elev, goalX, goalY, goalGround, climb) < 0;
        });
        if (g !== nav.goal || !nav.path.length) {
          const start = this.startNode(b, climb);
          nav.path = start < 0 || g < 0 ? [] : [...this.findPath(start, g, climb)];
        }
        nav.goal = g;
      }
    }
    while (nav.path.length) {
      const n = this.nodes[nav.path[0]!]!;
      const close = Math.hypot(n.x - b.pos.x, n.y - b.pos.y) < 12;
      if (close && Math.abs(n.elev - b.ground) <= STEP) nav.path.shift();
      else break;
    }
    if (!nav.path.length) return goal;
    return this.nodes[nav.path[0]!]!;
  }
}
