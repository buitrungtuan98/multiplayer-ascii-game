"use client";

// The generic game shell (docs/FOUNDATION.md §5.3): resolves the room, lazy-loads the
// game's ClientGameModule, and drives socket + interpolation + one mount-once rAF
// loop through refs. Replaces the legacy per-game join page (F-02/F-03/F-19/F-39/F-40
// die with it at cutover).

import React, { useEffect, useRef, useState } from 'react';
import { AsciiRenderer } from '@ascii-game/ascii-renderer';
import {
  Camera, GameSocket, InterpolationBuffer, loadSprites,
  type ClientGameModule,
} from '@ascii-game/game-client-sdk';
import type { GamePhase, Seat } from '@ascii-game/shared-types';
import { ClientRegistry } from '../games/registry.client';

function lobbyApiUrl(): string {
  if (process.env.NEXT_PUBLIC_LOBBY_API_URL) return process.env.NEXT_PUBLIC_LOBBY_API_URL;
  if (process.env.NODE_ENV === 'development') return 'http://localhost:8080';
  return `${window.location.protocol}//${window.location.host}/api-lobby`;
}

interface Credentials {
  token: string;
  playerId: string;
  wsUrl: string;
  gameId: string;
}

async function resolveCredentials(roomCode: string): Promise<Credentials> {
  const key = `asciigame:${roomCode}`;
  const cached = sessionStorage.getItem(key);
  if (cached) return JSON.parse(cached) as Credentials;

  const username = new URLSearchParams(window.location.search).get('name')
    || 'Guest_' + Math.floor(performance.now() % 9999);
  const res = await fetch(`${lobbyApiUrl()}/api/join-room`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: roomCode, username }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `join failed (${res.status})`);
  const creds = await res.json() as Credentials;
  sessionStorage.setItem(key, JSON.stringify(creds));
  return creds;
}

