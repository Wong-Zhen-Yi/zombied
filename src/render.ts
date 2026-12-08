import { INFECTED_COLORS } from "./entities";
import type { CombatFx } from "./combat";
import type {
  Infected,
  Level,
  Projectile,
  Survivor,
} from "./types";

export interface Camera {
  x: number;
  y: number;
}

export function worldToScreen(
  wx: number,
  wy: number,
  cam: Camera,
  canvas: HTMLCanvasElement,
): { x: number; y: number } {
  return {
    x: wx - cam.x + canvas.width / 2,
    y: wy - cam.y + canvas.height / 2,
  };
}

export function screenToWorld(
  sx: number,
  sy: number,
  cam: Camera,
  canvas: HTMLCanvasElement,
): { x: number; y: number } {
  return {
    x: sx + cam.x - canvas.width / 2,
    y: sy + cam.y - canvas.height / 2,
  };
}

export function renderWorld(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  cam: Camera,
  level: Level,
  survivors: Survivor[],
  infected: Infected[],
  projectiles: Projectile[],
  fx: CombatFx,
): void {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Floor
  ctx.fillStyle = "#1a2228";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2 - cam.x, canvas.height / 2 - cam.y);

  // Floor grid (placeholder)
  ctx.strokeStyle = "#243038";
  ctx.lineWidth = 1;
  for (let x = 0; x <= level.width; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, level.height);
    ctx.stroke();
  }
  for (let y = 0; y <= level.height; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(level.width, y);
    ctx.stroke();
  }

  // Saferoom floors
  drawRect(ctx, level.startSaferoom, "#1e3a28");
  drawRect(ctx, level.endSaferoom, "#1e3a28");
  ctx.fillStyle = "#7dcea0";
  ctx.font = "14px sans-serif";
  ctx.fillText("START SAFE ROOM", level.startSaferoom.x + 16, level.startSaferoom.y + 28);
  ctx.fillText("END SAFE ROOM", level.endSaferoom.x + 24, level.endSaferoom.y + 28);

  // Walls
  ctx.fillStyle = "#3a4650";
  for (const w of level.walls) {
    ctx.fillRect(w.x, w.y, w.w, w.h);
  }
  if (!level.doorOpen) {
    ctx.fillStyle = "#8a5a3a";
    ctx.fillRect(level.door.x, level.door.y, level.door.w, level.door.h);
    ctx.fillStyle = "#e8c48a";
    ctx.font = "12px sans-serif";
    ctx.fillText("LOCKED", level.door.x - 8, level.door.y - 6);
  }

  // Pickups
  for (const p of level.pickups) {
    if (p.taken) continue;
    const color =
      p.kind === "medkit"
        ? "#7dcea0"
        : p.kind === "pills"
          ? "#6aa8d8"
          : p.kind === "ammo"
            ? "#c4a35a"
            : p.kind === "pipe"
              ? "#d4d4d4"
              : "#d4782a";
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.font = "9px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(p.kind[0]!.toUpperCase(), p.pos.x, p.pos.y + 3);
    ctx.textAlign = "left";
  }

  // Decals
  for (const d of fx.decals) {
    ctx.globalAlpha = Math.min(1, d.life);
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(d.pos.x, d.pos.y, d.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Infected
  for (const inf of infected) {
    if (inf.state === "dead") continue;
    if (inf.state === "exploded") {
      ctx.globalAlpha = 0.35;
    }
    ctx.fillStyle = INFECTED_COLORS[inf.kind];
    ctx.beginPath();
    ctx.arc(inf.pos.x, inf.pos.y, inf.radius, 0, Math.PI * 2);
    ctx.fill();

    // Facing notch
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(inf.pos.x, inf.pos.y);
    ctx.lineTo(
      inf.pos.x + Math.cos(inf.facing) * inf.radius,
      inf.pos.y + Math.sin(inf.facing) * inf.radius,
    );
    ctx.stroke();

    // Label for specials
    if (inf.kind !== "common") {
      ctx.fillStyle = "#f0f0f0";
      ctx.font = "11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(inf.kind.toUpperCase(), inf.pos.x, inf.pos.y - inf.radius - 6);
      ctx.textAlign = "left";
    }

    // HP bar for specials / tank
    if (inf.kind !== "common") {
      const pct = Math.max(0, inf.hp / inf.maxHp);
      ctx.fillStyle = "#222";
      ctx.fillRect(inf.pos.x - 18, inf.pos.y + inf.radius + 4, 36, 4);
      ctx.fillStyle = inf.kind === "tank" ? "#c44b3c" : "#c4a35a";
      ctx.fillRect(inf.pos.x - 18, inf.pos.y + inf.radius + 4, 36 * pct, 4);
    }

    // Tongue line
    if (inf.state === "tongue" && inf.targetId) {
      const victim = survivors.find((s) => s.id === inf.targetId);
      if (victim) {
        ctx.strokeStyle = "#a8c878";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(inf.pos.x, inf.pos.y);
        ctx.lineTo(victim.pos.x, victim.pos.y);
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
  }

  // Survivors
  for (const s of survivors) {
    if (s.state === "dead") {
      ctx.globalAlpha = 0.35;
    }
    ctx.fillStyle = s.color;
    ctx.beginPath();
    if (s.state === "incap") {
      ctx.ellipse(s.pos.x, s.pos.y, s.radius * 1.2, s.radius * 0.55, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(s.pos.x, s.pos.y, s.radius, 0, Math.PI * 2);
    }
    ctx.fill();

    if (s.state !== "dead") {
      ctx.strokeStyle = s.isPlayer ? "#fff" : "#222";
      ctx.lineWidth = s.isPlayer ? 2.5 : 2;
      ctx.beginPath();
      ctx.moveTo(s.pos.x, s.pos.y);
      ctx.lineTo(
        s.pos.x + Math.cos(s.facing) * (s.radius + 10),
        s.pos.y + Math.sin(s.facing) * (s.radius + 10),
      );
      ctx.stroke();
    }

    if (s.bileTimer > 0) {
      ctx.strokeStyle = "#8a9a3a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s.pos.x, s.pos.y, s.radius + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (s.pinnedBy || s.smokedBy) {
      ctx.fillStyle = "#ff4444";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        s.pinnedBy ? "PINNED" : "SMOKED",
        s.pos.x,
        s.pos.y - s.radius - 8,
      );
      ctx.textAlign = "left";
    }

    if (s.healTimer > 0) {
      ctx.fillStyle = "#7dcea0";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("HEALING", s.pos.x, s.pos.y - s.radius - 8);
      ctx.textAlign = "left";
    }

    ctx.fillStyle = "#f5f5f5";
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(s.name, s.pos.x, s.pos.y - s.radius - (s.pinnedBy || s.smokedBy || s.healTimer > 0 ? 20 : 8));
    ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  }

  // Projectiles
  for (const p of projectiles) {
    ctx.fillStyle = p.kind === "molotov" ? "#d4782a" : "#d4d4d4";
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bullet traces
  for (const t of fx.traces) {
    ctx.strokeStyle = `rgba(255, 230, 160, ${Math.min(1, t.life * 10)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(t.from.x, t.from.y);
    ctx.lineTo(t.to.x, t.to.y);
    ctx.stroke();
  }

  // Floating text
  for (const f of fx.floats) {
    ctx.globalAlpha = Math.min(1, f.life * 2);
    ctx.fillStyle = f.color;
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(f.text, f.pos.x, f.pos.y);
    ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function drawRect(
  ctx: CanvasRenderingContext2D,
  r: { x: number; y: number; w: number; h: number },
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(r.x, r.y, r.w, r.h);
}
