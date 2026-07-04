// Client-only render/gameplay prefs (ROADMAP 4B+). Persisted per tab in
// sessionStorage — matches the RAM-only decision (no localStorage) and mirrors
// SoundManager's prefs shape. Delivered to game modules through
// RenderContext.clientPrefs. Home for movement prediction now; reduce-motion,
// colorblind, and show-hitbox slot into the same object later with no new plumbing.

export interface ClientPrefs {
  /** Client-side movement prediction for the local ship (0-latency input feel). */
  predict: boolean;
  /** Suppress screen shake / particles / flashes (accessibility). Wired in a later
   *  pass; effects read it now and default to motion-on when absent. */
  reduceMotion?: boolean;
}

const PREFS_KEY = "asciigame:clientprefs";

function defaultPrefs(): ClientPrefs {
  return { predict: true };
}

function loadPrefs(): ClientPrefs {
  if (typeof window === "undefined") return defaultPrefs();
  try {
    const raw = sessionStorage.getItem(PREFS_KEY);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw) as Partial<ClientPrefs>;
    const d = defaultPrefs();
    return { predict: parsed.predict ?? d.predict };
  } catch {
    return defaultPrefs();
  }
}

export class ClientPrefsStore {
  private prefs: ClientPrefs = loadPrefs();

  /** Copy-on-get so callers can't mutate the stored prefs. */
  getPrefs(): ClientPrefs {
    return { predict: this.prefs.predict };
  }

  setPredict(on: boolean): void {
    this.prefs.predict = on;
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
