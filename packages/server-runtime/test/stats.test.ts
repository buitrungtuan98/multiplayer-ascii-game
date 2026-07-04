import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { PRNG } from "@ascii-game/core-math";
import { BaseGameEngine, canonicalSerialize, replayStates, type ServerGameModule } from "@ascii-game/game-engine-sdk";
import type {
  BaseGameState, BaseInput, GameManifest, RoomInitConfig, Seat,
} from "@ascii-game/shared-types";
import { StatsKeys, normalizeStatsName, periodStamps } from "@ascii-game/shared-types";
import {
  GameRuntime, MemoryRoomStore, createLogger, parseGameOptions, type RoomSocket,
} from "../src/index";

const log = createLogger("stats-test");

describe("shared stats contract", () => {
  test("periodStamps: Vietnam-local day/ISO-week/month for a known instant", () => {
    // 2026-07-04 01:30 UTC = 08:30 VN (UTC+7), a Saturday in ISO week 27.
    const stamps = periodStamps(new Date("2026-07-04T01:30:00Z"));
    expect(stamps.day).toBe("2026-07-04");
    expect(stamps.week).toBe("2026-W27");
    expect(stamps.month).toBe("2026-07");
    // 23:30 UTC has already rolled into the NEXT VN day.
    expect(periodStamps(new Date("2026-07-04T23:30:00Z")).day).toBe("2026-07-05");
  });

  test("periodStamps: ISO week-year boundary (Jan 1 belonging to the prior year's week)", () => {
    // 2027-01-01 is a Friday → ISO week 53 of 2026.
    expect(periodStamps(new Date("2027-01-01T05:00:00Z")).week).toBe("2026-W53");
  });

  test("normalizeStatsName trims, collapses, lowercases, strips colons, caps", () => {
    expect(normalizeStatsName("  Ngọc   Anh  ")).toBe("ngọc anh");
    expect(normalizeStatsName("a:b:c")).toBe("abc");
    expect(normalizeStatsName("x".repeat(40)).length).toBe(24);
    expect(normalizeStatsName("   ")).toBe("");
  });

  test("parseGameOptions: valid, corrupt, foreign, and trivial payloads", () => {
    expect(parseGameOptions(JSON.stringify({ startLevel: 12 }))).toEqual({ startLevel: 12 });
    expect(parseGameOptions(JSON.stringify({ startLevel: 1 }))).toBeUndefined(); // 1 = default
    expect(parseGameOptions(JSON.stringify({ startLevel: 2.5 }))).toBeUndefined();
    expect(parseGameOptions(JSON.stringify({ other: true }))).toBeUndefined();
    expect(parseGameOptions("{nope")).toBeUndefined();
    expect(parseGameOptions(undefined)).toBeUndefined();
    expect(parseGameOptions("")).toBeUndefined();
    // difficulty (4B+): EASY/HARD carried, NORMAL/garbage dropped, combined with startLevel
    expect(parseGameOptions(JSON.stringify({ difficulty: "HARD" }))).toEqual({ difficulty: "HARD" });
    expect(parseGameOptions(JSON.stringify({ difficulty: "EASY" }))).toEqual({ difficulty: "EASY" });
    expect(parseGameOptions(JSON.stringify({ difficulty: "NORMAL" }))).toBeUndefined(); // default
    expect(parseGameOptions(JSON.stringify({ difficulty: "INSANE" }))).toBeUndefined();
    expect(parseGameOptions(JSON.stringify({ startLevel: 5, difficulty: "HARD" })))
      .toEqual({ startLevel: 5, difficulty: "HARD" });
    // challenge (4B++): DAILY/WEEKLY carried; garbage dropped
    expect(parseGameOptions(JSON.stringify({ challenge: "DAILY" }))).toEqual({ challenge: "DAILY" });
    expect(parseGameOptions(JSON.stringify({ challenge: "WEEKLY" }))).toEqual({ challenge: "WEEKLY" });
    expect(parseGameOptions(JSON.stringify({ challenge: "MONTHLY" }))).toBeUndefined();
  });
});

