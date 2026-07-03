import { describe, expect, test } from "bun:test";
import { Topology, workerWsUrl } from "../src/topology";

describe("workerWsUrl", () => {
  test("dev (no origin): direct localhost worker port", () => {
    expect(workerWsUrl("uno")).toBe(`ws://localhost:${Topology.workers["uno"]}/ws-connect`);
  });

  test("https origin ⇒ wss through the gateway path", () => {
    expect(workerWsUrl("zombie-invasion", "https://game.example.com"))
      .toBe("wss://game.example.com/ws/zombie-invasion/ws-connect");
  });

  test("bare origin (no scheme) defaults to wss", () => {
    expect(workerWsUrl("uno", "game.example.com"))
      .toBe("wss://game.example.com/ws/uno/ws-connect");
  });

  test("http origin (local staging nginx) ⇒ ws, same path shape", () => {
    expect(workerWsUrl("uno", "http://localhost:8090"))
      .toBe("ws://localhost:8090/ws/uno/ws-connect");
  });

  test("one naming convention: worker service names match nginx upstreams", () => {
    for (const gameId of Object.keys(Topology.workers)) {
      expect(Topology.workerService(gameId)).toBe(`game-worker-${gameId}`);
    }
  });
});
