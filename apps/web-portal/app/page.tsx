"use client";

import React, { useEffect, useState } from 'react';
import { ManifestRegistry } from '@ascii-game/game-configs';

// A tiny static index instead of a redirect: the old redirect('http://localhost:3000')
// broke on any real domain AND failed the container healthcheck. Behind nginx nobody
// lands here (/ routes to home-app); direct visitors get working links. It self-sorts
// by play count (RAM, from the lobby) after mount — SSR keeps registry order so there
// is no hydration mismatch (ROADMAP 4B-3).
const games = Object.values(ManifestRegistry).map(m => ({ id: m.config.gameId, title: m.config.gameTitle }));

function lobbyApiUrl(): string {
  if (process.env.NEXT_PUBLIC_LOBBY_API_URL) return process.env.NEXT_PUBLIC_LOBBY_API_URL;
  if (process.env.NODE_ENV === 'development') return 'http://localhost:8080';
  return `${window.location.protocol}//${window.location.host}/api-lobby`;
}

export default function Home() {
  const [ordered, setOrdered] = useState(games);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${lobbyApiUrl()}/api/game-stats`);
        if (!res.ok) return;
        const { plays } = await res.json();
        setOrdered([...games].sort((a, b) =>
          (plays[b.id] ?? 0) - (plays[a.id] ?? 0) || games.indexOf(a) - games.indexOf(b)));
      } catch { /* keep registry order if the lobby is unreachable */ }
    })();
  }, []);

  return (
    <div className="min-h-screen p-8 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-[#33FF33] glow-text mb-2">ASCII GAME UNIVERSE — CỔNG CHƠI</h1>
      <p className="text-[#00AA00] mb-6 text-sm">Chọn một sảnh để bắt đầu:</p>
      <ul className="space-y-2">
        {ordered.map(m => (
          <li key={m.id}>
            <a
              data-testid="game-link"
              href={`/lobby/${m.id}`}
              className="text-[#33FF33] hover:text-[#C0FFC0] underline underline-offset-4"
            >
              &gt; {m.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
