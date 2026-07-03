"use client";

// A fully client page, matching /lobby/[gameId]: with a server-component wrapper the
// Next 14 stream never closed in-browser and hydration stalled (readyState stuck at
// "loading"); the client-page pattern hydrates reliably.

import GameShell from '../../../components/GameShell';

export default function PlayRoom({ params }: { params: { roomCode: string } }) {
  return <GameShell roomCode={params.roomCode} />;
}
