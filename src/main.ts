import "./style.css";
import { Game } from "./game";
import { bindHud } from "./hud";
import { loadCombatForm } from "./combatform";
import { loadModelPack } from "./modelpack";

// Loaded before anything can spawn; a failure falls back to the procedural combat form.
await loadCombatForm().catch((error) => console.warn(error));
await loadModelPack();

const canvas = document.getElementById("game") as HTMLCanvasElement;
const game = new Game(canvas);
bindHud(game);
// Dev-only handle for debugging in the console / automated smoke tests
if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;

let last = performance.now();

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  game.update(dt);
  game.render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
