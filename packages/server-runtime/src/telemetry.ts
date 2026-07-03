// Shared, instance-based Prometheus exporter (replaces the four byte-identical
// telemetry.ts copies — F-01's structural fix). Text exposition format only.

export class Telemetry {
  public activeRooms = 0;
  public connectedPlayers = 0;
  public lastTickLatencyMs = 0;
  public desyncEventsTotal = 0;
  public rejectedInputsTotal = 0;

  constructor(private readonly gameId: string) {}

  public renderPrometheus(): string {
    const l = `{game_id="${this.gameId}"}`;
    const mem = process.memoryUsage?.().heapUsed ?? 0;
    return [
      "# HELP game_active_rooms Current number of active rooms",
      "# TYPE game_active_rooms gauge",
      `game_active_rooms${l} ${this.activeRooms}`,
      "# HELP game_connected_players Current number of connected clients",
      "# TYPE game_connected_players gauge",
      `game_connected_players${l} ${this.connectedPlayers}`,
      "# HELP game_tick_latency_ms Duration of the most recent engine tick",
      "# TYPE game_tick_latency_ms gauge",
      `game_tick_latency_ms${l} ${this.lastTickLatencyMs}`,
      "# HELP game_rejected_inputs_total Inputs dropped by the validation pipeline",
      "# TYPE game_rejected_inputs_total counter",
      `game_rejected_inputs_total${l} ${this.rejectedInputsTotal}`,
      "# HELP game_desync_events_total Desync events detected",
      "# TYPE game_desync_events_total counter",
      `game_desync_events_total${l} ${this.desyncEventsTotal}`,
      "# HELP nodejs_heap_used_bytes Process heap in use",
      "# TYPE nodejs_heap_used_bytes gauge",
      `nodejs_heap_used_bytes${l} ${mem}`,
      "",
    ].join("\n");
  }
}
