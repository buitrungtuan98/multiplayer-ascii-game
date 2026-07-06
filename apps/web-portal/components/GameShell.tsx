"use client";

// The generic game shell (docs/FOUNDATION.md §5.3): resolves the room, lazy-loads the
// game's ClientGameModule, and drives socket + interpolation + one mount-once rAF
// loop through refs. Replaces the legacy per-game join page (F-02/F-03/F-19/F-39/F-40
// die with it at cutover). Phase 4A adds: controls overlay (rendered from
// manifest.docs.controls), invite-link copy, a FINISHED panel with rematch, virtual
// touch controls (declared per game via ClientGameModule.touchControls), and a
// responsive canvas with pointer-coordinate scaling.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AsciiRenderer } from '@ascii-game/ascii-renderer';
import {
  Camera, ClientPrefsStore, GameSocket, InterpolationBuffer, loadSprites, SoundManager,
  SOUND_CHANNELS, type ClientGameModule, type ClientPrefs, type GhostSample, type JoystickEvent,
  type RenderContext, type SoundChannel, type SoundPrefs,
} from '@ascii-game/game-client-sdk';
import { replayStates } from '@ascii-game/game-engine-sdk';
import type { BotDifficulty, GamePhase, ReplayRecording, RoomInitConfig, Seat } from '@ascii-game/shared-types';
import { ClientRegistry } from '../games/registry.client';
import { ReplayEngineRegistry } from '../games/registry.replay';
import { VirtualJoystick } from './VirtualJoystick';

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

/** Ghost-race (ROADMAP 4B++): resolve the record run's ship for the current live
 *  frame. Interpolates the ghost's x between the two recorded ticks the live sample
 *  straddles, reusing the SAME prev/target/tLerp as the live ships, so the ghost
 *  glides in lockstep instead of leading and stuttering. Returns undefined (no ghost)
 *  before PLAYING or once the live game outlives the record; the game hides the ship
 *  itself when `alive` is false but still shows the pace score. */
function ghostSample(
  track: GhostSample[] | null,
  sample: { prev: unknown; target: unknown; tLerp: number },
): GhostSample | undefined {
  if (!track || track.length === 0) return undefined;
  const prev = sample.prev as { tick: number; phase: GamePhase };
  const target = sample.target as { tick: number; phase: GamePhase };
  if (target.phase !== 'PLAYING') return undefined;
  const last = track.length - 1;
  if (target.tick < 0 || target.tick > last) return undefined; // pre-start or past record end
  const b = track[target.tick];
  if (!b) return undefined;
  const a = track[Math.max(0, Math.min(last, prev.tick))] ?? b;
  const x = Math.round(a.x + ((b.x - a.x) * sample.tLerp) / 1000);
  return { x, score: b.score, alive: b.alive };
}

