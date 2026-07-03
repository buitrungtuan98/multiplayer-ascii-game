import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, BaseInput, GameManifest, RoomInitConfig, Seat, ServerFrame,
} from "@ascii-game/shared-types";
import { GameRuntime, MemoryRoomStore, createLogger, issueGuestToken, verifyGuestToken, type RoomSocket } from "../src/index";

// ---- stub game -----------------------------------------------------------------

interface StubState extends BaseGameState {
  positions: Record<string, number>;
}
type StubInput = BaseInput & { type: "STEP"; dx: number };

class StubEngine extends BaseGameEngine<StubState, StubInput, Record<string, number>> {
  protected initState(): Omit<StubState, keyof BaseGameState> {
    return { positions: {} };
  }
  protected onPlayerJoin(state: StubState, seat: Seat): void {
    state.positions[seat.playerId] = 0;
  }
  protected onPlayerLeave(state: StubState, seat: Seat): void {
    delete state.positions[seat.playerId];
  }
  protected reduce(state: StubState, inputs: StubInput[], _t: number, _rng: PRNG): StubState {
    for (const i of inputs) state.positions[i.playerId] += i.dx;
    return state;
  }
  protected isGameOver(state: StubState): boolean {
    return Object.values(state.positions).some(p => p >= 1000);
  }
}

function makeModule(overrides: Partial<GameManifest["config"]> = {}): ServerGameModule<StubState, StubInput, Record<string, number>> {
  const manifest: GameManifest = {
    config: {
      gameId: "stub", gameTitle: "Stub", gameType: "LOCKSTEP_REALTIME",
      tickRateHz: 30, maxPlayers: 4, minPlayersToStart: 1, maxRoomsAllowed: 10,
      balance: {}, seedPolicy: "RANDOM_PER_ROOM", persistence: "EPHEMERAL",
      ...overrides,
    },
    docs: { description: "stub", controls: [], status: "Implemented" },
    sprites: {},
  };
  return {
    manifest,
    createEngine: (c: RoomInitConfig<Record<string, number>>) => new StubEngine(c),
    inputSchema: z.object({
      type: z.literal("STEP"),
      playerId: z.string().default(""),
      dx: z.number().int().min(-10).max(10),
    }) as unknown as ServerGameModule<StubState, StubInput>["inputSchema"],
  };
}

// ---- fake socket -----------------------------------------------------------------

class FakeSocket implements RoomSocket {
  public frames: ServerFrame<StubState>[] = [];
  public closed = false;
  send(message: string): void {
    this.frames.push(JSON.parse(message));
  }
  close(): void {
    this.closed = true;
  }
  last(t: string): ServerFrame<StubState> | undefined {
    return [...this.frames].reverse().find(f => f.t === t);
  }
}

const log = createLogger("test");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function makeRuntime(module = makeModule(), store = new MemoryRoomStore()) {
  const rt = new GameRuntime(module, store, log, {
    allowAdHocRooms: true,
    disconnectGraceMs: 40,
    autoTick: false,
  });
  return { rt, store };
}

// ---- tests ------------------------------------------------------------------------

describe("guest tokens", () => {
  test("round-trip verifies; forgeries, wrong room, and expiry are rejected", () => {
    const t = issueGuestToken({ playerId: "p1", username: "A", roomId: "R1", exp: Date.now() + 60000 }, "s3cret");
    expect(verifyGuestToken(t, "s3cret", "R1")?.playerId).toBe("p1");
    expect(verifyGuestToken(t, "wrong", "R1")).toBeNull();
    expect(verifyGuestToken(t, "s3cret", "R2")).toBeNull();
    expect(verifyGuestToken(t + "x", "s3cret", "R1")).toBeNull();
    const expired = issueGuestToken({ playerId: "p1", username: "A", roomId: "R1", exp: Date.now() - 1 }, "s3cret");
    expect(verifyGuestToken(expired, "s3cret", "R1")).toBeNull();
  });
});

