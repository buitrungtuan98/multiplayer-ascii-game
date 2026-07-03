import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import { FixedPoint, Vector2 } from "@ascii-game/core-math";
import {
  Camera, interpolateEntity,
  type ClientGameModule, type RenderContext,
} from "@ascii-game/game-client-sdk";
import type { ScClientInput, ScStateV2 } from "@ascii-game/shared-types/games/starcraft-1";
import { manifest } from "./manifest";

const tmp = new Vector2();

export const scClient: ClientGameModule<ScStateV2, ScClientInput> = {
  manifest,

  createCamera(): Camera {
    // The legacy join page's hardcoded camX=400/camY=100 iso offset.
    return new Camera("ISO", 400, 100);
  },

  setupBackground(renderer: AsciiRenderer, camera: Camera): void {
    renderer.clearBackground();
    const bgCtx = renderer.getBackgroundContext();
    bgCtx.fillStyle = "#010108"; // darker space backdrop than the default clear
    bgCtx.fillRect(0, 0, 800, 600);
    for (let x = 0; x < 20; x++) {
      for (let y = 0; y < 20; y++) {
        camera.toScreen(FixedPoint.fromFloat(x), FixedPoint.fromFloat(y), tmp);
        renderer.drawSpriteToBackground("ISO_SPACE", tmp.x, tmp.y);
      }
    }
  },

  renderFrame(rc: RenderContext<ScStateV2>): void {
    const { renderer, ctx2d, prev, target, tLerp, camera } = rc;

    // Flyers (MUTALISK) draw last; ground entities layer by y — legacy basic layering.
    const sortedEntities = [...target.entities].sort((a, b) => {
      if (a.kind === "MUTALISK" && b.kind !== "MUTALISK") return 1;
      if (b.kind === "MUTALISK" && a.kind !== "MUTALISK") return -1;
      return a.y - b.y;
    });

    for (const entity of sortedEntities) {
      const pos = interpolateEntity(prev.entities, entity, tLerp);
      camera.toScreen(pos.x, pos.y, tmp);

      // Drop shadow for flyers, then raise the sprite by the z-axis offset.
      if (entity.kind === "MUTALISK") {
        ctx2d.fillStyle = "rgba(0, 0, 0, 0.5)";
        ctx2d.beginPath();
        ctx2d.ellipse(tmp.x + 20, tmp.y + 40, 15, 5, 0, 0, Math.PI * 2);
        ctx2d.fill();
        tmp.y -= 30;
      }

      renderer.drawSprite(entity.kind, tmp.x, tmp.y);
      if (rc.selection.id === entity.id) {
        ctx2d.strokeStyle = "#FFFFFF";
        ctx2d.strokeRect(tmp.x, tmp.y, 40, 40);
      }
      ctx2d.fillStyle = entity.ownerId === rc.localPlayerId ? "#33FF33" : "#FF3333";
      ctx2d.font = '10px "JetBrains Mono"';
      const kindVi: Record<string, string> = { BASE: "CĂN CỨ", MARINE: "LÍNH", MUTALISK: "MUTALISK" };
      ctx2d.fillText(`[${kindVi[entity.kind] ?? entity.kind}]`, tmp.x, tmp.y - 10);
    }
  },

  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<ScStateV2>): ScClientInput | null {
    const { camera, target, selection, localPlayerId } = rc;

    // With a selection, any click is a move order to the clicked grid cell.
    if (selection.id) {
      camera.toGrid(ev.x, ev.y, tmp);
      const input: ScClientInput = {
        type: "MOVE_ENTITY",
        playerId: localPlayerId,
        entityId: selection.id,
        targetX: tmp.x,
        targetY: tmp.y,
      };
      selection.id = null;
      return input;
    }

    // Otherwise hit-test entities (40×40 box; flyer hit-box raised by the z-offset).
    for (const ent of target.entities) {
      camera.toScreen(ent.x, ent.y, tmp);
      const zOffset = ent.kind === "MUTALISK" ? 30 : 0;
      const entScreenX = tmp.x;
      const entScreenY = tmp.y - zOffset;
      if (ev.x >= entScreenX && ev.x <= entScreenX + 40 && ev.y >= entScreenY && ev.y <= entScreenY + 40) {
        if (ent.ownerId === localPlayerId) {
          selection.id = ent.id;
          return null;
        }
      }
    }
    selection.id = null;
    return null;
  },

  mapKey(): ScClientInput | null {
    return null; // mouse-only prototype, same as legacy
  },
};
