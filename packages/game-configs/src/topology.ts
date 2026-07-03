// THE canonical port/path map (docs/FOUNDATION.md §6). Every other place ports appear
// (compose env, nginx conf, lobby wsUrl) derives from here — docgen generates nginx.conf
// from this file and verifies compose against it. Never restate these numbers in docs.

export const Topology = {
  lobby: { port: 8080, publicPath: "/api-lobby" },
  workers: {
    "uno": 8081,
    "zombie-invasion": 8082,
    "aoe-1": 8083,
    "starcraft-1": 8084,
    "chicken-invaders": 8085,
    // docgen:registry (new games are inserted here by scripts/new-game.ts)
  } as Record<string, number>,
  /** Public (behind-nginx) WS path prefix for a game — named paths, never raw ports. */
  wsPublicPath: (gameId: string): string => `/ws/${gameId}`,
} as const;

/** Dev/prod worker WS URL for a game (lobby-side; clients never build these). */
export function workerWsUrl(gameId: string, publicOrigin?: string): string {
  if (publicOrigin) {
    const host = publicOrigin.replace(/^https?:\/\//, "");
    return `wss://${host}${Topology.wsPublicPath(gameId)}/ws-connect`;
  }
  return `ws://localhost:${Topology.workers[gameId]}/ws-connect`;
}
