# @ascii-game/ui-ascii

**Purpose** — Shared React component library for the retro CRT/terminal look used across the web apps: bordered panels, phosphor-green buttons, and a CRT scanline/noise overlay with its accompanying global stylesheet. Consumed by `apps/web-portal` and `apps/home-page`.

**Status** — Implemented. Three components plus one CSS file; styling relies on Tailwind utility classes in the consuming app plus the `crt-*` classes from `global-crt.css`.

**Public API / Endpoints**
- `AsciiBox` — bordered content panel; props: `title`, `width`, `className`, `style`, `onClick`, `children`.
- `AsciiButton` — styled button; props include `variant: 'primary' | 'secondary' | 'alert' | 'ghost'`, `disabled`, `onClick`.
- `CrtOverlay` — full-screen scanline + static-noise overlay (imports `global-crt.css`).
- `src/global-crt.css` — global CRT styles; copied into `dist/` by the build.

**Usage**

```tsx
import { AsciiBox, AsciiButton, CrtOverlay } from '@ascii-game/ui-ascii';

<AsciiBox title="LOBBY"><AsciiButton variant="primary">JOIN</AsciiButton></AsciiBox>
```

**Scripts**
- `lint` — run ESLint over `src/**/*.tsx` and `src/**/*.ts`.
- `build` — compile with `tsc`, then copy `src/global-crt.css` to `dist/`.

**Links** — [root README](../../README.md) · [ARCHITECTURE.md §3 Monorepo layout](../../ARCHITECTURE.md) · related: [@ascii-game/ascii-renderer](../ascii-renderer/README.md) (Canvas rendering, no React).
