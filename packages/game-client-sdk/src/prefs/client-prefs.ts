// Client-only render/gameplay prefs (ROADMAP 4B+). Persisted per tab in
// sessionStorage — matches the RAM-only decision (no localStorage) and mirrors
// SoundManager's prefs shape. Delivered to game modules through
// RenderContext.clientPrefs and toggled in the shell's settings panel.

export interface ClientPrefs {
  /** Client-side movement prediction for the local ship (0-latency input feel). */
  predict: boolean;
  /** Suppress screen shake / particles / flashes (accessibility). Seeded from the
   *  OS `prefers-reduced-motion` on first load. */
  reduceMotion: boolean;
  /** Draw ship/enemy collision radii — a focus aid for dodging (shmup convention). */
  showHitbox: boolean;
}

const PREFS_KEY = "asciigame:clientprefs";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function defaultPrefs(): ClientPrefs {
  return { predict: true, reduceMotion: prefersReducedMotion(), showHitbox: false };
}

function loadPrefs(): ClientPrefs {
  const d = defaultPrefs();
  if (typeof window === "undefined") return d;
  try {
    const raw = sessionStorage.getItem(PREFS_KEY);
    if (!raw) return d;
    const p = JSON.parse(raw) as Partial<ClientPrefs>;
    return {
      predict: p.predict ?? d.predict,
      reduceMotion: p.reduceMotion ?? d.reduceMotion,
      showHitbox: p.showHitbox ?? d.showHitbox,
    };
  } catch {
    return d;
  }
}

export class ClientPrefsStore {
  private prefs: ClientPrefs = loadPrefs();

  /** Copy-on-get so callers can't mutate the stored prefs. */
  getPrefs(): ClientPrefs {
    return { ...this.prefs };
  }

  set<K extends keyof ClientPrefs>(key: K, value: ClientPrefs[K]): void {
    this.prefs[key] = value;
    this.persist();
  }

  private persist(): void {
    if (typeof window === "undefined") return;
    try {
      sessionStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* private mode / storage disabled — prefs stay in-memory */
    }
  }
}
