import type { ComponentType } from "react";
import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import type { GameManifest } from "@ascii-game/shared-types";
import type { Camera } from "./camera";
import type { MusicTrack, SoundChannel } from "./audio/sound-manager";
import type { ClientPrefs } from "./prefs/client-prefs";

/** Sound handle the shell injects into RenderContext (ROADMAP 4B-8). Games trigger
 *  SFX by comparing prev/target in renderFrame; the shell owns the SoundManager,
 *  mute state, and gesture-unlock. A no-op handle is passed when audio is off. */
export interface SoundHandle {
  play(channel: SoundChannel, params: number[], gain?: number): void;
}

/** Everything a game's renderFrame/mapPointer/mapKey receives from the shell. */
export interface RenderContext<TState> {
  renderer: AsciiRenderer;
  ctx2d: CanvasRenderingContext2D;
  prev: TState;
  target: TState;
  /** 0..1000 fixed-point interpolation ratio. */
  tLerp: number;
  localPlayerId: string;
  camera: Camera;
  timeMs: number;
  selection: { id: string | null };
  /** CSS pixels per canvas-buffer pixel (≈0.49 on a 390 px phone, ≤1 desktop).
   *  HUDs keep on-screen text readable via bufferFontPx ≈ desiredCssPx / cssScale.
   *  Provided by the shell; older shells omit it — read with `?? 1`. */
  cssScale?: number;
  /** SFX handle (ROADMAP 4B-8). Absent on shells without audio — guard with `?.`. */
  sound?: SoundHandle;
  /** Register a looping background track (call once). Absent on older shells. */
  music?: (track: MusicTrack) => void;
  /** Client render/gameplay prefs (prediction now; reduce-motion/colorblind/
   *  show-hitbox later). Absent on older shells — read with `?.` and default. */
  clientPrefs?: ClientPrefs;
  /** Ghost-race pace marker (ROADMAP 4B++): the record run's ship for THIS frame,
   *  already interpolated to the live tick by the shell. Absent unless the room is a
   *  daily/weekly challenge with a recorded best. Purely cosmetic — a time-trial-style
   *  pace ghost (where the record holder was), NOT a same-enemies race. */
  ghost?: GhostSample;
}

/** One frame of a ghost's ship: fixed-point x, score, and whether it was alive.
 *  The shell interpolates x between recorded ticks; the game draws it. */
export interface GhostSample {
  x: number;
  score: number;
  alive: boolean;
}

/** Quantized joystick sample delivered to ClientGameModule.mapJoystick. x/y are
 *  permille of the stick radius (−1000..1000), already dead-zoned and quantized
 *  per the declared mode; 'end' always arrives as x=0, y=0. */
export interface JoystickEvent {
  x: number;
  y: number;
  phase: 'start' | 'move' | 'end';
}

/**
 * The per-game client module (docs/FOUNDATION.md §5.1), exported from
 * packages/games/<id>/src/client.ts and lazy-loaded by the shell — replaces the
 * legacy join page's five per-game if/else chains.
 */
/** Declarative touch layout for the shell's virtual controls (mobile): a d-pad
 *  that replays arrow/WASD keys through mapKey, an analog-feel joystick routed
 *  through mapJoystick (ROADMAP 4B-3), plus labeled action buttons that send a
 *  specific key. Games that are tap-only simply omit this. */
export interface TouchControls {
  dpad?: boolean;
  joystick?: {
    /** horizontal → x quantized to −1|0|1 (y always 0) · octant → 8-way + neutral
     *  · analog → 100-permille steps. */
    mode: 'horizontal' | 'octant' | 'analog';
    /** Thumb anchor corner; default 'left'. */
    side?: 'left' | 'right' | 'center';
  };
  buttons?: {
    label: string;
    key: string;
    /** Hold repeats the key every N ms; ABSENT = one key per tap (the pre-4B
     *  unconditional 10 Hz repeat exceeded the input budget). */
    holdRepeatMs?: number;
  }[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ClientGameModule<TState = any, TInput = any> {
  manifest: GameManifest<any>;
  createCamera(canvasWidth: number, canvasHeight: number): Camera;
  /** Paint the static background layer (called once, and again if marked dirty). */
  setupBackground(renderer: AsciiRenderer, camera: Camera): void;
  renderFrame(rc: RenderContext<TState>): void;
  mapPointer(ev: { x: number; y: number; button: number }, rc: RenderContext<TState>): TInput | null;
  mapKey(ev: { key: string; repeat: boolean }, rc: RenderContext<TState>): TInput | null;
  /** Held-key opt-in (ROADMAP 4B-3): when present, the shell suppresses OS
   *  key-repeat before mapKey and forwards keyups here — the pair gives
   *  press/release edges for held-state inputs. Absent → legacy behavior. */
  mapKeyUp?(ev: { key: string }, rc: RenderContext<TState>): TInput | null;
  /** Pointer-stream opt-in: when present the shell replaces the click→mapPointer
   *  path with captured pointerdown/move/up(+cancel→up) events, suppresses the
   *  context menu, and throttles 'move'. Modules dedupe semantically. */
  mapPointerEvent?(
    ev: { kind: 'down' | 'move' | 'up'; x: number; y: number; button: number; pointerType: string },
    rc: RenderContext<TState>,
  ): TInput | null;
  /** Joystick translation; called only on quantized-value changes and phase
   *  edges. May return several inputs (e.g. MOVE_DIR + SET_AUTOFIRE on engage). */
  mapJoystick?(ev: JoystickEvent, rc: RenderContext<TState>): TInput | TInput[] | null;
  touchControls?: TouchControls;
  /** Opt in to the shell's responsive, DPR-aware canvas buffer: the shell sizes the
   *  buffer to the displayed box × devicePixelRatio and rebuilds the camera +
   *  renderer + sprites on resize/rotation/DPR change. Absent/false ⇒ the legacy
   *  fixed 800×600 buffer (other games stay byte-identical). */
  responsiveCanvas?: boolean;
  /** Field-anchored sprite scale for the live camera (≈ pixelsPerUnit ÷ the game's
   *  design baseline). Lets the shell re-pre-render glyphs proportional to the
   *  buffer so entities keep their on-screen size at any resolution. Default ⇒ 1. */
  spriteScale?(camera: Camera): number;
  /** Ghost-race opt-in (ROADMAP 4B++): project a re-simulated best run into a compact
   *  per-realtime-step track for the shell to overlay. The game picks WHICH ship is
   *  the ghost (e.g. the top-scoring human seat, skipping bots/co-op) and returns its
   *  {x, score, alive} at each step; the shell interpolates x to the live tick. The
   *  shell keeps only this compact array and discards the states. Absent ⇒ no ghost. */
  extractGhostTrack?(states: TState[]): GhostSample[];
  Hud?: ComponentType<{ state: TState; localPlayerId: string; roomId: string }>;
}
