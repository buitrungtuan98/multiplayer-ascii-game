// RAM-backed stats contract (ROADMAP 4B-2): play counters, day/week/month
// leaderboards, and name-keyed level checkpoints. Both writers (the worker via
// server-runtime's RoomStore) and readers (the lobby's GET endpoints) build keys
// from THIS module so the schema cannot drift. Everything lives in the existing
// in-memory Redis — data intentionally resets when it restarts (decision log
// 2026-07-04). This is coordination state, not engine state: wall-clock use is
// fine here and forbidden in engines.

export type LeaderboardPeriod = 'day' | 'week' | 'month';

/** One row of a period leaderboard (lobby GET /api/leaderboard). */
export interface LeaderboardRow {
  name: string;
  score: number;
}

/** What a game's ServerGameModule.extractResult returns per player at FINISHED.
 *  The runtime resolves playerId → seat username and drops bot seats. */
export interface GameResultEntry {
  playerId: string;
  score: number;
  /** 1-based campaign level/wave reached, if the game has that notion. */
  level?: number;
}

/** Vietnam local time; the product's day/week/month boundaries follow it. */
export const STATS_TZ_OFFSET_MINUTES = 7 * 60;

export const LEADERBOARD_TTL_SECONDS: Record<LeaderboardPeriod, number> = {
  day: 2 * 86400,
  week: 8 * 86400,
  month: 32 * 86400,
};

export const CHECKPOINT_TTL_SECONDS = 30 * 86400;

/** Leaderboard names are seat usernames, capped defensively for key/member hygiene. */
export const MAX_STATS_NAME_LENGTH = 24;

/** Canonical form of a player name for keying (checkpoints) and deduping
 *  (leaderboard members): trimmed, whitespace collapsed, lowercased, colon-free
 *  (":" is the key separator), capped. Returns "" for unusable names. */
export function normalizeStatsName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/:/g, '')
    .toLowerCase()
    .slice(0, MAX_STATS_NAME_LENGTH);
}

/** Period stamps for "now", at the product timezone (default Vietnam, UTC+7):
 *  day `YYYY-MM-DD` · ISO week `YYYY-Www` · month `YYYY-MM`. */
export function periodStamps(
  now: Date,
  tzOffsetMinutes: number = STATS_TZ_OFFSET_MINUTES,
): Record<LeaderboardPeriod, string> {
  const local = new Date(now.getTime() + tzOffsetMinutes * 60_000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');

  // ISO-8601 week number: Thursday of the current week decides the week-year.
  const thursday = new Date(Date.UTC(y, local.getUTCMonth(), local.getUTCDate()));
  const dayOfWeek = thursday.getUTCDay() || 7; // Mon=1..Sun=7
  thursday.setUTCDate(thursday.getUTCDate() + 4 - dayOfWeek);
  const weekYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(weekYear, 0, 1));
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);

  return {
    day: `${y}-${m}-${d}`,
    week: `${weekYear}-W${String(week).padStart(2, '0')}`,
    month: `${y}-${m}`,
  };
}

export const StatsKeys = {
  /** INCR'd whenever a player actually enters a room (create/join success). */
  plays: (gameId: string): string => `plays:${gameId}`,
  /** Sorted set, member = display name, ZADD GT keeps each name's best score. */
  leaderboard: (gameId: string, period: LeaderboardPeriod, stamp: string): string =>
    `lb:${gameId}:${period.charAt(0)}:${stamp}`,
  /** Dedicated seed-challenge board (ROADMAP 4B++): same ZADD-GT semantics as
   *  `leaderboard`, but scoped to the shared-seed field for a day/week stamp so
   *  challenge runs rank only against each other. `kind` = 'DAILY' | 'WEEKLY'. */
  challenge: (gameId: string, kind: string, stamp: string): string =>
    `cl:${gameId}:${kind.charAt(0).toLowerCase()}:${stamp}`,
  /** Best challenge RUN pointer (ROADMAP 4B++ ghost-race): ZSET member=roomId
   *  score=run's top human score, per (game, kind, stamp). The top member's replay
   *  is the day's/week's pace ghost. Distinct from `challenge` (per-name board). */
  challengeBest: (gameId: string, kind: string, stamp: string): string =>
    `clb:${gameId}:${kind.charAt(0).toLowerCase()}:${stamp}`,
  /** Highest campaign level reached by this (normalized) player name. */
  checkpoint: (gameId: string, name: string): string =>
    `cp:${gameId}:${normalizeStatsName(name)}`,
  /** Persisted replay for a finished room (ROADMAP 4B++), TTL'd like a board. */
  replay: (gameId: string, roomId: string): string => `rp:${gameId}:${roomId}`,
};
