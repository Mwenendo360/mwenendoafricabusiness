// Browser-only story video renderer.
// A story video is one script read in a single take over a track of at least
// three different pictures or clips (slow Ken Burns moves, soft dissolves),
// under the TV-style template: logo and dateline on top, and a lower third
// whose strap line changes as each beat of the script is read. The scenes are
// not tied to the beats. Deterministic drawing, no AI, no credits.
import { CARD_INK, cardSize, drawCardPhoto, type CardSpec } from "./card-canvas";
import {
  drawCaption,
  estimateScriptWords,
  speechShape,
  timeScriptWords,
  type CaptionWord,
} from "./reel-captions";
import { encodeReel } from "./reel-encode";
import { MAX_REEL_SHOTS, MIN_REEL_SHOTS } from "./reel-limits";
import { drawTvOverlay, loadTvFonts } from "./reel-template";
import { recordedCaptionWords, type CaptionTiming } from "./reel-voice-timing";

type Drawable = CanvasImageSource & { width: number; height: number };

/** No story video runs shorter than this. */
export const MIN_REEL_MS = 21_000;
/** No story video runs longer than this: five minutes. */
export const MAX_REEL_MS = 300_000;
export const MOTION_FPS = 30;
export { MAX_REEL_BEATS, MAX_REEL_SHOTS, MIN_REEL_BEATS, MIN_REEL_SHOTS } from "./reel-limits";
/** Length of a scene when nothing else decides it. */
export const SLIDE_MS = 7000;
export const CROSSFADE_MS = 700;
/** Shortest side a B-roll picture needs to stay sharp on a 1200px card. */
export const MIN_BROLL_SIDE = 800;

/** Largest clip file a slide takes, so it can be stored with the post. */
export const MAX_CLIP_BYTES = 14 * 1024 * 1024;

/** True when a slide's visual is a moving clip rather than a still picture. */
export function isReelClip(shot: unknown): shot is HTMLVideoElement {
  return typeof HTMLVideoElement !== "undefined" && shot instanceof HTMLVideoElement;
}

/**
 * Loads a clip ready to be drawn under the reel template: silent (the narrator is
 * the only voice), looping when shorter than its slide, and showing its first frame.
 */
export function loadReelClip(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const clip = document.createElement("video");
    clip.muted = true;
    clip.loop = true;
    clip.playsInline = true;
    clip.preload = "auto";
    clip.onloadeddata = () => {
      // The card renderer sizes a visual by width and height, like a picture.
      clip.width = clip.videoWidth;
      clip.height = clip.videoHeight;
      if (!clip.videoWidth || !clip.videoHeight)
        reject(new Error("The clip has no picture track."));
      else resolve(clip);
    };
    clip.onerror = () =>
      reject(new Error("The clip could not be played in this browser. Use an MP4 or WebM file."));
    clip.src = src;
  });
}

/** Rewinds a clip to its first frame and waits until that frame can be drawn. */
function rewindClip(clip: HTMLVideoElement): Promise<void> {
  clip.pause();
  if (clip.currentTime === 0 && clip.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clip.removeEventListener("seeked", done);
      resolve();
    };
    clip.addEventListener("seeked", done);
    clip.currentTime = 0;
    // A clip that never reports the seek must not hang the recording.
    setTimeout(done, 1500);
  });
}

/** Plays only the clips on screen at this moment: the current scene and the one dissolving in. */
function syncClips(photos: Array<Drawable | null>, lengths: number[], ms: number) {
  const s = shotAtLengths(ms, lengths);
  photos.forEach((shot, i) => {
    if (!isReelClip(shot)) return;
    const onScreen = i === s.index || (i === s.next && s.mix > 0);
    if (onScreen && shot.paused)
      void shot.play().catch(() => {
        /* the frame stays still */
      });
    else if (!onScreen && !shot.paused) shot.pause();
  });
}

/** Moves a clip to an exact moment (repeating when it is shorter) and waits until that picture can be drawn. */
function seekClip(clip: HTMLVideoElement, seconds: number): Promise<void> {
  if (!clip.paused) clip.pause();
  const length = Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
  const target = length ? seconds % length : 0;
  if (Math.abs(clip.currentTime - target) < 0.002 && clip.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(), 1500);
    const done = () => {
      clearTimeout(timer);
      clip.removeEventListener("seeked", done);
      resolve();
    };
    clip.addEventListener("seeked", done);
    clip.currentTime = target;
  });
}

