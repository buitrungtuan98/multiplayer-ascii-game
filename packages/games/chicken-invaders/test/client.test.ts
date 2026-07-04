import { describe, expect, test } from "bun:test";
import { chickenInvadersClient } from "../src/client";
import type { ChickenInvadersStateV3, ChickenPlayer } from "@ascii-game/shared-types/games/chicken-invaders";

// extractGhostTrack only reads seats + players, so minimal fixtures suffice.
const seat = (playerId: string, kind: "HUMAN" | "BOT") =>
  ({ seatId: 0, playerId, username: playerId, kind, connected: true });
const player = (playerId: string, x: number, score: number, lives: number) =>
  ({ playerId, x, score, lives } as ChickenPlayer);
const st = (seats: ReturnType<typeof seat>[], players: ChickenPlayer[]) =>
  ({ seats, players } as unknown as ChickenInvadersStateV3);

describe("extractGhostTrack (ROADMAP 4B++ ghost-race)", () => {
  test("projects the top-scoring HUMAN seat, ignoring higher-scoring bots", () => {
    const seats = [seat("h1", "HUMAN"), seat("b1", "BOT")];
    const track = chickenInvadersClient.extractGhostTrack!([
      st(seats, [player("h1", 1000, 0, 3), player("b1", 2000, 999, 3)]),
      st(seats, [player("h1", 1500, 50, 3), player("b1", 2500, 1500, 3)]),
    ]);
    expect(track.length).toBe(2);
    expect(track[0]).toEqual({ x: 1000, score: 0, alive: true });   // h1, not the bot
    expect(track[1]).toEqual({ x: 1500, score: 50, alive: true });
  });

  test("picks the higher-scoring human when a run is co-op", () => {
    const seats = [seat("a", "HUMAN"), seat("b", "HUMAN")];
    const track = chickenInvadersClient.extractGhostTrack!([
      st(seats, [player("a", 100, 30, 3), player("b", 900, 80, 3)]),   // b outscores a at the end
    ]);
    expect(track[0]).toEqual({ x: 900, score: 80, alive: true });
  });

  test("a dead-but-present ghost step is not alive yet keeps its (frozen) score", () => {
    const seats = [seat("h1", "HUMAN")];
    const track = chickenInvadersClient.extractGhostTrack!([
      st(seats, [player("h1", 1000, 100, 2)]),
      st(seats, [player("h1", 1200, 300, 0)]),   // out of lives
    ]);
    expect(track[0]).toEqual({ x: 1000, score: 100, alive: true });
    expect(track[1]).toEqual({ x: 1200, score: 300, alive: false });
  });

  test("no human seat ⇒ no ghost", () => {
    expect(chickenInvadersClient.extractGhostTrack!([
      st([seat("b1", "BOT")], [player("b1", 500, 400, 3)]),
    ])).toEqual([]);
    expect(chickenInvadersClient.extractGhostTrack!([])).toEqual([]);
  });
});
