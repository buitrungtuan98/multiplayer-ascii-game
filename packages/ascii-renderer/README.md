# @ascii-game/ascii-renderer

**Purpose** — Canvas 2D rendering engine for ASCII sprites, used by the browser clients to draw game scenes without creating DOM nodes. Pre-renders text sprites to offscreen canvases (sprite caching) and composites them onto a foreground layer over a cached background layer. Pure TypeScript, no React; requires a browser environment (Canvas API).

**Status** — Implemented. The renderer itself works, but note two open findings: the web-portal client calls a `clear()` method that **does not exist** on `AsciiRenderer` (only `clearForeground()` / `clearBackground()` do), crashing the Uno and Zombie render loops — see [F-02](../../docs/ARCHITECTURE_REVIEW.md); and `src/index.ts` contains a duplicate `export * from "./sc/ScSpriteCache"` line — see [F-10](../../docs/ARCHITECTURE_REVIEW.md).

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
