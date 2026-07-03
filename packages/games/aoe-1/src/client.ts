import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { FixedPoint, Vector2 } from "@ascii-game/core-math";
import {
  Camera, interpolateEntity,
  type ClientGameModule, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type { AoeClientInput, AoeStateV2 } from "@ascii-game/shared-types/games/aoe-1";
import { manifest } from "./manifest";

const tmp = new Vector2();

export const aoeClient: ClientGameModule<AoeStateV2, AoeClientInput> = {
  manifest,

  createCamera(): Camera {
    // The legacy join page's hardcoded camX=400 / camY=100 become the ISO offsets.
    return new Camera("ISO", 400, 100);
  },

  setupBackground(renderer: AsciiRenderer, camera: Camera): void {
    renderer.clearBackground();
    const bgCtx = renderer.getBackgroundContext();
    bgCtx.fillStyle = "#050505";
    bgCtx.fillRect(0, 0, 800, 600);
    // 20×20 isometric grass grid, as the legacy background pass painted it.
    for (let x = 0; x < 20; x++) {
      for (let y = 0; y < 20; y++) {
        camera.toScreen(FixedPoint.fromFloat(x), FixedPoint.fromFloat(y), tmp);
        renderer.drawSpriteToBackground("ISO_GRASS", tmp.x, tmp.y);
      }
    }
  },

  renderFrame(rc: RenderContext<AoeStateV2>): void {
    const { renderer, ctx2d, prev, target, tLerp, camera } = rc;
    for (const entity of target.entities) {
      const pos = interpolateEntity(prev.entities, entity, tLerp);
      camera.toScreen(pos.x, pos.y, tmp);
      renderer.drawSprite(entity.kind, tmp.x, tmp.y);

      if (rc.selection.id === entity.id) {
        ctx2d.strokeStyle = "#FFFFFF";
        ctx2d.strokeRect(tmp.x, tmp.y, 40, 40);
      }

      if (entity.ownerId === rc.localPlayerId) {
        ctx2d.fillStyle = "#33FF33";       // own units
      } else if (entity.ownerId === null) {
        ctx2d.fillStyle = "#00AA00";       // neutral (trees)
      } else {
        ctx2d.fillStyle = "#FF3333";       // enemy
      }
      ctx2d.font = '10px "JetBrains Mono"';
      ctx2d.fillText(`[${entity.kind}]`, tmp.x, tmp.y - 10);
    }
  },

  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<AoeStateV2>): AoeClientInput | null {
    const { camera } = rc;

    // A unit is selected: this click is a move order onto the ground.
    if (rc.selection.id) {
      camera.toGrid(ev.x, ev.y, tmp);
      const input: AoeClientInput = {
        type: "MOVE_ENTITY",
        playerId: rc.localPlayerId,
        entityId: rc.selection.id,
        targetX: tmp.x,
        targetY: tmp.y,
      };
      rc.selection.id = null;
      return input;
    }

    // No selection: hit-test entities (40×40 screen box), own units only —
    // exactly the legacy click loop (a hit on a foreign unit keeps scanning).
    for (const entity of rc.target.entities) {
      camera.toScreen(entity.x, entity.y, tmp);
      if (ev.x >= tmp.x && ev.x <= tmp.x + 40 && ev.y >= tmp.y && ev.y <= tmp.y + 40) {
        if (entity.ownerId === rc.localPlayerId) {
          rc.selection.id = entity.id;
          return null;
        }
      }
    }
    rc.selection.id = null;
    return null;
  },

  mapKey(): AoeClientInput | null {
    return null; // mouse-only controls
  },
};
