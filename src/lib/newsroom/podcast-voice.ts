// Browser-safe sound for a podcast episode: each turn is read in its own
// speaker's voice, and the readings are laid end to end with the short pauses
// of real talk (almost none when someone cuts in). The joined recording keeps
// the exact moment every turn and word starts, so the picture can follow it.
import { speechShape, timeCaptionWords, type CaptionWord } from "./reel-captions";
import type { CaptionTiming } from "./reel-voice-timing";

/** Joins one recording per turn into the episode's sound, with `gapsMs[i]` of silence before turn i. */
export function joinConversation(
  texts: string[],
  clips: AudioBuffer[],
  gapsMs: number[],
  createBuffer: (channels: number, length: number, sampleRate: number) => AudioBuffer,
): AudioBuffer {
  const first = clips[0];
  if (!first || clips.length !== texts.length)
    throw new Error("The voices for this episode are incomplete. Make them again.");
  if (clips.some((clip) => clip.sampleRate !== first.sampleRate))
    throw new Error("The voice recordings do not match. Make them again.");
  const gaps = clips.map((_, i) =>
    i === 0 ? 0 : Math.round((first.sampleRate * (gapsMs[i] ?? 300)) / 1000),
  );
  const joined = createBuffer(
    1,
    clips.reduce((sum, clip, i) => sum + clip.length + (gaps[i] ?? 0), 0),
    first.sampleRate,
  );
  const words: CaptionWord[][] = [];
  const starts: number[] = [];
  let offset = 0;
  clips.forEach((clip, i) => {
    offset += gaps[i] ?? 0;
    joined.getChannelData(0).set(clip.getChannelData(0), offset);
    const offsetMs = (offset * 1000) / first.sampleRate;
    starts.push(offsetMs);
    const timed = timeCaptionWords(
      texts[i] ?? "",
      speechShape(clip.getChannelData(0), clip.sampleRate),
    );
    words.push(
      timed.map((word) => ({
        ...word,
        startMs: word.startMs + offsetMs,
        endMs: word.endMs + offsetMs,
      })),
    );
    offset += clip.length;
  });
  const timing: CaptionTiming = { texts: [...texts], words };
  // The story-video planner reads these anchors, so each turn starts exactly where its recording does.
  Object.defineProperty(joined, "reelCaptionTiming", { value: timing, enumerable: false });
  // Where each turn's own recording begins, so a clip of the speaker saying it can be laid exactly over it.
  Object.defineProperty(joined, "turnStartsMs", { value: starts, enumerable: false });
  return joined;
}

const LEVEL_STEP_MS = 40;

/** How loud the recording is through time, 0 to 1 in steps of 40 ms: what moves the speaker's sound bars. */
export function voiceLevels(samples: Float32Array, sampleRate: number): Float32Array {
  const step = Math.max(1, Math.round((sampleRate * LEVEL_STEP_MS) / 1000));
  const levels = new Float32Array(Math.ceil(samples.length / step));
  let peak = 0;
  for (let i = 0; i < levels.length; i += 1) {
    let sum = 0;
    const end = Math.min(samples.length, (i + 1) * step);
    for (let j = i * step; j < end; j += 1) sum += (samples[j] ?? 0) ** 2;
    const rms = Math.sqrt(sum / Math.max(1, end - i * step));
    levels[i] = rms;
    if (rms > peak) peak = rms;
  }
  if (peak > 0)
    for (let i = 0; i < levels.length; i += 1)
      levels[i] = Math.min(1, (levels[i] ?? 0) / (peak * 0.7));
  return levels;
}

export function levelAt(levels: Float32Array | null, ms: number): number {
  if (!levels || ms < 0) return 0;
  return levels[Math.floor(ms / LEVEL_STEP_MS)] ?? 0;
}

/** When each turn's own recording begins inside the joined recording; empty for a recording that was not joined here. */
export function turnStartsOf(voice: AudioBuffer | null | undefined): number[] {
  return (
    (voice as (AudioBuffer & { turnStartsMs?: number[] }) | null | undefined)?.turnStartsMs ?? []
  );
}
