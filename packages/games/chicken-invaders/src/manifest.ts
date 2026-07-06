import type { GameManifest } from "@ascii-game/shared-types";
import type { ChickenInvadersBalance } from "@ascii-game/shared-types/games/chicken-invaders";

// Balance sheet from docs/designs/chicken-invaders.md §4 — every constant the engine
// reads lives here (F-33) and is rendered into docs/GAMES.md by docgen.
export const manifest: GameManifest<ChickenInvadersBalance> = {
  config: {
    gameId: "chicken-invaders",
    gameTitle: "ASCII Shooter",
    gameType: "LOCKSTEP_REALTIME",
    tickRateHz: 60,
    maxPlayers: 4,
    minPlayersToStart: 1,
    maxRoomsAllowed: 500,
    mapDimensions: { x: 80000, y: 50000 }, // 80×50 cells (design §1)
    balance: {
      shipSpeedFixed: 750,
      shipYFixed: 46000,
      shipHitRadiusFixed: 2500,
      fireCooldownTicks: [16, 14, 12, 10],
      shotSpeedFixed: 1250,
      shotDamage: 1000,
      shotHitRadiusFixed: 3000,
      chickenBaseHp: 2000,
      chickenHpPerWave: 500,
      formationCols: 8,
      formationRows: 3,
      slotSpacingXFixed: 8000,
      slotSpacingYFixed: 5000,
      swayAmplitudeFixed: 8000,
      swayPeriodTicks: 480,
      descentPerTickFixed: 10,
      descentMaxFixed: 12000,
      wheelRadiusFixed: 6000,
      wheelPeriodTicks: 720,
      divePeriodTicks: 300,
      diveDepthFixed: 25000,
      eggFallSpeedFixed: 400,
      dropRatesPermille: { gift: 120, food: 300, missile: 40 },
      dropFallSpeedFixed: 300,
      dropPickupRadiusFixed: 3000,
      missileDamage: 10000,
      bossYFixed: 12000,
      bossHitRadiusFixed: 6000,
      shieldTicks: 240,       // 4 s invulnerability (guns stay hot)
      foodPerMissile: 12,     // every 12 food → +1 missile
      foodPerLife: 40,        // every 40 food → +1 life
      livesMax: 6,
      missilesMax: 5,
      livesStart: 3,
      respawnTicks: 120,
      waveGraceTicks: 180,
      scoreTable: { chicken: 100, boss: 5000, food: 50, miniBoss: 2000 },

      // Campaign difficulty curves (apply the product formulas exactly).
      campaignLevels: 100,
      hpCurve: { linPermille: 150, quadPermille: 2 },     // 1 + 0.15ΔL + 0.002ΔL²
      speedCurve: { linPermille: 30, capPermille: 2500 }, // 1 + 0.03ΔL, cap ×2.5
      rateCurve: { linPermille: 20 },                     // /(1 + 0.02ΔL) ≈ ×(1+0.02ΔL) fire density
      minEnemyFireCooldownTicks: 30,                      // 0.5 s at 60 Hz (boss floor)
      eggRateMicroBase: 1500,                             // 1.5‰ per chicken per tick
      eggRateMicroCap: 7500,
      eggFallLevelCouplingPermille: 500,                  // eggs speed up at half the enemy rate
      coopHpPerExtraPlayerPermille: 350,                  // +35% enemy hp per extra living player

      // Enemy kinds (index = kind id): GRUNT, SWARM, TANK, DIVER, SHOOTER, PHANTOM.
      enemyKinds: [
        { hpPermille: 1000, firePermille: 1000, score: 100 },                          // 0 GRUNT
        { hpPermille: 500, firePermille: 1200, score: 80 },                            // 1 SWARM
        { hpPermille: 3000, firePermille: 500, score: 250 },                           // 2 TANK
        { hpPermille: 800, firePermille: 800, score: 150 },                            // 3 DIVER
        { hpPermille: 1200, firePermille: 1400, score: 200, aimedVxMaxFixed: 450 },    // 4 SHOOTER
        { hpPermille: 900, firePermille: 1000, score: 180 },                           // 5 PHANTOM
      ],
      kindIntroLevels: { swarm: 3, tank: 4, diver: 7, shooter: 13, phantom: 21 },
      kindRampDivisors: { swarm: 5, tank: 6, diver: 7, shooter: 8, phantom: 10 },
      phantomVisibleTicks: 120,
      phantomHiddenTicks: 60,

      // Segmented ASCII bosses.
      miniBossEveryNLevels: 5,
      mainBossEveryNLevels: 10,
      miniBossHpMultPermille: 5000,
      mainBossHpMultPermille: 15000,
      miniBossFireBaseTicks: 72,
      mainBossFireBaseTicks: 90,
      mainBossBurstSize: 3,
      mainBossBurstGapTicks: 8,
      mainBossEnrageCooldownPermille: 750,
      mainBossEnrageSpeedPermille: 1250,
      mainBossSpreadCount: 7,
      mainBossSpreadVxStepFixed: 300,
      bossAimedVxMaxFixed: 600,
      miniBossEscortRows: 1,
      bossSegCols: 7,
      bossSegRows: 3,
      bossErosionPermille: 700,
      bossWeakHitPermille: 2500,
      bossBodyHitPermille: 600,

      // Weapons (arrays indexed by level−1) + overheat. DPS is tuned comparable
      // across types; roles differ (spread = sweep, laser = boss/column, tesla =
      // auto-aim comfort). heatPerShot is per volley in permille of the 1000 gauge.
      weapons: {
        BLASTER: {
          damage: [1000, 1000, 1000, 1000], cooldown: [16, 14, 12, 10],
          heatPerShot: [60, 60, 70, 70], pellets: [1, 2, 3, 5], offsetStepFixed: 1200,
        },
        SPREAD: {
          damage: [650, 650, 700, 700], cooldown: [16, 14, 12, 10],
          heatPerShot: [90, 90, 100, 100], pellets: [3, 4, 5, 6], vxStepFixed: 350,
        },
        LASER: {
          damage: [1300, 1800, 2400, 3000], cooldown: [14, 14, 12, 12],
          heatPerShot: [120, 120, 130, 130], pierce: [2, 2, 3, 4], vyFixed: 2500,
        },
        TESLA: {
          damage: [1000, 1050, 1100, 1200], cooldown: [16, 16, 14, 14],
          // Range covers the full vertical span (ship y≈46k → formations y≈8k) so
          // the auto-aim actually reaches fresh formations, not just descended ones.
          heatPerShot: [80, 80, 90, 90], chain: [1, 2, 3, 4], rangeFixed: 40000, chainRadiusFixed: 14000,
        },
      },
      heatCoolPerTick: 6,                     // full gauge bleeds off in ~2.8 s
      overheatLockTicks: 150,                 // 2.5 s lockout when the gun overheats
      playerDamageLevelPermillePerLevel: 12,  // +1.2 % damage per level (curve knob)

      // Bonus rounds.
      bonusDurationTicks: 1200,         // 20 s
      meteorSpawnBaseTicks: 90,
      meteorHpPermille: 1500,
      meteorFallSpeedFixed: 550,
      meteorHitRadiusFixed: 3000,
      meteorVxJitterFixed: 200,
      meteorDropRatesPermille: { gift: 40, food: 700, missile: 0 },
      giftRainPeriodTicks: 40,
      giftRainRatesPermille: { gift: 350, food: 450, missile: 100, shield: 100 },
    },
    botSupport: {
      maxBots: 3,
      // Wingman tiers (docs/BOTS.md §2.4): dodge permille 300→990, aim jitter
      // shrinks, cadence quickens. Tier ≥ 2 also spends missiles under pressure.
      profiles: {
        EASY: {
          reactionDelayTicks: 30, actionsPerSecondFixed: 2000, mistakeRatePermille: 300,
          aimJitterFixed: 4000, strategyTier: 0, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        MEDIUM: {
          reactionDelayTicks: 16, actionsPerSecondFixed: 4000, mistakeRatePermille: 150,
          aimJitterFixed: 2000, strategyTier: 1, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        HARD: {
          reactionDelayTicks: 8, actionsPerSecondFixed: 6000, mistakeRatePermille: 50,
          aimJitterFixed: 1000, strategyTier: 2, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
        INSANE: {
          reactionDelayTicks: 4, actionsPerSecondFixed: 8000, mistakeRatePermille: 0,
          aimJitterFixed: 250, strategyTier: 3, lookaheadDepth: 0,
          thinkDelayTicksMin: 0, thinkDelayTicksMax: 0,
        },
      },
    },
    seedPolicy: "RANDOM_PER_ROOM",
    persistence: "EPHEMERAL",
    // Held-state inputs send ~2–4 frames per gesture, but gesture storms (rapid
    // dir flicks + MOVE_TO + missile taps) need headroom over the 5/s default.
    inputPolicy: { ratePerSecond: 10, burst: 20 },
    // Local level-checkpoint capability (4B-4): the lobby offers "start from
    // level N" up to this cap, per player name (RAM checkpoint).
    checkpoint: { maxStartLevel: 100 },
    // Difficulty-preset capability (4B+): the lobby offers Dễ/Thường/Khó; the
    // engine reads gameOptions.difficulty (NORMAL = the reference tuning).
    supportsDifficulty: true,
    // Seed-challenge capability (4B++): the lobby offers daily/weekly challenges
    // (shared server-derived seed) and a dedicated challenge leaderboard.
    supportsChallenge: true,
    // Replay capability (4B++): rooms record their input log and persist a replay
    // on FINISH, watchable by re-simulating the deterministic engine.
    supportsReplay: true,
  },
  docs: {
    description:
      "ASCII Shooter (inspired by Chicken Invaders): a 100-level fixed-shooter campaign. "
      + "Alien formations sweep overhead in SWAY/WHEEL/DIVE patterns, six enemy kinds ramp "
      + "in, a mini-boss every 5th level and a segmented main boss every 10th (its weak "
      + "point drifts as it loses parts), with bonus rounds between. Four upgradeable "
      + "weapons with an overheat gauge; co-op 1–4, mobile joystick + desktop mouse/keyboard.",
    controls: [
      { input: "A/D hoặc ←/→ (giữ phím)", action: "Di chuyển tàu", device: "desktop" },
      { input: "Di chuột trên màn chơi", action: "Tàu bay theo con trỏ", device: "desktop" },
      { input: "Giữ chuột trái / Space", action: "Bắn liên tục", device: "desktop" },
      { input: "Chuột phải / M", action: "Phóng tên lửa (quét sạch trứng, nổ toàn màn hình)", device: "desktop" },
      { input: "Cần điều khiển (góc trái)", action: "Di chuyển — tự động bắn khi đang chạm", device: "touch" },
      { input: "Kéo ngón tay trên màn chơi", action: "Tàu bay theo ngón tay", device: "touch" },
      { input: "Nút TÊN LỬA (góc phải)", action: "Phóng tên lửa", device: "touch" },
    ],
    status: "Implemented",
  },
  // ZzFX parameter arrays (ROADMAP 4B-8) — the client triggers these by channel on
  // state changes. Tuned to be short and retro; tweak freely (data only).
  sounds: {
    shoot: [0.3, 0.05, 440, 0, 0.01, 0.05, 1, 1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6, 0.01],
    explode: [0.5, 0.1, 120, 0.01, 0.05, 0.2, 4, 1.2, 0, 0, 0, 0, 0, 1.5, 0, 0.3, 0, 0.5, 0.05],
    bossHit: [0.5, 0.1, 90, 0, 0.06, 0.15, 2, 0.8, -3, 0, 0, 0, 0, 0.4, 0, 0.2, 0, 0.6, 0.04],
    pickup: [0.4, 0, 660, 0, 0.05, 0.12, 0, 1.8, 0, 0, 220, 0.03, 0, 0, 0, 0, 0, 0.6],
    overheat: [0.4, 0.1, 200, 0, 0.02, 0.2, 4, 2, 0, -20, 0, 0, 0, 1, 0, 0.5, 0, 0.4, 0.03],
    hit: [0.5, 0.1, 180, 0, 0.02, 0.15, 3, 1.5, -5, 0, 0, 0, 0, 1.2, 0, 0.4, 0, 0.4, 0.03],
    victory: [0.5, 0, 523, 0.02, 0.3, 0.4, 0, 1.5, 0, 0, 392, 0.08, 0.1, 0, 0, 0, 0, 0.6, 0.1],
    defeat: [0.5, 0, 196, 0.02, 0.2, 0.5, 1, 1.2, -4, 0, 0, 0, 0, 0, 0, 0.1, 0, 0.5, 0.1],
  },
  sprites: {
    SHIP: { text: "/-A-\\", color: "#33FFFF" },
    SHIP_RESPAWN: { text: "/-A-\\", color: "#555555" },
    SHIP_GHOST: { text: "/-A-\\", color: "#AA88FF" }, // ghost-race pace marker (4B++)
    // Enemy kinds — all ASCII aliens (GRUNT/SWARM/TANK/DIVER/SHOOTER/PHANTOM).
    CHICKEN: { text: "/oo\\\n\\--/", color: "#66FF66", frames: ["/oo\\\n\\--/", "\\oo/\n/--\\"] }, // GRUNT alien
    SWARM: { text: ".oo.", color: "#AAFF33", frames: [".oo.", "'oo'"] },
    TANK: { text: "[==]\n<##>", color: "#FF8833", frames: ["[==]\n<##>", "<##>\n[==]"] },
    DIVER: { text: "\\vv/", color: "#33FFAA", frames: ["\\vv/", "/vv\\"] },
    SHOOTER: { text: "{oo}", color: "#FF5599", frames: ["{oo}", "}oo{"] },
    PHANTOM: { text: "(~~)", color: "#AA88FF", frames: ["(~~)", "(--)"] },
    EGG: { text: "*", color: "#FF66FF" }, // alien plasma bolt
    SHOT: { text: "|", color: "#33FF33" },
    METEOR: { text: "*#*", color: "#BBBBBB", frames: ["*#*", "#*#"] },
    MISSILE_DROP: { text: "!", color: "#FF9933" },
    FOOD: { text: "&", color: "#FF9966" },
    GIFT: { text: "?", color: "#FF33FF" },
    SHIELD_DROP: { text: "O", color: "#33CCFF" },
    // Boss segment tile (the client draws a live grid of these; destroyed segments
    // are skipped and the weak segment flashes).
    BOSS_SEG: { text: "#", color: "#FF3333" },
    BOSS_WEAK: { text: "@", color: "#FFEE33" },
    BOSS: {
      text: "@WWW@\nWWWWW\n@WWW@",
      color: "#FF3333",
      frames: ["@WWW@\nWWWWW\n@WWW@", "WWWWW\n@WWW@\nWWWWW"],
    },
  },
};