/** Puts every clip on screen at the picture it shows at this exact moment of the video. */
async function seekClips(photos: Array<Drawable | null>, lengths: number[], ms: number) {
  const s = shotAtLengths(ms, lengths);
  const current = photos[s.index];
  // A clip has already run through the dissolve that brought it in.
  if (isReelClip(current))
    await seekClip(current, (s.progress * s.len + (s.index > 0 ? CROSSFADE_MS : 0)) / 1000);
  const next = s.next === null ? null : photos[s.next];
  if (isReelClip(next) && s.mix > 0) await seekClip(next, (s.mix * CROSSFADE_MS) / 1000);
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

/** The narrator starts this long after the video opens. */
export const NARRATION_LEAD_MS = 500;
/** One clear second after the last word before the video ends. */
export const NARRATION_TAIL_MS = 1000;
/** A strap line changes this long before the first word of its beat is read. */
export const STRAP_LEAD_MS = 200;

/** The words of a story video as they are drawn: for each beat a strap line, the words read and, where it has one, a title of its own. */
export type ReelStory = {
  headline: string;
  kicker: string;
  straps: string[];
  texts: string[];
  titles?: string[];
};
/** A narrator clip, or anything shaped like one. */
export type VoiceClip = {
  duration: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
  reelCaptionTiming?: CaptionTiming;
};
/** The timing of a story video: how long it runs, when each scene and each beat starts, and when each word is said. */
export type ReelPlan = {
  durationMs: number;
  sceneLengths: number[];
  beatStarts: number[];
  words: CaptionWord[][];
};

/**
 * Times a story video. With a narrator clip everything follows the voice: the
 * video runs until the whole script has been read plus a one-second pause, so
 * the narrator is never cut off. Without one the script is paced for reading.
 * The scenes share the running time equally and are not tied to the beats.
 */
export function planReel(texts: string[], scenes: number, clip?: VoiceClip | null): ReelPlan {
  const timed = clip
    ? (recordedCaptionWords(clip, texts) ??
      timeScriptWords(texts, speechShape(clip.getChannelData(0), clip.sampleRate)))
    : estimateScriptWords(texts);
  const words = timed.map((beat) =>
    beat.map((word) => ({
      ...word,
      startMs: word.startMs + NARRATION_LEAD_MS,
      endMs: word.endMs + NARRATION_LEAD_MS,
    })),
  );
  const lastWord = words.flat().reduce((a, word) => Math.max(a, word.endMs), 0);
  const voiceEnd = clip ? NARRATION_LEAD_MS + clip.duration * 1000 : lastWord;
  const durationMs = Math.max(MIN_REEL_MS, Math.ceil((voiceEnd + NARRATION_TAIL_MS) / 100) * 100);
  const beatStarts: number[] = [];
  words.forEach((beat, i) => {
    const previous = beatStarts[i - 1] ?? 0;
    const said = words[i - 1]?.at(-1)?.endMs ?? 0;
    beatStarts.push(
      i === 0 ? 0 : Math.max(previous, said, (beat[0]?.startMs ?? previous) - STRAP_LEAD_MS),
    );
  });
  const count = Math.max(1, scenes);
  return {
    durationMs,
    sceneLengths: Array.from({ length: count }, () => durationMs / count),
    beatStarts,
    words,
  };
}

/** Why a video of this length cannot be made, or null when it can. */
export function reelLengthIssue(durationMs: number): string | null {
  if (durationMs <= MAX_REEL_MS) return null;
  const over = Math.ceil((durationMs - MAX_REEL_MS) / 1000);
  return `This script takes longer than five minutes to read (about ${over} second${over === 1 ? "" : "s"} over). Shorten it and make the video again.`;
}

/** A running time as an editor reads it: seconds under a minute, minutes and seconds above. */
export function reelLengthLabel(durationMs: number): string {
  const seconds = Math.round(durationMs / 1000);
  if (seconds < 60) return `${seconds} seconds`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest} s` : ""}`;
}

/** Which beat of the script is being read at a moment in the video. */
export function beatAt(plan: ReelPlan, ms: number): number {
  let index = 0;
  plan.beatStarts.forEach((start, i) => {
    if (ms >= start) index = i;
  });
  return index;
}

/** Why a set of pictures cannot make a reel yet, or null when it can. */
export function reelReadiness(keys: Array<string | null | undefined>): string | null {
  const distinct = new Set(keys.filter((k): k is string => Boolean(k && k.trim())));
  if (keys.length > MAX_REEL_SHOTS) return `A video takes ${MAX_REEL_SHOTS} scenes at most.`;
  // Every scene needs a picture of its own: three by default, more when scenes are added.
  const needed = Math.max(MIN_REEL_SHOTS, keys.length);
  if (distinct.size < needed) {
    const missing = needed - distinct.size;
    const why =
      needed === MIN_REEL_SHOTS
        ? `a video needs at least ${MIN_REEL_SHOTS}`
        : `each of the ${needed} scenes needs its own`;
    return `Add ${missing} more different picture${missing === 1 ? "" : "s"}: ${why}.`;
  }
  return null;
}

