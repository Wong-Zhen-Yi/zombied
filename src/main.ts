import "./style.css";
import { Game } from "./game";
import { bindHud } from "./hud";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const game = new Game(canvas);
bindHud(game);

let last = performance.now();

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  game.update(dt);
  game.render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
