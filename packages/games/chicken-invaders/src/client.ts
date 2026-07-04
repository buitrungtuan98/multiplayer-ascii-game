import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { LerpMath, Vector2 } from "@ascii-game/core-math";
import {
  Camera, frameSpriteId, type ClientGameModule, type JoystickEvent, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type {
  ChickenInvadersClientInput, ChickenInvadersStateV3,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { chickenPos } from "./engine";
import { bossSegments } from "./campaign";
import { manifest } from "./manifest";
import { advancePredicted } from "./predict";

type Input = ChickenInvadersClientInput;

const tmp = new Vector2();
const MAP = manifest.config.mapDimensions!;
const BAL = manifest.config.balance;

// Enemy kind id → sprite id (index = ChickenSlot.k).
const KIND_SPRITE = ["CHICKEN", "SWARM", "TANK", "DIVER", "SHOOTER", "PHANTOM"];
const PHANTOM_KIND = 5;

function phantomShown(wave: ChickenInvadersStateV3["wave"], _timeMs: number): boolean {
  const period = BAL.phantomVisibleTicks + BAL.phantomHiddenTicks;
  const phase = Math.floor((wave.phaseTick * (wave.speedPermille || 1000)) / 1000) % period;
  return phase < BAL.phantomVisibleTicks;
}

// Background music: a short looping ZzFX bass/arp riff (data-only). Registered
// with the shell's SoundManager on first render.
const MUSIC = {
  stepMs: 260,
  gain: 0.22,
  steps: [
    [0.3, 0, 131, 0, 0.1, 0.14, 1, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6],
    null,
    [0.3, 0, 196, 0, 0.08, 0.1, 1, 0.5],
    [0.3, 0, 262, 0, 0.06, 0.08, 1, 0.6],
    [0.3, 0, 165, 0, 0.1, 0.12, 1, 0.5],
    null,
    [0.3, 0, 196, 0, 0.06, 0.08, 1, 0.6],
    [0.3, 0, 247, 0, 0.06, 0.08, 1, 0.6],
  ] as (number[] | null)[],
};

// Per-client sound memory: last-seen values so a change fires exactly one SFX.
const snd = {
  id: "", fireCd: 0, enemies: 0, meteors: 0, bossBucket: -1,
  weaponLevel: 0, missiles: 0, lives: -1, food: 0, shieldUntil: 0, overheatUntil: 0,
  outcome: null as string | null, musicSet: false,
};

/** Emit SFX for anything that changed since the last frame (ROADMAP 4B-8). */
function playSounds(rc: RenderContext<ChickenInvadersStateV3>): void {
  const s = rc.sound;
  if (!s) return;
  const t = rc.target;
  const sp = manifest.sounds!;
  const me = t.players.find(p => p.playerId === rc.localPlayerId);

  // Reset memory when the local player identity changes (new room / rematch).
  if (snd.id !== rc.localPlayerId) {
    snd.id = rc.localPlayerId;
    snd.fireCd = me?.fireCooldownUntil ?? 0;
    snd.enemies = t.wave.chickens.length; snd.meteors = t.meteors.length;
    snd.bossBucket = t.boss ? Math.floor((t.boss.hp * 10) / t.boss.maxHp) : -1;
    snd.weaponLevel = me?.weaponLevel ?? 0; snd.missiles = me?.missiles ?? 0;
    snd.lives = me?.lives ?? -1; snd.food = me?.food ?? 0;
    snd.shieldUntil = me?.shieldUntil ?? 0; snd.overheatUntil = me?.overheatUntil ?? 0;
    snd.outcome = t.outcome;
    return;
  }

  if (me) {
    if (me.fireCooldownUntil > snd.fireCd) s.play("GUN", sp.shoot, 0.5);
    if (me.overheatUntil > snd.overheatUntil) s.play("UI", sp.overheat, 0.6);
    if (me.lives < snd.lives) s.play("UI", sp.hit, 0.7);
    if (me.weaponLevel > snd.weaponLevel || me.missiles > snd.missiles
      || me.food > snd.food || me.shieldUntil > snd.shieldUntil) s.play("UI", sp.pickup, 0.5);
    snd.fireCd = me.fireCooldownUntil; snd.overheatUntil = me.overheatUntil;
    snd.lives = me.lives; snd.weaponLevel = me.weaponLevel;
    snd.missiles = me.missiles; snd.food = me.food; snd.shieldUntil = me.shieldUntil;
  }
  if (t.wave.chickens.length < snd.enemies || t.meteors.length < snd.meteors) s.play("ENEMY", sp.explode, 0.4);
  snd.enemies = t.wave.chickens.length; snd.meteors = t.meteors.length;
  if (t.boss) {
    const bucket = Math.floor((t.boss.hp * 10) / t.boss.maxHp);
    if (snd.bossBucket >= 0 && bucket < snd.bossBucket) s.play("BOSS", sp.bossHit, 0.6);
    snd.bossBucket = bucket;
  } else snd.bossBucket = -1;
  if (t.outcome && t.outcome !== snd.outcome) {
    s.play("UI", t.outcome === "VICTORY" ? sp.victory : sp.defeat, 0.7);
  }
  snd.outcome = t.outcome;
}

// Module-closure input state (single local player per client). Keyboard chord: the
// held direction is right − left, so pressing D while A is held gives +1, and
// releasing D returns to −1 without a spurious 0. The pointer path dedupes by
// map cell so a resting mouse/finger sends nothing.
const held = { left: false, right: false };
let lastDir: -1 | 0 | 1 = 0;
let lastMoveToCell = -1;

function chordDir(): -1 | 0 | 1 {
  return ((held.right ? 1 : 0) - (held.left ? 1 : 0)) as -1 | 0 | 1;
}

// --- Client-side prediction (ROADMAP 4B+) ---------------------------------------
// The local ship is advanced against the wall clock from the player's own intent so
// input feels 0-latency, then reconciled toward the authoritative x on each server
// STATE. CLIENT-ONLY; the engine is untouched. `intent` mirrors the SAME edges we
// already send (below), so prediction integrates the exact intent the engine will.
const TICK_MS = 1000 / manifest.config.tickRateHz;
const CORRECT_PMILLE = 400;  // fold 40% of residual error toward the server each STATE
const DEADBAND_FIXED = 1500; // < 1.5 cells of lead tolerated (no idle jitter/creep)
const SNAP_FIXED = 8000;     // >= 8 cells divergence => hard snap (respawn/teleport/desync)
const STALE_MS = 200;        // a frame gap past this (tab hidden) => snap on next STATE

const intent = { heldDir: 0 as -1 | 0 | 1, moveTargetX: -1 };
const pred = {
  id: "", x: 0, initialized: false, active: false,
  lastFrameMs: 0, lastTargetRef: null as ChickenInvadersStateV3 | null, stale: false,
};

/** Emit MOVE_DIR only when the resolved direction actually changes; always keep the
 *  local intent mirror current (keyboard overrides any pointer target, like the engine). */
function dirInputOnChange(): Input | null {
  const dir = chordDir();
  intent.heldDir = dir;
  intent.moveTargetX = -1;
  if (dir === lastDir) return null;
  lastDir = dir;
  return { type: "MOVE_DIR", playerId: "", dir };
}

/** Per-frame: advance the local ship's predicted x and reconcile it toward the newest
 *  authoritative x. Reads out at the ship-render loop for the local player only. */
function updateLocalPrediction(rc: RenderContext<ChickenInvadersStateV3>): void {
  const on = rc.clientPrefs?.predict ?? true;
  const me = rc.target.players.find(p => p.playerId === rc.localPlayerId);

  // Reset on identity change (new room / rematch) — mirrors the sound-memory guard.
  if (pred.id !== rc.localPlayerId) {
    pred.id = rc.localPlayerId;
    pred.initialized = false; pred.active = false; pred.stale = false;
    pred.lastTargetRef = null; pred.lastFrameMs = rc.timeMs;
    intent.heldDir = 0; intent.moveTargetX = -1;
    return;
  }
  // Disabled / dead / spectating => don't predict (render falls back to interpolation).
  if (!on || !me || me.lives <= 0) {
    pred.active = false; pred.initialized = false;
    pred.lastFrameMs = rc.timeMs; pred.lastTargetRef = rc.target;
    return;
  }

  const dtMs = rc.timeMs - pred.lastFrameMs;
  pred.lastFrameMs = rc.timeMs;
  if (dtMs > STALE_MS) pred.stale = true; // rAF paused (tab hidden) — resync on next STATE
  const dtTicks = Math.max(0, Math.min(dtMs, STALE_MS)) / TICK_MS;

  // A fresh STATE is a new object reference (InterpolationBuffer.push assigns it).
  if (rc.target !== pred.lastTargetRef) {
    pred.lastTargetRef = rc.target;
    const serverX = me.x; // newest authoritative truth (not the interpolated read)
    const respawning = me.respawnUntil > rc.target.tick;
    const err = serverX - pred.x;
    if (!pred.initialized || pred.stale || respawning || Math.abs(err) >= SNAP_FIXED) {
      pred.x = serverX; // hard snap
      pred.initialized = true;
      pred.stale = false;
    } else if (Math.abs(err) > DEADBAND_FIXED) {
      pred.x = LerpMath.lerpFixed(pred.x, serverX, CORRECT_PMILLE); // smooth correction
    }
    // else: inside the deadband — leave pred.x (no creep, no jitter)
  }

  pred.x = advancePredicted(pred.x, intent.heldDir, intent.moveTargetX, dtTicks, BAL.shipSpeedFixed, MAP.x);
  pred.active = true;
}

/** True while the local player is alive and able to act (spectators send nothing). */
function localAlive(rc: RenderContext<ChickenInvadersStateV3>): boolean {
  const me = rc.target.players.find(p => p.playerId === rc.localPlayerId);
  return !!me && me.lives > 0;
}

export const chickenInvadersClient: ClientGameModule<ChickenInvadersStateV3, Input> = {
  manifest,
  touchControls: {
    // One analog-feel joystick drives movement; touching it auto-fires (mapJoystick
    // bundles SET_AUTOFIRE). The only button is the missile — no BẮN button.
    joystick: { mode: "horizontal", side: "left" },
    buttons: [{ label: "TÊN LỬA", key: "m" }],
  },

  // Responsive/DPR canvas (ROADMAP 4B+): the shell sizes the buffer to the display
  // box × devicePixelRatio and rebuilds camera+renderer+sprites on resize/rotation.
  // spriteScale re-pre-renders glyphs proportional to the camera so entities keep a
  // sensible on-screen size at any resolution (12 = the px/cell design baseline);
  // every field-anchored offset in renderFrame multiplies by P = pixelsPerUnit/12 so
  // it tracks the sprite size. CLIENT-ONLY — the deterministic engine is untouched.
  responsiveCanvas: true,
  spriteScale(camera: Camera): number {
    return camera.pixelsPerUnit / 12;
  },

  createCamera(canvasWidth: number, canvasHeight: number): Camera {
    // 80×50 map: contain-fit (whole field visible — it was clipped ~80px/side under
    // the old fit-by-height at 800×600), centered on both axes so letterbox is even.
    const scale = Math.min(canvasWidth / (MAP.x / 1000), canvasHeight / (MAP.y / 1000));
    return new Camera(
      "TOPDOWN",
      (canvasWidth - scale * (MAP.x / 1000)) / 2,
      (canvasHeight - scale * (MAP.y / 1000)) / 2,
      scale,
    );
  },

  setupBackground(renderer: AsciiRenderer, _camera: Camera): void {
    renderer.clearBackground(); // deep space
  },

  renderFrame(rc: RenderContext<ChickenInvadersStateV3>): void {
    const { renderer, ctx2d, target, camera, timeMs, localPlayerId } = rc;
    const width = ctx2d.canvas.width;
    // Field-anchored scale: sprites are re-pre-rendered at this factor by the shell,
    // so ship/shield/name offsets (tuned for the 12 px/cell design baseline) multiply
    // by it to stay aligned with the glyphs at any resolution.
    const P = camera.pixelsPerUnit / 12;

    // Register the background-music loop once, then emit SFX for state changes.
    if (!snd.musicSet && rc.music) { rc.music(MUSIC); snd.musicSet = true; }
    playSounds(rc);
    updateLocalPrediction(rc);
    // On-screen text keeps a constant CSS size across DPR: bufferPx = cssPx / cssScale
    // (cssScale = CSS px per buffer px = 1/dpr on the responsive canvas).
    const hud = (css: number) => Math.max(1, Math.round(css / (rc.cssScale ?? 1)));

    // Enemies (derived positions — same pure function the engine uses). Each kind
    // has its own ASCII sprite; phantoms fade out on their hidden phase.
    for (const slot of target.wave.chickens) {
      if (slot.k === PHANTOM_KIND && !phantomShown(target.wave, timeMs)) {
        ctx2d.globalAlpha = 0.25;
      }
      const pos = chickenPos(slot, target.wave, BAL, MAP);
      camera.toScreen(pos.x, pos.y, tmp);
      renderer.drawSprite(frameSpriteId(KIND_SPRITE[slot.k] ?? "CHICKEN", manifest.sprites, timeMs), tmp.x, tmp.y);
      ctx2d.globalAlpha = 1;
    }

    // Boss: a live grid of ASCII segments — destroyed segments are skipped
    // (Space-Invaders erosion), the weak segment flashes (ROADMAP 4B-6).
    if (target.boss) {
      const boss = target.boss;
      const { alive, weakIndex } = bossSegments(Math.floor((boss.hp * 1000) / boss.maxHp), boss.segSeed, BAL);
      const spanW = (BAL.bossSegCols - 1) * 2000;
      const spanH = (BAL.bossSegRows - 1) * 2000;
      const flashOn = Math.floor(timeMs / 120) % 2 === 0;
      for (let i = 0; i < alive.length; i++) {
        if (!alive[i]) continue;
        const col = i % BAL.bossSegCols;
        const row = Math.floor(i / BAL.bossSegCols);
        camera.toScreen(boss.x + col * 2000 - spanW / 2, boss.y + row * 2000 - spanH / 2, tmp);
        renderer.drawSprite(i === weakIndex && flashOn ? "BOSS_WEAK" : "BOSS_SEG", tmp.x, tmp.y);
      }
      const enraged = boss.kind === "MAIN" && boss.hp * 2 <= boss.maxHp;
      const barW = Math.round(width * 0.28), barX = Math.round((width - barW) / 2);
      const barY = Math.round(8 * P), barH = Math.max(3, Math.round(6 * P));
      ctx2d.fillStyle = "#550000";
      ctx2d.fillRect(barX, barY, barW, barH);
      ctx2d.fillStyle = enraged ? "#FF33FF" : "#FF3333";
      ctx2d.fillRect(barX, barY, Math.floor(barW * boss.hp / boss.maxHp), barH);
    }

    // Meteors (bonus rounds).
    for (const m of target.meteors) {
      camera.toScreen(m.x, m.y, tmp);
      renderer.drawSprite(frameSpriteId("METEOR", manifest.sprites, timeMs), tmp.x, tmp.y);
    }

    // Tesla arcs (rebuilt by the engine each tick) — lightning between hops.
    if (target.arcs.length > 0) {
      ctx2d.strokeStyle = "#66FFFF";
      ctx2d.globalAlpha = 0.7;
      ctx2d.lineWidth = 1;
      for (const a of target.arcs) {
        camera.toScreen(a.x1, a.y1, tmp);
        const x1 = tmp.x, y1 = tmp.y;
        camera.toScreen(a.x2, a.y2, tmp);
        ctx2d.beginPath();
        ctx2d.moveTo(x1, y1);
        ctx2d.lineTo(tmp.x, tmp.y);
        ctx2d.stroke();
      }
      ctx2d.globalAlpha = 1;
    }

    // Shots, eggs, drops.
    for (const shot of target.playerShots) {
      camera.toScreen(shot.x, shot.y, tmp);
      renderer.drawSprite("SHOT", tmp.x, tmp.y);
    }
    for (const egg of target.eggs) {
      camera.toScreen(egg.x, egg.y, tmp);
      renderer.drawSprite("EGG", tmp.x, tmp.y);
    }
    for (const drop of target.drops) {
      camera.toScreen(drop.x, drop.y, tmp);
      const sprite = drop.kind === "GIFT" ? "GIFT" : drop.kind === "FOOD" ? "FOOD"
        : drop.kind === "SHIELD" ? "SHIELD_DROP" : "MISSILE_DROP";
      renderer.drawSprite(sprite, tmp.x, tmp.y);
    }

    // Ships on the fixed row; respawning ships blink gray. x is lerped against the
    // previous snapshot so held movement is smooth on high-refresh displays.
    for (const p of target.players) {
      if (p.lives <= 0) continue;
      const prevP = rc.prev.players.find(q => q.playerId === p.playerId);
      // Local ship uses the predicted x (0-latency, reconciled); remote ships keep
      // the standard interpolation between snapshots.
      const local = p.playerId === localPlayerId && pred.active && pred.initialized;
      const shipX = local
        ? pred.x
        : prevP ? LerpMath.lerpFixed(prevP.x, p.x, rc.tLerp) : p.x;
      camera.toScreen(shipX, BAL.shipYFixed, tmp);
      const respawning = p.respawnUntil > target.tick && Math.floor(timeMs / 150) % 2 === 0;
      renderer.drawSprite(respawning ? "SHIP_RESPAWN" : "SHIP", tmp.x - 15 * P, tmp.y);
      // Shield: a cyan ring around the ship while active (guns stay hot).
      if (p.shieldUntil > target.tick) {
        ctx2d.strokeStyle = "#33CCFF";
        ctx2d.globalAlpha = 0.4 + 0.3 * (Math.floor(timeMs / 200) % 2);
        ctx2d.lineWidth = Math.max(1, Math.round(P));
        ctx2d.beginPath();
        ctx2d.arc(tmp.x, tmp.y + 6 * P, 22 * P, 0, Math.PI * 2);
        ctx2d.stroke();
        ctx2d.globalAlpha = 1;
      }
      ctx2d.fillStyle = p.playerId === localPlayerId ? "#33FF33" : "#33FFFF";
      ctx2d.font = `${hud(10)}px "JetBrains Mono"`;
      const name = target.seats.find(s => s.playerId === p.playerId)?.username ?? p.playerId;
      ctx2d.fillText(name.substring(0, 12), tmp.x - 15 * P, tmp.y + 24 * P);
    }

    // HUD.
    const me = target.players.find(p => p.playerId === localPlayerId);
    ctx2d.fillStyle = "#33FF33";
    ctx2d.font = `${hud(14)}px "JetBrains Mono"`;
    const grace = target.wave.graceUntilTick > 0
      ? `  MÀN MỚI SAU ${Math.max(0, Math.ceil((target.wave.graceUntilTick - target.tick) / manifest.config.tickRateHz))}s`
      : "";
    const modeTag = target.boss
      ? (target.boss.kind === "MAIN" ? " — TRÙM CHÍNH" : " — TRÙM NHỎ")
      : target.wave.mode === "BONUS_METEOR" ? " — THIÊN THẠCH"
      : target.wave.mode === "BONUS_GIFT" ? " — MƯA QUÀ" : "";
    ctx2d.fillText(`MÀN ${target.wave.index}/${BAL.campaignLevels}${modeTag}${grace}`, 20, hud(14) + 8);
    if (me) {
      const line2 = hud(14) + hud(11) + 12;
      ctx2d.font = `${hud(11)}px "JetBrains Mono"`;
      const shield = me.shieldUntil > target.tick
        ? `  KHIÊN ${Math.ceil((me.shieldUntil - target.tick) / manifest.config.tickRateHz)}s` : "";
      ctx2d.fillText(
        `ĐIỂM ${me.score}  MẠNG ${"♥".repeat(Math.max(0, me.lives))}  ${me.weaponType} C${me.weaponLevel}  TÊN LỬA ${me.missiles}${shield}`,
        20, line2,
      );
      // Overheat gauge (green→yellow→red; flashes while locked). Inert until 4B-7.
      const locked = me.overheatUntil > target.tick;
      const heat = Math.max(0, Math.min(1000, me.heat)) / 1000;
      const barW = 120, barX = 20, barY = line2 + 8;
      ctx2d.fillStyle = "#333";
      ctx2d.fillRect(barX, barY, barW, 6);
      ctx2d.fillStyle = locked
        ? (Math.floor(timeMs / 150) % 2 === 0 ? "#FF3333" : "#661111")
        : heat > 0.66 ? "#FF9933" : heat > 0.33 ? "#FFFF33" : "#33FF66";
      ctx2d.fillRect(barX, barY, Math.floor(barW * (locked ? 1 : heat)), 6);
      ctx2d.fillStyle = "#00AA00";
      ctx2d.font = `${hud(9)}px "JetBrains Mono"`;
      ctx2d.fillText(locked ? "QUÁ NHIỆT!" : "NHIỆT", barX + barW + 6, barY + 6);
    }

    // Banners (outcome-aware: campaign VICTORY vs shared DEFEAT).
    if (target.phase === "FINISHED") {
      const total = target.players.reduce((sum, p) => sum + p.score, 0);
      const won = target.outcome === "VICTORY";
      ctx2d.fillStyle = won ? "#33FF33" : "#FF3333";
      ctx2d.font = `${hud(22)}px "JetBrains Mono"`;
      const msg = won
        ? `CHIẾN THẮNG! HOÀN THÀNH MÀN ${target.wave.index} — ĐIỂM ĐỘI ${total}`
        : `HẠM ĐỘI TAN VỠ — MÀN ${target.wave.index}, ĐIỂM ĐỘI ${total}`;
      ctx2d.fillText(msg, Math.max(10, width / 2 - hud(22) * msg.length * 0.28), 70);
    } else if (me && me.lives <= 0) {
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = `${hud(16)}px "JetBrains Mono"`;
      ctx2d.fillText("MẤT TÀU — ĐANG XEM TRẬN", width / 2 - hud(16) * 7, 70);
    }
  },

  // Legacy click path is retired once mapPointerEvent exists; kept as a no-op for
  // interface completeness (the shell no longer routes clicks here).
  mapPointer(): Input | null {
    return null;
  },

  // Desktop keyboard, held-state (the shell suppresses OS auto-repeat because
  // mapKeyUp exists). A/D or arrows set the movement chord; Space holds autofire.
  mapKey(ev: { key: string; repeat: boolean }, rc: RenderContext<ChickenInvadersStateV3>): Input | null {
    if (!localAlive(rc)) return null;
    if (ev.key === "ArrowLeft" || ev.key === "a") { held.left = true; return dirInputOnChange(); }
    if (ev.key === "ArrowRight" || ev.key === "d") { held.right = true; return dirInputOnChange(); }
    if (ev.key === " ") return { type: "SET_AUTOFIRE", playerId: "", on: true };
    if (ev.key === "m") return { type: "USE_MISSILE", playerId: "" };
    return null;
  },

  mapKeyUp(ev: { key: string }, rc: RenderContext<ChickenInvadersStateV3>): Input | null {
    if (ev.key === "ArrowLeft" || ev.key === "a") { held.left = false; return dirInputOnChange(); }
    if (ev.key === "ArrowRight" || ev.key === "d") { held.right = false; return dirInputOnChange(); }
    if (ev.key === " ") return { type: "SET_AUTOFIRE", playerId: "", on: false };
    void rc;
    return null;
  },

  // Mouse/finger on the canvas: left-drag/hold auto-fires, right-click launches a
  // missile, and any move steers the ship toward the pointer's map column.
  mapPointerEvent(ev, rc): Input | null {
    if (!localAlive(rc)) return null;
    if (ev.kind === "down") {
      if (ev.button === 2) return { type: "USE_MISSILE", playerId: "" };
      return { type: "SET_AUTOFIRE", playerId: "", on: true };
    }
    if (ev.kind === "up") {
      if (ev.button === 2) return null;
      return { type: "SET_AUTOFIRE", playerId: "", on: false };
    }
    // move: canvas px → map x, quantized to one cell, deduped.
    rc.camera.toGrid(ev.x, ev.y, tmp);
    const x = Math.max(0, Math.min(MAP.x, tmp.x));
    const cell = Math.round(x / 1000);
    if (cell === lastMoveToCell) return null;
    lastMoveToCell = cell;
    intent.moveTargetX = cell * 1000; // mirror MOVE_TO for prediction (heldDir still wins)
    return { type: "MOVE_TO", playerId: "", x: cell * 1000 };
  },

  // Mobile joystick (horizontal): engaging it moves AND auto-fires; releasing
  // stops both. The shell only calls this on quantized-value/phase changes.
  mapJoystick(ev: JoystickEvent, rc: RenderContext<ChickenInvadersStateV3>): Input | Input[] | null {
    if (!localAlive(rc)) return null;
    const dir = (ev.x > 0 ? 1 : ev.x < 0 ? -1 : 0) as -1 | 0 | 1;
    intent.moveTargetX = -1; // joystick is held-dir movement (mirror engine intake)
    if (ev.phase === "end") {
      intent.heldDir = 0;
      return [{ type: "MOVE_DIR", playerId: "", dir: 0 }, { type: "SET_AUTOFIRE", playerId: "", on: false }];
    }
    intent.heldDir = dir;
    if (ev.phase === "start") return [{ type: "MOVE_DIR", playerId: "", dir }, { type: "SET_AUTOFIRE", playerId: "", on: true }];
    return { type: "MOVE_DIR", playerId: "", dir };
  },
};
