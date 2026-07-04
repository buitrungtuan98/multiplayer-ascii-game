// ZzFX — Zuper Zmall Zound Zynth. Vendored (ROADMAP 4B-8).
// © 2019 Frank Force · MIT License · https://github.com/KilledByAPixel/ZzFX
// A tiny procedural sound-effect generator: sounds are parameter arrays, so there
// are no asset files to ship and nothing leaves the origin (CSP/offline-safe).
// Lightly TypeScript-ified from the public v1.3 source; behavior is unchanged.
// Client-only (Web Audio) — never imported by engine code.

/* eslint-disable */
export const zzfxV = { volume: 0.3 }; // master gain applied to every sound

let audioContext: AudioContext | null = null;

/** Shared AudioContext, created lazily. Browsers require a user gesture before
 *  audio starts — call resumeAudio() from a pointer/key handler. */
export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioContext) {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    audioContext = new Ctor();
  }
  return audioContext;
}

/** Resume the context (call on the first user gesture to satisfy autoplay rules). */
export function resumeAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') void ctx.resume();
}

/** Play a sound from ZzFX parameters, scaled by `gain` (0..1). Returns silently
 *  if audio is unavailable. */
export function zzfx(gain: number, params: number[]): void {
  const ctx = getAudioContext();
  if (!ctx || gain <= 0) return;
  const samples = zzfxG(...params);
  const buffer = ctx.createBuffer(1, samples.length, zzfxR);
  buffer.getChannelData(0).set(samples);
  const source = ctx.createBufferSource();
  const gainNode = ctx.createGain();
  gainNode.gain.value = zzfxV.volume * gain;
  source.buffer = buffer;
  source.connect(gainNode);
  gainNode.connect(ctx.destination);
  source.start();
}

export const zzfxR = 44100; // sample rate

// The generator: turns the parameter list into a Float32 sample buffer. This is
// the canonical ZzFX v1.3 synthesis (curve, ADSR, pitch slide, tremolo, noise).
export function zzfxG(
  volume = 1, randomness = 0.05, frequency = 220, attack = 0, sustain = 0,
  release = 0.1, shape = 0, shapeCurve = 1, slide = 0, deltaSlide = 0,
  pitchJump = 0, pitchJumpTime = 0, repeatTime = 0, noise = 0, modulation = 0,
  bitCrush = 0, delay = 0, sustainVolume = 1, decay = 0, tremolo = 0,
): number[] {
  let PI2 = Math.PI * 2;
  let sign = (v: number) => (v > 0 ? 1 : -1);
  let startSlide = (slide *= (500 * PI2) / zzfxR / zzfxR);
  let startFrequency = (frequency *= ((1 + randomness * 2 * Math.random() - randomness) * PI2) / zzfxR);
  let b: number[] = [];
  let t = 0;
  let tm = 0;
  let i = 0;
  let j = 1;
  let r = 0;
  let c = 0;
  let s = 0;
  let f: number;
  let length: number;

  attack = attack * zzfxR + 9; // minimum attack to prevent pop
  decay *= zzfxR;
  sustain *= zzfxR;
  release *= zzfxR;
  delay *= zzfxR;
  deltaSlide *= (500 * PI2) / zzfxR ** 3;
  modulation *= PI2 / zzfxR;
  pitchJump *= PI2 / zzfxR;
  pitchJumpTime *= zzfxR;
  repeatTime = (repeatTime * zzfxR) | 0;

  for (length = (attack + decay + sustain + release + delay) | 0; i < length; b[i++] = s) {
    if (!(++c % ((bitCrush * 100) | 0))) {
      s = shape
        ? shape > 1
          ? shape > 2
            ? shape > 3
              ? Math.sin((t % PI2) ** 3)
              : Math.max(Math.min(Math.tan(t), 1), -1)
            : 1 - (((((2 * t) / PI2) % 2) + 2) % 2)
          : 1 - 4 * Math.abs(Math.round(t / PI2) - t / PI2)
        : Math.sin(t);

      s =
        (repeatTime
          ? 1 - tremolo + tremolo * Math.sin((PI2 * i) / repeatTime)
          : 1) *
        sign(s) *
        Math.abs(s) ** shapeCurve *
        volume *
        zzfxV.volume *
        (i < attack
          ? i / attack
          : i < attack + decay
            ? 1 - ((i - attack) / decay) * (1 - sustainVolume)
            : i < attack + decay + sustain
              ? sustainVolume
              : i < length - delay
                ? ((length - i - delay) / release) * sustainVolume
                : 0);

      s = delay
        ? s / 2 +
          (delay > i
            ? 0
            : ((i < length - delay ? 1 : (length - i) / delay) * b[(i - delay) | 0]) / 2)
        : s;
    }

    f =
      (frequency += slide += deltaSlide) *
      Math.cos(modulation * tm++);
    t += f - f * noise * (1 - (((Math.sin(i) + 1) * 1e9) % 2));

    if (j && ++j > pitchJumpTime) {
      frequency += pitchJump;
      startFrequency += pitchJump;
      j = 0;
    }

    if (repeatTime && !(++r % repeatTime)) {
      frequency = startFrequency;
      slide = startSlide;
      j = j || 1;
    }
  }

  return b;
}
