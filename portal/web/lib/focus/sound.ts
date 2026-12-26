"use client";

import { FOCUS_CHIME_SOUNDS, type FocusChimeSound } from "./types";

export type FocusChimeOption = {
  id: FocusChimeSound;
  label: string;
  description: string;
};

export const CHIME_OPTIONS: readonly FocusChimeOption[] = [
  { id: "classic", label: "Classic Chime", description: "Warm 3-note sine triad" },
  { id: "bell", label: "Brass Bell", description: "Crisp metallic desk bell strike" },
  { id: "gong", label: "Zen Gong", description: "Deep resonant gong with long shimmer" },
  { id: "alarm", label: "Digital Watch", description: "3-burst rhythmic double-beep alarm" },
  { id: "marimba", label: "Marimba Fanfare", description: "Upbeat 4-note wooden mallet phrase" },
  { id: "arcade", label: "Level Up", description: "Retro chiptune completion arpeggio" }
] as const;

export function resolveChimeSound(chime?: string | null): FocusChimeSound {
  if (typeof chime === "string" && (FOCUS_CHIME_SOUNDS as readonly string[]).includes(chime)) {
    return chime as FocusChimeSound;
  }
  return "classic";
}

export function chimeOptionFor(chime?: string | null): FocusChimeOption {
  const id = resolveChimeSound(chime);
  return CHIME_OPTIONS.find(opt => opt.id === id) ?? CHIME_OPTIONS[0]!;
}

let audioCtx: AudioContext | null = null;
let audioCtxCtor: typeof AudioContext | null = null;
let activeChimeBus: { ctx: AudioContext; gain: GainNode } | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx || audioCtx.state === "closed" || audioCtxCtor !== Ctor) {
    audioCtx = new Ctor();
    audioCtxCtor = Ctor;
    activeChimeBus = null;
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function createChimeBus(ctx: AudioContext, now: number): GainNode {
  if (activeChimeBus && activeChimeBus.ctx === ctx) {
    try {
      const prev = activeChimeBus.gain.gain;
      if (typeof prev.cancelScheduledValues === "function") prev.cancelScheduledValues(now);
      prev.setValueAtTime(Math.max(0.0001, prev.value || 1), now);
      prev.exponentialRampToValueAtTime(0.0001, now + 0.03);
    } catch {
      // Ignore fade errors on already-finished nodes.
    }
  }
  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1, now);
  bus.connect(ctx.destination);
  activeChimeBus = { ctx, gain: bus };
  return bus;
}

function createLowpass(ctx: AudioContext, dest: AudioNode, frequency: number, q = 0.8): AudioNode {
  if (typeof ctx.createBiquadFilter !== "function") return dest;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(frequency, ctx.currentTime);
  filter.Q.setValueAtTime(q, ctx.currentTime);
  filter.connect(dest);
  return filter;
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    start: number;
    attack: number;
    peak: number;
    decay: number;
    stopOffset?: number;
  }
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, opts.start + opts.decay);
  }
  gain.gain.setValueAtTime(0.0001, opts.start);
  gain.gain.exponentialRampToValueAtTime(opts.peak, opts.start + opts.attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.decay);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(opts.start);
  osc.stop(opts.start + (opts.stopOffset ?? opts.decay + 0.05));
}

function scheduleGateTone(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type: OscillatorType;
    freq: number;
    start: number;
    duration: number;
    peak: number;
    attack?: number;
    release?: number;
  }
): void {
  const attack = opts.attack ?? 0.005;
  const release = opts.release ?? 0.012;
  const sustainEnd = Math.max(opts.start + attack + 0.005, opts.start + opts.duration - release);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  gain.gain.setValueAtTime(0.0001, opts.start);
  gain.gain.exponentialRampToValueAtTime(opts.peak, opts.start + attack);
  gain.gain.setValueAtTime(opts.peak, sustainEnd);
  gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(opts.start);
  osc.stop(opts.start + opts.duration + 0.02);
}

/** 1. Classic Chime — warm Focus Keeper-style 3-note sine triad. */
function synthClassic(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const notes = kind === "focus" ? [523.25, 659.25, 783.99] : [659.25, 523.25];
  notes.forEach((freq, idx) => {
    scheduleTone(ctx, dest, {
      type: "sine",
      freq,
      start: now + idx * 0.16,
      attack: 0.02,
      peak: 0.18,
      decay: 0.85,
      stopOffset: 0.9
    });
  });
}