describe("MemoryRoomStore stats semantics (mirror of Redis ZADD GT / monotonic SET)", () => {
  test("recordResults keeps each name's best score across all three periods", async () => {
    const store = new MemoryRoomStore();
    const now = new Date("2026-07-04T01:30:00Z");
    await store.recordResults("g1", [{ name: "Anna", score: 500 }], now);
    await store.recordResults("g1", [{ name: "anna", score: 300 }], now); // lower → ignored
    await store.recordResults("g1", [{ name: "ANNA", score: 900 }], now); // higher → wins
    const stamps = periodStamps(now);
    for (const period of ["day", "week", "month"] as const) {
      const board = store.boards.get(StatsKeys.leaderboard("g1", period, stamps[period]))!;
      expect(board.get("anna")).toBe(900);
      expect(board.size).toBe(1); // case-variants dedupe to one member
    }
  });

  test("recordResults with a challenge also ranks on the dedicated board (4B++)", async () => {
    const store = new MemoryRoomStore();
    const now = new Date("2026-07-04T01:30:00Z");
    await store.recordResults("g1", [{ name: "Duy", score: 700 }], now, "DAILY");
    const stamps = periodStamps(now);
    // The normal period boards still get it...
    expect(store.boards.get(StatsKeys.leaderboard("g1", "day", stamps.day))!.get("duy")).toBe(700);
    // ...plus the DAILY challenge board (keyed by the day stamp)...
    expect(store.boards.get(StatsKeys.challenge("g1", "DAILY", stamps.day))!.get("duy")).toBe(700);
    // ...but NOT the weekly challenge board.
    expect(store.boards.get(StatsKeys.challenge("g1", "WEEKLY", stamps.week))).toBeUndefined();
    // A non-challenge run writes no challenge board at all.
    await store.recordResults("g1", [{ name: "Lan", score: 400 }], now);
    expect(store.boards.get(StatsKeys.challenge("g1", "DAILY", stamps.day))!.get("lan")).toBeUndefined();
  });

  test("saveChallengeBest keeps each room's best score, GT semantics (4B++ ghost)", async () => {
    const store = new MemoryRoomStore();
    const stamp = "2026-07-04";
    await store.saveChallengeBest("g1", "DAILY", stamp, "ROOMA", 500, 172800);
    await store.saveChallengeBest("g1", "DAILY", stamp, "ROOMA", 300, 172800); // lower → ignored
    await store.saveChallengeBest("g1", "DAILY", stamp, "ROOMB", 900, 172800);
    const board = store.challengeBests.get(StatsKeys.challengeBest("g1", "DAILY", stamp))!;
    expect(board.get("ROOMA")).toBe(500);
    expect(board.get("ROOMB")).toBe(900); // ROOMB is the top → the ghost
  });

  test("saveCheckpoint is monotonic and ignores garbage", async () => {
    const store = new MemoryRoomStore();
    await store.saveCheckpoint("g1", "Bao", 5);
    await store.saveCheckpoint("g1", "bao", 3);   // lower → kept at 5
    await store.saveCheckpoint("g1", "bao", 9);
    await store.saveCheckpoint("g1", "bao", 1);   // < 2 → ignored
    await store.saveCheckpoint("g1", "bao", 2.5); // non-integer → ignored
    expect(store.checkpoints.get(StatsKeys.checkpoint("g1", "BAO"))).toBe(9);
  });
});

// ---- runtime threading: gameOptions + inputPolicy + finish-time capture ----------

interface StubState extends BaseGameState {
  score: number;
  level: number;
  over: boolean;
}
type StubInput = BaseInput & { type: "WIN" };

