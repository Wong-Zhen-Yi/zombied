import { audioSettings, sfx } from "./audio";
import type { Game } from "./game";
import { grenadeCount } from "./grenades";
import { gpuLabel, type GraphicsQuality } from "./gpu";
import { GRENADE_ORDER, WEAPONS } from "./weapons";
import type { GrenadeKind, WeaponId } from "./types";

const WEAPON_SHORT: Record<WeaponId, string> = {
  pistol: "PST",
  magnum: "MAG",
  smg: "SMG",
  shotgun: "SHG",
  rifle: "RFL",
  br: "BR",
  sniper: "SNR",
  sword: "SWD",
  arc: "ARC",
  melee: "SHV",
};

const GRENADE_SHORT: Record<GrenadeKind, string> = {
  frag: "Frag",
  plasma: "Plasma",
  pipe: "Pipe",
  molotov: "Molly",
};

function statusInfo(s: {
  state: string;
  pinnedBy: string | null;
  smokedBy: string | null;
  bileTimer: number;
  infection?: number;
}): { text: string; kind: "ok" | "warn" | "bad" } {
  if (s.state === "dead") return { text: "DEAD", kind: "bad" };
  if (s.state === "incap") return { text: "INCAP", kind: "bad" };
  if (s.pinnedBy) return { text: "INFECTING", kind: "bad" };
  if (s.smokedBy) return { text: "WHIPPED", kind: "bad" };
  if ((s.infection ?? 0) >= 60) return { text: "INFECTED", kind: "bad" };
  if ((s.infection ?? 0) >= 25) return { text: "INFECT", kind: "warn" };
  if (s.bileTimer > 0) return { text: "SPORED", kind: "warn" };
  return { text: "OK", kind: "ok" };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function bindHud(game: Game): void {
  const survivorPanel = document.getElementById("survivor-panel")!;
  const ammoPanel = document.getElementById("ammo-panel")!;
  const promptEl = document.getElementById("prompt")!;
  const directorMeter = document.getElementById("director-meter")!;
  const pressurePhase = document.getElementById("pressure-phase")!;
  const hurtVignette = document.getElementById("hurt-vignette")!;
  const hud = document.getElementById("hud")!;
  const titleScreen = document.getElementById("title-screen")!;
  const endScreen = document.getElementById("end-screen")!;
  const endTitle = document.getElementById("end-title")!;
  const endMsg = document.getElementById("end-msg")!;
  const startBtn = document.getElementById("start-btn")!;
  const restartBtn = document.getElementById("restart-btn")!;

  const crosshair = document.getElementById("crosshair")!;
  const hitMarker = document.getElementById("hit-marker")!;
  const clickLock = document.getElementById("click-lock")!;
  const scopeEl = document.getElementById("scope")!;
  const scopeZoom = document.getElementById("scope-zoom")!;

  // Control settings (title + pause); saved to this browser only
  const settingsEl = document.getElementById("settings")!;
  const settingsHome = document.getElementById("settings-home")!;
  const settingsPause = document.getElementById("settings-pause")!;
  const pauseScreen = document.getElementById("pause-screen")!;
  const resumeBtn = document.getElementById("resume-btn")!;
  const takeoverBtn = document.getElementById("takeover-btn")!;
  const takeoverBanner = document.getElementById("takeover-banner")!;
  const quitBtn = document.getElementById("quit-btn")!;
  const sensInput = document.getElementById("sens") as HTMLInputElement;
  const sensVal = document.getElementById("sens-val")!;
  const stickInput = document.getElementById("stick-sens") as HTMLInputElement;
  const stickVal = document.getElementById("stick-sens-val")!;
  const adsInput = document.getElementById("ads-mult") as HTMLInputElement;
  const adsVal = document.getElementById("ads-mult-val")!;
  const invertInput = document.getElementById("invert-y") as HTMLInputElement;
  const assistInput = document.getElementById("aim-assist") as HTMLInputElement;
  const vibInput = document.getElementById("vibration") as HTMLInputElement;
  const rawInput = document.getElementById("raw-mouse") as HTMLInputElement;
  const musicInput = document.getElementById("music-vol") as HTMLInputElement;
  const musicVal = document.getElementById("music-vol-val")!;
  const sfxInput = document.getElementById("sfx-vol") as HTMLInputElement;
  const sfxVal = document.getElementById("sfx-vol-val")!;
  const calloutsInput = document.getElementById("callouts") as HTMLInputElement;
  const subtitleEl = document.getElementById("subtitle")!;
  const gfxSelect = document.getElementById("gfx-quality") as HTMLSelectElement;
  const gfxActive = document.getElementById("gfx-active")!;
  const dynResInput = document.getElementById("dyn-res") as HTMLInputElement;
  const showFpsInput = document.getElementById("show-fps") as HTMLInputElement;
  const gpuInfoEl = document.getElementById("gpu-info")!;
  const gpuWarn = document.getElementById("gpu-warn")!;
  const fpsEl = document.getElementById("fps")!;
  const gpuLostEl = document.getElementById("gpu-lost")!;
  const st = game.input.settings;
  // Slider 1–100 maps to 0.0002–0.006 rad/px; 25 ≈ default 0.0015
  sensInput.value = String(Math.round(((st.mouseSens - 0.0002) / 0.0058) * 99 + 1));
  sensVal.textContent = sensInput.value;
  stickInput.value = st.stickSens.toFixed(1);
  stickVal.textContent = st.stickSens.toFixed(1);
  adsInput.value = st.adsMult.toFixed(2);
  adsVal.textContent = st.adsMult.toFixed(2);
  invertInput.checked = st.invertY;
  assistInput.checked = st.aimAssist;
  vibInput.checked = st.vibration;
  rawInput.checked = st.rawMouse;
  const save = () => game.input.saveSettings();
  // Audio (saved separately; 100% SFX is the original level)
  musicInput.value = String(Math.round(audioSettings.musicVolume * 100));
  musicVal.textContent = `${musicInput.value}%`;
  sfxInput.value = String(Math.round(audioSettings.sfxVolume * 100));
  sfxVal.textContent = `${sfxInput.value}%`;
  calloutsInput.checked = audioSettings.callouts;
  musicInput.addEventListener("input", () => {
    audioSettings.musicVolume = Number(musicInput.value) / 100;
    musicVal.textContent = `${musicInput.value}%`;
    sfx.applyVolumes();
  });
  sfxInput.addEventListener("input", () => {
    audioSettings.sfxVolume = Number(sfxInput.value) / 100;
    sfxVal.textContent = `${sfxInput.value}%`;
    sfx.applyVolumes();
  });
  sfxInput.addEventListener("change", () => sfx.uiClick());
  calloutsInput.addEventListener("change", () => {
    audioSettings.callouts = calloutsInput.checked;
    if (!audioSettings.callouts) game.callouts.silence();
    sfx.applyVolumes();
  });
  sensInput.addEventListener("input", () => {
    st.mouseSens = 0.0002 + ((Number(sensInput.value) - 1) / 99) * 0.0058;
    sensVal.textContent = sensInput.value;
    save();
  });
  stickInput.addEventListener("input", () => {
    st.stickSens = Number(stickInput.value);
    stickVal.textContent = st.stickSens.toFixed(1);
    save();
  });
  adsInput.addEventListener("input", () => {
    st.adsMult = Number(adsInput.value);
    adsVal.textContent = st.adsMult.toFixed(2);
    save();
  });
  invertInput.addEventListener("change", () => {
    st.invertY = invertInput.checked;
    save();
  });
  assistInput.addEventListener("change", () => {
    st.aimAssist = assistInput.checked;
    save();
  });
  vibInput.addEventListener("change", () => {
    st.vibration = vibInput.checked;
    save();
  });
  rawInput.addEventListener("change", () => {
    // Takes effect the next time the mouse is captured.
    st.rawMouse = rawInput.checked;
    save();
  });

  // Graphics (saved separately in this browser)
  const view = game.view;
  const gfx = view.graphics;
  const gpu = view.gpu;
  gpuInfoEl.textContent = `GPU: ${gpuLabel(gpu)} · ${gpu.webgl2 ? "WebGL 2" : "WebGL 1"} · ${gpu.tier}`;
  gpuInfoEl.title = `${gpu.vendor} — ${gpu.renderer}`;
  gpuWarn.classList.toggle("hidden", gpu.tier !== "software");
  gfxSelect.value = gfx.quality;
  dynResInput.checked = gfx.dynamicResolution;
  showFpsInput.checked = gfx.showFps;
  const showActive = () => {
    gfxActive.textContent = gfx.quality === "auto" ? view.activeQuality : "";
  };
  showActive();
  gfxSelect.addEventListener("change", () => {
    gfx.quality = gfxSelect.value as GraphicsQuality;
    view.saveGraphics();
    showActive();
  });
  dynResInput.addEventListener("change", () => {
    gfx.dynamicResolution = dynResInput.checked;
    view.saveGraphics();
  });
  showFpsInput.addEventListener("change", () => {
    gfx.showFps = showFpsInput.checked;
    view.saveGraphics();
  });
  let fpsShown = 0;

  // Controller Start / A on menus presses the visible button
  game.input.onMenuButton = () => {
    const phase = game.phase;
    if (phase === "title") startBtn.click();
    else if (phase === "won" || phase === "lost") restartBtn.click();
  };
  // Esc releases the mouse → pause (on a controller there's nothing to release)
  game.input.onLockLost = () => {
    if (!game.autopilot && game.input.lastDevice === "mouse") game.pause();
  };
  resumeBtn.addEventListener("click", () => {
    sfx.uiClick();
    game.resume();
  });
  takeoverBtn.addEventListener("click", () => {
    sfx.uiClick();
    game.toggleAutopilot();
  });
  quitBtn.addEventListener("click", () => {
    sfx.uiClick();
    game.start();
  });

  startBtn.addEventListener("click", () => {
    sfx.unlock();
    sfx.uiClick();
    game.start();
    titleScreen.classList.add("hidden");
    endScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    crosshair.classList.remove("hidden");
  });

  restartBtn.addEventListener("click", () => {
    sfx.unlock();
    sfx.uiClick();
    game.start();
    endScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    crosshair.classList.remove("hidden");
  });

  function tick(): void {
    const data = game.getHud();

    // Settings live in whichever menu is showing
    const home = data.phase === "paused" ? settingsPause : settingsHome;
    if (settingsEl.parentElement !== home) home.appendChild(settingsEl);
    pauseScreen.classList.toggle("hidden", data.phase !== "paused");
    gpuLostEl.classList.toggle("hidden", !view.contextLost);
    fpsEl.classList.toggle("hidden", !gfx.showFps);
    if (gfx.showFps && performance.now() - fpsShown > 250) {
      fpsShown = performance.now();
      const pct = Math.round(view.renderScale * 100);
      fpsEl.textContent = `${Math.round(view.fps)} fps${gfx.dynamicResolution && pct < 100 ? ` · ${pct}%` : ""}`;
    }
    crosshair.classList.toggle("ads", (data.ads ?? 0) > 0.5);
    takeoverBtn.textContent = `AI takeover: ${data.autopilot ? "on" : "off"}`;
    takeoverBtn.setAttribute("aria-pressed", String(data.autopilot));
    takeoverBanner.classList.toggle("hidden", !data.autopilot || data.phase !== "playing");

    if (data.phase === "paused") {
      titleScreen.classList.add("hidden");
      endScreen.classList.add("hidden");
      clickLock.classList.add("hidden");
    } else if (data.phase === "title") {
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
          ? `${alive} survivor${alive === 1 ? "" : "s"} reached extraction.`
          : "Everyone was overwhelmed. Try again.";
    } else {
      hud.classList.remove("hidden");
      crosshair.classList.remove("hidden");
      titleScreen.classList.add("hidden");
      endScreen.classList.add("hidden");
      if (data.pointerLocked || data.autopilot) clickLock.classList.add("hidden");
      else clickLock.classList.remove("hidden");
    }

    survivorPanel.innerHTML = data.survivors
      .map((s) => {
        const total = s.maxHp;
        const hpPct =
          s.state === "incap"
            ? Math.max(0, (s.incapHp / s.maxIncapHp) * 100)
            : Math.max(0, (s.hp / total) * 100);
        const shieldPct =
          s.state === "alive" ? Math.max(0, (s.shield / s.maxShield) * 100) : 0;
        const overPct = s.state === "alive" ? (s.tempHp / 50) * 100 : 0;
        const st = statusInfo(s);
        const gun = WEAPONS[s.weapon]?.name ?? s.weapon;
        const meta =
          s.state === "incap"
            ? `BLEED ${Math.ceil(s.bleedTimer)}s`
            : s.state === "dead"
              ? "—"
              : `${Math.ceil(s.shield)} SHD · ${Math.ceil(s.hp)} HP · ${escapeHtml(gun)}`;
        return `<div class="survivor-card ${s.isPlayer ? "local" : ""} ${s.state}" style="--swatch:${escapeHtml(s.color)}">
          <div class="swatch" aria-hidden="true"></div>
          <div class="body">
            <div class="name">
              <span class="who">${escapeHtml(s.name)}</span>
              <span class="status ${st.kind === "ok" ? "" : st.kind}">${st.text}</span>
            </div>
            <div class="bars">
              ${shieldPct > 0 || s.state === "alive" ? `<div class="bar shield"><span style="width:${shieldPct}%"></span></div>` : ""}
              ${overPct > 0 ? `<div class="bar overshield"><span style="width:${overPct}%"></span></div>` : ""}
              <div class="bar"><span style="width:${hpPct}%"></span></div>
            </div>
            <div class="meta">${meta}</div>
          </div>
        </div>`;
      })
      .join("");

    if (data.player) {
      const p = data.player;
      const w = WEAPONS[p.weapon];
      const magLow = p.mag <= Math.max(2, Math.floor(w.magSize * 0.2));
      const reloading = p.reloadTimer > 0;
      const pad = data.device === "pad";
      // Two carried guns (Halo); the left-hand gun shows when dual-wielding
      const slots = [0, 1]
        .map((i) => {
          const id = p.carry[i];
          if (!id) return `<div class="wslot empty"><span class="key">${i + 1}</span>—</div>`;
          const active = id === p.weapon ? " active" : "";
          const key = pad ? (id === p.weapon ? "•" : "Y") : String(i + 1);
          return `<div class="wslot${active}"><span class="key">${key}</span>${WEAPON_SHORT[id]}</div>`;
        })
        .join("");
      const leftSlot = p.left
        ? `<div class="wslot left"><span class="key">${pad ? "LT" : "RMB"}</span>${WEAPON_SHORT[p.left.id]}</div>`
        : "";
      const item = (key: string, qty: number, lbl: string, sel = false) =>
        `<div class="item${qty <= 0 ? " empty" : ""}${sel ? " sel" : ""}"><span class="key">${key}</span><span class="qty">${qty}</span><span class="lbl">${lbl}</span></div>`;
      const nades = GRENADE_ORDER.map((g, i) =>
        item(pad ? (g === p.grenade ? "RB" : "LB") : String(i + 3), grenadeCount(p, g), GRENADE_SHORT[g], g === p.grenade),
      ).join("");

      const counts = (mag: number, reserve: number, infinite: boolean, low: boolean) =>
        `<span class="mag${low ? " low" : ""}">${mag}</span><span class="reserve">/ ${infinite ? "∞" : reserve}</span>`;
      let countsHtml: string;
      if (w.sword) {
        countsHtml = `<span class="mag${p.mag <= 20 ? " low" : ""}">${p.mag}</span><span class="reserve">% battery</span>`;
      } else if (p.left) {
        const lw = WEAPONS[p.left.id];
        const lLow = p.left.mag <= Math.max(2, Math.floor(lw.magSize * 0.2));
        countsHtml = `<span class="hand">L</span>${counts(p.left.mag, p.left.reserve, !!lw.infiniteReserve, lLow && p.left.reloadTimer <= 0)}
          <span class="hand">R</span>${counts(p.mag, p.reserve, !!w.infiniteReserve, magLow && !reloading)}`;
      } else {
        countsHtml = counts(p.mag, p.reserve, !!w.infiniteReserve, magLow && !reloading);
      }
      const name = p.left
        ? `${WEAPONS[p.left.id].name} + ${w.name}`
        : w.name;

      ammoPanel.innerHTML = `
        <div class="weapon-row">
          <div class="weapon">${escapeHtml(name)}</div>
          ${reloading || (p.left?.reloadTimer ?? 0) > 0 ? `<div class="reload-flag">Reloading</div>` : ""}
        </div>
        <div class="counts${p.left ? " dual" : ""}">${countsHtml}</div>
        <div class="weapon-strip">${leftSlot}${slots}</div>
        <div class="items">
          ${item(pad ? "↑" : "H", p.medkits, "Kit")}
          ${item(pad ? "↓" : "X", p.pills, "Pills")}
        </div>
        <div class="items nades">${nades}</div>
        <div class="nade-hint">${pad ? "RB throw · LB next" : "G throw · Q next"}</div>
      `;

      // Health vignette only when shields are down (Halo feel)
      if (p.state === "alive") {
        const shieldsUp = p.shield > 0 || p.tempHp > 0;
        const ratio = p.hp / p.maxHp;
        const hurt = !shieldsUp && ratio < 0.45
          ? Math.min(0.85, (0.45 - ratio) / 0.45)
          : 0;
        hurtVignette.style.setProperty("--hurt", String(hurt));
        hurtVignette.style.opacity = String(hurt);
        hurtVignette.classList.toggle("critical", !shieldsUp && ratio < 0.22);
      } else if (p.state === "incap") {
        hurtVignette.style.setProperty("--hurt", "0.75");
        hurtVignette.style.opacity = "0.75";
        hurtVignette.classList.add("critical");
      } else {
        hurtVignette.style.opacity = "0";
        hurtVignette.classList.remove("critical");
      }
    }

    // Bloom reticle + hit marker
    const bloomPx = Math.min(28, (data.bloom ?? 0) * 180);
    crosshair.style.setProperty("--bloom", `${bloomPx.toFixed(1)}px`);
    const marking = (data.hitMarker ?? 0) > 0;
    hitMarker.classList.toggle("show", marking);
    hitMarker.classList.toggle("head", marking && data.hitKind === "head");
    hitMarker.classList.toggle("kill", marking && data.hitKind === "kill");
    crosshair.classList.toggle("on-enemy", !!data.aimOnEnemy);
    scopeEl.classList.toggle("hidden", !data.scoped || data.phase !== "playing");
    crosshair.classList.toggle("scoped", !!data.scoped);
    if (data.scoped) scopeZoom.textContent = `${data.zoomX}×`;

    if (data.prompt) {
      // Show the controller button when playing on a pad
      const text =
        data.device === "pad"
          ? data.prompt.replace(/^(Hold|Press) E\b/, "$1 X")
          : data.prompt;
      const escaped = escapeHtml(text);
      promptEl.innerHTML = escaped.replace(
        /^(Hold|Press)\s+([A-Z0-9]+)\s*[—\-:]?\s*/i,
        (_m, verb: string, key: string) => `${verb} <kbd>${key}</kbd> `,
      );
      promptEl.classList.add("show");
    } else {
      promptEl.classList.remove("show");
      promptEl.textContent = "";
    }

    const sub = data.subtitle;
    if (sub) {
      subtitleEl.innerHTML = `<span class="who" style="color:${escapeHtml(sub.color)}">${escapeHtml(sub.name)}:</span> ${escapeHtml(sub.text)}`;
      subtitleEl.classList.add("show");
    } else {
      subtitleEl.classList.remove("show");
    }

    const intensity = data.intensity ?? 0;
    directorMeter.style.setProperty(
      "--intensity",
      `${Math.round(intensity * 100)}%`,
    );

    const phaseLabel = data.finaleActive
      ? "FINALE"
      : (data.directorPhase ?? "calm").toUpperCase();
    pressurePhase.textContent = phaseLabel;
    pressurePhase.className = data.finaleActive
      ? "finale"
      : (data.directorPhase ?? "calm");

    requestAnimationFrame(tick);
  }

  tick();
}
