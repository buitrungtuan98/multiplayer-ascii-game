"use client";

// The generic game shell (docs/FOUNDATION.md §5.3): resolves the room, lazy-loads the
// game's ClientGameModule, and drives socket + interpolation + one mount-once rAF
// loop through refs. Replaces the legacy per-game join page (F-02/F-03/F-19/F-39/F-40
// die with it at cutover). Phase 4A adds: controls overlay (rendered from
// manifest.docs.controls), invite-link copy, a FINISHED panel with rematch, virtual
// touch controls (declared per game via ClientGameModule.touchControls), and a
// responsive canvas with pointer-coordinate scaling.

import React, { useEffect, useRef, useState } from 'react';
import { AsciiRenderer } from '@ascii-game/ascii-renderer';
import {
  Camera, GameSocket, InterpolationBuffer, loadSprites,
  type ClientGameModule,
} from '@ascii-game/game-client-sdk';
import type { BotDifficulty, GamePhase, Seat } from '@ascii-game/shared-types';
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

/** Bot seats carry runtime-assigned names `BOT_<DIFFICULTY>_<n>` (server-runtime
 *  room.ts); rematch reconstructs the same bot lineup from them. */
function botsFromRoster(roster: Seat[]): { difficulty: BotDifficulty }[] {
  return roster
    .filter(s => s.kind === 'BOT')
    .map(s => {
      const m = /^BOT_(EASY|MEDIUM|HARD|INSANE)_/.exec(s.username);
      return { difficulty: (m?.[1] ?? 'EASY') as BotDifficulty };
    });
}