export default function GameShell({ roomCode }: { roomCode: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Everything per-tick lives in refs; React state is low-frequency UI only (F-39).
  const moduleRef = useRef<ClientGameModule | null>(null);
  const rendererRef = useRef<AsciiRenderer | null>(null);
  const cameraRef = useRef<Camera | null>(null);
  const bufferRef = useRef<InterpolationBuffer<never> | null>(null);
  const socketRef = useRef<GameSocket<never, unknown> | null>(null);
  const selectionRef = useRef<{ id: string | null }>({ id: null });
  const playerIdRef = useRef<string>('');
  const backgroundReady = useRef(false);

  const [phase, setPhase] = useState<GamePhase | 'CONNECTING' | 'ERROR'>('CONNECTING');
  const [roster, setRoster] = useState<Seat[]>([]);
  const [hostId, setHostId] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const creds = await resolveCredentials(roomCode);
        const loader = ClientRegistry[creds.gameId];
        if (!loader) throw new Error(`No client module for game "${creds.gameId}"`);
        const gameModule = await loader();
        if (cancelled) return;

        moduleRef.current = gameModule;
        playerIdRef.current = creds.playerId;

        const canvas = canvasRef.current!;
        const renderer = new AsciiRenderer(canvas);
        rendererRef.current = renderer;
        loadSprites(renderer.getCache(), gameModule.manifest.sprites);
        cameraRef.current = gameModule.createCamera(canvas.width, canvas.height);
        bufferRef.current = new InterpolationBuffer(gameModule.manifest.config.tickRateHz) as InterpolationBuffer<never>;

        const socket = new GameSocket<never, unknown>({
          onState: (_tick, state) => bufferRef.current?.push(state),
          onRoster: (seats, host, ph) => {
            setRoster(seats);
            setHostId(host);
            setPhase(ph);
          },
          onPhase: (ph) => setPhase(ph),
          onError: (code, message) => setError(`${code}: ${message}`),
          onClose: () => setPhase(p => (p === 'FINISHED' ? p : 'ERROR')),
        });
        socketRef.current = socket;
        socket.connect(creds.wsUrl, roomCode, creds.token);
        setReady(true);
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
        setPhase('ERROR');
      }
    })();
    return () => {
      cancelled = true;
      socketRef.current?.close();
    };
  }, [roomCode]);

  // Mount-once render loop reading refs (never re-created per state update).
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const loop = (timeMs: number) => {
      raf = requestAnimationFrame(loop);
      const gameModule = moduleRef.current;
      const renderer = rendererRef.current;
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!gameModule || !renderer || !camera || !canvas) return;

      if (!backgroundReady.current) {
        gameModule.setupBackground(renderer, camera);
        backgroundReady.current = true;
      }
      const sample = bufferRef.current?.sample();
      if (!sample) return;
      renderer.clearForeground();
      gameModule.renderFrame({
        renderer,
        ctx2d: canvas.getContext('2d')!,
        prev: sample.prev,
        target: sample.target,
        tLerp: sample.tLerp,
        localPlayerId: playerIdRef.current,
        camera,
        timeMs,
        selection: selectionRef.current,
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  // Keyboard input through the module's mapper.
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      const gameModule = moduleRef.current;
      const sample = bufferRef.current?.sample();
      if (!gameModule || !sample) return;
      const input = gameModule.mapKey({ key: e.key, repeat: e.repeat }, {
        renderer: rendererRef.current!,
        ctx2d: canvasRef.current!.getContext('2d')!,
        prev: sample.prev, target: sample.target, tLerp: sample.tLerp,
        localPlayerId: playerIdRef.current,
        camera: cameraRef.current!, timeMs: performance.now(), selection: selectionRef.current,
      });
      if (input) socketRef.current?.sendInput(input);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule || !sample || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const input = gameModule.mapPointer(
      { x: e.clientX - rect.left, y: e.clientY - rect.top, button: e.button },
      {
        renderer: rendererRef.current!,
        ctx2d: canvasRef.current.getContext('2d')!,
        prev: sample.prev, target: sample.target, tLerp: sample.tLerp,
        localPlayerId: playerIdRef.current,
        camera: cameraRef.current!, timeMs: performance.now(), selection: selectionRef.current,
      },
    );
    if (input) socketRef.current?.sendInput(input);
  };

  const isHost = playerIdRef.current === hostId;

  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center p-4">
      <div className="mb-4 text-[#33FF33] font-mono text-xl" data-testid="phase-banner">
        {phase === 'CONNECTING' && 'ĐANG KẾT NỐI...'}
        {phase === 'LOBBY' && 'PHÒNG CHỜ — ĐỢI CHỦ PHÒNG BẮT ĐẦU'}
        {phase === 'STARTING' && 'CHUẨN BỊ...'}
        {phase === 'PLAYING' && `ĐANG TRONG TRẬN — ROOM ${roomCode}`}
        {phase === 'FINISHED' && 'TRẬN ĐẤU KẾT THÚC'}
        {phase === 'ERROR' && `LỖI: ${error || 'MẤT KẾT NỐI'}`}
      </div>

      {phase === 'LOBBY' && (
        <div className="mb-4 border border-[#33FF33] p-4 font-mono text-[#C0FFC0]" data-testid="lobby-roster">
          <div className="mb-2 font-bold">NGƯỜI CHƠI ({roster.length}):</div>
          {roster.map(seat => (
            <div key={seat.playerId} data-testid="roster-seat">
              {seat.kind === 'BOT' ? '🤖' : '👤'} {seat.username}
              {seat.playerId === hostId ? ' (CHỦ PHÒNG)' : ''}
              {!seat.connected ? ' — mất kết nối' : ''}
            </div>
          ))}
          {isHost ? (
            <button
              data-testid="start-game"
              onClick={() => socketRef.current?.sendStart()}
              className="mt-3 bg-[#33FF33] text-black px-4 py-2 font-bold cursor-pointer hover:bg-[#C0FFC0]"
            >
              BẮT ĐẦU TRẬN ĐẤU
            </button>
          ) : (
            <div className="mt-3 text-[#00AA00]">Chờ chủ phòng bắt đầu…</div>
          )}
          {error && <div className="mt-2 text-red-500">! {error}</div>}
        </div>
      )}

      <div className="border-2 border-[#33FF33] shadow-[0_0_20px_rgba(51,255,51,0.3)]">
        <canvas
          ref={canvasRef}
          width={800}
          height={600}
          data-testid="game-canvas"
          className="bg-[#050505] cursor-crosshair"
          onClick={onCanvasClick}
        />
      </div>
    </div>
  );
}