/** 2. Brass Bell — crisp metallic desk/boxing bell with inharmonic partials and clear ring. */
function synthBell(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const strikes = kind === "focus"
    ? [{ offset: 0, base: 880, scale: 1, ring: 1.55 }, { offset: 0.44, base: 880, scale: 0.92, ring: 1.75 }]
    : [{ offset: 0, base: 783.99, scale: 0.72, ring: 1.05 }];

  // Inharmonic brass bell partial ratios and relative decay times
  const partials = [
    { ratio: 1.0, gain: 0.22, decayRatio: 1.0, type: "sine" as OscillatorType },
    { ratio: 2.0, gain: 0.12, decayRatio: 0.78, type: "sine" as OscillatorType },
    { ratio: 2.756, gain: 0.095, decayRatio: 0.56, type: "sine" as OscillatorType },
    { ratio: 4.07, gain: 0.06, decayRatio: 0.34, type: "sine" as OscillatorType },
    { ratio: 5.404, gain: 0.035, decayRatio: 0.2, type: "triangle" as OscillatorType }
  ];

  for (const strike of strikes) {
    const t = now + strike.offset;
    // Crisp metallic clapper transient
    scheduleTone(ctx, dest, {
      type: "triangle",
      freq: strike.base * 6.2,
      endFreq: strike.base * 3.1,
      start: t,
      attack: 0.002,
      peak: 0.1 * strike.scale,
      decay: 0.038,
      stopOffset: 0.05
    });
    for (const p of partials) {
      scheduleTone(ctx, dest, {
        type: p.type,
        freq: strike.base * p.ratio,
        start: t,
        attack: 0.004,
        peak: p.gain * strike.scale,
        decay: strike.ring * p.decayRatio,
        stopOffset: strike.ring * p.decayRatio + 0.06
      });
    }
  }
}

/** 3. Zen Gong — deep resonant low-mid fundamental with shimmering beating overtones (~2.2s decay). */
function synthGong(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const filter = createLowpass(ctx, dest, kind === "focus" ? 2400 : 2800, 0.7);
  if (kind === "focus") {
    // Soft felt-mallet low thump
    scheduleTone(ctx, filter, {
      type: "sine",
      freq: 112,
      endFreq: 73.42,
      start: now,
      attack: 0.015,
      peak: 0.24,
      decay: 0.55,
      stopOffset: 0.6
    });
    // Deep fundamental + warm beating metallic shimmer partials
    const partials = [
      { freq: 146.83, peak: 0.26, attack: 0.045, decay: 2.35, type: "sine" as OscillatorType },
      { freq: 148.1, peak: 0.14, attack: 0.08, decay: 2.2, type: "sine" as OscillatorType },
      { freq: 220.0, peak: 0.14, attack: 0.06, decay: 2.05, type: "sine" as OscillatorType },
      { freq: 293.66, peak: 0.11, attack: 0.05, decay: 1.9, type: "triangle" as OscillatorType },
      { freq: 296.4, peak: 0.08, attack: 0.1, decay: 1.85, type: "sine" as OscillatorType },
      { freq: 440.0, peak: 0.065, attack: 0.09, decay: 1.55, type: "sine" as OscillatorType },
      { freq: 592.5, peak: 0.04, attack: 0.12, decay: 1.35, type: "sine" as OscillatorType }
    ];
    for (const p of partials) {
      scheduleTone(ctx, filter, {
        type: p.type,
        freq: p.freq,
        start: now,
        attack: p.attack,
        peak: p.peak,
        decay: p.decay,
        stopOffset: p.decay + 0.08
      });
    }
  } else {
    // Shorter, lighter singing-bowl chime in the same Zen family
    const partials = [
      { freq: 293.66, peak: 0.18, attack: 0.03, decay: 1.25 },
      { freq: 295.8, peak: 0.09, attack: 0.05, decay: 1.15 },
      { freq: 587.33, peak: 0.06, attack: 0.04, decay: 0.95 }
    ];
    for (const p of partials) {
      scheduleTone(ctx, filter, {
        type: "sine",
        freq: p.freq,
        start: now,
        attack: p.attack,
        peak: p.peak,
        decay: p.decay,
        stopOffset: p.decay + 0.06
      });
    }
  }
}

/** 4. Digital Watch — classic 3-burst double-beep watch/Pomodoro alarm. */
function synthAlarm(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const filter = createLowpass(ctx, dest, 3600, 1.0);
  if (kind === "focus") {
    const burstStarts = [0, 0.36, 0.72];
    for (const burst of burstStarts) {
      for (const beepOffset of [0, 0.13]) {
        scheduleGateTone(ctx, filter, {
          type: "square",
          freq: 1760,
          start: now + burst + beepOffset,
          duration: 0.085,
          peak: 0.14,
          attack: 0.004,
          release: 0.01
        });
      }
    }
  } else {
    // Single gentler double-beep at lower pitch for break end
    for (const beepOffset of [0, 0.13]) {
      scheduleGateTone(ctx, filter, {
        type: "square",
        freq: 1318.51,
        start: now + beepOffset,
        duration: 0.075,
        peak: 0.1,
        attack: 0.004,
        release: 0.01
      });
    }
  }
}

