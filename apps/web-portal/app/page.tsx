import { ManifestRegistry } from '@ascii-game/game-configs';

// A tiny static index instead of a redirect: the old redirect('http://localhost:3000')
// broke on any real domain AND failed the container healthcheck (fetch follows the
// redirect into an origin that does not exist inside the container). Behind nginx
// nobody lands here (/ routes to home-app); direct visitors get working links.
export default function Home() {
  const games = Object.values(ManifestRegistry);
  return (
    <div className="min-h-screen p-8 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-[#33FF33] glow-text mb-2">ASCII GAME UNIVERSE — CỔNG CHƠI</h1>
      <p className="text-[#00AA00] mb-6 text-sm">Chọn một sảnh để bắt đầu:</p>
      <ul className="space-y-2">
        {games.map(m => (
          <li key={m.config.gameId}>
            <a
              href={`/lobby/${m.config.gameId}`}
              className="text-[#33FF33] hover:text-[#C0FFC0] underline underline-offset-4"
            >
              &gt; {m.config.gameTitle}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
