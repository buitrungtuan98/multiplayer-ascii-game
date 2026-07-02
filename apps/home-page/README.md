# home-page

**Purpose** — Next.js (App Router) landing site for the ASCII Game Universe: a terminal-styled game catalog that links each game card to the web-portal lobby, plus an about page. No game logic lives here.

**Status** — **Implemented.** Routes render and navigate. Note the per-game CCU ("NODES") counters on the landing page are hardcoded decorative values, not live data ([review F-26](../../docs/ARCHITECTURE_REVIEW.md)). The `lint` script is an echo stub ([F-22](../../docs/ARCHITECTURE_REVIEW.md)).

**Public API / Endpoints**

- `/` — game catalog landing page.
- `/about` — about page.

Serves on port from `PORT` env / Next defaults; see the [service table](../../README.md#services-and-ports).

**Usage**

```sh
pnpm dev   # from apps/home-page
```

**Scripts**

- `dev` — `next dev`
- `build` — `next build`
- `start` — `next start`
- `lint` — echo stub, runs nothing (F-22)

**Links** — [root README](../../README.md) · [ARCHITECTURE.md](../../ARCHITECTURE.md) · [review findings](../../docs/ARCHITECTURE_REVIEW.md) · `@ascii-game/ui-ascii`
