// Sound for the animated market charts, made in the browser from the chart's
// own movement: an opening reveal, a tick as each period arrives, a sweep when
// the ranking changes, a ping when a new entry breaks into the top list, a
// chime when there is a new leader and a closing chord. No audio files and no
// AI: the same cues give the same sound in preview and export.
import { marketYears, type MarketDataset } from "./market-race";

export type MarketCue = { at: number; kind: "year" | "overtake" | "lead" | "finish" };
export type MarketEntrantCue = { at: number; kind: "enter"; count: number };

export type MarketSoundStyle = "broadcast" | "editorial" | "pulse" | "minimal";

export type MarketSoundStyleMeta = {
  id: MarketSoundStyle;
  label: string;
  description: string;
};

export const MARKET_SOUND_STYLES: readonly MarketSoundStyleMeta[] = [
  {
    id: "broadcast",
    label: "Newsroom Broadcast",
    description: "Warm studio bed, pulse, crisp ticks, sweeps, leader chimes and finale chord",
  },
  {
    id: "editorial",
    label: "Clean Editorial",
    description: "Airy pad, warm wooden ticks, soft paper sweeps and gentle closing triad",
  },
  {
    id: "pulse",
    label: "Market Momentum",
    description: "Driving beat, sharp ticks, punchy sweeps, rising build and bold finish",
  },
  {
    id: "minimal",
    label: "Minimal Ticks",
    description: "Data foley only — no background bed, clean ticks, slides and bell cues",
  },
] as const;

export const DEFAULT_MARKET_SOUND_STYLE: MarketSoundStyle = "broadcast";
export const DEFAULT_MARKET_SOUND_VOLUME = 0.85;

export type MarketSoundOptions = {
  style?: MarketSoundStyle;
  volume?: number;
  entrants?: MarketEntrantCue[];
};

export type MarketUiSoundKind =
  | "toggle"
  | "preview"
  | "loaded"
  | "saved"
  | "exported"
  | "cleared"
  | "published"
  | "yearTick";

const ranking = (data: MarketDataset, year: number, top: number) =>
  data.rows
    .filter((r) => r.year === year)
    .sort((a, b) => b.value - a.value || a.country.localeCompare(b.country))
    .slice(0, top)
    .map((r) => r.country);

/** When each sound falls, in seconds, for a chart of these periods played over this long. */
export function marketCues(
  data: MarketDataset,
  years: number[],
  top: number,
  seconds: number,
): MarketCue[] {
  const periods = years.length ? years : marketYears(data);
  const steps = periods.length - 1;
  if (steps < 1) return [];
  const cues: MarketCue[] = [];
  let before = ranking(data, periods[0] ?? 0, top);
  for (let i = 1; i <= steps; i++) {
    const after = ranking(data, periods[i] ?? 0, top);
    const mid = ((i - 0.5) / steps) * seconds;
    // Bars cross halfway between two periods, so that is where a change is heard.
    if (after[0] !== before[0]) cues.push({ at: mid, kind: "lead" });
    else if (after.join("|") !== before.join("|")) cues.push({ at: mid, kind: "overtake" });
    if (i < steps) cues.push({ at: (i / steps) * seconds, kind: "year" });
    before = after;
  }
  cues.push({ at: Math.max(0, seconds - 1.4), kind: "finish" });
  return cues.sort((a, b) => a.at - b.at);
}

/** When a brand-new entrant breaks into the visible top ranking between two periods. */
export function marketEntrantCues(
  data: MarketDataset,
  years: number[],
  top: number,
  seconds: number,
): MarketEntrantCue[] {
  const periods = years.length ? years : marketYears(data);
  const steps = periods.length - 1;
  if (steps < 1) return [];
  const entrants: MarketEntrantCue[] = [];
  let before = new Set(ranking(data, periods[0] ?? 0, top));
  for (let i = 1; i <= steps; i++) {
    const afterList = ranking(data, periods[i] ?? 0, top);
    const added = afterList.filter((name) => !before.has(name)).length;
    if (added > 0) {
      entrants.push({ at: ((i - 0.35) / steps) * seconds, kind: "enter", count: added });
    }
    before = new Set(afterList);
  }
  return entrants;
}

