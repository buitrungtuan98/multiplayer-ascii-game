import type { AsciiSpriteCache } from "@ascii-game/ascii-renderer";
import type { SpriteManifest } from "@ascii-game/shared-types";

/**
 * Data-driven sprite loading from the game manifest (docs/FOUNDATION.md §5.2) —
 * replaces the four hand-written per-game cache classes (and the F-29 crash class).
 * Animated sprites register one entry per frame as `<id>#f<n>`.
 */
export function loadSprites(cache: AsciiSpriteCache, manifest: SpriteManifest): void {
  for (const [id, def] of Object.entries(manifest)) {
    if (def.frames && def.frames.length > 0) {
      def.frames.forEach((text, i) => cache.preRender(`${id}#f${i}`, text, def.color, def.font));
    }
    cache.preRender(id, def.text, def.color, def.font);
  }
}

/** Sprite id for the current animation frame (200 ms per frame by default). */
export function frameSpriteId(id: string, manifest: SpriteManifest, timeMs: number, frameMs = 200): string {
  const def = manifest[id];
  if (!def?.frames || def.frames.length === 0) return id;
  return `${id}#f${Math.floor(timeMs / frameMs) % def.frames.length}`;
}