class StubEngine extends BaseGameEngine<StubState, StubInput, Record<string, number>> {
  protected initState(): Omit<StubState, keyof BaseGameState> {
    // Engines clamp gameOptions defensively — mirror that pattern here.
    const start = this.config.gameOptions?.startLevel ?? 1;
    return { score: 0, level: Math.max(1, Math.min(100, start)), over: false };
  }
  protected onPlayerJoin(): void {}
  protected onPlayerLeave(): void {}
  protected reduce(state: StubState, inputs: StubInput[], _t: number, _rng: PRNG): StubState {
    for (const _ of inputs) {
      state.score += 700;
      state.level += 4;
      state.over = true;
    }
    return state;
  }
  protected isGameOver(state: StubState): boolean {
    return state.over;
  }
}

function makeStatsModule(): ServerGameModule<StubState, StubInput, Record<string, number>> {
  const manifest: GameManifest = {
    config: {
      gameId: "statstub", gameTitle: "StatStub", gameType: "LOCKSTEP_REALTIME",
      tickRateHz: 30, maxPlayers: 4, minPlayersToStart: 1, maxRoomsAllowed: 10,
      balance: {}, seedPolicy: "RANDOM_PER_ROOM", persistence: "EPHEMERAL",
      checkpoint: { maxStartLevel: 100 },
      supportsReplay: true,
      inputPolicy: { ratePerSecond: 10, burst: 20 },
    },
    docs: { description: "stat stub", controls: [], status: "Implemented" },
    sprites: {},
  };
  return {
    manifest,
    createEngine: (c: RoomInitConfig<Record<string, number>>) => new StubEngine(c),
    inputSchema: z.object({
      type: z.literal("WIN"),
      playerId: z.string().default(""),
    }) as unknown as ServerGameModule<StubState, StubInput>["inputSchema"],
    extractResult: (state) =>
      state.seats.map(s => ({ playerId: s.playerId, score: state.score, level: state.level })),
  };
}

class NullSocket implements RoomSocket {
  send(): void {}
  close(): void {}
}