const DPAD: { label: string; keys: string[]; col: number; row: number }[] = [
  { label: '↖', keys: ['w', 'a'], col: 1, row: 1 },
  { label: '↑', keys: ['w'], col: 2, row: 1 },
  { label: '↗', keys: ['w', 'd'], col: 3, row: 1 },
  { label: '←', keys: ['a'], col: 1, row: 2 },
  { label: '→', keys: ['d'], col: 3, row: 2 },
  { label: '↙', keys: ['s', 'a'], col: 1, row: 3 },
  { label: '↓', keys: ['s'], col: 2, row: 3 },
  { label: '↘', keys: ['s', 'd'], col: 3, row: 3 },
];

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
  const holdTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const [phase, setPhase] = useState<GamePhase | 'CONNECTING' | 'ERROR'>('CONNECTING');
  const [roster, setRoster] = useState<Seat[]>([]);
  const [hostId, setHostId] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [gameId, setGameId] = useState('');
  const [showControls, setShowControls] = useState(true);
  const [copied, setCopied] = useState(false);
  const [isTouch, setIsTouch] = useState(false);

  useEffect(() => {
    setIsTouch(typeof window !== 'undefined'
      && ('ontouchstart' in window || navigator.maxTouchPoints > 0));
  }, []);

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
        setGameId(creds.gameId);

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

  // The controls overlay auto-dismisses once the match starts.
  useEffect(() => {
    if (phase === 'PLAYING') {
      const t = setTimeout(() => setShowControls(false), 4000);
      return () => clearTimeout(t);
    }
  }, [phase]);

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

  const sendKey = (key: string) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule || !sample) return;
    const input = gameModule.mapKey({ key, repeat: false }, {
      renderer: rendererRef.current!,
      ctx2d: canvasRef.current!.getContext('2d')!,
      prev: sample.prev, target: sample.target, tLerp: sample.tLerp,
      localPlayerId: playerIdRef.current,
      camera: cameraRef.current!, timeMs: performance.now(), selection: selectionRef.current,
    });
    if (input) socketRef.current?.sendInput(input);
  };

  // Keyboard input through the module's mapper.
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?') {
        setShowControls(s => !s);
        return;
      }
      sendKey(e.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule || !sample || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    // The canvas is CSS-scaled (responsive): map client px → canvas buffer px.
    const scaleX = canvasRef.current.width / rect.width;
    const scaleY = canvasRef.current.height / rect.height;
    const input = gameModule.mapPointer(
      {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
        button: e.button,
      },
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

  // Virtual d-pad: hold-to-repeat (realtime MOVE inputs are per-event steps).
  const holdStart = (keys: string[]) => {
    holdStop();
    keys.forEach(sendKey);
    holdTimer.current = setInterval(() => keys.forEach(sendKey), 100);
  };
  const holdStop = () => {
    if (holdTimer.current) {
      clearInterval(holdTimer.current);
      holdTimer.current = null;
    }
  };
  useEffect(() => holdStop, []);

  const copyInvite = () => {
    const url = `${window.location.origin}/play/${roomCode}`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => setError('Không copy được — hãy copy URL trên thanh địa chỉ'));
  };

  const rematch = async () => {
    try {
      const myName = roster.find(s => s.playerId === playerIdRef.current)?.username || 'Guest';
      const res = await fetch(`${lobbyApiUrl()}/api/create-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameId, hostName: myName, visibility: 'PRIVATE',
          bots: botsFromRoster(roster),
        }),
      });
      if (!res.ok) throw new Error('Không tạo được phòng mới');
      const data = await res.json();
      sessionStorage.setItem(`asciigame:${data.roomId}`, JSON.stringify({
        token: data.token, playerId: data.playerId, wsUrl: data.wsUrl, gameId: data.gameId,
      }));
      window.location.href = `/play/${data.roomId}`;
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  const isHost = playerIdRef.current === hostId;
  const controls = moduleRef.current?.manifest.docs.controls ?? [];
  const touch = moduleRef.current?.touchControls;

  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center p-2 md:p-4">
      <div className="mb-3 text-[#33FF33] font-mono text-lg md:text-xl text-center flex items-center gap-3" data-testid="phase-banner">
        <span>
          {phase === 'CONNECTING' && 'ĐANG KẾT NỐI...'}
          {phase === 'LOBBY' && 'PHÒNG CHỜ — ĐỢI CHỦ PHÒNG BẮT ĐẦU'}
          {phase === 'STARTING' && 'CHUẨN BỊ...'}
          {phase === 'PLAYING' && `ĐANG TRONG TRẬN — ROOM ${roomCode}`}
          {phase === 'FINISHED' && 'TRẬN ĐẤU KẾT THÚC'}
          {phase === 'ERROR' && `LỖI: ${error || 'MẤT KẾT NỐI'}`}
        </span>
        <button
          data-testid="toggle-controls"
          onClick={() => setShowControls(s => !s)}
          title="Hướng dẫn điều khiển (phím ?)"
          className="border border-[#33FF33] px-2 text-sm cursor-pointer hover:bg-[#002200]"
        >?</button>
      </div>

      {showControls && controls.length > 0 && (
        <div className="mb-3 border border-[#005500] p-3 font-mono text-xs md:text-sm text-[#00AA00] max-w-xl" data-testid="controls-overlay">
          <div className="text-[#C0FFC0] font-bold mb-1">ĐIỀU KHIỂN (ẩn/hiện: phím ?):</div>
          {controls.map((c, i) => (
            <div key={i}>&gt; <span className="text-[#33FF33]">{c.input}</span> — {c.action}</div>
          ))}
        </div>
      )}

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
          <div className="mt-3 flex flex-wrap gap-2">
            {isHost && (
              <button
                data-testid="start-game"
                onClick={() => socketRef.current?.sendStart()}
                className="bg-[#33FF33] text-black px-4 py-2 font-bold cursor-pointer hover:bg-[#C0FFC0]"
              >
                BẮT ĐẦU TRẬN ĐẤU
              </button>
            )}
            <button
              data-testid="copy-invite"
              onClick={copyInvite}
              className="border border-[#33FF33] text-[#33FF33] px-4 py-2 cursor-pointer hover:bg-[#002200]"
            >
              {copied ? 'ĐÃ COPY ✓' : 'COPY LINK MỜI'}
            </button>
          </div>
          {!isHost && <div className="mt-2 text-[#00AA00]">Chờ chủ phòng bắt đầu…</div>}
          {error && <div className="mt-2 text-red-500">! {error}</div>}
        </div>
      )}

      <div className="border-2 border-[#33FF33] shadow-[0_0_20px_rgba(51,255,51,0.3)] w-full max-w-[800px]">
        <canvas
          ref={canvasRef}
          width={800}
          height={600}
          data-testid="game-canvas"
          className="bg-[#050505] cursor-crosshair w-full h-auto block touch-none"
          onClick={onCanvasClick}
        />
      </div>

      {phase === 'FINISHED' && (
        <div className="mt-4 border border-[#33FF33] p-4 font-mono flex flex-wrap gap-3 items-center" data-testid="finished-panel">
          <button
            data-testid="rematch"
            onClick={rematch}
            className="bg-[#33FF33] text-black px-4 py-2 font-bold cursor-pointer hover:bg-[#C0FFC0]"
          >
            TRẬN MỚI (CÙNG BOT)
          </button>
          <button
            data-testid="back-to-lobby"
            onClick={() => { window.location.href = `/lobby/${gameId}`; }}
            className="border border-[#33FF33] text-[#33FF33] px-4 py-2 cursor-pointer hover:bg-[#002200]"
          >
            VỀ SẢNH
          </button>
          {error && <span className="text-red-500 text-sm">! {error}</span>}
        </div>
      )}

      {isTouch && phase === 'PLAYING' && touch && (
        <div className="mt-4 w-full max-w-[800px] flex justify-between items-end select-none" data-testid="touch-controls">
          {touch.dpad ? (
            <div className="grid grid-cols-3 grid-rows-3 gap-1">
              {DPAD.map(btn => (
                <button
                  key={btn.label}
                  style={{ gridColumn: btn.col, gridRow: btn.row }}
                  className="w-14 h-14 border border-[#33FF33] text-[#33FF33] text-xl active:bg-[#002200]"
                  onPointerDown={(e) => { e.preventDefault(); holdStart(btn.keys); }}
                  onPointerUp={holdStop}
                  onPointerLeave={holdStop}
                  onPointerCancel={holdStop}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          ) : <div />}
          <div className="flex gap-2">
            {(touch.buttons ?? []).map(btn => (
              <button
                key={btn.key}
                className="min-w-[64px] h-14 border-2 border-[#33FF33] text-[#33FF33] font-bold px-3 active:bg-[#002200]"
                onPointerDown={(e) => { e.preventDefault(); holdStart([btn.key]); }}
                onPointerUp={holdStop}
                onPointerLeave={holdStop}
                onPointerCancel={holdStop}
                onContextMenu={(e) => e.preventDefault()}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