/** True when a picture is large enough to stay sharp in the reel. */
export function sharpEnough(width: number, height: number): boolean {
  return Math.min(width, height) >= MIN_BROLL_SIDE;
}

/** A strap line written by the article filler or the AI tool is a short phrase, never a full sentence. */
export const SLIDE_HEADLINE_MAX_WORDS = 6;

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);

/** Estimated explainer line count when no canvas is available to measure it. */
export function approxExplainerLines(text: string, charsPerLine = 80): number {
  let lines = 0;
  let current = 0;
  for (const word of words(text)) {
    const next = current ? current + 1 + word.length : word.length;
    if (next <= charsPerLine || !current) current = next;
    else {
      lines += 1;
      current = word.length;
    }
  }
  return lines + (current ? 1 : 0);
}

/** Tidies slide text: single spaces and no em dash, which house style bans. */
export function cleanSlideText(text: string): string {
  return text
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Small words that say nothing about a slide's point. */
const ECHO_STOP = new Set([
  "the",
  "and",
  "for",
  "from",
  "with",
  "that",
  "this",
  "these",
  "those",
  "into",
  "over",
  "after",
  "before",
  "amid",
  "per",
  "has",
  "have",
  "had",
  "was",
  "were",
  "are",
  "will",
  "its",
  "his",
  "her",
  "their",
  "your",
  "our",
  "not",
  "but",
  "than",
  "why",
  "how",
  "what",
  "when",
  "where",
  "who",
  "which",
  "now",
  "new",
  "more",
  "most",
  "all",
  "out",
  "about",
  "been",
]);
const echoStem = (w: string) => {
  for (const end of ["ing", "ed", "s"])
    if (w.endsWith(end) && w.length - end.length >= 3) return w.slice(0, -end.length);
  return w;
};
function echoWords(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text
    .toLowerCase()
    .replace(/[’']s\b/g, "")
    .split(/[^a-z0-9.]+/)) {
    const w = raw.replace(/^\.+|\.+$/g, "");
    if (!w || ECHO_STOP.has(w) || (w.length < 3 && !/\d/.test(w))) continue;
    out.add(echoStem(w));
  }
  return [...out];
}
const sameEchoWord = (a: string, b: string) =>
  a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** How much of a slide headline its explainer says again: the words shared and their share of the headline. */
export function headlineEcho(
  headline: string,
  explainer: string,
): { shared: number; share: number } {
  const head = echoWords(headline);
  const body = echoWords(explainer);
  if (!head.length || !body.length) return { shared: 0, share: 0 };
  const shared = head.filter((h) => body.some((b) => sameEchoWord(h, b))).length;
  return { shared, share: shared / head.length };
}

/** True when the explainer mostly says the headline again instead of adding to it. */
export function explainerRepeatsHeadline(headline: string, explainer: string): boolean {
  const { shared, share } = headlineEcho(headline, explainer);
  return shared >= 2 && share > 0.5;
}

/** Which shot is on screen at ms, and how far the dissolve into the next is. */
export function shotAt(ms: number, shots: number, duration = MIN_REEL_MS) {
  const n = Math.max(1, shots);
  return shotAtLengths(
    ms,
    Array.from({ length: n }, () => duration / n),
  );
}

/** The same, for slides of different lengths (narrated slides can hold longer). */
export function shotAtLengths(ms: number, lengths: number[]) {
  const n = Math.max(1, lengths.length);
  const duration = lengths.reduce((a, b) => a + b, 0) || SLIDE_MS;
  const t = Math.min(Math.max(0, ms), duration - 1);
  let index = 0;
  let startMs = 0;
  while (index < n - 1 && t >= startMs + (lengths[index] ?? 0)) {
    startMs += lengths[index] ?? 0;
    index += 1;
  }
  const len = lengths[index] ?? SLIDE_MS;
  const into = t - startMs;
  const fadeStart = len - CROSSFADE_MS;
  const mix = index < n - 1 && into > fadeStart ? clamp01((into - fadeStart) / CROSSFADE_MS) : 0;
  // Progress runs a little past the shot so the move continues through the dissolve.
  const progress = clamp01(into / len);
  return { index, next: index < n - 1 ? index + 1 : null, mix, progress, len };
}

/** Photo framing for shot `shot` at progress t: alternating push in and pull out. */
export function motionPhotoFrame(spec: CardSpec, t: number, shot = 0): CardSpec["photo"] {
  const p = clamp01(t);
  const { w } = cardSize(spec.aspect);
  const pullOut = shot % 2 === 1;
  const zoomGain = pullOut ? 0.06 * (1 - p) + 0.01 : 0.07 * p;
  const dir = shot % 3 === 2 ? 1 : -1;
  return {
    zoom: spec.photo.zoom * (1 + zoomGain),
    offsetX: spec.photo.offsetX + dir * w * 0.015 * p,
    offsetY: spec.photo.offsetY - w * 0.01 * p,
  };
}

/** Draws one frame of the story video at elapsed milliseconds. */
export function drawReelFrame(
  ctx: CanvasRenderingContext2D,
  spec: CardSpec,
  shots: Array<Drawable | null>,
  logo: Drawable | null,
  ms: number,
  story: ReelStory,
  plan: ReelPlan,
  options?: { captions?: boolean },
) {
  const { w, h } = cardSize(spec.aspect);
  const list = shots.length ? shots : [null];
  const s = shotAtLengths(
    ms,
    plan.sceneLengths.length === list.length
      ? plan.sceneLengths
      : list.map(() => plan.durationMs / list.length),
  );
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, 0, w, h);
  drawCardPhoto(
    ctx,
    { photo: motionPhotoFrame(spec, s.progress, s.index) },
    list[s.index] ?? null,
    w,
    h,
  );
  if (s.next !== null && s.mix > 0) {
    // Only the picture dissolves: the template on top stays still.
    ctx.save();
    ctx.globalAlpha = ease(s.mix);
    drawCardPhoto(ctx, { photo: motionPhotoFrame(spec, 0, s.next) }, list[s.next] ?? null, w, h);
    ctx.restore();
  }
  const beat = beatAt(plan, ms);
  // The opening strap is there from frame zero, so covers and paused players are never bare.
  drawTvOverlay(ctx, spec, logo, {
    kicker: story.kicker,
    // A beat with a title of its own shows it in the headline box while it is read.
    headline: story.titles?.[beat] || story.headline,
    strap: story.straps[beat] ?? "",
    ...(beat > 0
      ? {
          previousStrap: story.straps[beat - 1] ?? "",
          strapAgeMs: ms - (plan.beatStarts[beat] ?? 0),
        }
      : {}),
  });
  // Captions sit on top of everything, lit word by word against the narrator's own clock.
  const spoken = options?.captions ? plan.words[beat] : undefined;
  if (spoken?.length) drawCaption(ctx, w, h, spec.margin, spoken, ms);
}

/** Draws one still of the template for the editor's preview: a scene with the strap line of one beat. */
export function drawReelStill(
  ctx: CanvasRenderingContext2D,
  spec: CardSpec,
  shot: Drawable | null,
  logo: Drawable | null,
  story: ReelStory,
  beat = 0,
) {
  const { w, h } = cardSize(spec.aspect);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, 0, w, h);
  drawCardPhoto(ctx, spec, shot, w, h);
  drawTvOverlay(ctx, spec, logo, {
    kicker: story.kicker,
    headline: story.titles?.[beat] || story.headline,
    strap: story.straps[beat] ?? "",
  });
}

