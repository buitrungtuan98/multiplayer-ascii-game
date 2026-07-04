// The GameManifest is the keystone of the foundation (docs/FOUNDATION.md §2): one
// per-game declaration that the runtime executes, the lobby validates against, the
// client renders from, and docgen documents. Data-only — safe on server and client.

export type GamePhase = 'LOBBY' | 'STARTING' | 'PLAYING' | 'FINISHED';
export type SeedPolicy = 'RANDOM_PER_ROOM' | 'FIXED_DEBUG';
export type PersistencePolicy = 'EPHEMERAL' | 'REDIS_SNAPSHOT';

export type BotDifficulty = 'EASY' | 'MEDIUM' | 'HARD' | 'INSANE';

/** Human-facing game difficulty preset (ROADMAP 4B+). NORMAL is the reference
 *  tuning; EASY/HARD apply integer/permille multipliers inside the engine.
 *  NORMAL is the identity path, so the golden master is unaffected. */
export type GameDifficulty = 'EASY' | 'NORMAL' | 'HARD';

/** Seed-challenge window (ROADMAP 4B++). Everyone who plays the same day's/week's
 *  challenge gets one server-derived seed → the same enemy/drop sequence, so scores
 *  are directly comparable. Engine unchanged (seed is already an input). */
export type ChallengePeriod = 'DAILY' | 'WEEKLY';

/** Difficulty = data (docs/BOTS.md §1.3). All values integer / fixed-point (×1000). */
export interface BotDifficultyProfile {
  reactionDelayTicks: number;      // bot re-plans every N ticks
  actionsPerSecondFixed: number;   // APS cap ×1000 (2500 = 2.5 actions/s), token bucket
  mistakeRatePermille: number;     // 0..1000: chance per decision to take a random LEGAL action
  aimJitterFixed: number;          // max ± fixed-point offset applied to targeted coordinates
  strategyTier: number;            // 0..3: index into scripted strategy tables
  lookaheadDepth: number;          // plies of simulated update (turn-based)
  thinkDelayTicksMin: number;      // turn-based humanizing delay in scheduler ticks (never wall clock)
  thinkDelayTicksMax: number;
}

export interface GameConfig<TBalance = Record<string, number>> {
  gameId: string;
  gameTitle: string;
  gameType: 'TURN_BASED' | 'LOCKSTEP_REALTIME';
  tickRateHz: number;               // 0 ⇒ event-driven (turn-based)
  maxPlayers: number;
  minPlayersToStart: number;
  maxRoomsAllowed: number;
  mapDimensions?: { x: number; y: number };  // fixed-point (×1000)
  balance: TBalance;                // typed per game; delivered to the engine via RoomInitConfig
  botSupport?: {
    maxBots: number;
    profiles: Partial<Record<BotDifficulty, BotDifficultyProfile>>;
  };
  seedPolicy: SeedPolicy;
  persistence: PersistencePolicy;
  turnTimerMs?: number;             // TURN_BASED only
  /** Level-checkpoint capability (ROADMAP 4B-1): declaring it lets the lobby offer
   *  "start from level N" and validate CreateRoomPayload.options.startLevel. */
  checkpoint?: { maxStartLevel: number };
  /** Difficulty-preset capability (ROADMAP 4B+): declaring it lets the lobby offer
   *  Dễ/Thường/Khó and validate CreateRoomPayload.options.difficulty. The engine
   *  reads gameOptions.difficulty; NORMAL is the reference (identity) path. */
  supportsDifficulty?: boolean;
  /** Seed-challenge capability (ROADMAP 4B++): declaring it lets the lobby offer
   *  daily/weekly challenges (shared server-derived seed) and a challenge board. */
  supportsChallenge?: boolean;
  /** Replay capability (ROADMAP 4B++): declaring it makes the room record its input
   *  log and persist a replay on FINISH, watchable by re-simulating the engine. */
  supportsReplay?: boolean;
  /** Per-connection input budget; the worker maps it onto the runtime token bucket.
   *  Omitted ⇒ the runtime default ({ burst: 10, ratePerSecond: 5 }). */
  inputPolicy?: { ratePerSecond: number; burst: number };
}

/** docgen source (docs/FOUNDATION.md §7). `device` scopes a control row to one
 *  input modality; absent = 'all' (ROADMAP 4B-1). */
export interface GameDocsMeta {
  description: string;
  controls: { input: string; action: string; device?: 'desktop' | 'touch' | 'all' }[];
  status: 'Implemented' | 'Partial' | 'Planned' | 'Broken' | 'Deprecated';
}

export type SpriteManifest = Record<string, {
  text: string;
  color: string;
  font?: string;
  frames?: string[];                // animation frames (text variants)
}>;

export interface GameManifest<TBalance = Record<string, number>> {
  config: GameConfig<TBalance>;
  docs: GameDocsMeta;
  sprites: SpriteManifest;
  /** Data-driven SFX (ROADMAP 4B-8): ZzFX parameter arrays keyed by sound id.
   *  The client SoundManager plays them; docgen and the server ignore them. */
  sounds?: Record<string, number[]>;
}

/** Per-room options chosen at create time (ROADMAP 4B-1): lobby-validated,
 *  stored as ONE JSON field in the room's Redis hash, threaded verbatim to the
 *  engine, which clamps defensively. Never trust it raw. */
export interface GameRoomOptions {
  /** 1-based campaign level to start from; only accepted when config.checkpoint is declared. */
  startLevel?: number;
  /** Difficulty preset; only accepted when config.supportsDifficulty is declared.
   *  Omitted / NORMAL ⇒ the reference tuning (engine identity path). */
  difficulty?: GameDifficulty;
  /** Seed challenge; only accepted when config.supportsChallenge is declared. When
   *  set, the lobby derives a shared seed from the day/week and forces the
   *  comparable-run defaults (level 1, NORMAL) — startLevel/difficulty are ignored. */
  challenge?: ChallengePeriod;
}

/** GameRoomConfig v2 — everything an engine needs to build a room deterministically. */
export interface RoomInitConfig<TBalance = Record<string, number>> {
  roomId: string;
  gameId: string;
  maxPlayers: number;
  minPlayersToStart: number;
  seed: number;
  balance: TBalance;
  mapDimensions?: { x: number; y: number };
  gameOptions?: GameRoomOptions;
}
