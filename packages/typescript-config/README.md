# @ascii-game/typescript-config

**Purpose** — The workspace's shared TypeScript compiler configuration. Every package's `tsconfig.json` extends `base.json`, which is what [ENGINEERING_STANDARDS.md §2](../../docs/ENGINEERING_STANDARDS.md) mandates (`strict: true` everywhere, no new JavaScript files).

**Status** — Implemented. Extended by all `packages/*` tsconfigs.

**Public API / Endpoints**
- `base.json` (package `main`) — compiler options:
  - `target: "es2022"`, `module: "esnext"`, `moduleResolution: "bundler"`
  - `strict: true`, `forceConsistentCasingInFileNames: true`
  - `esModuleInterop: true`, `isolatedModules: true`, `skipLibCheck: true`

**Usage**

```jsonc
// tsconfig.json in a workspace package
{
  "extends": "@ascii-game/typescript-config/base.json",
  "compilerOptions": { "outDir": "dist" },
  "include": ["src"]
}
```

**Scripts** — none (config-only package).

**Links** — [root README](../../README.md) · [ENGINEERING_STANDARDS.md §2](../../docs/ENGINEERING_STANDARDS.md) · related: [@ascii-game/eslint-config](../eslint-config/README.md).
