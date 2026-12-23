// Browser-safe recording anchors for one continuous narrator track.
import { speechShape, timeCaptionWords, type CaptionWord } from "./reel-captions";
import { narrationParts, NARRATION_JOIN_MS } from "./reel-narration";

export type NarrationSegment = { beat: number; text: string };
export type CaptionTiming = { texts: string[]; words: CaptionWord[][] };

export function narrationSegments(texts: string[]): NarrationSegment[] {
  // Keep related sentences together so the voice does not reset at every full stop.
  // Split only an oversized beat to meet the speech service's input limit.
  return texts.flatMap((text, beat) =>
    narrationParts([text]).map((part) => ({ beat, text: part })),
  );
}

/** Join actual recordings and retain exact beat boundaries; words follow pauses within each recording. */
export function joinTimedNarration(
  texts: string[],
  segments: NarrationSegment[],
  clips: AudioBuffer[],
  createBuffer: (channels: number, length: number, sampleRate: number) => AudioBuffer,
): AudioBuffer {
  const first = clips[0];
  if (!first || clips.length !== segments.length)
    throw new Error("The narrator reading is incomplete.");
  if (clips.some((clip) => clip.sampleRate !== first.sampleRate))
    throw new Error("The narrator recordings have different sample rates.");
  const gap = Math.round((first.sampleRate * NARRATION_JOIN_MS) / 1000);
  const joined = createBuffer(
    1,
    clips.reduce((sum, clip) => sum + clip.length, 0) + gap * (clips.length - 1),
    first.sampleRate,
  );
  const words: CaptionWord[][] = texts.map(() => []);
  let offset = 0;
  clips.forEach((clip, i) => {
    const segment = segments[i];
    if (!segment) throw new Error("The narrator reading is incomplete.");
    joined.getChannelData(0).set(clip.getChannelData(0), offset);
    const offsetMs = (offset * 1000) / first.sampleRate;
    const timed = timeCaptionWords(
      segment.text,
      speechShape(clip.getChannelData(0), clip.sampleRate),
    );
    words[segment.beat]?.push(
      ...timed.map((word) => ({
        ...word,
        startMs: word.startMs + offsetMs,
        endMs: word.endMs + offsetMs,
      })),
    );
    offset += clip.length + gap;
  });
  // Keep anchors on the recording itself so separately loaded renderer modules share them.
  Object.defineProperty(joined, "reelCaptionTiming", {
    value: { texts: [...texts], words },
    enumerable: false,
  });
  return joined;
}

export function recordedCaptionWords(
  clip: { reelCaptionTiming?: CaptionTiming },
  texts: string[],
): CaptionWord[][] | null {
  const recorded = clip.reelCaptionTiming;
  if (
    !recorded ||
    recorded.texts.length !== texts.length ||
    !texts.every((text, i) => text === recorded.texts[i])
  )
    return null;
  return recorded.words;
}
