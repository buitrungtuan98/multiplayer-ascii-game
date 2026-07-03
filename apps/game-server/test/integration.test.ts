import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { zombieServer } from "@ascii-game/game-zombie-invasion/engine";
import { MemoryRoomStore, issueGuestToken } from "@ascii-game/server-runtime";
import { startGameServer, type GameServerHandle } from "../src/server";

const SECRET = "test-secret";
let handle: GameServerHandle;
let store: MemoryRoomStore;

beforeAll(() => {
  store = new MemoryRoomStore();
  store.metas.set("ROOM1", {
    gameId: "zombie-invasion", seed: 777, hostId: "host1", hostName: "Host",
    visibility: "PUBLIC", maxPlayers: 4, bots: [],
  });
  handle = startGameServer({
    module: zombieServer,
    port: 0,
    store,
    secret: SECRET,
    runtime: { disconnectGraceMs: 80 },
  });
});

afterAll(() => handle.stop());

function token(playerId: string, roomId: string, opts: { exp?: number; secret?: string } = {}): string {
  return issueGuestToken(
    { playerId, username: playerId, roomId, exp: opts.exp ?? Date.now() + 60_000 },
    opts.secret ?? SECRET,
  );
}

function connect(roomId: string, tok: string): Promise<{ ws: WebSocket; frames: any[] }> {
  return new Promise((resolve, reject) => {
    const frames: any[] = [];
    const ws = new WebSocket(`ws://localhost:${handle.port}/ws-connect?room=${roomId}&token=${encodeURIComponent(tok)}`);
    ws.onmessage = (ev) => frames.push(JSON.parse(ev.data as string));
    ws.onopen = () => resolve({ ws, frames });
    ws.onerror = () => reject(new Error("connect failed"));
  });
}

const until = async (pred: () => boolean, ms = 3000): Promise<void> => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise(r => setTimeout(r, 10));
  }
};

describe("generic worker end-to-end (zombie module, real WebSockets)", () => {
  test("forged, expired, and wrong-room tokens are rejected before upgrade", async () => {
    const bad = await fetch(`http://localhost:${handle.port}/ws-connect?room=ROOM1&token=nope`);
    expect(bad.status).toBe(401);
    const expired = await fetch(`http://localhost:${handle.port}/ws-connect?room=ROOM1&token=${encodeURIComponent(token("p1", "ROOM1", { exp: Date.now() - 1 }))}`);
    expect(expired.status).toBe(401);
    const wrongRoom = await fetch(`http://localhost:${handle.port}/ws-connect?room=ROOM1&token=${encodeURIComponent(token("p1", "OTHER"))}`);
    expect(wrongRoom.status).toBe(401);
    const unknownRoom = await fetch(`http://localhost:${handle.port}/ws-connect?room=GHOST&token=${encodeURIComponent(token("p1", "GHOST"))}`);
    expect(unknownRoom.status).toBe(404);
  });

  test("full session: join → roster → host START → ticks → input applies → GC on leave", async () => {
    const host = await connect("ROOM1", token("host1", "ROOM1"));
    await until(() => host.frames.some(f => f.t === "ROSTER"));
    expect(host.frames.find(f => f.t === "STATE").state.phase).toBe("LOBBY");

    const guest = await connect("ROOM1", token("p2", "ROOM1"));
    await until(() => guest.frames.some(f => f.t === "STATE"));

    // Non-host START refused
    guest.ws.send(JSON.stringify({ t: "START" }));
    await until(() => guest.frames.some(f => f.t === "ERROR" && f.code === "NOT_HOST"));

    // Host START → PHASE PLAYING → ticks stream
    host.ws.send(JSON.stringify({ t: "START" }));
    await until(() => host.frames.some(f => f.t === "PHASE" && f.phase === "PLAYING"));
    await until(() => host.frames.filter(f => f.t === "STATE" && f.tick > 3).length > 0);
    const ticks = host.frames.filter(f => f.t === "STATE").map(f => f.tick);
    expect(ticks[ticks.length - 1]).toBeGreaterThan(ticks[0]);

    // Input applies (identity from token: hero id === playerId)
    const x0 = host.frames.filter(f => f.t === "STATE").pop()!.state.entities
      .find((e: any) => e.id === "host1").x;
    host.ws.send(JSON.stringify({ t: "INPUT", d: { type: "MOVE", dirX: 1, dirY: 0 } }));
    await until(() => {
      const last = host.frames.filter(f => f.t === "STATE").pop();
      return last && last.state.entities.find((e: any) => e.id === "host1").x > x0;
    });

    // Leave: both close → grace expiry → store GC
    host.ws.close();
    guest.ws.close();
    await until(() => store.deleted.includes("ROOM1"), 4000);
    expect(handle.runtime.rooms.size).toBe(0);
  });
});
