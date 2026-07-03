import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { Vector2 } from "@ascii-game/core-math";
import {
  Camera, frameSpriteId, interpolateEntity,
  type ClientGameModule, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type { ZombieClientInput, ZombieStateV2 } from "@ascii-game/shared-types";
import { manifest } from "./manifest";

const tmp = new Vector2();
const tmp2 = new Vector2();

export const zombieClient: ClientGameModule<ZombieStateV2, ZombieClientInput> = {
  manifest,
  touchControls: { dpad: true }, // shooting is already tap-on-canvas

  createCamera(canvasWidth: number, canvasHeight: number): Camera {
    // Map is 100×100 units; ~6 px/unit fills an 800×600 canvas with margins.
    const scale = Math.min(canvasWidth, canvasHeight) / 100;
    return new Camera("TOPDOWN", (canvasWidth - scale * 100) / 2, 0, scale);
  },

  setupBackground(renderer: AsciiRenderer, _camera: Camera): void {
    renderer.clearBackground();
    for (let x = 0; x < 800; x += 30) {
      for (let y = 0; y < 600; y += 30) {
        renderer.drawSpriteToBackground("GRASS_TILE", x, y);
      }
    }
  },

  renderFrame(rc: RenderContext<ZombieStateV2>): void {
    const { renderer, ctx2d, prev, target, tLerp, camera, timeMs, localPlayerId } = rc;
    const width = ctx2d.canvas.width;

    // Entities (interpolated); dead heroes become corpses.
    for (const entity of target.entities) {
      const pos = interpolateEntity(prev.entities, entity, tLerp);
      camera.toScreen(pos.x, pos.y, tmp);
      if (entity.kind === "ZOMBIE") {
        renderer.drawSprite(frameSpriteId("ZOMBIE", manifest.sprites, timeMs), tmp.x, tmp.y);
      } else if (entity.state === "DEAD") {
        renderer.drawSprite("HERO_DEAD", tmp.x, tmp.y);
      } else {
        renderer.drawSprite("HERO", tmp.x, tmp.y);
        ctx2d.fillStyle = entity.id === localPlayerId ? "#33FF33" : "#C0FFC0";
        ctx2d.font = '10px "JetBrains Mono"';
        ctx2d.fillText(`HP: ${entity.hp}`, tmp.x, tmp.y - 10);
      }
    }

    // One-tick shot tracers.
    for (const shot of target.shots) {
      camera.toScreen(shot.x1, shot.y1, tmp);
      camera.toScreen(shot.x2, shot.y2, tmp2);
      ctx2d.strokeStyle = shot.hitId ? "#FFFF33" : "#888888";
      ctx2d.beginPath();
      ctx2d.moveTo(tmp.x + 10, tmp.y + 10);
      ctx2d.lineTo(tmp2.x + 10, tmp2.y + 10);
      ctx2d.stroke();
    }

    // HUD: wave / score / grace countdown.
    ctx2d.fillStyle = "#33FF33";
    ctx2d.font = '14px "JetBrains Mono"';
    const grace = target.graceUntilTick > 0
      ? `  ĐỢT MỚI SAU ${Math.max(0, Math.ceil((target.graceUntilTick - target.tick) / manifest.config.tickRateHz))}s`
      : "";
    ctx2d.fillText(`ĐỢT ${target.wave}  ĐIỂM ${target.score}${grace}`, 20, 22);
    const myKills = target.kills[localPlayerId] ?? 0;
    ctx2d.font = '11px "JetBrains Mono"';
    ctx2d.fillText(`HẠ: ${myKills}`, 20, 40);

    // Spectate / game-over banners.
    const me = target.entities.find(e => e.kind === "HERO" && e.id === localPlayerId);
    if (target.phase === "FINISHED") {
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = '22px "JetBrains Mono"';
      ctx2d.fillText(`CẢ ĐỘI GỤC NGÃ — ĐỢT ${target.wave}, ĐIỂM ${target.score}`, width / 2 - 240, 60);
    } else if (me?.state === "DEAD") {
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = '16px "JetBrains Mono"';
      ctx2d.fillText("BẠN ĐÃ GỤC — ĐANG XEM TRẬN", width / 2 - 130, 60);
    }
  },

  // Click = SHOOT at the clicked world position (the engine snaps to a nearby zombie).
  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<ZombieStateV2>): ZombieClientInput | null {
    rc.camera.toGrid(ev.x, ev.y, tmp);
    const targetX = Math.round(tmp.x);
    const targetY = Math.round(tmp.y);
    if (targetX < -200_000 || targetX > 200_000 || targetY < -200_000 || targetY > 200_000) return null;
    return { type: "SHOOT", playerId: "", targetX, targetY };
  },

  mapKey(ev: { key: string; repeat: boolean }): ZombieClientInput | null {
    let dirX: -1 | 0 | 1 = 0;
    let dirY: -1 | 0 | 1 = 0;
    if (ev.key === "ArrowUp" || ev.key === "w") dirY = -1;
    else if (ev.key === "ArrowDown" || ev.key === "s") dirY = 1;
    else if (ev.key === "ArrowLeft" || ev.key === "a") dirX = -1;
    else if (ev.key === "ArrowRight" || ev.key === "d") dirX = 1;
    else return null;
    return { type: "MOVE", playerId: "", dirX, dirY };
  },
};