export function marketSoundSummary(
  cues: MarketCue[],
  entrants: MarketEntrantCue[] = [],
): { years: number; overtakes: number; leads: number; entrants: number } {
  let years = 0;
  let overtakes = 0;
  let leads = 0;
  for (const c of cues) {
    if (c.kind === "year") years++;
    else if (c.kind === "overtake") overtakes++;
    else if (c.kind === "lead") leads++;
  }
  return {
    years,
    overtakes,
    leads,
    entrants: entrants.reduce((sum, e) => sum + e.count, 0),
  };
}

const RATE = 48_000;
const rendered = new WeakMap<MarketCue[], Map<string, Promise<AudioBuffer>>>();

function clampVolume(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MARKET_SOUND_VOLUME;
  return Math.max(0, Math.min(1, value));
}

function makeNoiseBuffer(ctx: BaseAudioContext, durationSeconds: number, seedStart = 22_222) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSeconds));
  const noise = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  // A fixed pattern rather than Math.random, so every export of a chart sounds the same.
  let seed = seedStart;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 16_807) % 2_147_483_647;
    samples[i] = seed / 1_073_741_823.5 - 1;
  }
  return noise;
}

function note(
  ctx: BaseAudioContext,
  dest: AudioNode,
  type: OscillatorType,
  hz: number,
  at: number,
  length: number,
  level: number,
  attack = 0.008,
  endHz?: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz, at);
  if (endHz !== undefined && endHz > 0) {
    osc.frequency.exponentialRampToValueAtTime(endHz, at + length);
  }
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(level, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(attack + 0.01, length));
  osc.connect(gain);
  gain.connect(dest);
  osc.start(at);
  osc.stop(at + length + 0.03);
}

function sweep(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  at: number,
  duration: number,
  fromHz: number,
  toHz: number,
  peak: number,
  q = 1.4,
) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = q;
  band.frequency.setValueAtTime(fromHz, at);
  band.frequency.exponentialRampToValueAtTime(toHz, at + duration * 0.9);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + duration * 0.35);
  gain.gain.linearRampToValueAtTime(0, at + duration);
  src.connect(band);
  band.connect(gain);
  gain.connect(dest);
  src.start(at);
  src.stop(at + duration + 0.02);
}

function scheduleOpeningSting(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  style: MarketSoundStyle,
  seconds: number,
  offset = 0,
) {
  if (seconds < 1.2) return;
  if (style === "minimal") {
    note(ctx, dest, "sine", 587.33, offset + 0.03, 0.25, 0.09, 0.006);
    return;
  }
  if (style === "editorial") {
    sweep(ctx, dest, noise, offset + 0.02, 0.34, 320, 1400, 0.07, 2.0);
    note(ctx, dest, "triangle", 329.63, offset + 0.04, 0.55, 0.08, 0.03);
    note(ctx, dest, "sine", 493.88, offset + 0.14, 0.65, 0.06, 0.03);
    return;
  }
  if (style === "pulse") {
    sweep(ctx, dest, noise, offset + 0.01, 0.28, 280, 2600, 0.14, 1.5);
    note(ctx, dest, "sine", 110, offset + 0.03, 0.35, 0.22, 0.005, 55);
    note(ctx, dest, "triangle", 440, offset + 0.06, 0.26, 0.11, 0.005);
    note(ctx, dest, "triangle", 659.25, offset + 0.14, 0.36, 0.1, 0.008);
    return;
  }
  // broadcast
  sweep(ctx, dest, noise, offset + 0.01, 0.36, 260, 1800, 0.11, 1.6);
  note(ctx, dest, "sine", 146.83, offset + 0.03, 0.48, 0.16, 0.01, 73.42);
  note(ctx, dest, "triangle", 293.66, offset + 0.05, 0.45, 0.08, 0.012);
  note(ctx, dest, "triangle", 440, offset + 0.12, 0.55, 0.08, 0.012);
  note(ctx, dest, "sine", 587.33, offset + 0.2, 0.7, 0.07, 0.015);
}

