import type { AsciiRenderer, AsciiSpriteCache } from "@ascii-game/ascii-renderer";
import { Camera, type ClientGameModule, type RenderContext } from "@ascii-game/game-client-sdk";
import type { UnoCardV2, UnoClientInput, UnoColor, UnoStateV2 } from "@ascii-game/shared-types/games/uno";
import { manifest } from "./manifest";
import { isLegalPlay } from "./rules";

// Screen-space layout constants — shared by renderFrame and mapPointer so the
// click hit-boxes always match what is drawn (ported from the legacy join page).
const CARD_W = 70;
const CARD_H = 90;
const HAND_X = 20;
const HAND_STEP = 45;
const HAND_BOTTOM_OFFSET = 100;
const CARD_FONT = '14px "JetBrains Mono", monospace';

// Wild color-picker swatches (centered under the discard pile).
const SWATCH_SIZE = 44;
const SWATCH_GAP = 12;
const SWATCH_COLORS: Exclude<UnoColor, 'WILD'>[] = ['RED', 'BLUE', 'GREEN', 'YELLOW'];

/** Legacy UnoSpriteCache colors, verbatim. */
function cardColor(colorStr: string): string {
  switch (colorStr) {
    case 'RED': return '#FF3333';
    case 'BLUE': return '#3333FF';
    case 'GREEN': return '#33FF33';
    case 'YELLOW': return '#FFFF33';
    case 'WILD': return '#FFFFFF';
    default: return '#CCCCCC';
  }
}

/**
 * Face cards are generated dynamically (108 combinations — not manifest data):
 * ┌───────┐
 * │ R     │
 * │   5   │
 * │     R │
 * └───────┘
 * Cached by card.id; AsciiSpriteCache.preRender is a no-op when already cached.
 */
export function preRenderCard(cache: AsciiSpriteCache, card: UnoCardV2): void {
  const color = cardColor(card.color);

  // Abbreviate labels (RED -> R, REVERSE -> REV, ...) exactly like the legacy cache.
  const cLabel = card.color === 'WILD' ? 'W' : card.color.charAt(0);
  let vLabel: string = card.value;
  if (card.value === 'SKIP') vLabel = 'SKP';
  if (card.value === 'REVERSE') vLabel = 'REV';
  if (card.value === 'DRAW_2') vLabel = '+2 ';
  if (card.value === 'WILD_DRAW_4') vLabel = '+4 ';
  if (card.value === 'WILD') vLabel = 'WLD';
  vLabel = vLabel.padEnd(3, ' ').substring(0, 3);

  const asciiArt =
`┌───────┐
│ ${cLabel}     │
│  ${vLabel}  │
│     ${cLabel} │
└───────┘`;

  cache.preRender(card.id, asciiArt, color, CARD_FONT);
}

function isMyTurn(state: UnoStateV2, playerId: string): boolean {
  return state.turnOrder[state.currentTurnIndex] === playerId;
}

function topOf(state: UnoStateV2): UnoCardV2 | undefined {
  return state.discardPile[state.discardPile.length - 1];
}

// Client-only UI state: the wild card awaiting a color declaration. Module-level is
// fine — one game shell per page. Cleared whenever it no longer matches the hand.
let pendingWildCardId: string | null = null;

function swatchRects(width: number, height: number): { color: Exclude<UnoColor, 'WILD'>; x: number; y: number }[] {
  const totalW = SWATCH_COLORS.length * SWATCH_SIZE + (SWATCH_COLORS.length - 1) * SWATCH_GAP;
  const x0 = width / 2 - totalW / 2;
  const y = height / 2 + 70;
  return SWATCH_COLORS.map((color, i) => ({ color, x: x0 + i * (SWATCH_SIZE + SWATCH_GAP), y }));
}

