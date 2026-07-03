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
  // Select/move/gather/attack are all taps; only training needs buttons.
  touchControls: { buttons: [{ label: 'DÂN [V]', key: 'v' }, { label: 'LÍNH [C]', key: 'c' }] },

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
    const { renderer, ctx2d, prev, target, tLerp, camera, localPlayerId } = rc;
    const width = ctx2d.canvas.width;

    for (const entity of target.entities) {
      const pos = interpolateEntity(prev.entities, entity, tLerp);
      camera.toScreen(pos.x, pos.y, tmp);
      renderer.drawSprite(entity.kind, tmp.x, tmp.y);

      if (rc.selection.id === entity.id) {
        ctx2d.strokeStyle = "#FFFFFF";
        ctx2d.strokeRect(tmp.x, tmp.y, 40, 40);
      }

      if (entity.ownerId === localPlayerId) {
        ctx2d.fillStyle = "#33FF33";       // own units
      } else if (entity.ownerId === null) {
        ctx2d.fillStyle = "#00AA00";       // neutral (trees: label = wood left)
      } else {
        ctx2d.fillStyle = "#FF3333";       // enemy
      }
      ctx2d.font = '10px "JetBrains Mono"';
      const kindVi: Record<string, string> = {
        TREE: "CÂY", VILLAGER: "DÂN", CLUBMAN: "LÍNH", TOWN_CENTER: "NHÀ CHÍNH",
      };
      const label = entity.kind === "TREE"
        ? `[GỖ ${entity.hp}]`
        : `[${kindVi[entity.kind] ?? entity.kind} ${entity.hp}]`;
      ctx2d.fillText(label, tmp.x, tmp.y - 10);
    }

    // HUD: stockpile + production.
    const stock = target.resources[localPlayerId];
    const job = target.production[localPlayerId];
    ctx2d.fillStyle = "#33FF33";
    ctx2d.font = '13px "JetBrains Mono"';
    if (stock) {
      const unitVi = job?.unit === "VILLAGER" ? "DÂN" : "LÍNH";
      const training = job
        ? `  ĐANG TẠO ${unitVi} (${Math.max(0, Math.ceil((job.readyAtTick - target.tick) / manifest.config.tickRateHz))}s)`
        : "  [V] tạo dân · [C] tạo lính";
      ctx2d.fillText(`GỖ ${stock.wood}  LƯƠNG ${stock.food}${training}`, 20, 22);
    }

    // Banners.
    const nameOf = (playerId: string): string =>
      target.seats.find(s => s.playerId === playerId)?.username ?? playerId;
    if (target.winnerId) {
      ctx2d.fillStyle = "#FFFF33";
      ctx2d.font = '22px "JetBrains Mono"';
      ctx2d.fillText(`CHIẾN THẮNG: ${nameOf(target.winnerId)}`, width / 2 - 140, 60);
    } else if (target.eliminated.includes(localPlayerId)) {
      ctx2d.fillStyle = "#FF3333";
      ctx2d.font = '16px "JetBrains Mono"';
      ctx2d.fillText("MẤT NHÀ CHÍNH — ĐANG XEM TRẬN", width / 2 - 150, 60);
    }
  },

  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<AoeStateV2>): AoeClientInput | null {
    const { camera, target, localPlayerId } = rc;

    // Hit-test entities first (40×40 screen box) — the click may be an order target.
    let clicked: AoeStateV2["entities"][number] | null = null;
    for (const entity of target.entities) {
      camera.toScreen(entity.x, entity.y, tmp);
      if (ev.x >= tmp.x && ev.x <= tmp.x + 40 && ev.y >= tmp.y && ev.y <= tmp.y + 40) {
        clicked = entity;
        break;
      }
    }

    if (rc.selection.id) {
      const selectedId = rc.selection.id;
      const selected = target.entities.find(e => e.id === selectedId);
      if (!selected || selected.ownerId !== localPlayerId) {
        rc.selection.id = null;
        return null;
      }
      if (clicked && clicked.kind === "TREE" && selected.kind === "VILLAGER") {
        rc.selection.id = null;
        return { type: "GATHER", playerId: localPlayerId, entityId: selectedId, resourceId: clicked.id };
      }
      if (clicked && clicked.ownerId && clicked.ownerId !== localPlayerId) {
        rc.selection.id = null;
        return { type: "ATTACK_ENTITY", playerId: localPlayerId, entityId: selectedId, targetId: clicked.id };
      }
      if (clicked && clicked.ownerId === localPlayerId) {
        rc.selection.id = clicked.id; // switch selection
        return null;
      }
      // Ground: move order.
      camera.toGrid(ev.x, ev.y, tmp);
      rc.selection.id = null;
      return {
        type: "MOVE_ENTITY", playerId: localPlayerId, entityId: selectedId,
        targetX: tmp.x, targetY: tmp.y,
      };
    }

    // No selection yet: select an own unit.
    if (clicked && clicked.ownerId === localPlayerId) {
      rc.selection.id = clicked.id;
    } else {
      rc.selection.id = null;
    }
    return null;
  },

  mapKey(ev: { key: string; repeat: boolean }, rc: RenderContext<AoeStateV2>): AoeClientInput | null {
    if (ev.repeat) return null;
    if (ev.key === "v") return { type: "TRAIN", playerId: rc.localPlayerId, unit: "VILLAGER" };
    if (ev.key === "c") return { type: "TRAIN", playerId: rc.localPlayerId, unit: "CLUBMAN" };
    return null;
  },
};