/** 5. Marimba Fanfare — bright percussive 4-note upbeat wooden mallet phrase. */
function synthMarimba(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const notes = kind === "focus"
    ? [
        { freq: 523.25, offset: 0, decay: 0.36, peak: 0.24 },
        { freq: 659.25, offset: 0.115, decay: 0.36, peak: 0.24 },
        { freq: 783.99, offset: 0.23, decay: 0.4, peak: 0.25 },
        { freq: 1046.5, offset: 0.355, decay: 0.72, peak: 0.28 }
      ]
    : [
        { freq: 783.99, offset: 0, decay: 0.32, peak: 0.18 },
        { freq: 659.25, offset: 0.13, decay: 0.44, peak: 0.19 }
      ];

  for (const note of notes) {
    const t = now + note.offset;
    // Resonant rosewood bar fundamental
    scheduleTone(ctx, dest, {
      type: "sine",
      freq: note.freq,
      start: t,
      attack: 0.004,
      peak: note.peak,
      decay: note.decay,
      stopOffset: note.decay + 0.04
    });
    // Characteristic tuned marimba 4th harmonic (2 octaves above, brief bright pop)
    scheduleTone(ctx, dest, {
      type: "sine",
      freq: note.freq * 4,
      start: t,
      attack: 0.002,
      peak: note.peak * 0.28,
      decay: 0.075,
      stopOffset: 0.09
    });
    // Subtle woody mallet click
    scheduleTone(ctx, dest, {
      type: "triangle",
      freq: note.freq * 1.5,
      start: t,
      attack: 0.002,
      peak: note.peak * 0.18,
      decay: 0.032,
      stopOffset: 0.045
    });
  }
}

/** 6. Level Up — upbeat retro chiptune completion arpeggio. */
function synthArcade(ctx: AudioContext, dest: AudioNode, now: number, kind: "focus" | "break"): void {
  const filter = createLowpass(ctx, dest, 4200, 0.7);
  if (kind === "focus") {
    const steps = [
      { freq: 523.25, offset: 0, duration: 0.075, peak: 0.13 },
      { freq: 659.25, offset: 0.075, duration: 0.075, peak: 0.13 },
      { freq: 783.99, offset: 0.15, duration: 0.075, peak: 0.13 },
      { freq: 987.77, offset: 0.225, duration: 0.075, peak: 0.14 },
      { freq: 1046.5, offset: 0.3, duration: 0.09, peak: 0.14 },
      { freq: 1318.51, offset: 0.39, duration: 0.38, peak: 0.15 }
    ];
    for (const s of steps) {
      scheduleGateTone(ctx, filter, {
        type: "square",
        freq: s.freq,
        start: now + s.offset,
        duration: s.duration,
        peak: s.peak,
        attack: 0.004,
        release: 0.016
      });
    }
    // Retro triangle bass harmony on the final victory note
    scheduleGateTone(ctx, filter, {
      type: "triangle",
      freq: 523.25,
      start: now + 0.39,
      duration: 0.38,
      peak: 0.16,
      attack: 0.005,
      release: 0.025
    });
  } else {
    // Quick 3-note coin/ready blip for break end
    const steps = [
      { freq: 659.25, offset: 0, duration: 0.065, peak: 0.1 },
      { freq: 783.99, offset: 0.07, duration: 0.065, peak: 0.1 },
      { freq: 1046.5, offset: 0.14, duration: 0.18, peak: 0.11 }
    ];
    for (const s of steps) {
      scheduleGateTone(ctx, filter, {
        type: "square",
        freq: s.freq,
        start: now + s.offset,
        duration: s.duration,
        peak: s.peak,
        attack: 0.004,
        release: 0.014
      });
    }
  }
}

/** Synthesizes the selected completion chime using Web Audio API. */
export function playCompletionChime(
  kind: "focus" | "break" = "focus",
  chime: FocusChimeSound = "classic"
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const bus = createChimeBus(ctx, now);
    const selected = resolveChimeSound(chime);
    switch (selected) {
      case "bell":
        synthBell(ctx, bus, now, kind);
        break;
      case "gong":
        synthGong(ctx, bus, now, kind);
        break;
      case "alarm":
        synthAlarm(ctx, bus, now, kind);
        break;
      case "marimba":
        synthMarimba(ctx, bus, now, kind);
        break;
      case "arcade":
        synthArcade(ctx, bus, now, kind);
        break;
      case "classic":
      default:
        synthClassic(ctx, bus, now, kind);
        break;
    }
  } catch {
    // Audio playback can be blocked before a user gesture; ignore gracefully.
  }
}

/** Synthesizes a very subtle mechanical tick pulse. */
export function playSoftTick(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(920, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.025, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
  } catch {
    // Ignore when audio is unavailable.
  }
}

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!notificationsSupported()) return "unsupported";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return "denied";
  }
}

export function sendFocusNotification(title: string, body: string): void {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, tag: "atlas-focus-timer" });
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration; ignore safely.
  }
}
