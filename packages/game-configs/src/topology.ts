// THE canonical port/path map (docs/FOUNDATION.md §6). Every other place ports appear
// (compose env, nginx conf, lobby wsUrl) derives from here — docgen generates nginx.conf
// from this file and verifies compose against it. Never restate these numbers in docs.

export const Topology = {
  lobby: { port: 8080, publicPath: "/api-lobby" },
  /** Next.js web apps behind the gateway: home at `/`, the game client (portal) at
   *  /lobby + /play (+ its assets under /portal-assets — see next.config assetPrefix). */
  web: {
    home: { service: "home-app", port: 3000 },
    portal: { service: "web-portal", port: 3001, assetPrefix: "/portal-assets" },
  },
  workers: {
    "uno": 8081,
    "zombie-invasion": 8082,
    "aoe-1": 8083,
    "starcraft-1": 8084,
    "chicken-invaders": 8085,
    // docgen:registry (new games are inserted here by scripts/new-game.ts)
  } as Record<string, number>,
  /** ONE naming convention for worker compose services / nginx upstreams — the
   *  index-vs-gameId split brain died with ROADMAP 1.8 (see decision log). */
  workerService: (gameId: string): string => `game-worker-${gameId}`,
  /** Public (behind-nginx) WS path prefix for a game — named paths, never raw ports. */
  wsPublicPath: (gameId: string): string => `/ws/${gameId}`,
} as const;

/** Dev/prod worker WS URL for a game (lobby-side; clients never build these).
 *  The scheme follows the public origin: an http:// origin (local staging through
 *  plain nginx) gets ws://, anything else gets wss://. */
export function workerWsUrl(gameId: string, publicOrigin?: string): string {
  if (publicOrigin) {
    const insecure = publicOrigin.startsWith("http://");
    const host = publicOrigin.replace(/^https?:\/\//, "");
    return `${insecure ? "ws" : "wss"}://${host}${Topology.wsPublicPath(gameId)}/ws-connect`;
  }
  return `ws://localhost:${Topology.workers[gameId]}/ws-connect`;
}