describe("room lifecycle", () => {
  test("join broadcasts ROSTER and sends STATE; ad-hoc first joiner becomes host", async () => {
    const { rt } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "Alice", ws);
    expect(room.hostId).toBe("p1");
    expect(ws.last("ROSTER")).toBeTruthy();
    expect((ws.last("STATE") as { state: StubState }).state.seats.length).toBe(1);
    rt.stop();
  });

  test("non-host START is refused; host START flips to PLAYING and updates the store", async () => {
    const { rt, store } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const host = new FakeSocket();
    const guest = new FakeSocket();
    room.join("p1", "Host", host);
    room.join("p2", "Guest", guest);
    room.handleFrame("p2", JSON.stringify({ t: "START" }));
    expect((guest.last("ERROR") as { code: string })?.code).toBe("NOT_HOST");
    expect(room.state.phase).toBe("LOBBY");
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    expect(room.state.phase).toBe("PLAYING");
    expect(guest.last("PHASE")).toBeTruthy();
    await sleep(5);
    expect(store.statuses.get("R1")).toBe("PLAYING");
    rt.stop();
  });

  test("START below minPlayersToStart returns NOT_ENOUGH_PLAYERS", async () => {
    const { rt } = makeRuntime(makeModule({ minPlayersToStart: 2 }));
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "Solo", ws);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    expect((ws.last("ERROR") as { code: string })?.code).toBe("NOT_ENOUGH_PLAYERS");
    expect(room.state.phase).toBe("LOBBY");
    rt.stop();
  });

  test("realtime: queued inputs apply on step; ticks broadcast monotonically", async () => {
    const { rt } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "A", ws);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "STEP", dx: 3 } }));
    room.stepRealtime();
    room.stepRealtime();
    const st = ws.last("STATE") as { tick: number; state: StubState };
    expect(st.state.positions["p1"]).toBe(3);
    expect(st.tick).toBe(2);
    rt.stop();
  });

  test("pipeline: malformed JSON, bad envelope, bad payload, and floods are dropped", async () => {
    const { rt } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "A", ws);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    const before = rt.telemetry.rejectedInputsTotal;
    room.handleFrame("p1", "{nope");
    room.handleFrame("p1", JSON.stringify({ nope: 1 }));
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "STEP", dx: 99999 } }));
    for (let i = 0; i < 30; i++) room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "STEP", dx: 1 } }));
    expect(rt.telemetry.rejectedInputsTotal).toBeGreaterThan(before + 3); // 3 malformed + flood overflow
    room.stepRealtime();
    const st = ws.last("STATE") as { state: StubState };
    expect(st.state.positions["p1"]).toBeLessThanOrEqual(10); // bucket capacity, not 30
    rt.stop();
  });

  test("identity is stamped from the connection, not the payload", async () => {
    const { rt } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const a = new FakeSocket();
    const b = new FakeSocket();
    room.join("p1", "A", a);
    room.join("p2", "B", b);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.handleFrame("p2", JSON.stringify({ t: "INPUT", d: { type: "STEP", dx: 5, playerId: "p1" } }));
    room.stepRealtime();
    const st = a.last("STATE") as { state: StubState };
    expect(st.state.positions["p1"]).toBe(0);
    expect(st.state.positions["p2"]).toBe(5);
    rt.stop();
  });

  test("disconnect grace: reconnect keeps the seat; expiry removes it and empty room is GC'd", async () => {
    const { rt, store } = makeRuntime();
    const room = (await rt.getOrCreateRoom("R1"))!;
    const a = new FakeSocket();
    const b = new FakeSocket();
    room.join("p1", "A", a);
    room.join("p2", "B", b);

    room.disconnect("p2");
    expect(room.state.seats.find(s => s.playerId === "p2")!.connected).toBe(false);
    const b2 = new FakeSocket();
    room.join("p2", "B", b2); // reconnect inside the grace window
    expect(room.state.seats.find(s => s.playerId === "p2")!.connected).toBe(true);
    expect(room.state.seats.length).toBe(2);

    room.disconnect("p2");
    await sleep(60); // grace 40ms expires
    expect(room.state.seats.length).toBe(1);

    room.disconnect("p1");
    await sleep(60);
    expect(rt.rooms.size).toBe(0);
    expect(store.deleted).toContain("R1");
    rt.stop();
  });

  test("turn-based: inputs apply immediately, snapshots persist, and a new runtime restores them", async () => {
    const module = makeModule({ gameType: "TURN_BASED", tickRateHz: 0, persistence: "REDIS_SNAPSHOT" });
    const store = new MemoryRoomStore();
    const { rt } = makeRuntime(module, store);
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "A", ws);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "STEP", dx: 7 } }));
    await sleep(5);
    expect(store.states.get("R1")).toBeTruthy();

    // Simulate a CRASH (keys survive; a clean stop() would GC them): capture the
    // snapshot first, then kill the runtime and re-seed the store.
    const snapshot = store.states.get("R1")!;
    const meta = store.metas.get("R1");
    rt.stop();
    const { rt: rt2 } = makeRuntime(module, store);
    store.states.set("R1", snapshot);
    if (meta) store.metas.set("R1", meta);
    const room2 = (await rt2.getOrCreateRoom("R1"))!;
    const ws2 = new FakeSocket();
    room2.join("p1", "A", ws2);
    const st = ws2.last("STATE") as { state: StubState };
    expect(st.state.positions["p1"]).toBe(7);
    expect(st.state.phase).toBe("PLAYING");
    rt2.stop();
  });

  test("bot seats are created at room construction and count toward the roster", async () => {
    const module = makeModule({ botSupport: { maxBots: 2, profiles: {} } });
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "stub", seed: 7, hostId: "p1", hostName: "A",
      visibility: "PUBLIC", maxPlayers: 4, bots: ["EASY", "EASY"],
    });
    const rt = new GameRuntime(module, store, log, { disconnectGraceMs: 40, autoTick: false });
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "A", ws);
    expect(room.state.seats.length).toBe(3);
    expect(room.state.seats.filter(s => s.kind === "BOT").length).toBe(2);
    // room closes when the last HUMAN leaves, bots notwithstanding
    room.disconnect("p1");
    await sleep(60);
    expect(rt.rooms.size).toBe(0);
    rt.stop();
  });

  test("rooms without metadata are refused unless ad-hoc is allowed", async () => {
    const module = makeModule();
    const rtStrict = new GameRuntime(module, new MemoryRoomStore(), log, { autoTick: false });
    expect(await rtStrict.getOrCreateRoom("NOPE")).toBeNull();
    rtStrict.stop();
  });
});