function scheduleBedAndPulse(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  style: MarketSoundStyle,
  seconds: number,
) {
  if (style === "minimal") return;

  if (style === "editorial") {
    const bed = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(340, 0);
    filter.frequency.linearRampToValueAtTime(760, seconds);
    bed.gain.setValueAtTime(0, 0);
    bed.gain.linearRampToValueAtTime(0.04, Math.min(1.2, seconds / 4));
    bed.gain.setValueAtTime(0.04, Math.max(0, seconds - 1.3));
    bed.gain.linearRampToValueAtTime(0, seconds);
    for (const hz of [146.83, 220, 293.66]) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = hz;
      osc.connect(filter);
      osc.start(0);
      osc.stop(seconds);
    }
    filter.connect(bed);
    bed.connect(dest);
    // Gentle soft pulse once per second
    for (let t = 1.0; t < seconds - 1.5; t += 1.0) {
      note(ctx, dest, "sine", 98, t, 0.18, 0.06, 0.01);
    }
    return;
  }

  if (style === "pulse") {
    const bed = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(320, 0);
    filter.frequency.linearRampToValueAtTime(1400, seconds);
    bed.gain.setValueAtTime(0, 0);
    bed.gain.linearRampToValueAtTime(0.055, Math.min(0.6, seconds / 5));
    bed.gain.setValueAtTime(0.065, Math.max(0, seconds - 1.2));
    bed.gain.linearRampToValueAtTime(0, seconds);
    for (const hz of [73.42, 110, 146.83]) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hz;
      osc.connect(filter);
      osc.start(0);
      osc.stop(seconds);
    }
    filter.connect(bed);
    bed.connect(dest);

    const bassPattern = [73.42, 73.42, 98, 110];
    let step = 0;
    for (let t = 0.25; t < seconds - 1.5; t += 0.25) {
      const hz = bassPattern[step % bassPattern.length] ?? 73.42;
      if (step % 2 === 0) {
        note(ctx, dest, "sine", hz * 1.1, t, 0.16, 0.14, 0.005, 48);
      } else {
        // Light crisp shaker/hat tick
        sweep(ctx, dest, noise, t, 0.04, 5200, 7400, 0.035, 3.0);
      }
      if (step % 4 === 2) {
        note(ctx, dest, "triangle", hz * 2, t, 0.12, 0.045, 0.005);
      }
      step++;
    }
    return;
  }

  // broadcast (default): warm studio drone opening over time + soft newsroom pulse
  const bed = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(260, 0);
  filter.frequency.linearRampToValueAtTime(920, seconds);
  bed.gain.setValueAtTime(0, 0);
  bed.gain.linearRampToValueAtTime(0.068, Math.min(1, seconds / 4));
  bed.gain.setValueAtTime(0.068, Math.max(0, seconds - 1.2));
  bed.gain.linearRampToValueAtTime(0, seconds);
  for (const hz of [73.42, 110, 110.6, 146.83]) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = hz;
    osc.connect(filter);
    osc.start(0);
    osc.stop(seconds);
  }
  filter.connect(bed);
  bed.connect(dest);
  // A soft pulse twice a second keeps the race moving.
  for (let t = 0.5; t < seconds - 1.4; t += 0.5) {
    note(ctx, dest, "sine", 55, t, 0.22, 0.15, 0.008);
    if (Math.round(t * 2) % 4 === 0) {
      note(ctx, dest, "triangle", 146.83, t, 0.14, 0.03, 0.006);
    }
  }
}

