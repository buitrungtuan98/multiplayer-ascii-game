import type { AsciiRenderer, AsciiSpriteCache } from "@ascii-game/ascii-renderer";
import { Camera, type ClientGameModule, type RenderContext } from "@ascii-game/game-client-sdk";
import type { UnoCardV2, UnoClientInput, UnoStateV2 } from "@ascii-game/shared-types/games/uno";
import { manifest } from "./manifest";

// Screen-space layout constants — shared by renderFrame and mapPointer so the
// click hit-boxes always match what is drawn (ported from the legacy join page).
const CARD_W = 70;
const CARD_H = 90;
const HAND_X = 20;
const HAND_STEP = 45;
const HAND_BOTTOM_OFFSET = 100;
const CARD_FONT = '14px "JetBrains Mono", monospace';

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

    // Status line
    ctx2d.fillStyle = '#00AA00';
    ctx2d.font = '12px "JetBrains Mono"';
    ctx2d.fillText(
      `UNO | PHASE: ${target.phase} | TURN: ${currentPlayerId ? nameOf(currentPlayerId) : '-'}`
      + (target.winnerId ? ` | WINNER: ${nameOf(target.winnerId)}` : ''),
      20, 20,
    );

    // Center: draw pile (back) + top discard (face)
    renderer.drawSprite('CARD_BACK', centerX - 80, centerY - 40);
    if (target.discardPile.length > 0) {
      const topCard = target.discardPile[target.discardPile.length - 1];
      preRenderCard(cache, topCard);
      renderer.drawSprite(topCard.id, centerX + 10, centerY - 40);
    }

    // My hand across the bottom
    const myHand = target.hands[localPlayerId];
    if (myHand) {
      const mine = isMyTurn(target, localPlayerId);
      ctx2d.fillStyle = mine ? '#33FF33' : '#00AA00';
      ctx2d.fillText(`YOUR HAND (YOUR TURN: ${mine ? 'YES' : 'NO'})`, 20, height - 120);
      myHand.forEach((card, idx) => {
        preRenderCard(cache, card);
        renderer.drawSprite(card.id, HAND_X + idx * HAND_STEP, height - HAND_BOTTOM_OFFSET);
      });
    }

    // Opponents: name + count and a row of card backs, top-left
    const opponents = target.turnOrder.filter(p => p !== localPlayerId);
    opponents.forEach((opp, oIdx) => {
      const oppHand = target.hands[opp] ?? [];
      ctx2d.fillStyle = opp === currentPlayerId ? '#FF3333' : '#AA0000';
      ctx2d.fillText(`PLAYER: ${nameOf(opp)} (${oppHand.length} cards)`, 20, 50 + oIdx * 90);
      for (let i = 0; i < oppHand.length; i++) {
        renderer.drawSprite('CARD_BACK', 20 + i * 20, 70 + oIdx * 90);
      }
    });
  },

  // Legacy click mapping: deck rect ⇒ draw; hand row (rightmost card wins the
  // overlap) ⇒ discard, declaring RED for wilds (color picker is ROADMAP 2a).
  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<UnoStateV2>): UnoClientInput | null {
    const { target, localPlayerId, ctx2d } = rc;
    const myHand = target.hands[localPlayerId];
    if (!myHand || !isMyTurn(target, localPlayerId)) return null;

    const width = ctx2d.canvas.width;
    const height = ctx2d.canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;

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
          return {
            type: 'ACT_DISCARD',
            playerId: localPlayerId,
            cardId: card.id,
            declaredColor: card.color === 'WILD' ? 'RED' : undefined,
          };
        }
      }
    }
    return null;
  },

  mapKey(): UnoClientInput | null {
    return null; // mouse-only game
  },
};
