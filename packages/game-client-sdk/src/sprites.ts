import type { AsciiSpriteCache } from "@ascii-game/ascii-renderer";
import type { SpriteManifest } from "@ascii-game/shared-types";

/**
 * Data-driven sprite loading from the game manifest (docs/FOUNDATION.md §5.2) —
 * replaces the four hand-written per-game cache classes (and the F-29 crash class).
 * Animated sprites register one entry per frame as `<id>#f<n>`.
 */
export function loadSprites(cache: AsciiSpriteCache, manifest: SpriteManifest, fontScale = 1): void {
  for (const [id, def] of Object.entries(manifest)) {
    const font = scaleFontPx(def.font, fontScale);
    if (def.frames && def.frames.length > 0) {
      def.frames.forEach((text, i) => cache.preRender(`${id}#f${i}`, text, def.color, font));
    }
    cache.preRender(id, def.text, def.color, font);
  }
}

/** Scale the leading "<n>px" of a CSS font string by k (responsive canvas). Uses
 *  the renderer's default font when the sprite doesn't declare one. */
function scaleFontPx(font: string | undefined, k: number): string {
  const base = font ?? '16px "JetBrains Mono", monospace';
  if (k === 1) return base;
  return base.replace(/^(\s*)(\d+(?:\.\d+)?)px/, (_m, ws, n) => `${ws}${Math.max(1, Math.round(parseFloat(n) * k))}px`);
}

/** Sprite id for the current animation frame (200 ms per frame by default). */
export function frameSpriteId(id: string, manifest: SpriteManifest, timeMs: number, frameMs = 200): string {
  const def = manifest[id];
  if (!def?.frames || def.frames.length === 0) return id;
  return `${id}#f${Math.floor(timeMs / frameMs) % def.frames.length}`;
}