function scheduleYearTick(
  ctx: BaseAudioContext,
  dest: AudioNode,
  style: MarketSoundStyle,
  at: number,
  index: number,
) {
  const slightLift = 1 + ((index % 4) * 0.025);
  if (style === "minimal") {
    note(ctx, dest, "sine", 1480 * slightLift, at, 0.045, 0.085, 0.003, 980);
    return;
  }
  if (style === "editorial") {
    note(ctx, dest, "triangle", 880 * slightLift, at, 0.075, 0.07, 0.004, 660);
    note(ctx, dest, "sine", 1760 * slightLift, at, 0.04, 0.025, 0.003);
    return;
  }
  if (style === "pulse") {
    note(ctx, dest, "triangle", 1567.98 * slightLift, at, 0.055, 0.095, 0.002, 1174.66);
    return;
  }
  // broadcast
  note(ctx, dest, "sine", 1320 * slightLift, at, 0.065, 0.08, 0.004);
  note(ctx, dest, "triangle", 1980 * slightLift, at, 0.04, 0.028, 0.003);
}

function scheduleEntrant(
  ctx: BaseAudioContext,
  dest: AudioNode,
  style: MarketSoundStyle,
  at: number,
) {
  if (style === "minimal") {
    note(ctx, dest, "sine", 1046.5, at, 0.14, 0.075, 0.004);
    return;
  }
  if (style === "editorial") {
    note(ctx, dest, "sine", 1046.5, at, 0.22, 0.065, 0.008);
    note(ctx, dest, "sine", 1318.5, at + 0.06, 0.28, 0.055, 0.008);
    return;
  }
  if (style === "pulse") {
    note(ctx, dest, "triangle", 880, at, 0.12, 0.09, 0.004);
    note(ctx, dest, "triangle", 1318.5, at + 0.05, 0.2, 0.085, 0.004);
    return;
  }
  // broadcast
  note(ctx, dest, "sine", 880, at, 0.16, 0.075, 0.006);
  note(ctx, dest, "triangle", 1318.5, at + 0.055, 0.24, 0.065, 0.006);
}

function scheduleLeadChime(
  ctx: BaseAudioContext,
  dest: AudioNode,
  style: MarketSoundStyle,
  at: number,
) {
  if (style === "minimal") {
    note(ctx, dest, "sine", 659.25, at + 0.04, 0.26, 0.11, 0.006);
    note(ctx, dest, "sine", 987.77, at + 0.14, 0.36, 0.11, 0.006);
    return;
  }
  if (style === "editorial") {
    note(ctx, dest, "triangle", 523.25, at + 0.04, 0.35, 0.095, 0.01);
    note(ctx, dest, "sine", 783.99, at + 0.14, 0.45, 0.09, 0.01);
    return;
  }
  if (style === "pulse") {
    note(ctx, dest, "sawtooth", 587.33, at + 0.03, 0.22, 0.065, 0.005);
    note(ctx, dest, "triangle", 880, at + 0.1, 0.3, 0.12, 0.005);
    note(ctx, dest, "sine", 1174.66, at + 0.18, 0.42, 0.11, 0.006);
    return;
  }
  // broadcast
  note(ctx, dest, "triangle", 659.25, at + 0.05, 0.32, 0.125, 0.006);
  note(ctx, dest, "triangle", 987.77, at + 0.16, 0.46, 0.125, 0.006);
  note(ctx, dest, "sine", 1318.51, at + 0.24, 0.42, 0.065, 0.01);
}