export const unoClient: ClientGameModule<UnoStateV2, UnoClientInput> = {
  manifest,

  // Uno is pure screen-space UI — the camera is unused (identity mapping).
  createCamera(_canvasWidth: number, _canvasHeight: number): Camera {
    return new Camera("TOPDOWN", 0, 0, 1);
  },

  setupBackground(renderer: AsciiRenderer, _camera: Camera): void {
    renderer.clearBackground(); // plain black felt
  },

  // Turn-based: render rc.target directly, no interpolation.
  renderFrame(rc: RenderContext<UnoStateV2>): void {
    const { renderer, ctx2d, target, localPlayerId } = rc;
    const cache = renderer.getCache();
    const width = ctx2d.canvas.width;
    const height = ctx2d.canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;

    const currentPlayerId = target.turnOrder[target.currentTurnIndex];
    const nameOf = (playerId: string): string =>
      target.seats.find(s => s.playerId === playerId)?.username ?? playerId;

    // Status line: turn, direction, effective color.
    ctx2d.fillStyle = '#00AA00';
    ctx2d.font = '12px "JetBrains Mono"';
    ctx2d.fillText(
      `UNO | LƯỢT: ${currentPlayerId ? nameOf(currentPlayerId) : '-'}`
      + ` | CHIỀU: ${target.direction === 1 ? '>>' : '<<'}`,
      20, 20,
    );
    ctx2d.fillStyle = cardColor(target.currentColor);
    ctx2d.fillText(`MÀU: ${target.currentColor}`, 20, 36);

    // Center: draw pile (back) + top discard (face)
    renderer.drawSprite('CARD_BACK', centerX - 80, centerY - 40);
    const topCard = topOf(target);
    if (topCard) {
      preRenderCard(cache, topCard);
      renderer.drawSprite(topCard.id, centerX + 10, centerY - 40);
    }

    // My hand across the bottom; illegal cards render dimmed on my turn.
    const myHand = target.hands[localPlayerId];
    if (pendingWildCardId && !myHand?.find(c => c.id === pendingWildCardId)) {
      pendingWildCardId = null; // stale (card played/game moved on)
    }
    if (myHand) {
      const mine = isMyTurn(target, localPlayerId);
      ctx2d.fillStyle = mine ? '#33FF33' : '#00AA00';
      ctx2d.fillText(`BÀI CỦA BẠN ${mine ? '— TỚI LƯỢT BẠN!' : '(chưa tới lượt)'}`, 20, height - 120);
      myHand.forEach((card, idx) => {
        preRenderCard(cache, card);
        const x = HAND_X + idx * HAND_STEP;
        const y = height - HAND_BOTTOM_OFFSET;
        const legal = !mine || isLegalPlay(card, topCard, target.currentColor);
        ctx2d.save();
        ctx2d.globalAlpha = legal ? 1 : 0.35;
        renderer.drawSprite(card.id, x, y);
        ctx2d.restore();
        if (pendingWildCardId === card.id) {
          ctx2d.strokeStyle = '#FFFFFF';
          ctx2d.strokeRect(x - 2, y - 2, CARD_W + 4, CARD_H + 4);
        }
      });
    }

    // Wild color picker overlay.
    if (pendingWildCardId) {
      ctx2d.fillStyle = '#FFFFFF';
      ctx2d.fillText('CHỌN MÀU:', centerX - 40, centerY + 60);
      for (const s of swatchRects(width, height)) {
        ctx2d.fillStyle = cardColor(s.color);
        ctx2d.fillRect(s.x, s.y, SWATCH_SIZE, SWATCH_SIZE);
        ctx2d.strokeStyle = '#FFFFFF';
        ctx2d.strokeRect(s.x, s.y, SWATCH_SIZE, SWATCH_SIZE);
      }
    }

    // Opponents: name + count and a row of card backs, top-left. "UNO!" at 1 card.
    const opponents = target.turnOrder.filter(p => p !== localPlayerId);
    opponents.forEach((opp, oIdx) => {
      const count = target.hands[opp]?.length ?? 0;
      ctx2d.fillStyle = opp === currentPlayerId ? '#FF3333' : '#AA0000';
      ctx2d.fillText(
        `${nameOf(opp)} (${count} lá)${count === 1 ? '  UNO!' : ''}`,
        20, 50 + oIdx * 90,
      );
      for (let i = 0; i < count; i++) {
        renderer.drawSprite('CARD_BACK', 20 + i * 20, 70 + oIdx * 90);
      }
    });

    // Game over: winner + score table (engine tallies once on win).
    if (target.winnerId) {
      ctx2d.fillStyle = '#FFFF33';
      ctx2d.font = '20px "JetBrains Mono"';
      ctx2d.fillText(`NGƯỜI THẮNG: ${nameOf(target.winnerId)}`, centerX - 120, centerY - 80);
      ctx2d.font = '12px "JetBrains Mono"';
      if (target.scores) {
        const ranked = Object.entries(target.scores)
          .sort((a, b) => (a[0] === target.winnerId ? -1 : b[0] === target.winnerId ? 1 : a[1] - b[1]));
        ranked.forEach(([playerId, pts], i) => {
          ctx2d.fillStyle = playerId === target.winnerId ? '#FFFF33' : '#00AA00';
          ctx2d.fillText(
            `${playerId === target.winnerId ? '+' : '-'}${pts}  ${nameOf(playerId)}`,
            centerX - 100, centerY - 56 + i * 16,
          );
        });
      }
    }
  },

  // Click mapping: swatches (while declaring) ⇒ finish the wild play; deck rect ⇒
  // draw; hand row (rightmost card wins the overlap) ⇒ discard, wilds opening the
  // color picker instead of sending immediately.
  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<UnoStateV2>): UnoClientInput | null {
    const { target, localPlayerId, ctx2d } = rc;
    const myHand = target.hands[localPlayerId];
    if (!myHand || !isMyTurn(target, localPlayerId)) {
      pendingWildCardId = null;
      return null;
    }

    const width = ctx2d.canvas.width;
    const height = ctx2d.canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;

    if (pendingWildCardId) {
      const cardId = pendingWildCardId;
      for (const s of swatchRects(width, height)) {
        if (ev.x >= s.x && ev.x <= s.x + SWATCH_SIZE && ev.y >= s.y && ev.y <= s.y + SWATCH_SIZE) {
          pendingWildCardId = null;
          return { type: 'ACT_DISCARD', playerId: localPlayerId, cardId, declaredColor: s.color };
        }
      }
      pendingWildCardId = null; // any other click cancels the declaration
      return null;
    }

    // Draw pile hit-box (where renderFrame puts CARD_BACK)
    if (ev.x >= centerX - 80 && ev.x <= centerX - 80 + CARD_W
      && ev.y >= centerY - 40 && ev.y <= centerY - 40 + CARD_H) {
      return { type: 'ACT_DRAW', playerId: localPlayerId };
    }

    // Hand row: cards overlap (45 px step, 70 px art) — test rightmost-first so
    // the visually-topmost card wins, exactly like the legacy page.
    const handY = height - HAND_BOTTOM_OFFSET;
    if (ev.y >= handY && ev.y <= handY + CARD_H) {
      for (let i = myHand.length - 1; i >= 0; i--) {
        const cardX = HAND_X + i * HAND_STEP;
        if (ev.x >= cardX && ev.x <= cardX + CARD_W) {
          const card = myHand[i];
          if (!isLegalPlay(card, topOf(target), target.currentColor)) return null;
          if (card.color === 'WILD') {
            pendingWildCardId = card.id;
            return null;
          }
          return { type: 'ACT_DISCARD', playerId: localPlayerId, cardId: card.id };
        }
      }
    }
    return null;
  },

  mapKey(): UnoClientInput | null {
    return null; // mouse-only game
  },
};