describe("runtime stats threading (ROADMAP 4B-1/4B-2)", () => {
  test("meta.gameOptions reaches RoomInitConfig and the engine", async () => {
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "statstub", seed: 7, hostId: "p1", hostName: "Chi",
      visibility: "PUBLIC", maxPlayers: 4, bots: [],
      gameOptions: { startLevel: 41 },
    });
    const rt = new GameRuntime(makeStatsModule(), store, log, { autoTick: false });
    const room = (await rt.getOrCreateRoom("R1"))!;
    expect((room.state as StubState).level).toBe(41);
    rt.stop();
  });

  test("manifest inputPolicy raises the per-connection budget (burst 20 > default 10)", async () => {
    const store = new MemoryRoomStore();
    const rt = new GameRuntime(makeStatsModule(), store, log, { autoTick: false, allowAdHocRooms: true });
    const room = (await rt.getOrCreateRoom("R1"))!;
    room.join("p1", "Chi", new NullSocket());
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    const before = rt.telemetry.rejectedInputsTotal;
    for (let i = 0; i < 15; i++) {
      room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "WIN" } }));
    }
    // Default bucket (10) would reject 5 of 15; the manifest burst of 20 rejects none.
    expect(rt.telemetry.rejectedInputsTotal).toBe(before);
    rt.stop();
  });

  test("FINISHED records human results into period boards and checkpoints; bots are dropped", async () => {
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "statstub", seed: 7, hostId: "p1", hostName: "Chi",
      visibility: "PUBLIC", maxPlayers: 4, bots: ["EASY"],
      gameOptions: { startLevel: 41 },
    });
    const module = makeStatsModule();
    module.manifest.config.botSupport = { maxBots: 1, profiles: {} };
    const rt = new GameRuntime(module, store, log, { autoTick: false });
    const room = (await rt.getOrCreateRoom("R1"))!;
    room.join("p1", "Chi Mai", new NullSocket());
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "WIN" } }));
    room.stepRealtime(); // reduce → over → FINISHED → recordResults
    expect(room.state.phase).toBe("FINISHED");
    await new Promise(r => setTimeout(r, 5));

    const stamps = periodStamps(new Date());
    const day = store.boards.get(StatsKeys.leaderboard("statstub", "day", stamps.day))!;
    expect(day.get("chi mai")).toBe(700);
    expect([...day.keys()].some(k => k.startsWith("bot_"))).toBe(false);
    expect(store.checkpoints.get(StatsKeys.checkpoint("statstub", "Chi Mai"))).toBe(45); // 41 + 4
    rt.stop();
  });

  test("replay records the input log and re-simulates to the identical final state (4B++)", async () => {
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "statstub", seed: 7, hostId: "p1", hostName: "Chi",
      visibility: "PUBLIC", maxPlayers: 4, bots: [],
      gameOptions: { startLevel: 41 },
    });
    const rt = new GameRuntime(makeStatsModule(), store, log, { autoTick: false });
    const room = (await rt.getOrCreateRoom("R1"))!;
    room.join("p1", "Chi", new NullSocket());
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.stepRealtime();                                                  // idle tick 0
    room.stepRealtime();                                                  // idle tick 1
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "WIN" } }));
    room.stepRealtime();                                                  // reduce → FINISHED → persistReplay
    expect(room.state.phase).toBe("FINISHED");
    const liveFinal = canonicalSerialize(room.state);
    await new Promise(r => setTimeout(r, 5));
    rt.stop();

    const recording = store.replays.get(StatsKeys.replay("statstub", "R1"))!;
    expect(recording).toBeDefined();
    expect(recording.seed).toBe(7);
    expect(recording.gameOptions).toEqual({ startLevel: 41 });
    expect(recording.truncated).toBeUndefined();
    // Re-simulate from seed + config + the input log alone (no stored per-frame state,
    // F-32) → the last rendered snapshot must byte-match the live final state.
    const config: RoomInitConfig<Record<string, number>> = {
      roomId: "R1", gameId: "statstub", maxPlayers: 4, minPlayersToStart: 1,
      seed: recording.seed, balance: {}, gameOptions: recording.gameOptions,
    };
    const states = replayStates((c) => new StubEngine(c), config, recording.frames);
    expect(states.length).toBe(3); // three realtime steps recorded
    expect(canonicalSerialize(states[states.length - 1])).toBe(liveFinal);
  });

  test("a challenge room's FINISH ranks the run for the ghost-race (4B++)", async () => {
    const store = new MemoryRoomStore();
    store.metas.set("R1", {
      gameId: "statstub", seed: 7, hostId: "p1", hostName: "Chi",
      visibility: "PUBLIC", maxPlayers: 4, bots: [],
      gameOptions: { challenge: "DAILY" },
    });
    const rt = new GameRuntime(makeStatsModule(), store, log, { autoTick: false });
    const room = (await rt.getOrCreateRoom("R1"))!;
    room.join("p1", "Chi", new NullSocket());
    room.handleFrame("p1", JSON.stringify({ t: "START" }));
    room.handleFrame("p1", JSON.stringify({ t: "INPUT", d: { type: "WIN" } }));
    room.stepRealtime(); // reduce → score 700 → FINISHED → recordResults + persistReplay
    expect(room.state.phase).toBe("FINISHED");
    await new Promise(r => setTimeout(r, 5));
    rt.stop();

    const stamps = periodStamps(new Date());
    const best = store.challengeBests.get(StatsKeys.challengeBest("statstub", "DAILY", stamps.day))!;
    expect(best).toBeDefined();
    expect(best.get("R1")).toBe(700);                 // this room ranked with its top score
    expect(store.replays.has(StatsKeys.replay("statstub", "R1"))).toBe(true); // ghost's replay persisted
  });
});
