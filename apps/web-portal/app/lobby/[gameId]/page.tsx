"use client";

import React, { useState, useEffect } from 'react';
import { Terminal, Globe, Server, Lock, Bot, Trophy, Flag } from 'lucide-react';
import { AsciiBox, AsciiButton } from '@ascii-game/ui-ascii';
import { BotDifficulty, type ChallengePeriod, type GameDifficulty, RoomMetadata, type LeaderboardPeriod, type LeaderboardRow } from '@ascii-game/shared-types';
import { ManifestRegistry } from '@ascii-game/game-configs';

const BOT_DIFFICULTIES: BotDifficulty[] = ['EASY', 'MEDIUM', 'HARD', 'INSANE'];

// Difficulty presets (ROADMAP 4B+): Vietnamese labels, engine values NORMAL default.
const DIFFICULTY_PRESETS: { value: GameDifficulty; label: string }[] = [
  { value: 'EASY', label: 'DỄ' },
  { value: 'NORMAL', label: 'THƯỜNG' },
  { value: 'HARD', label: 'KHÓ' },
];

const PERIOD_LABELS: Record<LeaderboardPeriod, string> = { day: 'NGÀY', week: 'TUẦN', month: 'THÁNG' };

// Player name persists per browser tab (sessionStorage — no localStorage, matching
// the RAM-only persistence decision). Checkpoints live server-side, keyed by name.
const PROFILE_KEY = 'asciigame:profile';

// Computed lazily (client-side only): the old module-scope default was a single-quoted
// '${window.location.host}' literal that never interpolated (F-04), and '/api-lobby'
// only exists behind nginx — in dev the lobby listens on localhost:8080 directly.
function getLobbyApiUrl(): string {
  if (process.env.NEXT_PUBLIC_LOBBY_API_URL) return process.env.NEXT_PUBLIC_LOBBY_API_URL;
  if (process.env.NODE_ENV === 'development') return 'http://localhost:8080';
  return `${window.location.protocol}//${window.location.host}/api-lobby`;
}

