import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { Vector2 } from "@ascii-game/core-math";
import {
  Camera, frameSpriteId, interpolateEntity,
  type ClientGameModule, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type { ZombieClientInput, ZombieStateV2 } from "@ascii-game/shared-types";
import { manifest } from "./manifest";

const tmp = new Vector2();

export const zombieClient: ClientGameModule<ZombieStateV2, ZombieClientInput> = {
  manifest,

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
    const { renderer, ctx2d, prev, target, tLerp, camera, timeMs } = rc;
    for (const entity of target.entities) {
      const pos = interpolateEntity(prev.entities, entity, tLerp);
      camera.toScreen(pos.x, pos.y, tmp);
      if (entity.kind === "ZOMBIE") {
        renderer.drawSprite(frameSpriteId("ZOMBIE", manifest.sprites, timeMs), tmp.x, tmp.y);
      } else {
        renderer.drawSprite("HERO", tmp.x, tmp.y);
        ctx2d.fillStyle = entity.id === rc.localPlayerId ? "#33FF33" : "#C0FFC0";
        ctx2d.font = '10px "JetBrains Mono"';
        ctx2d.fillText(`HP: ${entity.hp}`, tmp.x, tmp.y - 10);
      }
    }
  },

  mapPointer(): ZombieClientInput | null {
    return null; // movement is keyboard-only until combat lands (ROADMAP 2b)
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
