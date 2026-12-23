// Sound for the animated market charts, made in the browser from the chart's
// own movement: a tick as each period arrives, a sweep when the ranking
// changes, a chime when there is a new leader and a closing chord. No audio
// files and no AI: the same cues give the same sound in preview and export.
import { marketYears, type MarketDataset } from "./market-race";

export type MarketCue = { at: number; kind: "year" | "overtake" | "lead" | "finish" };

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

const RATE = 48_000;
const rendered = new WeakMap<MarketCue[], Promise<AudioBuffer>>();

function note(
  ctx: BaseAudioContext,
  type: OscillatorType,
  hz: number,
  at: number,
  length: number,
  level: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = hz;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(level, at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

/** Browser-only. The whole sound track for a chart, exactly as long as the video. */
export function renderMarketSound(cues: MarketCue[], seconds: number): Promise<AudioBuffer> {
  const ready = rendered.get(cues);
  if (ready) return ready;
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  // Bed: a low, warm drone that opens up slowly as the years advance.
  const bed = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(260, 0);
  filter.frequency.linearRampToValueAtTime(900, seconds);
  bed.gain.setValueAtTime(0, 0);
  bed.gain.linearRampToValueAtTime(0.07, Math.min(1, seconds / 4));
  bed.gain.setValueAtTime(0.07, Math.max(0, seconds - 1.2));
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
  bed.connect(ctx.destination);
  // A soft pulse twice a second keeps the race moving.
  for (let t = 0.5; t < seconds - 1.4; t += 0.5) note(ctx, "sine", 55, t, 0.22, 0.16);
  const noise = ctx.createBuffer(1, RATE * 0.3, RATE);
  const samples = noise.getChannelData(0);
  // A fixed pattern rather than Math.random, so every export of a chart sounds the same.
  let seed = 22_222;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 16_807) % 2_147_483_647;
    samples[i] = seed / 1_073_741_823.5 - 1;
  }
  let lastSweep = -1;
  for (const cue of cues) {
    const at = Math.min(Math.max(0, cue.at), Math.max(0, seconds - 0.05));
    if (cue.kind === "year") note(ctx, "sine", 1320, at, 0.07, 0.07);
    else if (cue.kind === "finish")
      [392, 523.25, 659.25, 783.99].forEach((hz, i) =>
        note(ctx, "triangle", hz, at + i * 0.09, 1.2 - i * 0.09, 0.11),
      );
    else {
      if (at - lastSweep >= 0.2) {
        lastSweep = at;
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const band = ctx.createBiquadFilter();
        band.type = "bandpass";
        band.Q.value = 1.4;
        band.frequency.setValueAtTime(500, at);
        band.frequency.exponentialRampToValueAtTime(2600, at + 0.24);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(cue.kind === "lead" ? 0.2 : 0.13, at + 0.1);
        gain.gain.linearRampToValueAtTime(0, at + 0.27);
        src.connect(band);
        band.connect(gain);
        gain.connect(ctx.destination);
        src.start(at);
        src.stop(at + 0.28);
      }
      if (cue.kind === "lead") {
        note(ctx, "triangle", 659.25, at + 0.05, 0.3, 0.12);
        note(ctx, "triangle", 987.77, at + 0.17, 0.45, 0.12);
      }
    }
  }
  const made = ctx.startRendering();
  rendered.set(cues, made);
  return made;
}