// ---- turn-based bot driver (docs/BOTS.md §1.5) -------------------------------------

interface TurnState extends BaseGameState {
  turnOrder: string[];
  turnIdx: number;
  played: string[];
}
type TurnInput = BaseInput & { type: "PLAY" };

class TurnEngine extends BaseGameEngine<TurnState, TurnInput, Record<string, number>> {
  protected initState(): Omit<TurnState, keyof BaseGameState> {
    return { turnOrder: [], turnIdx: 0, played: [] };
  }
  protected onPlayerJoin(state: TurnState, seat: Seat): void {
    state.turnOrder.push(seat.playerId);
  }
  protected onPlayerLeave(state: TurnState, seat: Seat): void {
    state.turnOrder = state.turnOrder.filter(p => p !== seat.playerId);
  }
  protected reduce(state: TurnState, inputs: TurnInput[]): TurnState {
    for (const i of inputs) {
      state.played.push(i.playerId);
      state.turnIdx = (state.turnIdx + 1) % state.turnOrder.length;
    }
    return state;
  }
  protected validateGameInput(_p: unknown, input: TurnInput, state: TurnState): boolean {
    return input.playerId === state.turnOrder[state.turnIdx];
  }
  protected isGameOver(state: TurnState): boolean {
    return state.played.length >= 4;
  }
}

function makeTurnModule(): ServerGameModule<TurnState, TurnInput, Record<string, number>> {
  const manifest: GameManifest = {
    config: {
      gameId: "turnstub", gameTitle: "TurnStub", gameType: "TURN_BASED",
      tickRateHz: 0, maxPlayers: 4, minPlayersToStart: 2, maxRoomsAllowed: 10,
      balance: {}, seedPolicy: "RANDOM_PER_ROOM", persistence: "EPHEMERAL",
      botSupport: {
        maxBots: 2,
        profiles: {
          EASY: {
            reactionDelayTicks: 1, actionsPerSecondFixed: 1000, mistakeRatePermille: 0,
            aimJitterFixed: 0, strategyTier: 0, lookaheadDepth: 0,
            thinkDelayTicksMin: 1, thinkDelayTicksMax: 1,
          },
        },
      },
    },
    docs: { description: "turn stub", controls: [], status: "Implemented" },
    sprites: {},
  };
  return {
    manifest,
    createEngine: (c: RoomInitConfig<Record<string, number>>) => new TurnEngine(c),
    inputSchema: z.object({
      type: z.literal("PLAY"),
      playerId: z.string().default(""),
    }) as unknown as ServerGameModule<TurnState, TurnInput>["inputSchema"],
    createBot: (seat) => ({
      seatId: seat.seatId,
      playerId: seat.playerId,
      onTurn: (state: TurnState) =>
        state.turnOrder[state.turnIdx] === seat.playerId
          ? ({ type: "PLAY", playerId: seat.playerId } as TurnInput)
          : null,
    }),
    currentTurnPlayerId: (state) => state.turnOrder[state.turnIdx] ?? null,
  };
}

describe("turn-based bot seats", () => {
  test("the runtime drives a bot's onTurn whenever the turn lands on it", async () => {
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "turnstub", seed: 7, hostId: "p1", hostName: "A",
      visibility: "PUBLIC", maxPlayers: 4, bots: ["EASY"],
    });
    const rt = new GameRuntime(makeTurnModule(), store, log, {
      disconnectGraceMs: 40, autoTick: false, botSchedulerTickMs: 1,
    });
    const room = (await rt.getOrCreateRoom("R1"))!;
    const ws = new FakeSocket();
    room.join("p1", "A", ws);
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    expect(room.state.phase).toBe("PLAYING");

    // Bot was seated first (constructor) so it owns the opening turn: the runtime
    // must play it without any human input.
    await sleep(30);
    const st1 = room.state as TurnState;
    expect(st1.played[0]).toBe("bot:R1:0");

    // Human plays; the turn returns to the bot, which finishes the game (4 plays).
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "PLAY" } }));
    await sleep(30);
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "PLAY" } }));
    await sleep(30);
    const st = room.state as TurnState;
    expect(st.played).toEqual(["bot:R1:0", "p1", "bot:R1:0", "p1"]);
    expect(st.phase).toBe("FINISHED");
    rt.stop();
  });
});