// Ghost-race (ROADMAP 4B++): don't overlay a pace ghost from a record longer than
// this — the client re-sim is synchronous, so a ~12k-frame record could hitch the
// main thread. ~3.3 min of gameplay covers the vast majority of challenge runs.
const GHOST_RESIM_FRAME_CAP = 6000;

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
  const heldKeys = useRef<Set<string>>(new Set());
  const cssScaleRef = useRef(1);
  const lastMoveSendMs = useRef(0);
  const soundRef = useRef<SoundManager | null>(null);
  const soundHandleRef = useRef<{ play: (c: SoundChannel, p: number[], g?: number) => void } | null>(null);
  // Responsive canvas (ROADMAP 4B+): the flex sizing box we measure, and the
  // debounce timer for re-pre-rendering sprites at the new camera scale.
  const sizeBoxRef = useRef<HTMLDivElement>(null);
  const spriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clientPrefsRef = useRef<ClientPrefsStore | null>(null);
  // Ghost-race (ROADMAP 4B++): the day's/week's record run projected to a compact
  // {x,score,alive} track (one per realtime step), or null when there is no ghost.
  const ghostTrackRef = useRef<GhostSample[] | null>(null);

  const [phase, setPhase] = useState<GamePhase | 'CONNECTING' | 'ERROR'>('CONNECTING');
  const [roster, setRoster] = useState<Seat[]>([]);
  const [hostId, setHostId] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [gameId, setGameId] = useState('');
  const [showControls, setShowControls] = useState(true);
  const [copied, setCopied] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [soundPrefs, setSoundPrefs] = useState<SoundPrefs | null>(null);
  const [clientPrefs, setClientPrefs] = useState<ClientPrefs | null>(null);
  // Touch UI shows on coarse-pointer devices (phones/tablets — not touch laptops,
  // which would get a dead joystick) plus a first-touch escalation. Never
  // auto-downgrades mid-game.
  const [touchUi, setTouchUi] = useState(false);
  // Set on module load: opt into the responsive/DPR canvas (chicken) vs the legacy
  // fixed 800×600 buffer (the other four games render byte-identically).
  const [responsive, setResponsive] = useState(false);
  const [replaySupported, setReplaySupported] = useState(false);

  // Sound: one manager per shell, unlocked on the first gesture (autoplay policy).
  useEffect(() => {
    const mgr = new SoundManager();
    soundRef.current = mgr;
    soundHandleRef.current = { play: (c, p, g) => mgr.play(c, p, g, performance.now()) };
    setSoundPrefs(mgr.getPrefs());
    const detach = mgr.attachUnlock(window);
    return () => { detach(); mgr.dispose(); };
  }, []);

  // Client render/gameplay prefs (prediction toggle; extensible) — one store per shell.
  useEffect(() => {
    const store = new ClientPrefsStore();
    clientPrefsRef.current = store;
    setClientPrefs(store.getPrefs());
  }, []);

  const toggleMaster = () => {
    const mgr = soundRef.current; if (!mgr) return;
    mgr.setMaster(!mgr.getPrefs().master);
    setSoundPrefs(mgr.getPrefs());
  };
  const toggleChannel = (ch: SoundChannel) => {
    const mgr = soundRef.current; if (!mgr) return;
    mgr.setChannel(ch, !mgr.getPrefs().channels[ch]);
    setSoundPrefs(mgr.getPrefs());
  };
  const toggleClientPref = (key: keyof ClientPrefs) => {
    const s = clientPrefsRef.current; if (!s) return;
    s.set(key, !s.getPrefs()[key]);
    setClientPrefs(s.getPrefs());
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    setTouchUi(mq.matches);
    const onChange = (e: MediaQueryListEvent) => { if (e.matches) setTouchUi(true); };
    mq.addEventListener('change', onChange);
    const onFirstTouch = (e: PointerEvent) => { if (e.pointerType === 'touch') setTouchUi(true); };
    window.addEventListener('pointerdown', onFirstTouch, { once: true });
    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('pointerdown', onFirstTouch);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let ghostIdle: number | undefined; // pending idle/timeout handle for the ghost load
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
        setResponsive(!!gameModule.responsiveCanvas);
        setReplaySupported(!!gameModule.manifest.config.supportsReplay);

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

        // Ghost-race (ROADMAP 4B++): if this is a daily/weekly challenge room and the
        // game projects a ghost, load the record run and re-simulate it into a compact
        // track. Deferred to idle + best-effort so the ~12k-frame re-sim never blocks
        // the live connect, first paint, or input; failures leave the game untouched.
        // Realtime games only: the ghost track is indexed by state.tick, which equals
        // the step ordinal only when tick increments once per realtime step.
        if (gameModule.extractGhostTrack && gameModule.manifest.config.tickRateHz > 0) {
          const loadGhost = async () => {
            if (cancelled) return;
            try {
              const roomRes = await fetch(`${lobbyApiUrl()}/api/rooms/${roomCode}`);
              if (!roomRes.ok || cancelled) return;
              const meta = await roomRes.json() as { challenge?: 'DAILY' | 'WEEKLY' };
              if (meta.challenge !== 'DAILY' && meta.challenge !== 'WEEKLY') return;
              const ghostRes = await fetch(`${lobbyApiUrl()}/api/challenge-ghost?gameId=${encodeURIComponent(creds.gameId)}&challenge=${meta.challenge}`);
              if (!ghostRes.ok || cancelled) return; // 404 = no ghost yet → silently skip
              const rec = await ghostRes.json() as ReplayRecording;
              // The re-sim is synchronous (one engine.update + snapshot per frame); skip
              // very long records so a pace ghost can't cost a multi-second main-thread
              // hitch. The record still ranks on the board — it just isn't overlaid.
              if (rec.frames.length > GHOST_RESIM_FRAME_CAP) {
                console.info(`[ghost] record too long to overlay (${rec.frames.length} frames)`);
                return;
              }
              const createEngine = await ReplayEngineRegistry[creds.gameId]?.();
              if (!createEngine || cancelled) return;
              const cfg = gameModule.manifest.config;
              const config: RoomInitConfig<unknown> = {
                roomId: 'ghost', gameId: creds.gameId,
                maxPlayers: cfg.maxPlayers, minPlayersToStart: cfg.minPlayersToStart,
                seed: rec.seed, balance: cfg.balance, mapDimensions: cfg.mapDimensions,
                gameOptions: rec.gameOptions,
              };
              const states = replayStates(createEngine, config, rec.frames);
              if (cancelled) return;
              const track = gameModule.extractGhostTrack!(states);
              if (!cancelled && track.length > 0) ghostTrackRef.current = track;
            } catch (e) {
              // Best-effort — never disrupt the live game — but log so a real
              // re-sim/projection regression isn't indistinguishable from "no ghost yet".
              console.warn('[ghost] load failed', e);
            }
          };
          ghostIdle = typeof window.requestIdleCallback === 'function'
            ? window.requestIdleCallback(() => { void loadGhost(); }, { timeout: 2500 })
            : window.setTimeout(() => { void loadGhost(); }, 400);
        }
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
        setPhase('ERROR');
      }
    })();
    return () => {
      cancelled = true;
      socketRef.current?.close();
      ghostTrackRef.current = null; // rebuilt on remount (e.g. rematch)
      if (ghostIdle !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(ghostIdle);
        window.clearTimeout(ghostIdle); // harmless if it was an idle handle
      }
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
        cssScale: cssScaleRef.current,
        sound: soundHandleRef.current ?? undefined,
        music: (track) => soundRef.current?.setMusic(track),
        clientPrefs: clientPrefsRef.current?.getPrefs(),
        ghost: ghostSample(ghostTrackRef.current, sample),
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  // Canvas sizing. Legacy games keep the fixed 800×600 buffer and only track
  // cssScale (buffer px per CSS px) for HUD readability. Responsive games
  // (ClientGameModule.responsiveCanvas) instead get a DPR-aware buffer sized to the
  // sizing box, with the camera + renderer + sprites rebuilt on resize/rotation/DPR
  // change — filling the screen and staying crisp on HiDPI.
  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const mod = moduleRef.current;

    if (!mod?.responsiveCanvas) {
      const update = () => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0) cssScaleRef.current = rect.width / canvas.width;
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(canvas);
      return () => ro.disconnect();
    }

    const box = sizeBoxRef.current;
    if (!box) return;
    const MAX_SIDE = 2600; // buffer longest-side cap (memory / fill budget)
    const md = mod.manifest.config.mapDimensions;
    const aspect = md && md.y > 0 ? md.x / md.y : 4 / 3;

    const rebuildSprites = () => {
      const renderer = rendererRef.current, camera = cameraRef.current, m = moduleRef.current;
      if (!renderer || !camera || !m) return;
      const cache = renderer.getCache();
      cache.clear();
      loadSprites(cache, m.manifest.sprites, m.spriteScale?.(camera) ?? 1);
      m.setupBackground(renderer, camera);
    };

    const applySize = () => {
      const renderer = rendererRef.current, m = moduleRef.current;
      if (!renderer || !m) return;
      // Measure from the VIEWPORT + this box's top offset — both independent of the
      // canvas. The canvas is absolutely positioned inside, so measuring the box's
      // own content size would feed back and oscillate (flex min-content trap).
      const top = box.getBoundingClientRect().top;
      const reserve = touchUi ? 96 : 8; // touch: room for the fixed joystick/buttons
      const boxW = Math.max(2, window.innerWidth - 16) - 6; // 16 = page padding, 6 = border ring
      const boxH = Math.max(2, window.innerHeight - top - reserve) - 6;
      if (boxW < 2 || boxH < 2) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // contain-fit the field aspect, then buffer = CSS px × dpr (longest side capped)
      const cssW = Math.min(boxW, boxH * aspect);
      const cssH = Math.min(boxH, boxW / aspect);
      let bufW = Math.round(cssW * dpr);
      let bufH = Math.round(cssH * dpr);
      if (bufW > MAX_SIDE || bufH > MAX_SIDE) {
        const k = MAX_SIDE / Math.max(bufW, bufH);
        bufW = Math.round(bufW * k);
        bufH = Math.round(bufH * k);
      }
      canvas.style.width = `${Math.round(cssW)}px`;
      canvas.style.height = `${Math.round(cssH)}px`;
      cssScaleRef.current = cssW / bufW;
      if (canvas.width === bufW && canvas.height === bufH) return; // only css changed
      canvas.width = bufW;
      canvas.height = bufH;
      renderer.resize(bufW, bufH);
      cameraRef.current = m.createCamera(bufW, bufH);
      backgroundReady.current = true;
      m.setupBackground(renderer, cameraRef.current);
      // Re-pre-render glyphs at the new scale (debounced — heavy under resize storms).
      if (spriteTimer.current) clearTimeout(spriteTimer.current);
      spriteTimer.current = setTimeout(rebuildSprites, 150);
    };

    applySize();
    const ro = new ResizeObserver(applySize);
    ro.observe(box);
    // A pure DPR change (monitor move / browser zoom) needn't change the CSS box, so
    // watch it explicitly and re-subscribe to the new dpp resolution each time.
    let mq: MediaQueryList | null = null;
    const onDpr = () => { applySize(); watchDpr(); };
    const watchDpr = () => {
      mq?.removeEventListener?.('change', onDpr);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener?.('change', onDpr);
    };
    watchDpr();
    window.addEventListener('orientationchange', applySize);
    return () => {
      ro.disconnect();
      mq?.removeEventListener?.('change', onDpr);
      window.removeEventListener('orientationchange', applySize);
      if (spriteTimer.current) clearTimeout(spriteTimer.current);
    };
  }, [ready, responsive, touchUi]);

  // Build a RenderContext from the current sample — shared by the render loop and
  // every input path so the CSS-scale coordinate fix lives in one place.
  const makeRc = useCallback((
    sample: { prev: never; target: never; tLerp: number },
    timeMs: number,
  ): RenderContext<never> => ({
    renderer: rendererRef.current!,
    ctx2d: canvasRef.current!.getContext('2d')!,
    prev: sample.prev, target: sample.target, tLerp: sample.tLerp,
    localPlayerId: playerIdRef.current,
    camera: cameraRef.current!, timeMs, selection: selectionRef.current,
    cssScale: cssScaleRef.current,
    sound: soundHandleRef.current ?? undefined,
    music: (track) => soundRef.current?.setMusic(track),
    clientPrefs: clientPrefsRef.current?.getPrefs(),
  }), []);

  const sendKey = useCallback((key: string, repeat = false) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule || !sample) return;
    const input = gameModule.mapKey({ key, repeat }, makeRc(sample, performance.now()));
    if (input) socketRef.current?.sendInput(input);
  }, [makeRc]);

  const sendKeyUp = useCallback((key: string) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule?.mapKeyUp || !sample) return;
    const input = gameModule.mapKeyUp({ key }, makeRc(sample, performance.now()));
    if (input) socketRef.current?.sendInput(input);
  }, [makeRc]);

  // Keyboard. Modules that expose mapKeyUp opt into held-state semantics: OS
  // auto-repeat is suppressed and keyups are forwarded. Legacy modules ignore
  // both and behave exactly as before.
  useEffect(() => {
    if (!ready) return;
    const heldAware = !!moduleRef.current?.mapKeyUp;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?') { setShowControls(s => !s); return; }
      if (heldAware && e.repeat) return; // engine holds the direction; drop OS repeat
      heldKeys.current.add(e.key);
      sendKey(e.key, e.repeat);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      heldKeys.current.delete(e.key);
      sendKeyUp(e.key);
    };
    // Stuck-key safety: tabbing/minimizing away must release everything so the
    // ship never drifts or auto-fires unattended.
    const releaseAll = () => {
      for (const key of Array.from(heldKeys.current)) { heldKeys.current.delete(key); sendKeyUp(key); }
    };
    const onVisibility = () => { if (document.hidden) releaseAll(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ready, sendKey, sendKeyUp]);

  // Map client px → canvas buffer px (the canvas is CSS-scaled/responsive).
  const toCanvasXY = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  // Legacy click path (modules WITHOUT mapPointerEvent, e.g. zombie/aoe).
  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const gameModule = moduleRef.current;
    if (gameModule?.mapPointerEvent) return; // handled by the pointer-event path
    const sample = bufferRef.current?.sample();
    const xy = toCanvasXY(e.clientX, e.clientY);
    if (!gameModule || !sample || !xy) return;
    const input = gameModule.mapPointer({ x: xy.x, y: xy.y, button: e.button }, makeRc(sample, performance.now()));
    if (input) socketRef.current?.sendInput(input);
  };

  // Pointer-stream path (modules WITH mapPointerEvent, e.g. chicken): down/move/up
  // with the context menu suppressed and 'move' throttled to ≤20 Hz (modules
  // dedupe semantically on top of that).
  const onCanvasPointer = (kind: 'down' | 'move' | 'up') => (e: React.PointerEvent<HTMLCanvasElement>) => {
    const gameModule = moduleRef.current;
    if (!gameModule?.mapPointerEvent) return;
    if (kind === 'move') {
      const now = performance.now();
      if (now - lastMoveSendMs.current < 50) return;
      lastMoveSendMs.current = now;
    }
    const sample = bufferRef.current?.sample();
    const xy = toCanvasXY(e.clientX, e.clientY);
    if (!sample || !xy) return;
    const input = gameModule.mapPointerEvent(
      { kind, x: xy.x, y: xy.y, button: e.button, pointerType: e.pointerType },
      makeRc(sample, performance.now()),
    );
    if (input) socketRef.current?.sendInput(input);
  };

  const emitInputs = (out: unknown) => {
    if (!out) return;
    const list = Array.isArray(out) ? out : [out];
    for (const input of list) if (input) socketRef.current?.sendInput(input);
  };

  const onJoystick = useCallback((ev: JoystickEvent) => {
    const gameModule = moduleRef.current;
    const sample = bufferRef.current?.sample();
    if (!gameModule?.mapJoystick || !sample) return;
    emitInputs(gameModule.mapJoystick(ev, makeRc(sample, performance.now())));
  }, [makeRc]);

  // Action buttons: one key per tap by default; hold-to-repeat only when the
  // module declares holdRepeatMs (the pre-4B unconditional 10 Hz overran the
  // input budget). d-pad buttons always repeat (legacy behavior).
  const holdStart = (keys: string[], repeatMs?: number) => {
    holdStop();
    keys.forEach(k => sendKey(k));
    if (repeatMs) holdTimer.current = setInterval(() => keys.forEach(k => sendKey(k)), repeatMs);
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
  const mode = touchUi ? 'touch' : 'desktop';
  const controls = (moduleRef.current?.manifest.docs.controls ?? [])
    .filter(c => !c.device || c.device === 'all' || c.device === mode);
  const touch = moduleRef.current?.touchControls;

  // Shared canvas element. Responsive games get an explicit-CSS-px size (set
  // imperatively by applySize) and drop the auto/max-* classes; legacy games keep
  // the intrinsic-size fit exactly as before.
  const canvasEl = (
    <canvas
      ref={canvasRef}
      width={800}
      height={600}
      data-testid="game-canvas"
      className={responsive
        ? "bg-[#050505] cursor-crosshair block touch-none"
        : "bg-[#050505] cursor-crosshair block touch-none w-auto h-auto max-w-full max-h-[calc(100dvh-6.5rem)]"}
      onClick={onCanvasClick}
      onPointerDown={onCanvasPointer('down')}
      onPointerMove={onCanvasPointer('move')}
      onPointerUp={onCanvasPointer('up')}
      onPointerCancel={onCanvasPointer('up')}
      onContextMenu={(e) => e.preventDefault()}
    />
  );

  return (
    <div className="min-h-dvh bg-black flex flex-col items-center justify-center p-2 md:p-4 select-none">
      <div className="mb-3 text-[#33FF33] font-mono text-base sm:text-lg md:text-xl text-center flex items-center justify-between gap-2 max-w-full" data-testid="phase-banner">
        <span className="flex-1 text-left truncate">
          {phase === 'CONNECTING' && 'ĐANG KẾT NỐI...'}
          {phase === 'LOBBY' && 'PHÒNG CHỜ — ĐỢI CHỦ PHÒNG BẮT ĐẦU'}
          {phase === 'STARTING' && 'CHUẨN BỊ...'}
          {phase === 'PLAYING' && `ĐANG TRẬN — ROOM ${roomCode}`}
          {phase === 'FINISHED' && 'TRẬN KẾT THÚC'}
          {phase === 'ERROR' && `LỖI: ${error || 'MẤT KẾT NỐI'}`}
        </span>
        <div className="flex gap-2 shrink-0">
          <button
            data-testid="toggle-controls"
            onClick={() => setShowControls(s => !s)}
            title="Hướng dẫn điều khiển (phím ?)"
            aria-label="Hướng dẫn điều khiển"
            className="border border-[#33FF33] min-w-[44px] min-h-[44px] text-lg sm:text-sm flex items-center justify-center cursor-pointer hover:bg-[#002200]"
          >?</button>
          <button
            data-testid="toggle-settings"
            onClick={() => setShowSettings(s => !s)}
            title="Cài đặt hệ thống"
            aria-label="Cài đặt hệ thống"
            className="border border-[#33FF33] min-w-[44px] min-h-[44px] text-lg sm:text-sm flex items-center justify-center cursor-pointer hover:bg-[#002200]"
          >⚙</button>
        </div>
      </div>

      {showSettings && soundPrefs && (
        <div className="mb-3 border border-[#005500] p-3 font-mono text-xs md:text-sm text-[#00AA00] max-w-xs w-full" data-testid="settings-panel">
          <div className="text-[#C0FFC0] font-bold mb-2">CÀI ĐẶT ÂM THANH</div>
          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span>ÂM THANH TỔNG</span>
            <input type="checkbox" data-testid="sound-master" checked={soundPrefs.master} onChange={toggleMaster} className="accent-[#33FF33]" />
          </label>
          <div className="border-t border-[#005500] my-1" />
          {SOUND_CHANNELS.map(ch => {
            const label = { MUSIC: 'Nhạc nền', GUN: 'Tiếng súng', ENEMY: 'Tiếng quái', BOSS: 'Tiếng trùm', UI: 'Giao diện' }[ch];
            return (
              <label key={ch} className={`flex items-center justify-between py-1 cursor-pointer ${soundPrefs.master ? '' : 'opacity-40'}`}>
                <span>{label}</span>
                <input
                  type="checkbox"
                  data-testid={`sound-toggle-${ch}`}
                  checked={soundPrefs.channels[ch]}
                  disabled={!soundPrefs.master}
                  onChange={() => toggleChannel(ch)}
                  className="accent-[#33FF33]"
                />
              </label>
            );
          })}
          {clientPrefs && (
            <>
              <div className="border-t border-[#005500] my-1" />
              <div className="text-[#C0FFC0] font-bold mb-1">ĐIỀU KHIỂN &amp; TRỢ NĂNG</div>
              {([
                ['predict', 'DỰ ĐOÁN CHUYỂN ĐỘNG (0ms)'],
                ['reduceMotion', 'GIẢM HIỆU ỨNG ĐỘNG'],
                ['showHitbox', 'HIỆN VÙNG VA CHẠM'],
              ] as [keyof ClientPrefs, string][]).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between py-1 cursor-pointer">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    data-testid={`pref-${key}`}
                    checked={clientPrefs[key]}
                    onChange={() => toggleClientPref(key)}
                    className="accent-[#33FF33]"
                  />
                </label>
              ))}
            </>
          )}
        </div>
      )}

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

      {/* ONE structure for both modes — only the classNames differ — so the <canvas>
          keeps the same tree position and is NEVER remounted when `responsive` flips
          (a remount would orphan the AsciiRenderer's 2D context on a detached canvas,
          leaving sprites/background invisible). Non-responsive games collapse both
          wrappers with `display:contents`, preserving the legacy border→canvas layout.
          Responsive: flex-1 gives the leftover viewport height (its top offset is what
          applySize measures); the absolute inner centers the canvas; on touch,
          `bottom` reserves a band so the fixed joystick/buttons don't overlap. */}
      <div ref={sizeBoxRef} className={responsive ? 'flex-1 min-h-0 self-stretch relative' : 'contents'}>
        <div
          className={responsive
            ? `absolute inset-0 flex ${touchUi ? 'items-start' : 'items-center'} justify-center overflow-hidden`
            : 'contents'}
          style={responsive && touchUi ? { bottom: '6rem' } : undefined}
        >
          <div className={`border-2 border-[#33FF33] shadow-[0_0_20px_rgba(51,255,51,0.3)] inline-block${responsive ? '' : ' max-w-full'}`}>
            {canvasEl}
          </div>
        </div>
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
          {replaySupported && (
            <a
              data-testid="watch-replay"
              href={`/replay/${roomCode}?gameId=${gameId}`}
              className="border border-[#33FF33] text-[#33FF33] px-4 py-2 cursor-pointer hover:bg-[#002200]"
            >
              ▶ XEM LẠI TRẬN
            </a>
          )}
          {error && <span className="text-red-500 text-sm">! {error}</span>}
        </div>
      )}

      {touchUi && phase === 'PLAYING' && touch && (
        <div data-testid="touch-controls">
          {/* Analog joystick (ROADMAP 4B-4), fixed to a viewport thumb corner. */}
          {touch.joystick && (
            <VirtualJoystick mode={touch.joystick.mode} side={touch.joystick.side} onChange={onJoystick} />
          )}
          {/* Legacy 8-way d-pad (zombie): fixed bottom-left, hold-to-repeat keys. */}
          {touch.dpad && (
            <div
              className="fixed grid grid-cols-3 grid-rows-3 gap-1 z-30"
              style={{ left: 16, bottom: 'max(16px, env(safe-area-inset-bottom))' }}
            >
              {DPAD.map(btn => (
                <button
                  key={btn.label}
                  style={{ gridColumn: btn.col, gridRow: btn.row }}
                  className="w-14 h-14 border border-[#33FF33] text-[#33FF33] text-xl bg-[rgba(0,20,0,0.35)] active:bg-[#002200]"
                  onPointerDown={(e) => { e.preventDefault(); holdStart(btn.keys, 100); }}
                  onPointerUp={holdStop}
                  onPointerLeave={holdStop}
                  onPointerCancel={holdStop}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}
          {/* Action buttons: fixed bottom-right thumb column. */}
          <div
            className="fixed flex flex-col-reverse gap-2 z-30"
            style={{ right: 16, bottom: 'max(16px, env(safe-area-inset-bottom))' }}
          >
            {(touch.buttons ?? []).map(btn => (
              <button
                key={btn.key}
                data-testid={`touch-btn-${btn.key === ' ' ? 'space' : btn.key}`}
                className="min-w-[72px] h-16 border-2 border-[#33FF33] text-[#33FF33] font-bold px-3 bg-[rgba(0,20,0,0.35)] active:bg-[#002200]"
                onPointerDown={(e) => { e.preventDefault(); holdStart([btn.key], btn.holdRepeatMs); }}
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
