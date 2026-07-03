// HMAC-signed guest tokens (docs/FOUNDATION.md §4.3, lands ROADMAP 1.3 / old P1.1).
// No accounts, no database: the lobby signs {playerId, username, roomId, exp}; workers
// verify on WS upgrade. Identity comes ONLY from the token (F-11, STANDARDS §8).

import { createHmac, timingSafeEqual } from "node:crypto";

export interface GuestTokenPayload {
  playerId: string;
  username: string;
  roomId: string;
  exp: number; // unix ms
}

const b64url = (buf: Buffer): string =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function sign(payloadB64: string, secret: string): string {
  return b64url(createHmac("sha256", secret).update(payloadB64).digest());
}

export function issueGuestToken(payload: GuestTokenPayload, secret: string): string {
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  return `${payloadB64}.${sign(payloadB64, secret)}`;
}

/** Returns the payload iff signature and expiry check out and the room matches. */
export function verifyGuestToken(token: string, secret: string, expectedRoomId: string): GuestTokenPayload | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(payloadB64, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as GuestTokenPayload;
    if (typeof payload.playerId !== "string" || typeof payload.roomId !== "string") return null;
    if (payload.roomId !== expectedRoomId) return null;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
