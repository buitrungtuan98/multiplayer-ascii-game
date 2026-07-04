"use client";

// Client-side match replay (ROADMAP 4B++): re-simulates the recorded input log
// through the game's own deterministic engine (no per-frame state was stored, F-32)
// and renders the resulting states through the game's own renderFrame — so a replay
// looks identical to live play. Decoupled from GameShell's WebSocket: the state
// source is the re-simulated array, driven by a scrub/play transport instead of a
// live clock. Juice is disabled (reduce-motion) so scrubbing backward can't misread
// the prev→target diff as a burst of deaths.

import { useEffect, useRef, useState } from 'react';
import { AsciiRenderer } from '@ascii-game/ascii-renderer';
import { loadSprites, type Camera, type ClientGameModule } from '@ascii-game/game-client-sdk';
import { replayStates } from '@ascii-game/game-engine-sdk';
import type { ReplayRecording, RoomInitConfig } from '@ascii-game/shared-types';
import { ManifestRegistry } from '@ascii-game/game-configs';
import { ClientRegistry } from '../games/registry.client';
import { ReplayEngineRegistry } from '../games/registry.replay';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function ReplayPlayer({ recording }: { recording: ReplayRecording }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const moduleRef = useRef<ClientGameModule | null>(null);
  const rendererRef = useRef<AsciiRenderer | null>(null);
  const cameraRef = useRef<Camera | null>(null);
  const statesRef = useRef<any[]>([]);
  const localIdRef = useRef<string>('');
  const bgReady = useRef(false);
  const playheadRef = useRef(0);
  const playingRef = useRef(true);
  const speedRef = useRef(1);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [progress, setProgress] = useState(0); // 0..1 for the scrub bar
  const [total, setTotal] = useState(0);

  const manifest = ManifestRegistry[recording.gameId];
  const tickHz = manifest?.config.tickRateHz || 30;

  // Load: import the engine + client module, re-simulate, set up the renderer.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const engineLoader = ReplayEngineRegistry[recording.gameId];
        const clientLoader = ClientRegistry[recording.gameId];
        if (!manifest || !engineLoader || !clientLoader) {
          setError('Trò chơi này không hỗ trợ xem lại.');
          return;
        }
        const [createEngine, clientMod] = await Promise.all([engineLoader(), clientLoader()]);
        if (cancelled) return;
        const config: RoomInitConfig<any> = {
          roomId: 'replay',
          gameId: recording.gameId,
          maxPlayers: manifest.config.maxPlayers,
          minPlayersToStart: manifest.config.minPlayersToStart,
          seed: recording.seed,
          balance: manifest.config.balance,
          mapDimensions: manifest.config.mapDimensions,
          gameOptions: recording.gameOptions,
        };
        const states = replayStates(createEngine, config, recording.frames);
        if (cancelled) return;
        if (states.length === 0) { setError('Bản ghi trống.'); return; }
        statesRef.current = states;
        localIdRef.current = states[0]?.players?.[0]?.playerId ?? '';
        moduleRef.current = clientMod;

        const canvas = canvasRef.current!;
        const renderer = new AsciiRenderer(canvas);
        loadSprites(renderer.getCache(), clientMod.manifest.sprites);
        rendererRef.current = renderer;
        cameraRef.current = clientMod.createCamera(canvas.width, canvas.height);
        setTotal(states.length);
        setReady(true);
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
      }
    })();
    return () => { cancelled = true; };
  }, [recording, manifest]);

  // Mount-once render loop reading refs; advances the playhead by wall-time × speed.
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    let last = 0;
    const tickMs = 1000 / tickHz;
    const loop = (timeMs: number) => {
      raf = requestAnimationFrame(loop);
      const mod = moduleRef.current;
      const renderer = rendererRef.current;
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      const states = statesRef.current;
      if (!mod || !renderer || !camera || !canvas || states.length === 0) return;
      if (!bgReady.current) { mod.setupBackground(renderer, camera); bgReady.current = true; }

      const dt = last ? timeMs - last : 0;
      last = timeMs;
      const maxIdx = states.length - 1;
      if (playingRef.current && playheadRef.current < maxIdx) {
        playheadRef.current = Math.min(maxIdx, playheadRef.current + (dt / tickMs) * speedRef.current);
        if (playheadRef.current >= maxIdx) { playingRef.current = false; setPlaying(false); }
      }
      const p = playheadRef.current;
      const i = Math.floor(p);
      const prev = states[Math.min(i, maxIdx)];
      const target = states[Math.min(i + 1, maxIdx)];
      const tLerp = Math.round((p - i) * 1000);
      renderer.clearForeground();
      mod.renderFrame({
        renderer,
        ctx2d: canvas.getContext('2d')!,
        prev,
        target,
        tLerp,
        localPlayerId: localIdRef.current,
        camera,
        timeMs,
        selection: { id: null },
        // No prediction (no local input to predict) and juice off for stable scrubbing.
        clientPrefs: { predict: false, reduceMotion: true, showHitbox: false },
      });
      setProgress(maxIdx > 0 ? p / maxIdx : 1);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready, tickHz]);

  const togglePlay = () => {
    // Restart from the top if finished.
    if (playheadRef.current >= statesRef.current.length - 1) playheadRef.current = 0;
    playingRef.current = !playingRef.current;
    setPlaying(playingRef.current);
  };
  const scrub = (frac: number) => {
    playheadRef.current = frac * Math.max(0, statesRef.current.length - 1);
    setProgress(frac);
  };
  const changeSpeed = (s: number) => { speedRef.current = s; setSpeed(s); };

  return (
    <div className="w-full flex flex-col items-center gap-3" data-testid="replay-player">
      <div className="border-2 border-[#33FF33] shadow-[0_0_20px_rgba(51,255,51,0.3)] inline-block max-w-full">
        <canvas ref={canvasRef} width={1280} height={800} className="block max-w-full h-auto" data-testid="replay-canvas" />
      </div>

      {error && <div className="text-red-500 font-mono text-sm" data-testid="replay-error">! {error}</div>}

      {ready && (
        <div className="w-full max-w-3xl font-mono text-sm text-[#33FF33]" data-testid="replay-transport">
          <div className="flex items-center gap-3">
            <button
              data-testid="replay-playpause"
              onClick={togglePlay}
              className="bg-[#33FF33] text-black px-4 py-1 font-bold cursor-pointer hover:bg-[#C0FFC0] min-w-[64px]"
            >
              {playing ? '❚❚ TẠM DỪNG' : '► CHẠY'}
            </button>
            <input
              type="range"
              data-testid="replay-scrub"
              min={0}
              max={1000}
              value={Math.round(progress * 1000)}
              onChange={e => scrub(parseInt(e.target.value, 10) / 1000)}
              className="flex-1 accent-[#33FF33] cursor-pointer"
            />
            <span className="text-[#00AA00] tabular-nums w-24 text-right">
              {Math.round(progress * total)}/{total}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-[#00AA00]">TỐC ĐỘ:</span>
            {[0.5, 1, 2, 4].map(s => (
              <button
                key={s}
                data-testid={`replay-speed-${s}`}
                onClick={() => changeSpeed(s)}
                className={`px-2 py-0.5 border text-xs cursor-pointer ${speed === s ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
              >
                {s}×
              </button>
            ))}
            {recording.truncated && (
              <span className="text-[#AA8800] text-xs ml-2">(bản ghi bị cắt — chỉ có phần đầu)</span>
            )}
          </div>
        </div>
      )}
      {!ready && !error && <div className="text-[#00AA00] font-mono text-sm">Đang tải bản ghi…</div>}
    </div>
  );
}
