import type { ComponentType } from "react";
import type { AsciiRenderer } from "@ascii-game/ascii-renderer";
import type { GameManifest } from "@ascii-game/shared-types";
import type { Camera } from "./camera";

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
}

/**
 * The per-game client module (docs/FOUNDATION.md §5.1), exported from
 * packages/games/<id>/src/client.ts and lazy-loaded by the shell — replaces the
 * legacy join page's five per-game if/else chains.
 */
/** Declarative touch layout for the shell's virtual controls (mobile): a d-pad
 *  that replays arrow/WASD keys through mapKey, plus labeled action buttons that
 *  send a specific key. Games that are tap-only simply omit this. */
export interface TouchControls {
  dpad?: boolean;
  buttons?: { label: string; key: string }[];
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
  touchControls?: TouchControls;
  Hud?: ComponentType<{ state: TState; localPlayerId: string; roomId: string }>;
}
