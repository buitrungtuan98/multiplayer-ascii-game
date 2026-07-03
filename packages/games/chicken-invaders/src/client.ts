import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { Vector2 } from "@ascii-game/core-math";
import {
  Camera, frameSpriteId, type ClientGameModule, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type {
  ChickenInvadersClientInput, ChickenInvadersStateV2,
} from "@ascii-game/shared-types/games/chicken-invaders";
import { chickenPos } from "./engine";
import { manifest } from "./manifest";

const tmp = new Vector2();
const MAP = manifest.config.mapDimensions!;
const BAL = manifest.config.balance;

export const chickenInvadersClient: ClientGameModule<ChickenInvadersStateV2, ChickenInvadersClientInput> = {
  manifest,
  touchControls: {
    dpad: true, // only left/right map to inputs; up/down are no-ops here
    buttons: [{ label: 'BẮN', key: ' ' }, { label: 'TÊN LỬA', key: 'm' }],
  },

  createCamera(canvasWidth: number, canvasHeight: number): Camera {
    // 80×50 map: fit by height, center horizontally.
    const scale = canvasHeight / (MAP.y / 1000);
    return new Camera("TOPDOWN", (canvasWidth - scale * (MAP.x / 1000)) / 2, 0, scale);
  },

  setupBackground(renderer: AsciiRenderer, _camera: Camera): void {
    renderer.clearBackground(); // deep space
  },

  renderFrame(rc: RenderContext<ChickenInvadersStateV2>): void {
    const { renderer, ctx2d, target, camera, timeMs, localPlayerId } = rc;
    const width = ctx2d.canvas.width;

    // Chickens (derived positions — same pure function the engine uses).
    for (const slot of target.wave.chickens) {
      const pos = chickenPos(slot, target.wave, BAL, MAP);
      camera.toScreen(pos.x, pos.y, tmp);
      renderer.drawSprite(frameSpriteId("CHICKEN", manifest.sprites, timeMs), tmp.x, tmp.y);
    }

    // Boss with an hp bar.
    if (target.boss) {
      camera.toScreen(target.boss.x, target.boss.y, tmp);
      renderer.drawSprite(frameSpriteId("BOSS", manifest.sprites, timeMs), tmp.x - 20, tmp.y);
      ctx2d.fillStyle = "#550000";
      ctx2d.fillRect(width / 2 - 100, 8, 200, 6);
      ctx2d.fillStyle = "#FF3333";
      ctx2d.fillRect(width / 2 - 100, 8, Math.floor(200 * target.boss.hp / target.boss.maxHp), 6);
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
      renderer.drawSprite(drop.kind === "GIFT" ? "GIFT" : drop.kind === "FOOD" ? "FOOD" : "MISSILE_DROP", tmp.x, tmp.y);
    }

    // Ships on the fixed row; respawning ships blink gray.
    for (const p of target.players) {
      if (p.lives <= 0) continue;
      camera.toScreen(p.x, BAL.shipYFixed, tmp);
      const respawning = p.respawnUntil > target.tick && Math.floor(timeMs / 150) % 2 === 0;
      renderer.drawSprite(respawning ? "SHIP_RESPAWN" : "SHIP", tmp.x - 15, tmp.y);
      ctx2d.fillStyle = p.playerId === localPlayerId ? "#33FF33" : "#33FFFF";
      ctx2d.font = '10px "JetBrains Mono"';
      const name = target.seats.find(s => s.playerId === p.playerId)?.username ?? p.playerId;
      ctx2d.fillText(name.substring(0, 12), tmp.x - 15, tmp.y + 24);
    }

    // HUD.
    const me = target.players.find(p => p.playerId === localPlayerId);
    ctx2d.fillStyle = "#33FF33";
    ctx2d.font = '14px "JetBrains Mono"';
    const grace = target.wave.graceUntilTick > 0
      ? `  ĐỢT MỚI SAU ${Math.max(0, Math.ceil((target.wave.graceUntilTick - target.tick) / manifest.config.tickRateHz))}s`
      : "";
    ctx2d.fillText(`ĐỢT ${target.wave.index}${target.boss ? " — TRÙM" : ""}${grace}`, 20, 22);
    if (me) {
      ctx2d.font = '11px "JetBrains Mono"';
      ctx2d.fillText(
        `ĐIỂM ${me.score}  MẠNG ${"♥".repeat(Math.max(0, me.lives))}  SÚNG C${me.weaponLevel}  TÊN LỬA ${me.missiles}`,
        20, 40,
      );
    }

    // Banners.
    if (target.phase === "FINISHED") {
      const total = target.players.reduce((sum, p) => sum + p.score, 0);
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = '22px "JetBrains Mono"';
      ctx2d.fillText(`HẠM ĐỘI TAN VỠ — ĐỢT ${target.wave.index}, ĐIỂM ĐỘI ${total}`, width / 2 - 240, 70);
    } else if (me && me.lives <= 0) {
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = '16px "JetBrains Mono"';
      ctx2d.fillText("MẤT TÀU — ĐANG XEM TRẬN", width / 2 - 120, 70);
    }
  },

  // Click anywhere = FIRE (mobile-friendly).
  mapPointer(): ChickenInvadersClientInput | null {
    return { type: "FIRE", playerId: "" };
  },

  mapKey(ev: { key: string; repeat: boolean }): ChickenInvadersClientInput | null {
    if (ev.key === "ArrowLeft" || ev.key === "a") return { type: "MOVE", playerId: "", dx: -1 };
    if (ev.key === "ArrowRight" || ev.key === "d") return { type: "MOVE", playerId: "", dx: 1 };
    if (ev.key === " ") return { type: "FIRE", playerId: "" };
    if (ev.key === "m") return { type: "USE_MISSILE", playerId: "" };
    return null;
  },
};
