import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { LerpMath, PRNG, Vector2 } from "@ascii-game/core-math";
import {
  Camera, frameSpriteId, type ClientGameModule, type GhostSample, type JoystickEvent, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type {
  ChickenInvadersClientInput, ChickenInvadersStateV3, ChickenPlayer,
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

// --- Client-side juice / game-feel (ROADMAP 4B+) --------------------------------
// Immediate-mode effects derived from the prev/target diff + the rAF clock. They
// write NOTHING to game state, so they cannot desync lockstep and cannot move the
// golden hash. eslint bans Math.sin/cos/random even here, so radial spread uses a
// hardcoded 16-entry unit-vector table + the core-math PRNG (both integer/lint-safe;
// cosmetic, so client-local RNG divergence between players is irrelevant).
const DIRS16: [number, number][] = [
  [1, 0], [0.924, 0.383], [0.707, 0.707], [0.383, 0.924],
  [0, 1], [-0.383, 0.924], [-0.707, 0.707], [-0.924, 0.383],
  [-1, 0], [-0.924, -0.383], [-0.707, -0.707], [-0.383, -0.924],
  [0, -1], [0.383, -0.924], [0.707, -0.707], [0.924, -0.383],
];
const KIND_COLOR = ["#66FF66", "#AAFF33", "#FF8833", "#33FFAA", "#FF5599", "#AA88FF"];
const PART_GLYPHS = ["*", "+", ".", "x"];
const PART_CAP = 320;
const FLOAT_CAP = 24;
const COMBO_WINDOW_MS = 1600;

interface FxParticle { on: boolean; x: number; y: number; vx: number; vy: number; born: number; ttl: number; g: string; color: string; size: number; }
interface FxFloat { on: boolean; x: number; y: number; vy: number; born: number; ttl: number; text: string; color: string; size: number; }

const parts: FxParticle[] = Array.from({ length: PART_CAP }, () => ({ on: false, x: 0, y: 0, vx: 0, vy: 0, born: 0, ttl: 0, g: "*", color: "#fff", size: 12 }));
let partHead = 0;
const flts: FxFloat[] = Array.from({ length: FLOAT_CAP }, () => ({ on: false, x: 0, y: 0, vy: 0, born: 0, ttl: 0, text: "", color: "#fff", size: 12 }));
let floatHead = 0;

const fx = {
  id: "", waveIndex: -1, lastMs: 0, motion: true, prng: null as PRNG | null,
  shakeAmp: 0, shakeUntil: 0, shakeDur: 1,
  flashColor: "#FF3333", flashPeak: 0, flashUntil: 0, flashDur: 1,
  bossFlashUntil: 0,
  combo: 0, lastKillMs: 0,
  lastLives: -1, lastBossBucket: 999, lastFireCd: 0, muzzleUntil: 0,
  enemyHp: new Map<number, number>(),
};

const rnd = (a: number, b: number): number => (fx.prng ? fx.prng.rangeFixed(a, b) : (a + b) >> 1);

function clearEffects(): void {
  for (const p of parts) p.on = false;
  for (const f of flts) f.on = false;
  fx.shakeUntil = 0; fx.flashUntil = 0; fx.bossFlashUntil = 0; fx.combo = 0; fx.muzzleUntil = 0;
  fx.enemyHp.clear();
}

function spawnExplosion(sx: number, sy: number, color: string, now: number, scale: number): void {
  const n = 8 + rnd(0, 4);
  for (let i = 0; i < n; i++) {
    const d = DIRS16[(i * 2 + rnd(0, 1)) % 16];
    const sp = (0.03 + rnd(0, 60) / 1000) * scale; // px per ms
    const p = parts[partHead]; partHead = (partHead + 1) % PART_CAP;
    p.on = true; p.x = sx; p.y = sy; p.vx = d[0] * sp; p.vy = d[1] * sp;
    p.born = now; p.ttl = 300 + rnd(0, 350); p.g = PART_GLYPHS[rnd(0, PART_GLYPHS.length - 1)];
    p.color = color; p.size = (10 + rnd(0, 6)) * scale;
  }
}

function spawnFloat(sx: number, sy: number, text: string, color: string, now: number, size: number): void {
  const f = flts[floatHead]; floatHead = (floatHead + 1) % FLOAT_CAP;
  f.on = true; f.x = sx + rnd(-6, 6); f.y = sy; f.vy = -0.03; f.born = now; f.ttl = 900; f.text = text; f.color = color; f.size = size;
}

function triggerShake(amp: number, dur: number, now: number): void {
  if (!fx.motion) return;
  if (amp >= fx.shakeAmp || now >= fx.shakeUntil) fx.shakeAmp = amp;
  fx.shakeUntil = Math.max(fx.shakeUntil, now + dur);
  fx.shakeDur = dur;
}

function triggerFlash(color: string, peak: number, dur: number, now: number): void {
  if (!fx.motion) return;
  fx.flashColor = color; fx.flashPeak = peak; fx.flashUntil = now + dur; fx.flashDur = dur;
}

/** Mobile haptics on impactful events (feature-detected; off under reduce-motion). */
function haptic(pattern: number | number[]): void {
  if (fx.motion && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
}

/** Spawn effects from the prev/target diff and advance/cull live particles. Uses the
 *  shared `tmp` scratch — safe here, the render loops below recompute it per entity. */
function updateEffects(rc: RenderContext<ChickenInvadersStateV3>): void {
  const t = rc.target, prev = rc.prev, now = rc.timeMs;
  if (!fx.prng) fx.prng = new PRNG((Math.floor(performance.now()) & 0x7fffffff) | 1);
  fx.motion = rc.clientPrefs?.reduceMotion ? false : true;
  const me = t.players.find(p => p.playerId === rc.localPlayerId);
  const scale = rc.camera.pixelsPerUnit / 12;

  // Reset on room change or wave advance (a fresh formation would otherwise read as
  // dozens of simultaneous deaths).
  if (fx.id !== rc.localPlayerId || fx.waveIndex !== t.wave.index) {
    fx.id = rc.localPlayerId; fx.waveIndex = t.wave.index;
    clearEffects();
    fx.lastMs = now; fx.lastLives = me?.lives ?? -1; fx.lastFireCd = me?.fireCooldownUntil ?? 0;
    fx.lastBossBucket = t.boss ? Math.floor((t.boss.hp * 20) / t.boss.maxHp) : 999;
    return;
  }
  const dt = Math.min(now - fx.lastMs, 100); fx.lastMs = now;

  if (fx.motion && prev.wave.index === t.wave.index) {
    const cur = new Set<number>(); for (const c of t.wave.chickens) cur.add(c.id);
    let kills = 0;
    for (const s of prev.wave.chickens) {
      if (cur.has(s.id)) continue;
      const pos = chickenPos(s, prev.wave, BAL, MAP);
      rc.camera.toScreen(pos.x, pos.y, tmp);
      spawnExplosion(tmp.x, tmp.y, KIND_COLOR[s.k] ?? "#66FF66", now, scale);
      spawnFloat(tmp.x, tmp.y, `+${BAL.enemyKinds[s.k]?.score ?? BAL.scoreTable.chicken}`, "#FFEE66", now, Math.round(12 * scale));
      kills++;
    }
    const curM = new Set<number>(); for (const m of t.meteors) curM.add(m.id);
    for (const m of prev.meteors) {
      if (curM.has(m.id)) continue;
      rc.camera.toScreen(m.x, m.y, tmp);
      spawnExplosion(tmp.x, tmp.y, "#BBBBBB", now, scale);
      kills++;
    }
    if (kills > 0) { fx.combo = (now - fx.lastKillMs < COMBO_WINDOW_MS ? fx.combo : 0) + kills; fx.lastKillMs = now; }
  }
  if (fx.combo > 0 && now - fx.lastKillMs > COMBO_WINDOW_MS) fx.combo = 0;

  if (me) {
    if (fx.lastLives >= 0 && me.lives < fx.lastLives) { triggerShake(9 * scale, 380, now); triggerFlash("#FF3333", 0.45, 260, now); haptic(140); }
    if (me.fireCooldownUntil > fx.lastFireCd) fx.muzzleUntil = now + 70;
    fx.lastLives = me.lives; fx.lastFireCd = me.fireCooldownUntil;
  }

  if (t.boss) {
    const bucket = Math.floor((t.boss.hp * 20) / t.boss.maxHp);
    if (!prev.boss) { triggerShake(13 * scale, 550, now); triggerFlash(t.boss.kind === "MAIN" ? "#FF33FF" : "#FF6633", 0.5, 500, now); haptic([30, 40, 30]); }
    else if (bucket < fx.lastBossBucket) { triggerShake(5 * scale, 180, now); fx.bossFlashUntil = now + 90; }
    fx.lastBossBucket = bucket;
  } else fx.lastBossBucket = 999;

  for (const p of parts) {
    if (!p.on) continue;
    if (now - p.born >= p.ttl) { p.on = false; continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.00004 * dt;
  }
  for (const f of flts) {
    if (!f.on) continue;
    if (now - f.born >= f.ttl) { f.on = false; continue; }
    f.y += f.vy * dt;
  }
}

/** Apply the current screen-shake as a ctx transform around the world layer (the
 *  shared 2D context means one translate shifts sprites AND raw draws together).
 *  Returns true if a matching endShake() must restore. */
function beginShake(rc: RenderContext<ChickenInvadersStateV3>): boolean {
  const now = rc.timeMs;
  if (!fx.motion || now >= fx.shakeUntil) return false;
  const amp = fx.shakeAmp * ((fx.shakeUntil - now) / fx.shakeDur);
  rc.ctx2d.save();
  rc.ctx2d.translate(Math.round((rnd(-1000, 1000) / 1000) * amp), Math.round((rnd(-1000, 1000) / 1000) * amp));
  return true;
}

/** ASCII explosion particles (drawn inside the shake transform, over the world). */
function drawParticles(rc: RenderContext<ChickenInvadersStateV3>): void {
  const ctx = rc.ctx2d, now = rc.timeMs;
  ctx.textBaseline = "top";
  for (const p of parts) {
    if (!p.on) continue;
    ctx.globalAlpha = Math.max(0, 1 - (now - p.born) / p.ttl);
    ctx.fillStyle = p.color;
    ctx.font = `${Math.max(6, Math.round(p.size))}px "JetBrains Mono"`;
    ctx.fillText(p.g, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}

/** Full-screen hit/boss flash tint (screen space, over the world, under the HUD). */
function drawFlash(rc: RenderContext<ChickenInvadersStateV3>): void {
  const ctx = rc.ctx2d, now = rc.timeMs;
  if (!fx.motion || now >= fx.flashUntil) return;
  ctx.globalAlpha = fx.flashPeak * ((fx.flashUntil - now) / fx.flashDur);
  ctx.fillStyle = fx.flashColor;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = 1;
}

/** Floating score numbers (screen space, on top of everything). */
function drawFloats(rc: RenderContext<ChickenInvadersStateV3>): void {
  const ctx = rc.ctx2d, now = rc.timeMs;
  ctx.textBaseline = "top";
  for (const f of flts) {
    if (!f.on) continue;
    ctx.globalAlpha = Math.max(0, 1 - (now - f.born) / f.ttl);
    ctx.fillStyle = f.color;
    ctx.font = `bold ${Math.max(8, Math.round(f.size))}px "JetBrains Mono"`;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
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
    joystick: { mode: "horizontal", side: "center" },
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

  // Ghost-race pace marker (ROADMAP 4B++): project a re-simulated best run to the
  // top-scoring HUMAN seat's per-step {x, score, alive}. Skips bot/co-op seats so the
  // drawn ship matches the ranked score, resolves ONE stable id from the final frame
  // (a co-op teammate's mid-run SYS_LEAVE reshuffles players[], so index-0 would jump),
  // and marks a step hidden when that ship is dead or absent. Cosmetic only.
  extractGhostTrack(states: ChickenInvadersStateV3[]): GhostSample[] {
    if (states.length === 0) return [];
    const last = states[states.length - 1];
    const humanIds = new Set(last.seats.filter(s => s.kind === "HUMAN").map(s => s.playerId));
    let ghostId = "";
    let best = -1;
    for (const p of last.players) {
      if (humanIds.has(p.playerId) && p.score > best) { best = p.score; ghostId = p.playerId; }
    }
    if (!ghostId) return []; // no human in the recording → no ghost
    // Carry the last-known x/score across steps where the ghost is absent from
    // players[] (a mid-run SYS_LEAVE, or the frames before a mid-game joiner exists),
    // seeded from the first appearance — so the hidden ship never streaks in from x=0
    // and the pace score never flickers to 0.
    const raw = states.map(s => s.players.find((p: ChickenPlayer) => p.playerId === ghostId));
    const firstSeen = raw.find(Boolean);
    let carry = { x: firstSeen?.x ?? 0, score: firstSeen?.score ?? 0 };
    return raw.map(g => {
      if (g) carry = { x: g.x, score: g.score };
      return { x: carry.x, score: carry.score, alive: !!g && g.lives > 0 };
    });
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
    updateEffects(rc);
    // On-screen text keeps a constant CSS size across DPR: bufferPx = cssPx / cssScale
    // (cssScale = CSS px per buffer px = 1/dpr on the responsive canvas).
    const hud = (css: number) => Math.max(1, Math.round(css / (rc.cssScale ?? 1)));

    // World layer (enemies…ships + particles) is drawn inside the shake transform;
    // the HUD below stays put. One translate shifts sprites and raw draws together.
    const shaking = beginShake(rc);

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
      // Brief white flash over the body on each 5% HP bucket lost.
      if (fx.bossFlashUntil > timeMs) {
        camera.toScreen(boss.x - spanW / 2 - 1500, boss.y - spanH / 2 - 1500, tmp);
        const bx = tmp.x, by = tmp.y;
        camera.toScreen(boss.x + spanW / 2 + 1500, boss.y + spanH / 2 + 1500, tmp);
        ctx2d.globalAlpha = 0.35 * ((fx.bossFlashUntil - timeMs) / 90);
        ctx2d.fillStyle = "#FFFFFF";
        ctx2d.fillRect(bx, by, tmp.x - bx, tmp.y - by);
        ctx2d.globalAlpha = 1;
      }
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
      // Muzzle flash on the local ship's nose the frame it fires.
      if (p.playerId === localPlayerId && fx.muzzleUntil > timeMs && !respawning) {
        ctx2d.globalAlpha = 0.75 * ((fx.muzzleUntil - timeMs) / 70);
        ctx2d.fillStyle = "#CFFFCF";
        ctx2d.fillRect(tmp.x - 3 * P, tmp.y - 7 * P, 6 * P, 7 * P);
        ctx2d.globalAlpha = 1;
      }
      // Optional hitbox aid: the ship's vulnerable collision radius (eggs hit here).
      if (rc.clientPrefs?.showHitbox) {
        ctx2d.strokeStyle = "#FF3355";
        ctx2d.globalAlpha = 0.75;
        ctx2d.lineWidth = Math.max(1, Math.round(P));
        ctx2d.beginPath();
        ctx2d.arc(tmp.x, tmp.y, (BAL.shipHitRadiusFixed / 1000) * camera.pixelsPerUnit, 0, Math.PI * 2);
        ctx2d.stroke();
        ctx2d.globalAlpha = 1;
      }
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

    // Ghost-race pace marker (ROADMAP 4B++): the day's/week's record ship, drawn
    // translucent purple at its shell-interpolated x. A time-trial-style pacer (where
    // the record holder was), not a same-enemies race — purely cosmetic overlay.
    if (rc.ghost && rc.ghost.alive) {
      camera.toScreen(rc.ghost.x, BAL.shipYFixed, tmp);
      ctx2d.globalAlpha = 0.4;
      renderer.drawSprite("SHIP_GHOST", tmp.x - 15 * P, tmp.y);
      ctx2d.globalAlpha = 1;
      ctx2d.fillStyle = "#AA88FF";
      ctx2d.font = `${hud(9)}px "JetBrains Mono"`;
      ctx2d.fillText("KỶ LỤC", tmp.x - 13 * P, tmp.y - 10 * P);
    }

    // Explosion particles ride inside the shake, then restore before the HUD; the
    // full-screen hit/boss flash tints the world underneath the HUD.
    drawParticles(rc);
    if (shaking) ctx2d.restore();
    drawFlash(rc);

    // HUD.
    const me = target.players.find(p => p.playerId === localPlayerId);
    ctx2d.fillStyle = "#33FF33";
    ctx2d.font = `${hud(14)}px "JetBrains Mono"`;

    // Top Left: Score & Wave Info
    const grace = target.wave.graceUntilTick > 0
      ? `  MÀN MỚI SAU ${Math.max(0, Math.ceil((target.wave.graceUntilTick - target.tick) / manifest.config.tickRateHz))}s`
      : "";
    const modeTag = target.boss
      ? (target.boss.kind === "MAIN" ? " — TRÙM CHÍNH" : " — TRÙM NHỎ")
      : target.wave.mode === "BONUS_METEOR" ? " — THIÊN THẠCH"
      : target.wave.mode === "BONUS_GIFT" ? " — MƯA QUÀ" : "";

    const margin = 20;
    let scoreDisplay = "";
    if (me) {
      scoreDisplay = `ĐIỂM: ${me.score}`;
      ctx2d.fillText(scoreDisplay, margin, margin + hud(14));
      ctx2d.font = `${hud(11)}px "JetBrains Mono"`;
      ctx2d.fillText(`MÀN ${target.wave.index}/${BAL.campaignLevels}${modeTag}${grace}`, margin, margin + hud(14) + hud(11) + 8);
    } else {
      ctx2d.fillText(`MÀN ${target.wave.index}/${BAL.campaignLevels}${modeTag}${grace}`, margin, margin + hud(14));
    }

    if (me) {
      // Bottom Left: Lives, Missiles, Weapon
      const bottomY = ctx2d.canvas.height - margin;
      ctx2d.font = `${hud(14)}px "JetBrains Mono"`;
      ctx2d.fillStyle = "#33FF33";
      const shield = me.shieldUntil > target.tick
        ? `  KHIÊN ${Math.ceil((me.shieldUntil - target.tick) / manifest.config.tickRateHz)}s` : "";
      const stats = `MẠNG: ${"♥".repeat(Math.max(0, me.lives))}  TÊN LỬA: ${me.missiles}  ${me.weaponType} C${me.weaponLevel}${shield}`;
      ctx2d.fillText(stats, margin, bottomY);

      // Bottom Right: Overheat Gauge & Combo
      const locked = me.overheatUntil > target.tick;
      const heat = Math.max(0, Math.min(1000, me.heat)) / 1000;
      const barW = 120, barH = 8;
      const heatStr = locked ? "QUÁ NHIỆT!" : "NHIỆT:";
      ctx2d.font = `${hud(12)}px "JetBrains Mono"`;
      const heatStrW = ctx2d.measureText(heatStr).width;

      const barX = ctx2d.canvas.width - margin - barW;
      const barY = bottomY - barH + 1;
      const heatTextX = barX - heatStrW - 10;

      ctx2d.fillStyle = "#33FF33";
      ctx2d.fillText(heatStr, heatTextX, bottomY);

      ctx2d.fillStyle = "#333";
      ctx2d.fillRect(barX, barY, barW, barH);
      ctx2d.fillStyle = locked
        ? (Math.floor(timeMs / 150) % 2 === 0 ? "#FF3333" : "#661111")
        : heat > 0.66 ? "#FF9933" : heat > 0.33 ? "#FFFF33" : "#33FF66";
      ctx2d.fillRect(barX, barY, Math.floor(barW * (locked ? 1 : heat)), barH);

      // Combo (above heat gauge)
      if (fx.combo >= 2) {
        ctx2d.fillStyle = fx.combo >= 8 ? "#FF66FF" : fx.combo >= 4 ? "#FF9933" : "#FFEE66";
        ctx2d.font = `bold ${hud(16)}px "JetBrains Mono"`;
        ctx2d.textAlign = "right";
        ctx2d.fillText(`COMBO x${fx.combo}`, ctx2d.canvas.width - margin, bottomY - hud(16) - 16);
        ctx2d.textAlign = "left";
      }

      // Top Right: Ghost-race pace readout
      if (rc.ghost) {
        const ahead = me.score >= rc.ghost.score;
        ctx2d.font = `${hud(12)}px "JetBrains Mono"`;
        ctx2d.fillStyle = ahead ? "#33FF33" : "#AA88FF";
        ctx2d.textAlign = "right";
        ctx2d.fillText(`KỶ LỤC: ${rc.ghost.score} ${ahead ? "▲" : "▼"}`, ctx2d.canvas.width - margin, margin + hud(12));
        ctx2d.textAlign = "left";
      }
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

    // Floating score numbers on top of everything (screen space, don't shake).
    drawFloats(rc);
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
