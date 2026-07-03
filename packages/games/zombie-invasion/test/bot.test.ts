import { describe, expect, test } from "bun:test";
import { PRNG } from "@ascii-game/core-math";
import type { RoomInitConfig, SysInput, ZombieBalance, ZombieStateV2 } from "@ascii-game/shared-types";
import { createZombieBot } from "../src/bot";
import { ZombieEngine } from "../src/engine";
import { manifest } from "../src/manifest";

const CONFIG: RoomInitConfig<ZombieBalance> = {
  roomId: "t", gameId: "zombie-invasion",
  maxPlayers: 4, minPlayersToStart: 1, seed: 99,
  balance: manifest.config.balance,
  mapDimensions: manifest.config.mapDimensions,
};

function botRoom(): { engine: ZombieEngine; state: ZombieStateV2 } {
  const engine = new ZombieEngine(CONFIG);
  let state = engine.initialize();
  state = engine.update(state, [
    { type: "SYS_JOIN", playerId: "b0", username: "B", kind: "BOT" } as SysInput,
    { type: "SYS_START", playerId: "b0" },
  ], 0);
  return { engine, state };
}

function rigZombie(state: ZombieStateV2, x: number, y: number): void {
  state.spawnedThisWave = manifest.config.balance.baseWaveCount; // freeze spawning
  state.entities = state.entities.filter(e => e.kind !== "ZOMBIE");
  state.entities.push({ id: "zX", kind: "ZOMBIE", ownerId: null, x, y, hp: 20, state: "WALK" });
}

const seat = { seatId: 0, playerId: "b0", username: "B", kind: "BOT" as const, connected: true };

describe("zombie wingman bot", () => {
  test("shoots a zombie in range when the cooldown is ready (INSANE: no mistakes)", () => {
    const { state } = botRoom();
    const me = state.entities.find(e => e.id === "b0")!;
    rigZombie(state, me.x + 10000, me.y);
    const bot = createZombieBot(seat, "INSANE", CONFIG);
    // INSANE cadence = 2 ticks; tick 2 is a decision tick (stagger 0).
    const out = bot.onTick!(state, 2, PRNG.fromState(7));
    const shot = out.find(i => i.type === "SHOOT");
    expect(shot).toBeDefined();
    // Aim jitter ±250 around the target
    if (shot?.type === "SHOOT") {
      expect(Math.abs(shot.targetX - (me.x + 10000))).toBeLessThanOrEqual(250);
      expect(Math.abs(shot.targetY - me.y)).toBeLessThanOrEqual(250);
    }
  });

  test("kites away from a zombie inside the kite radius", () => {
    const { state } = botRoom();
    const me = state.entities.find(e => e.id === "b0")!;
    rigZombie(state, me.x + 4000, me.y); // 4 units — inside the 8-unit kite ring
    const bot = createZombieBot(seat, "HARD", CONFIG);
    const out = bot.onTick!(state, 4, PRNG.fromState(7)); // HARD cadence = 4
    const mv = out.find(i => i.type === "MOVE");
    expect(mv).toBeDefined();
    if (mv?.type === "MOVE") {
      expect(mv.dirX).toBe(-1); // away from the zombie on the +x side
    }
  });

  test("dead bots and off-cadence ticks emit nothing", () => {
    const { state } = botRoom();
    const me = state.entities.find(e => e.id === "b0")!;
    rigZombie(state, me.x + 10000, me.y);
    const bot = createZombieBot(seat, "EASY", CONFIG);
    expect(bot.onTick!(state, 7, PRNG.fromState(7))).toEqual([]); // 7 % 15 !== 0
    me.state = "DEAD";
    expect(bot.onTick!(state, 15, PRNG.fromState(7))).toEqual([]);
  });

  test("bot inputs pass the engine's validation gate over a live run", () => {
    const { engine, state: s0 } = botRoom();
    let state = s0;
    const bot = createZombieBot(seat, "MEDIUM", CONFIG);
    const prng = PRNG.fromState(4242);
    for (let tick = 1; tick <= 300 && state.phase === "PLAYING"; tick++) {
      const inputs = bot.onTick!(state, tick, prng) ?? [];
      for (const input of inputs) {
        input.playerId = "b0";
        expect(engine.validateInput({ playerId: "b0", username: "" }, input, state)).toBe(true);
      }
      state = engine.update(state, inputs, tick);
    }
    // The wingman actually fights: wave-1 zombies died on its watch.
    expect(state.kills["b0"] ?? 0).toBeGreaterThan(0);
  });
});
