# @ascii-game/eslint-config

**Purpose** — The workspace's shared ESLint configuration and the enforcement point for the determinism policy ([ENGINEERING_STANDARDS.md §3](../../docs/ENGINEERING_STANDARDS.md)): non-deterministic `Math` calls are banned so game logic stays reproducible across clients and server. Every package's `.eslintrc.js` extends this config.

**Status** — Partial. Wired into all `packages/*` via `.eslintrc.js`, but the two Next.js apps (`apps/web-portal`, `apps/home-page`) currently stub their `lint` script with an `echo`, so this config is not actually applied there — see [F-22](../../docs/ARCHITECTURE_REVIEW.md).

**Public API / Endpoints**
- `index.js` (package `main`) — an ESLint config that:
  - uses `@typescript-eslint/parser` and extends `eslint:recommended` + `plugin:@typescript-eslint/recommended`;
  - bans `Math.random()`, `Math.sin()`, `Math.cos()`, `Math.tan()`, `Math.atan2()` via `no-restricted-syntax` (error), pointing users to the deterministic PRNG / fixed-point math in `@ascii-game/core-math`;
  - sets `@typescript-eslint/no-explicit-any` to `warn` and disables `@typescript-eslint/explicit-function-return-type`.

**Usage**

```js
// .eslintrc.js in a workspace package
module.exports = { extends: ['@ascii-game/eslint-config'] };
```

**Scripts** — none (config-only package).

**Links** — [root README](../../README.md) · [ENGINEERING_STANDARDS.md §3, §5](../../docs/ENGINEERING_STANDARDS.md) · finding [F-22](../../docs/ARCHITECTURE_REVIEW.md) · related: [@ascii-game/core-math](../core-math/README.md).