function scheduleFinish(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  style: MarketSoundStyle,
  at: number,
  seconds: number,
) {
  // Subtle rising swell leading into the final reveal
  if (style !== "minimal" && at > 0.75) {
    sweep(ctx, dest, noise, Math.max(0, at - 0.65), 0.65, 380, 2800, style === "pulse" ? 0.13 : 0.09, 1.3);
  }
  const remain = Math.max(0.25, seconds - at);
  if (style === "minimal") {
    note(ctx, dest, "sine", 523.25, at, Math.min(1.1, remain), 0.11, 0.006);
    note(ctx, dest, "sine", 783.99, at + 0.08, Math.min(1.0, remain), 0.09, 0.006);
    return;
  }
  if (style === "editorial") {
    [329.63, 440, 523.25, 659.25].forEach((hz, i) => {
      const start = at + i * 0.1;
      note(ctx, dest, "triangle", hz, start, Math.max(0.2, Math.min(1.25 - i * 0.1, seconds - start)), 0.095, 0.015);
    });
    return;
  }
  if (style === "pulse") {
    note(ctx, dest, "sine", 146.83, at, 0.45, 0.22, 0.005, 73.42);
    [293.66, 440, 587.33, 739.99, 880].forEach((hz, i) => {
      const start = at + i * 0.05;
      note(ctx, dest, i < 2 ? "sawtooth" : "triangle", hz, start, Math.max(0.2, Math.min(1.25 - i * 0.05, seconds - start)), i < 2 ? 0.055 : 0.105, 0.008);
    });
    return;
  }
  // broadcast: warm major-9th broadcast finale chord
  note(ctx, dest, "sine", 196, at, Math.min(1.2, remain), 0.15, 0.01);
  [392, 523.25, 659.25, 783.99, 987.77].forEach((hz, i) => {
    const start = at + i * 0.08;
    note(ctx, dest, "triangle", hz, start, Math.max(0.2, Math.min(1.3 - i * 0.08, seconds - start)), i === 4 ? 0.075 : 0.105, 0.01);
  });
}

/** Browser-only. The whole sound track for a chart, exactly as long as the video. */
export function renderMarketSound(
  cues: MarketCue[],
  seconds: number,
  options?: MarketSoundOptions,
): Promise<AudioBuffer> {
  const style = options?.style ?? DEFAULT_MARKET_SOUND_STYLE;
  const volume = clampVolume(options?.volume);
  const entrants = options?.entrants ?? [];
  const entrantKey = entrants.map((e) => `${Math.round(e.at * 10)}`).join(",");
  const key = `${style}|${Math.round(volume * 100)}|${Math.round(seconds * 10)}|${entrantKey}`;

  let byKey = rendered.get(cues);
  if (!byKey) {
    byKey = new Map();
    rendered.set(cues, byKey);
  }
  const ready = byKey.get(key);
  if (ready) return ready;

  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * RATE)), RATE);
  // Master chain: gentle limiter/compressor so stacked chimes never clip, then volume & tail fade.
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.15;

  const master = ctx.createGain();
  master.gain.setValueAtTime(volume, 0);
  if (seconds > 0.15) {
    master.gain.setValueAtTime(volume, seconds - 0.08);
    master.gain.linearRampToValueAtTime(0, seconds);
  }
  compressor.connect(master);
  master.connect(ctx.destination);

  const noise = makeNoiseBuffer(ctx, 0.8);

  scheduleOpeningSting(ctx, compressor, noise, style, seconds);
  scheduleBedAndPulse(ctx, compressor, noise, style, seconds);

  let lastSweep = -1;
  let yearIndex = 0;
  for (const cue of cues) {
    const at = Math.min(Math.max(0, cue.at), Math.max(0, seconds - 0.06));
    if (cue.kind === "year") {
      scheduleYearTick(ctx, compressor, style, at, yearIndex++);
    } else if (cue.kind === "finish") {
      scheduleFinish(ctx, compressor, noise, style, at, seconds);
    } else {
      if (at - lastSweep >= 0.2) {
        lastSweep = at;
        const fromHz = style === "editorial" ? 420 : style === "pulse" ? 620 : 500;
        const toHz = style === "editorial" ? 1900 : style === "pulse" ? 3200 : 2600;
        const peak =
          cue.kind === "lead"
            ? style === "minimal"
              ? 0.08
              : 0.21
            : style === "minimal"
              ? 0.06
              : 0.14;
        sweep(ctx, compressor, noise, at, 0.28, fromHz, toHz, peak, 1.4);
      }
      if (cue.kind === "lead") {
        scheduleLeadChime(ctx, compressor, style, at);
      }
    }
  }

  let lastEntrant = -1;
  for (const entrant of entrants) {
    const at = Math.min(Math.max(0, entrant.at), Math.max(0, seconds - 0.2));
    if (at - lastEntrant < 0.28) continue;
    lastEntrant = at;
    scheduleEntrant(ctx, compressor, style, at);
  }

  const made = ctx.startRendering();
  byKey.set(key, made);
  return made;
}