/** Draws the video's opening frame as a JPEG cover: headline, kicker and first strap line burned in. */
export async function renderReelPoster(
  spec: CardSpec,
  shots: Drawable[],
  logo: Drawable | null,
  story: ReelStory,
): Promise<Blob> {
  // A clip on scene 1 gives the cover its first frame.
  if (isReelClip(shots[0])) await rewindClip(shots[0]);
  await loadTvFonts();
  const { w, h } = cardSize(spec.aspect);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  drawReelFrame(ctx, spec, shots, logo, 0, story, planReel(story.texts, shots.length));
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The video cover could not be made."))),
      "image/jpeg",
      0.9,
    ),
  );
}

/**
 * Recording quality for a video length: longer videos use a lower rate so the
 * file stays small enough to store and post, but never so low that a
 * five-minute video turns blocky.
 */
export function reelBitrate(durationMs: number): number {
  const seconds = Math.max(1, durationMs / 1000);
  return Math.round(Math.min(5_000_000, Math.max(1_000_000, (20 * 8_000_000) / seconds)));
}

function pickMime(withSound = false): string {
  const options = withSound
    ? [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4;codecs=avc1,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm",
      ]
    : ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  return (
    options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ??
    "video/webm"
  );
}

/**
 * Makes the story video and returns the file. The narrator's single reading of
 * the script is its sound track. The file is written frame by frame, each frame
 * drawn for its own exact moment, so picture, captions and voice stay in step
 * from the first frame; only a browser that cannot do that films the screen instead.
 */