function getLobbyWsUrl(): string {
  if (process.env.NEXT_PUBLIC_LOBBY_WS_URL) return process.env.NEXT_PUBLIC_LOBBY_WS_URL;
  if (process.env.NODE_ENV === 'development') return 'ws://localhost:8080';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api-lobby`;
}

// Home lives on another port in dev but on the SAME origin behind the gateway —
// the old hardcoded http://localhost:3000 broke navigation on any real domain.
function homeHref(): string {
  if (process.env.NODE_ENV === 'development') return 'http://localhost:3000';
  return '/';
}

export default function Lobby({ params }: { params: { gameId: string } }) {
  // Random default must be set client-side only: computing it during SSR made the
  // server and client HTML disagree (React hydration error #418).
  const [playerName, setPlayerName] = useState('');
  useEffect(() => {
    // Prefill from the tab's saved profile, else a fresh guest name.
    setPlayerName(name => name || sessionStorage.getItem(PROFILE_KEY) || 'Guest_' + (Date.now() % 9999));
  }, []);

  const manifest = ManifestRegistry[params.gameId];
  const gameTitle = manifest?.config.gameTitle ?? params.gameId;
  const checkpoint = manifest?.config.checkpoint;
  const supportsDifficulty = manifest?.config.supportsDifficulty ?? false;
  const supportsChallenge = manifest?.config.supportsChallenge ?? false;

  // Local leaderboard (RAM, server-side) with day/week/month tabs.
  const [period, setPeriod] = useState<LeaderboardPeriod>('day');
  const [board, setBoard] = useState<LeaderboardRow[]>([]);
  // Checkpoint start-level: highest level this NAME unlocked (server RAM).
  const [unlockedLevel, setUnlockedLevel] = useState(1);
  const [startLevel, setStartLevel] = useState(1);
  const [difficulty, setDifficulty] = useState<GameDifficulty>('NORMAL');
  const [challenge, setChallenge] = useState<'OFF' | ChallengePeriod>('OFF');
  // Leaderboard view: normal period board vs. the shared-seed challenge board.
  const [challengeBoard, setChallengeBoard] = useState(false);
  const [roomType, setRoomType] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  // Bot seats (docs/BOTS.md §1.5): single-player = 1 human + bots in an ordinary room.
  const botSupport = ManifestRegistry[params.gameId]?.config.botSupport;
  const supportedDifficulties = BOT_DIFFICULTIES.filter(d => botSupport?.profiles[d]);
  const [botCount, setBotCount] = useState(0);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('EASY');
  const [joinCode, setJoinCode] = useState('');
  const [blink, setBlink] = useState(true);
  const [publicRooms, setPublicRooms] = useState<RoomMetadata[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const interval = setInterval(() => setBlink((b) => !b), 500);
    return () => clearInterval(interval);
  }, []);

  // Load the leaderboard for the active view (period board, or the shared-seed
  // challenge board for the matching day/week). Refreshes when the view changes.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const query = challengeBoard && period !== 'month'
          ? `challenge=${period === 'day' ? 'DAILY' : 'WEEKLY'}`
          : `period=${period}`;
        const res = await fetch(`${getLobbyApiUrl()}/api/leaderboard?gameId=${params.gameId}&${query}`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        setBoard(data.entries ?? []);
      } catch { /* leaderboard is best-effort */ }
    })();
    return () => { cancelled = true; };
  }, [params.gameId, period, challengeBoard]);

  // Look up how far this player NAME has unlocked (debounced on name edits).
  useEffect(() => {
    if (!checkpoint) return;
    const name = playerName.trim();
    if (!name) { setUnlockedLevel(1); return; }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${getLobbyApiUrl()}/api/checkpoint?gameId=${params.gameId}&name=${encodeURIComponent(name)}`);
        if (!res.ok) return;
        const data = await res.json();
        setUnlockedLevel(Math.max(1, data.level ?? 1));
      } catch { /* checkpoint is best-effort */ }
    }, 350);
    return () => clearTimeout(t);
  }, [params.gameId, playerName, checkpoint]);

  // Keep the start-level selector within the unlocked range.
  useEffect(() => {
    setStartLevel(sl => Math.min(sl, unlockedLevel));
  }, [unlockedLevel]);

  useEffect(() => {
    const wsUrl = `${getLobbyWsUrl()}/ws-lobby?gameId=${params.gameId}`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log('Connected to Lobby WebSocket');
    };

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'INITIAL_ROOMS') {
          setPublicRooms(data.rooms);
          setLoadingRooms(false);
        } else if (data.type === 'ROOMS_UPDATED') {
          const res = await fetch(`${getLobbyApiUrl()}/api/rooms?gameId=${params.gameId}`);
          if (res.ok) {
            const rooms = await res.json();
            setPublicRooms(rooms);
          }
        }
      } catch (err) {
        console.error('WebSocket parse error:', err);
      }
    };

    ws.onclose = () => {
      console.log('Disconnected from Lobby WebSocket');
    };

    return () => ws.close();
  }, [params.gameId]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerName.trim()) return;
    setErrorMsg('');

    try {
      const res = await fetch(`${getLobbyApiUrl()}/api/create-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameId: params.gameId,
          hostName: playerName.trim(),
          visibility: roomType,
          bots: Array.from({ length: botCount }, () => ({ difficulty: botDifficulty })),
          ...(() => {
            // A challenge room overrides start-level/difficulty (shared seed, level 1, NORMAL).
            if (supportsChallenge && challenge !== 'OFF') return { options: { challenge } };
            const options = {
              ...(checkpoint && startLevel > 1 ? { startLevel } : {}),
              ...(supportsDifficulty && difficulty !== 'NORMAL' ? { difficulty } : {}),
            };
            return Object.keys(options).length > 0 ? { options } : {};
          })(),
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setErrorMsg(err?.error === 'startLevel not unlocked'
          ? 'Bạn chưa mở khoá màn này.' : 'Lỗi khởi tạo phòng từ máy chủ.');
        return;
      }

      const data = await res.json();
      sessionStorage.setItem(PROFILE_KEY, playerName.trim()); // remember the name for next time
      // Store the credentials for the game shell — never in URLs.
      sessionStorage.setItem(`asciigame:${data.roomId}`, JSON.stringify({
        token: data.token, playerId: data.playerId, wsUrl: data.wsUrl, gameId: data.gameId,
      }));
      window.location.href = `/play/${data.roomId}`;
    } catch (err) {
      console.error(err);
      setErrorMsg('Không thể kết nối đến máy chủ Sảnh chờ.');
    }
  };

  const handleJoin = async (roomId: string) => {
    try {
      const res = await fetch(`${getLobbyApiUrl()}/api/join-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, username: playerName.trim() || 'Guest' }),
      });
      if (res.ok) {
        const data = await res.json();
        if (playerName.trim()) sessionStorage.setItem(PROFILE_KEY, playerName.trim());
        sessionStorage.setItem(`asciigame:${roomId}`, JSON.stringify({
          token: data.token, playerId: data.playerId, wsUrl: data.wsUrl, gameId: data.gameId,
        }));
        window.location.href = `/play/${roomId}`;
        return;
      }
      setErrorMsg('Không thể tham gia phòng.');
    } catch (err) {
      console.error(err);
      setErrorMsg('Không thể kết nối đến máy chủ Sảnh chờ.');
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-6xl mx-auto animate-fade-in">
        <header className="mb-8 border-b-2 border-[#33FF33] pb-4 glow-box-bottom">
          <div>
            <button onClick={() => window.location.href=homeHref()} className="text-[#00AA00] hover:text-[#33FF33] mb-2 cursor-pointer flex items-center glow-text-hover font-bold">
              &lt;&lt; VỀ MENU CHÍNH [HOME]
            </button>
            <h2 className="text-3xl font-bold text-[#33FF33] glow-text uppercase">LOBBY SẢNH: {gameTitle}</h2>
          </div>
        </header>

        <main className="min-h-[500px]">
          <div className="mb-4 text-[#00AA00] text-sm flex items-center glow-text-light">
            root@oracle-core-1: <span className="text-[#33FF33] ml-1">/var/www/lobby/{params.gameId}</span>$ netstat -tuln
            {blink ? '█' : ' '}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <AsciiBox className="lg:col-span-2">
              <h3 className="text-[#C0FFC0] font-bold mb-4 flex items-center glow-text-light"><Globe size={18} className="mr-2"/> DANH SÁCH LOBBY CÔNG KHAI</h3>

              {loadingRooms ? (
                <div className="text-[#00AA00] p-4 text-center blink">ĐANG QUÉT MẠNG...</div>
              ) : publicRooms.length > 0 ? (
                <div className="space-y-3">
                  {publicRooms.map(room => (
                    <div key={room.id} className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-3 border border-[#005500] hover:border-[#33FF33] hover:bg-[#002200] transition-colors group">
                      <div>
                        <div className="text-[#33FF33] font-bold text-lg group-hover:glow-text">NODE_ID: [{room.id}]</div>
                        <div className="text-xs text-[#00AA00]">CHỦ PHÒNG: {room.hostName} | {room.status === 'WAITING' ? 'ĐANG CHỜ' : 'ĐANG CHƠI'}</div>
                      </div>
                      <div className="flex items-center gap-4 mt-2 sm:mt-0 w-full sm:w-auto justify-between">
                        <div className="text-[#00AA00] text-sm">
                          {room.players} / {room.maxPlayers} THÀNH VIÊN
                        </div>
                        <AsciiButton
                          onClick={() => handleJoin(room.id)}
                          disabled={room.players >= room.maxPlayers}
                          variant="secondary"
                          ariaLabel={`Tham gia phòng của ${room.hostName}`}
                          className="min-h-[44px] sm:min-h-0"
                        >
                          JOIN_LOBBY
                        </AsciiButton>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[#005500] italic p-4 text-center border border-dashed border-[#005500]">
                  Không có phòng công khai nào hoạt động. Hãy tạo một phòng mới!
                </div>
              )}

              {/* Local leaderboard (RAM, this server): day/week/month (ROADMAP 4B-2),
                  plus the shared-seed challenge board toggle (ROADMAP 4B++). */}
              <div className="mt-6 pt-4 border-t border-[#005500]" data-testid="leaderboard-panel">
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <h3 className="text-[#C0FFC0] font-bold flex items-center glow-text-light">
                    <Trophy size={18} className="mr-2" /> BẢNG XẾP HẠNG{challengeBoard ? ' — THỬ THÁCH' : ''}
                  </h3>
                  <div className="flex gap-1">
                    {(['day', 'week', 'month'] as LeaderboardPeriod[]).map(p => {
                      const disabled = challengeBoard && p === 'month'; // challenge board has no monthly window
                      return (
                        <button
                          key={p}
                          type="button"
                          data-testid={`lb-tab-${p}`}
                          disabled={disabled}
                          onClick={() => setPeriod(p)}
                          aria-label={`Xem bảng xếp hạng theo ${PERIOD_LABELS[p].toLowerCase()}`}
                          className={`px-3 py-2 sm:py-1 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 border text-xs transition-all flex items-center justify-center ${disabled ? 'border-[#003300] text-[#004400] cursor-not-allowed' : 'cursor-pointer'} ${period === p && !disabled ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                        >
                          {PERIOD_LABELS[p]}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {supportsChallenge && (
                  <button
                    type="button"
                    data-testid="lb-challenge-toggle"
                    onClick={() => { setChallengeBoard(v => !v); if (period === 'month') setPeriod('day'); }}
                    className={`w-full mb-3 px-3 py-1 border text-xs cursor-pointer transition-all ${challengeBoard ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                  >
                    🎯 {challengeBoard ? 'ĐANG XEM BẢNG THỬ THÁCH (seed chung)' : 'XEM BẢNG THỬ THÁCH'}
                  </button>
                )}
                {board.length > 0 ? (
                  <div className="space-y-1 font-mono text-sm">
                    {board.map((row, i) => (
                      <div key={i} data-testid="leaderboard-row" className="flex justify-between px-2 py-1 border border-[#005500]">
                        <span className="text-[#00AA00]">#{i + 1}</span>
                        <span className="text-[#C0FFC0] flex-1 mx-3 truncate">{row.name}</span>
                        <span className="text-[#33FF33] font-bold">{row.score}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[#005500] italic text-xs px-2">Chưa có kỷ lục nào trong kỳ này — hãy lập kỷ lục đầu tiên!</div>
                )}
                <div className="text-[#005500] text-[10px] mt-2">(lưu trên máy chủ này — làm mới khi khởi động lại)</div>
              </div>
            </AsciiBox>

            <AsciiBox>
              <h3 className="text-[#C0FFC0] font-bold mb-4 flex items-center glow-text-light"><Terminal size={18} className="mr-2"/> PANEL HỆ THỐNG</h3>
              <form onSubmit={handleCreateRoom} className="space-y-6">
                <div>
                  <label className="block text-[#C0FFC0] text-sm mb-2">&gt; TÊN HIỂN THỊ (PLAYER_ID):</label>
                  <input
                    type="text"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    maxLength={16}
                    className="w-full bg-[#020a02] border border-[#33FF33] shadow-[0_0_10px_rgba(51,255,51,0.2)] text-[#33FF33] p-3 focus:outline-none focus:shadow-[0_0_20px_rgba(51,255,51,0.5)] transition-all font-mono"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[#C0FFC0] text-sm mb-2">&gt; TRẠNG THÁI PHÒNG:</label>
                  <div className="grid grid-cols-2 gap-4">
                    <div
                      onClick={() => setRoomType('PUBLIC')}
                      className={`p-4 border cursor-pointer transition-all flex items-center justify-center ${roomType === 'PUBLIC' ? 'border-[#33FF33] bg-[#002200] glow-box shadow-[inset_0_0_15px_rgba(51,255,51,0.3)]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                    >
                      <Globe size={18} className="mr-2" /> PUBLIC
                    </div>
                    <div
                      onClick={() => setRoomType('PRIVATE')}
                      className={`p-4 border cursor-pointer transition-all flex items-center justify-center ${roomType === 'PRIVATE' ? 'border-[#33FF33] bg-[#002200] glow-box shadow-[inset_0_0_15px_rgba(51,255,51,0.3)]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                    >
                      <Lock size={18} className="mr-2" /> PRIVATE
                    </div>
                  </div>
                </div>

                {botSupport && supportedDifficulties.length > 0 && (
                  <div data-testid="bot-config">
                    <label className="block text-[#C0FFC0] text-sm mb-2 flex items-center">
                      <Bot size={16} className="mr-2" /> &gt; MÁY (BOT): {botCount === 0 ? 'TẮT' : `${botCount} BOT`}
                    </label>
                    <div className="flex gap-2 mb-2">
                      {Array.from({ length: botSupport.maxBots + 1 }, (_, n) => (
                        <div
                          key={n}
                          onClick={() => setBotCount(n)}
                          className={`px-3 py-2 border cursor-pointer transition-all text-sm ${botCount === n ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                        >
                          {n}
                        </div>
                      ))}
                    </div>
                    {botCount > 0 && (
                      <div className="flex gap-2 flex-wrap">
                        {supportedDifficulties.map(d => (
                          <div
                            key={d}
                            onClick={() => setBotDifficulty(d)}
                            className={`px-3 py-2 border cursor-pointer transition-all text-xs ${botDifficulty === d ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                          >
                            {d}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Seed challenge (ROADMAP 4B++): everyone playing today's/this week's
                    challenge shares one seed. Overrides level/difficulty (forced to
                    Màn 1 / Thường) so runs are directly comparable. */}
                {supportsChallenge && (
                  <div data-testid="challenge-config">
                    <label className="block text-[#C0FFC0] text-sm mb-2 flex items-center">
                      <Trophy size={16} className="mr-2" /> &gt; THỬ THÁCH (seed chung):
                    </label>
                    <div className="flex gap-2">
                      {([['OFF', 'TẮT'], ['DAILY', 'HẰNG NGÀY'], ['WEEKLY', 'HẰNG TUẦN']] as const).map(([value, label]) => (
                        <div
                          key={value}
                          data-testid={`challenge-${value}`}
                          onClick={() => setChallenge(value)}
                          className={`flex-1 text-center px-3 py-2 border cursor-pointer transition-all text-sm ${challenge === value ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                        >
                          {label}
                        </div>
                      ))}
                    </div>
                    {challenge !== 'OFF' && (
                      <p className="text-[#00AA00] text-[11px] mt-2">Cùng seed cho mọi người — đua công bằng (bắt đầu Màn 1, độ khó Thường).</p>
                    )}
                  </div>
                )}

                {/* Difficulty preset (ROADMAP 4B+): Dễ/Thường/Khó. Shown only for
                    games that declare the capability; default THƯỜNG (NORMAL).
                    Hidden while a challenge is active (difficulty is forced). */}
                {supportsDifficulty && challenge === 'OFF' && (
                  <div data-testid="difficulty-config">
                    <label className="block text-[#C0FFC0] text-sm mb-2 flex items-center">
                      <Flag size={16} className="mr-2" /> &gt; ĐỘ KHÓ:
                    </label>
                    <div className="flex gap-2">
                      {DIFFICULTY_PRESETS.map(({ value, label }) => (
                        <div
                          key={value}
                          data-testid={`difficulty-${value}`}
                          onClick={() => setDifficulty(value)}
                          className={`flex-1 text-center px-3 py-2 border cursor-pointer transition-all text-sm ${difficulty === value ? 'border-[#33FF33] bg-[#002200] text-[#33FF33]' : 'border-[#005500] text-[#00AA00] hover:border-[#00AA00]'}`}
                        >
                          {label}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Checkpoint resume: pick a starting level up to what this name
                    has unlocked. Hidden entirely for fresh players / games without
                    the capability (ROADMAP 4B-4), or while a challenge forces level 1. */}
                {checkpoint && unlockedLevel > 1 && challenge === 'OFF' && (
                  <div data-testid="start-level-config">
                    <label className="block text-[#C0FFC0] text-sm mb-2 flex items-center">
                      <Flag size={16} className="mr-2" /> &gt; BẮT ĐẦU TỪ MÀN (đã mở khoá tới {unlockedLevel}):
                    </label>
                    <select
                      data-testid="start-level"
                      value={startLevel}
                      onChange={(e) => setStartLevel(parseInt(e.target.value, 10))}
                      className="w-full bg-[#020a02] border border-[#33FF33] text-[#33FF33] p-2 focus:outline-none font-mono"
                    >
                      {Array.from({ length: unlockedLevel }, (_, i) => i + 1).map(n => (
                        <option key={n} value={n}>MÀN {n}</option>
                      ))}
                    </select>
                  </div>
                )}

                {errorMsg && <div className="text-red-500 text-sm font-bold mt-2">! {errorMsg}</div>}

                <div className="pt-4 border-t border-[#005500]">
                  <button
                    type="submit"
                    className="w-full bg-[#33FF33] text-black shadow-[0_0_20px_rgba(51,255,51,0.6)] hover:bg-[#C0FFC0] p-4 font-bold flex justify-center items-center transition-all cursor-pointer text-lg"
                  >
                    <Server size={22} className="mr-2" /> KHỞI TẠO PHÒNG MỚI
                  </button>
                </div>
              </form>

              {/* Private rooms are shared by code/link; this is the code path in. */}
              <div className="mt-6 pt-4 border-t border-[#005500]">
                <label className="block text-[#C0FFC0] text-sm mb-2">&gt; VÀO PHÒNG BẰNG MÃ:</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    data-testid="join-code"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
                    placeholder="VD: 9DD64"
                    className="flex-1 bg-[#020a02] border border-[#005500] focus:border-[#33FF33] text-[#33FF33] p-2 focus:outline-none font-mono tracking-widest"
                  />
                  <button
                    type="button"
                    data-testid="join-by-code"
                    disabled={joinCode.length < 4}
                    onClick={() => handleJoin(joinCode)}
                    className="border border-[#33FF33] text-[#33FF33] px-4 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:bg-[#002200]"
                  >
                    VÀO
                  </button>
                </div>
              </div>
            </AsciiBox>
          </div>
        </main>
      </div>
    </div>
  );
}