/** Browser-only, zero-latency studio sound effects for chart creation and preview testing. */
export function playMarketUiSound(
  ctx: AudioContext,
  kind: MarketUiSoundKind,
  style: MarketSoundStyle = DEFAULT_MARKET_SOUND_STYLE,
  volume: number = DEFAULT_MARKET_SOUND_VOLUME,
): void {
  const level = clampVolume(volume);
  if (level <= 0.001) return;
  try {
    void ctx.resume();
    const now = ctx.currentTime + 0.01;
    const master = ctx.createGain();
    master.gain.value = level;
    master.connect(ctx.destination);
    const noise = makeNoiseBuffer(ctx, 0.4, 91_823);

    if (kind === "toggle") {
      note(ctx, master, "sine", 783.99, now, 0.11, 0.09, 0.004);
      note(ctx, master, "triangle", 1046.5, now + 0.05, 0.16, 0.075, 0.004);
      return;
    }
    if (kind === "yearTick") {
      scheduleYearTick(ctx, master, style, now, 1);
      return;
    }
    if (kind === "loaded") {
      note(ctx, master, "triangle", 523.25, now, 0.18, 0.09, 0.006);
      note(ctx, master, "triangle", 659.25, now + 0.08, 0.24, 0.09, 0.006);
      note(ctx, master, "sine", 783.99, now + 0.16, 0.34, 0.085, 0.008);
      return;
    }
    if (kind === "saved") {
      note(ctx, master, "sine", 587.33, now, 0.13, 0.085, 0.005);
      note(ctx, master, "sine", 880, now + 0.08, 0.22, 0.08, 0.005);
      return;
    }
    if (kind === "exported" || kind === "cleared") {
      sweep(ctx, master, noise, now, 0.22, 420, 2200, 0.08, 1.8);
      note(ctx, master, "triangle", 392, now + 0.03, 0.35, 0.09, 0.008);
      note(ctx, master, "triangle", 523.25, now + 0.1, 0.42, 0.09, 0.008);
      note(ctx, master, "sine", 659.25, now + 0.18, 0.55, 0.085, 0.01);
      return;
    }
    if (kind === "published") {
      sweep(ctx, master, noise, now, 0.28, 380, 2600, 0.1, 1.5);
      note(ctx, master, "triangle", 523.25, now + 0.02, 0.3, 0.09, 0.006);
      note(ctx, master, "triangle", 659.25, now + 0.1, 0.35, 0.095, 0.006);
      note(ctx, master, "triangle", 783.99, now + 0.18, 0.42, 0.1, 0.006);
      note(ctx, master, "sine", 1046.5, now + 0.27, 0.65, 0.11, 0.008);
      return;
    }
    // "preview": concise audition of the chosen chart sound style
    scheduleOpeningSting(ctx, master, noise, style, 2, now);
    scheduleYearTick(ctx, master, style, now + 0.42, 0);
    scheduleEntrant(ctx, master, style, now + 0.65);
    sweep(ctx, master, noise, now + 0.88, 0.26, 500, 2600, style === "minimal" ? 0.06 : 0.14, 1.4);
    scheduleLeadChime(ctx, master, style, now + 1.02);
  } catch {
    /* Audio playback unavailable in this environment */
  }
}
