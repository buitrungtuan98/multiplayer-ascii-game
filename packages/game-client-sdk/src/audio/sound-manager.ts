// SoundManager (ROADMAP 4B-8): channel-based SFX + a light procedural music loop
// over vendored ZzFX. Channels (MUSIC/GUN/ENEMY/BOSS/UI) and a master switch each
// toggle independently; preferences persist per tab in sessionStorage (no
// localStorage — matches the RAM-only decision). Client-only.

import { resumeAudio, zzfx } from "./zzfx";

export const SOUND_CHANNELS = ["MUSIC", "GUN", "ENEMY", "BOSS", "UI"] as const;
export type SoundChannel = typeof SOUND_CHANNELS[number];

export interface SoundPrefs {
  master: boolean;
  channels: Record<SoundChannel, boolean>;
}

const PREFS_KEY = "asciigame:sound";

function defaultPrefs(): SoundPrefs {
  return { master: true, channels: { MUSIC: true, GUN: true, ENEMY: true, BOSS: true, UI: true } };
}

function loadPrefs(): SoundPrefs {
  if (typeof window === "undefined") return defaultPrefs();
  try {
    const raw = sessionStorage.getItem(PREFS_KEY);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw) as Partial<SoundPrefs>;
    const d = defaultPrefs();
    return {
      master: parsed.master ?? d.master,
      channels: { ...d.channels, ...(parsed.channels ?? {}) },
    };
  } catch {
    return defaultPrefs();
  }
}

/** A background-music track: ZzFX note params played on a fixed step interval. */
export interface MusicTrack {
  stepMs: number;
  /** Each step is a ZzFX param array, or null for a rest. */
  steps: (number[] | null)[];
  gain?: number;
}

export class SoundManager {
  private prefs: SoundPrefs = loadPrefs();
  private unlocked = false;
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private musicTrack: MusicTrack | null = null;
  private musicStep = 0;
  // Throttle SFX so a busy tick can't machine-gun the mixer.
  private recent: number[] = [];

  /** Wire once: unlock the AudioContext on the first user gesture (autoplay). */
  attachUnlock(target: Window | HTMLElement = window): () => void {
    const onGesture = () => {
      if (this.unlocked) return;
      this.unlocked = true;
      resumeAudio();
      // If music was requested before unlock, start it now.
      if (this.musicTrack && this.prefs.master && this.prefs.channels.MUSIC) this.startMusicLoop();
    };
    target.addEventListener("pointerdown", onGesture);
    target.addEventListener("keydown", onGesture);
    return () => {
      target.removeEventListener("pointerdown", onGesture);
      target.removeEventListener("keydown", onGesture);
    };
  }

  getPrefs(): SoundPrefs {
    return { master: this.prefs.master, channels: { ...this.prefs.channels } };
  }

  private persist(): void {
    if (typeof window === "undefined") return;
    try { sessionStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); } catch { /* private mode */ }
  }

  setMaster(on: boolean): void {
    this.prefs.master = on;
    this.persist();
    this.reconcileMusic();
  }

  setChannel(channel: SoundChannel, on: boolean): void {
    this.prefs.channels[channel] = on;
    this.persist();
    if (channel === "MUSIC") this.reconcileMusic();
  }

  private channelActive(channel: SoundChannel): boolean {
    return this.prefs.master && this.prefs.channels[channel];
  }

  /** Play a one-shot SFX on a channel (no-op if muted, not unlocked, or throttled). */
  play(channel: SoundChannel, params: number[], gain = 1, nowMs = 0): void {
    if (!this.unlocked || !this.channelActive(channel)) return;
    // Throttle: at most 8 SFX per 100 ms window.
    this.recent = this.recent.filter(t => nowMs - t < 100);
    if (this.recent.length >= 8) return;
    this.recent.push(nowMs);
    zzfx(gain, params);
  }

  /** Register (and, if allowed, start) a looping background track. */
  setMusic(track: MusicTrack | null): void {
    this.musicTrack = track;
    this.musicStep = 0;
    this.reconcileMusic();
  }

  private reconcileMusic(): void {
    if (this.musicTrack && this.unlocked && this.channelActive("MUSIC")) this.startMusicLoop();
    else this.stopMusicLoop();
  }

  private startMusicLoop(): void {
    if (this.musicTimer || !this.musicTrack) return;
    const track = this.musicTrack;
    this.musicTimer = setInterval(() => {
      if (!this.channelActive("MUSIC")) return;
      const note = track.steps[this.musicStep % track.steps.length];
      this.musicStep++;
      if (note) zzfx(track.gain ?? 0.4, note);
    }, track.stepMs);
  }

  private stopMusicLoop(): void {
    if (this.musicTimer) { clearInterval(this.musicTimer); this.musicTimer = null; }
  }

  dispose(): void {
    this.stopMusicLoop();
  }
}
