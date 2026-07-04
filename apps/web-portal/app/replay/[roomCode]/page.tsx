"use client";

// Match-replay viewer route (ROADMAP 4B++): /replay/<roomCode>?gameId=<id>. Fetches
// the recorded input log from the lobby and hands it to ReplayPlayer, which
// re-simulates the deterministic engine client-side. gameId travels in the query
// because the replay key is scoped by (gameId, roomId) and the room may be gone.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ReplayPlayer } from '../../../components/ReplayPlayer';
import type { ReplayRecording } from '@ascii-game/shared-types';

function getLobbyApiUrl(): string {
  if (process.env.NEXT_PUBLIC_LOBBY_API_URL) return process.env.NEXT_PUBLIC_LOBBY_API_URL;
  if (process.env.NODE_ENV === 'development') return 'http://localhost:8080';
  return `${window.location.protocol}//${window.location.host}/api-lobby`;
}

export default function ReplayPage({ params }: { params: { roomCode: string } }) {
  const [recording, setRecording] = useState<ReplayRecording | null>(null);
  const [error, setError] = useState('');
  const [gameId, setGameId] = useState('');

  useEffect(() => {
    // Query params are read client-side (no useSearchParams → no Suspense dance).
    const gid = new URLSearchParams(window.location.search).get('gameId') || '';
    setGameId(gid);
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${getLobbyApiUrl()}/api/replay?gameId=${encodeURIComponent(gid)}&roomId=${encodeURIComponent(params.roomCode)}`,
        );
        if (cancelled) return;
        if (!res.ok) {
          setError(res.status === 404 ? 'Không tìm thấy bản ghi (có thể đã hết hạn).' : 'Lỗi tải bản ghi.');
          return;
        }
        setRecording(await res.json());
      } catch {
        if (!cancelled) setError('Không thể kết nối đến máy chủ.');
      }
    })();
    return () => { cancelled = true; };
  }, [params.roomCode]);

  return (
    <div className="min-h-screen bg-black text-[#33FF33] font-mono p-4 flex flex-col items-center">
      <div className="w-full max-w-4xl flex items-center justify-between mb-4">
        <h1 className="text-lg font-bold glow-text-light" data-testid="replay-title">
          ▶ XEM LẠI TRẬN — {params.roomCode}
        </h1>
        <Link
          href={gameId ? `/lobby/${gameId}` : '/'}
          className="border border-[#33FF33] text-[#33FF33] px-3 py-1 text-sm cursor-pointer hover:bg-[#002200]"
          data-testid="replay-back"
        >
          VỀ SẢNH
        </Link>
      </div>
      {error && <div className="text-red-500 mt-8" data-testid="replay-page-error">! {error}</div>}
      {recording && <ReplayPlayer recording={recording} />}
      {!recording && !error && <div className="text-[#00AA00] mt-8">Đang tải…</div>}
    </div>
  );
}
