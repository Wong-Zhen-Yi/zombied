import type { Game } from "./game";
import { WEAPONS } from "./weapons";

export function bindHud(game: Game): void {
  const survivorPanel = document.getElementById("survivor-panel")!;
  const ammoPanel = document.getElementById("ammo-panel")!;
  const promptEl = document.getElementById("prompt")!;
  const directorMeter = document.getElementById("director-meter")!;
  const hud = document.getElementById("hud")!;
  const titleScreen = document.getElementById("title-screen")!;
  const endScreen = document.getElementById("end-screen")!;
  const endTitle = document.getElementById("end-title")!;
  const endMsg = document.getElementById("end-msg")!;
  const startBtn = document.getElementById("start-btn")!;
  const restartBtn = document.getElementById("restart-btn")!;

  const crosshair = document.getElementById("crosshair")!;
  const clickLock = document.getElementById("click-lock")!;

  startBtn.addEventListener("click", () => {
    game.start();
    titleScreen.classList.add("hidden");
    endScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    crosshair.classList.remove("hidden");
    game.input.requestLock();
  });

  restartBtn.addEventListener("click", () => {
    game.start();
    endScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    crosshair.classList.remove("hidden");
    game.input.requestLock();
  });

  function tick(): void {
    const data = game.getHud();

    if (data.phase === "title") {
      hud.classList.add("hidden");
      titleScreen.classList.remove("hidden");
      endScreen.classList.add("hidden");
    } else if (data.phase === "won" || data.phase === "lost") {
      hud.classList.add("hidden");
      crosshair.classList.add("hidden");
      titleScreen.classList.add("hidden");
      endScreen.classList.remove("hidden");
      endTitle.textContent =
        data.phase === "won" ? "Survivors Make It" : "The Survivors Have Fallen";
      const alive = data.survivors.filter((s) => s.state !== "dead").length;
      endMsg.textContent =
        data.phase === "won"
          ? `${alive} survivor${alive === 1 ? "" : "s"} reached the safe room.`
          : "Everyone was overwhelmed. Try again.";
    } else {
      hud.classList.remove("hidden");
      crosshair.classList.remove("hidden");
      titleScreen.classList.add("hidden");
      endScreen.classList.add("hidden");
      if (data.pointerLocked) clickLock.classList.add("hidden");
      else clickLock.classList.remove("hidden");
    }

    survivorPanel.innerHTML = data.survivors
      .map((s) => {
        const total = s.maxHp;
        const hpPct =
          s.state === "incap"
            ? Math.max(0, (s.incapHp / s.maxIncapHp) * 100)
            : Math.max(0, (s.hp / total) * 100);
        const tempPct = s.state === "alive" ? (s.tempHp / total) * 100 : 0;
        const status =
          s.state === "dead"
            ? "DEAD"
            : s.state === "incap"
              ? "INCAPACITATED"
              : s.pinnedBy
                ? "PINNED"
                : s.smokedBy
                  ? "SMOKED"
                  : s.bileTimer > 0
                    ? "BILED"
                    : "OK";
        return `<div class="survivor-card ${s.isPlayer ? "local" : ""} ${s.state}">
          <div class="name"><span>${s.name}</span><span>${status}</span></div>
          <div class="bar"><span style="width:${hpPct}%"></span></div>
          ${tempPct > 0 ? `<div class="bar temp"><span style="width:${tempPct}%"></span></div>` : ""}
          <div class="meta">${s.state === "incap" ? `Bleed ${Math.ceil(s.bleedTimer)}s` : `HP ${Math.ceil(s.hp)}${s.tempHp > 0 ? ` +${Math.ceil(s.tempHp)}` : ""}`}</div>
        </div>`;
      })
      .join("");

    if (data.player) {
      const w = WEAPONS[data.player.weapon];
      ammoPanel.innerHTML = `
        <div class="weapon">${w.name}</div>
        <div class="counts">${data.player.mag} / ${data.player.reserve}${data.player.reloadTimer > 0 ? " · RELOADING" : ""}</div>
        <div class="items">Medkits ${data.player.medkits} · Pills ${data.player.pills} · Pipe ${data.player.pipes} · Molotov ${data.player.molotovs}</div>
        <div class="items">C pipe · V molotov</div>
      `;
    }

    if (data.prompt) {
      promptEl.textContent = data.prompt;
      promptEl.classList.add("show");
    } else {
      promptEl.classList.remove("show");
    }

    directorMeter.style.setProperty(
      "--intensity",
      `${Math.round((data.intensity ?? 0) * 100)}%`,
    );

    requestAnimationFrame(tick);
  }

  tick();
}
