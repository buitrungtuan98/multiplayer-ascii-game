# @ascii-game/ascii-renderer

**Purpose** — Canvas 2D rendering engine for ASCII sprites, used by the browser clients to draw game scenes without creating DOM nodes. Pre-renders text sprites to offscreen canvases (sprite caching) and composites them onto a foreground layer over a cached background layer. Pure TypeScript, no React; requires a browser environment (Canvas API).

**Status** — Implemented. The client now calls `clearForeground()` (F-02 fixed), the duplicate `ScSpriteCache` export is removed (F-10), and `ScSpriteCache` was rewritten as an instance class over the shared `AsciiSpriteCache` — it previously used a private static canvas map the renderer never read, crashing StarCraft sessions ([F-29](../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints**
- `AsciiSpriteCache` — `preRender(id, text, color, font?)`, `getSprite(id)`; caches text rendered to `HTMLCanvasElement`s.
- `AsciiRenderer` — constructed from an `HTMLCanvasElement`; methods: `clearForeground()`, `clearBackground()`, `getBackgroundContext()`, `getBackgroundDirty()` / `setBackgroundDirty(dirty)`, `drawSprite(spriteId, x, y)`, `drawSpriteToBackground(spriteId, x, y)`, `getCache()`. There is **no `clear()` method** (F-02).
- Per-game sprite caches: `UnoSpriteCache`, `ZombieSpriteCache`, `AoeSpriteCache`, `ScSpriteCache` (from the `uno/`, `zombie/`, `aoe/`, `sc/` subfolders).

**Usage**

```ts
import { AsciiRenderer } from '@ascii-game/ascii-renderer';

const renderer = new AsciiRenderer(canvasElement);
renderer.getCache().preRender('hero', '[@_@]', '#33FF33');
renderer.clearForeground();          // redraws cached background; NOT renderer.clear()
renderer.drawSprite('hero', 32, 48);
```

**Scripts**
- `lint` — run ESLint over `src/`.
- `build` — compile with `tsc`.

**Links** — [root README](../../README.md) · [ARCHITECTURE.md §8 Rendering](../../ARCHITECTURE.md) · findings [F-02, F-10](../../docs/ARCHITECTURE_REVIEW.md) · consumer: `apps/web-portal`.