export async function renderMotionReel(
  spec: CardSpec,
  photos: Drawable[],
  logo: Drawable | null,
  onProgress: ((p: number) => void) | undefined,
  story: ReelStory,
  narration?: AudioBuffer | null,
  options?: { captions?: boolean },
): Promise<{ blob: Blob; mime: string; ext: string; durationMs: number }> {
  if (photos.length < MIN_REEL_SHOTS)
    throw new Error(`A video needs at least ${MIN_REEL_SHOTS} different pictures or clips.`);
  if (photos.length > MAX_REEL_SHOTS)
    throw new Error(`A video takes ${MAX_REEL_SHOTS} scenes at most.`);
  const { w, h } = cardSize(spec.aspect);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const voiced = Boolean(narration);
  const plan = planReel(story.texts, photos.length, narration);
  const lengths = plan.sceneLengths;
  const duration = plan.durationMs;
  const draw = (ms: number) => drawReelFrame(ctx, spec, photos, logo, ms, story, plan, options);
  const mime = pickMime(voiced);
  await loadTvFonts();
  const clips = photos.filter(isReelClip);
  await Promise.all(clips.map(rewindClip));
  draw(0);
  try {
    const made = await encodeReel({
      canvas,
      durationMs: duration,
      fps: MOTION_FPS,
      bitrate: reelBitrate(duration),
      drawFrame: async (ms) => {
        await seekClips(photos, lengths, ms);
        draw(ms);
      },
      voice: narration ?? null,
      voiceLeadMs: NARRATION_LEAD_MS,
      ...(onProgress ? { onProgress } : {}),
    });
    if (made) return { ...made, durationMs: duration };
  } catch (e) {
    console.warn("[reel] frame-by-frame video failed, filming the screen instead", e);
  }
  await Promise.all(clips.map(rewindClip));
  draw(0);
  const stream = canvas.captureStream(MOTION_FPS);
  const sound = voiced ? new AudioContext() : null;
  const voiceOut = sound?.createMediaStreamDestination() ?? null;
  voiceOut?.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  if (sound) await sound.resume();
  const rec = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: reelBitrate(duration),
    ...(voiced ? { audioBitsPerSecond: 128_000 } : {}),
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const done = new Promise<void>((r) => {
    rec.onstop = () => r();
  });
  rec.start(250);
  const start = performance.now();
  // The recording never stops while the narrator is still speaking, even if the sound clock runs late.
  let voiceOver = () => true;
  if (sound && voiceOut) {
    // The one reading starts just after the video opens.
    const t0 = sound.currentTime;
    const source = sound.createBufferSource();
    source.buffer = narration ?? null;
    source.connect(voiceOut);
    source.start(t0 + NARRATION_LEAD_MS / 1000);
    const lastWordAt = NARRATION_LEAD_MS / 1000 + (narration?.duration ?? 0);
    voiceOver = () => sound.currentTime - t0 >= lastWordAt + NARRATION_TAIL_MS / 1000;
    // An inaudible bed keeps the sound track running to the last frame. Without it the
    // track ends on the narrator's final syllable and players clip the end of the sentence.
    const bed = sound.createOscillator();
    const bedLevel = sound.createGain();
    bed.frequency.value = 30;
    bedLevel.gain.value = 0.0002;
    bed.connect(bedLevel).connect(voiceOut);
    bed.start(t0);
  }
  await new Promise<void>((resolve) => {
    const tick = () => {
      const ms = performance.now() - start;
      syncClips(photos, lengths, Math.min(ms, duration));
      draw(Math.min(ms, duration));
      onProgress?.(Math.min(1, ms / duration));
      // A stalled sound clock gets five more seconds at most, so a recording can never hang.
      if (ms >= duration && (voiceOver() || ms >= duration + 5000)) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  await done;
  clips.forEach((clip) => clip.pause());
  stream.getTracks().forEach((tr) => tr.stop());
  if (sound) void sound.close();
  const type = mime.split(";")[0] ?? "video/webm";
  return {
    blob: new Blob(chunks, { type }),
    mime: type,
    ext: type.includes("mp4") ? "mp4" : "webm",
    durationMs: duration,
  };
}
