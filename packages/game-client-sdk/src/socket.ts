import type { GamePhase, Seat, ServerFrame } from "@ascii-game/shared-types";

export interface GameSocketCallbacks<TState> {
  onState(tick: number, state: TState): void;
  onRoster(seats: Seat[], hostId: string, phase: GamePhase): void;
  onPhase(phase: GamePhase): void;
  onError?(code: string, message: string): void;
  onClose?(): void;
}

/**
 * The one WebSocket wrapper for game sessions: internal PING→PONG keepalive (the
 * legacy page's PONG never sent — F-03 — cannot recur by construction), typed frame
 * routing, token in the URL (identity server-side only).
 */
export class GameSocket<TState, TInput> {
  private ws: WebSocket | null = null;

  constructor(private readonly callbacks: GameSocketCallbacks<TState>) {}

  public connect(wsUrl: string, roomId: string, token: string): void {
    const ws = new WebSocket(`${wsUrl}?room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`);
    this.ws = ws;
    ws.onmessage = (ev) => {
      let frame: ServerFrame<TState>;
      try {
        frame = JSON.parse(ev.data as string);
      } catch {
        return;
      }
      switch (frame.t) {
        case "PING":
          ws.send(JSON.stringify({ t: "PONG" }));
          return;
        case "STATE":
          this.callbacks.onState(frame.tick, frame.state);
          return;
        case "ROSTER":
          this.callbacks.onRoster(frame.seats, frame.hostId, frame.phase);
          return;
        case "PHASE":
          this.callbacks.onPhase(frame.phase);
          return;
        case "ERROR":
          this.callbacks.onError?.(frame.code, frame.message);
          return;
      }
    };
    ws.onclose = () => this.callbacks.onClose?.();
  }

  public sendInput(input: TInput): void {
    this.ws?.send(JSON.stringify({ t: "INPUT", d: input }));
  }

  public sendStart(): void {
    this.ws?.send(JSON.stringify({ t: "START" }));
  }

  public close(): void {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
