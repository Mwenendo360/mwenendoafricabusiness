// Browser-only podcast episode maker. Reuses the story-video machinery: the
// planner that times every turn and word against the recording, and the
// frame-by-frame encoder that keeps picture, captions and voices in step.
import {
  MOTION_FPS,
  NARRATION_LEAD_MS,
  beatAt,
  planReel,
  reelBitrate,
  reelLengthIssue,
  type ReelPlan,
} from "./card-motion";
import { encodeReel } from "./reel-encode";
import { loadTvFonts } from "./reel-template";
import {
  podcastFormat,
  podcastShape,
  type PodcastSpeaker,
  type PodcastTurn,
} from "./podcast-script";
import { drawPodcastFrame, studioTiles, type StudioSpeaker } from "./podcast-template";
import { cameraAt, focusTiles, listenSecondsAt } from "./podcast-camera";
import { drawPodcastCover } from "./podcast-cover";
import { levelAt, turnStartsOf, voiceLevels } from "./podcast-voice";

type Drawable = CanvasImageSource & { width: number; height: number };

export type PodcastScene = {
  shape: string;
  format: string;
  title: string;
  speakers: PodcastSpeaker[];
  /** One portrait per speaker, in the same order; null draws their initials. */
  portraits: Array<Drawable | null>;
  turns: PodcastTurn[];
  logo: Drawable | null;
  /** The studio picture the cover is built on; without it the cover is the opening frame. */
  backdrop?: Drawable | null;
  /** One lip-synced clip per turn of the speaker saying it, where an editor has had the presenters animated; null keeps the still photo. */
  talks?: Array<HTMLVideoElement | null>;
  /** One listening clip per speaker, in the same order, from the library; null keeps the still photo while they listen. */
  listens?: Array<HTMLVideoElement | null>;
  /** How the studio is framed (podcast-camera); everyone side by side when absent. */
  camera?: string;
};

const studioSpeakers = (
  scene: PodcastScene,
  active = -1,
  talking: Drawable | null = null,
  ms: number | null = null,
): StudioSpeaker[] =>
  scene.speakers.map((s, i) => {
    const clip = ms === null ? null : (scene.listens?.[i] ?? null);
    const listening =
      clip && clip.readyState >= 2 && listenSecondsAt(ms ?? 0, i, clip.duration) !== null
        ? clip
        : null;
    return {
      name: s.name,
      title: s.title,
      seat: s.seat,
      portrait: scene.portraits[i] ?? null,
      ...(i === active && talking ? { talking } : {}),
      ...(listening ? { listening } : {}),
    };
  });

/** Moves a clip to a moment and waits until that picture can be drawn. A clip that never reports the move must not hang the episode. */
function seekClip(clip: HTMLVideoElement, at: number): Promise<void> {
  if (!clip.paused) clip.pause();
  if (Math.abs(clip.currentTime - at) < 0.002 && clip.readyState >= 2) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => done(), 1500);
    const done = () => {
      clearTimeout(timer);
      clip.removeEventListener("seeked", done);
      resolve();
    };
    clip.addEventListener("seeked", done);
    clip.currentTime = at;
  });
}

/**
 * The moment inside a turn's clip that belongs to this moment of the episode, in seconds.
 * Before the speaker starts the clip waits on its first picture, and once it has run out it holds its last, so the speaker never snaps back to the still photo mid-turn.
 */
export function talkSecondsAt(ms: number, turnStartMs: number, clipSeconds: number): number | null {
  if (!Number.isFinite(clipSeconds) || clipSeconds <= 0) return null;
  return Math.min(Math.max(0, (ms - turnStartMs) / 1000), Math.max(0, clipSeconds - 0.04));
}

/** When each turn's clip starts in the episode: where its own recording starts, or the turn's start when there is no recording. */
function talkStarts(plan: ReelPlan, voice?: AudioBuffer | null): number[] {
  const exact = turnStartsOf(voice);
  return plan.beatStarts.map((start, i) =>
    exact[i] !== undefined ? exact[i] + NARRATION_LEAD_MS : start,
  );
}

/** Moves every clip on screen to the picture it shows at this moment: the current turn's talking clip and each other speaker's listening clip. */
export async function seekPodcastTalk(
  scene: PodcastScene,
  plan: ReelPlan,
  ms: number,
  voice?: AudioBuffer | null,
): Promise<void> {
  const turn = beatAt(plan, ms);
  const clip = scene.talks?.[turn] ?? null;
  const talkAt = clip ? talkSecondsAt(ms, talkStarts(plan, voice)[turn] ?? 0, clip.duration) : null;
  const talker = clip && talkAt !== null ? (scene.turns[turn]?.speaker ?? -1) : -1;
  const moves: Array<Promise<void>> = clip && talkAt !== null ? [seekClip(clip, talkAt)] : [];
  (scene.listens ?? []).forEach((listen, i) => {
    const at = listen && i !== talker ? listenSecondsAt(ms, i, listen.duration) : null;
    if (listen && at !== null) moves.push(seekClip(listen, at));
  });
  await Promise.all(moves);
}

/** When every turn and word of the episode happens: follows the recording when there is one, paced for reading otherwise. */
export function podcastPlan(turns: PodcastTurn[], voice?: AudioBuffer | null): ReelPlan {
  return planReel(
    turns.map((t) => t.text),
    1,
    voice ?? null,
  );
}

/** A stand-in for a voice, used to preview how the speakers move before anything is recorded: syllables in phrases with short breaths between. */
export function standInLevel(ms: number): number {
  const phrase = Math.sin(ms / 1100) > -0.6 ? 1 : 0.1;
  return (
    Math.min(1, Math.max(0, 0.45 + 0.35 * Math.sin(ms / 140) + 0.25 * Math.sin(ms / 61 + 1.3))) *
    phrase
  );
}

/** Loudness averaged over a fifth of a second, so the speaker's picture follows the voice without shaking. */
function smoothLevel(read: (ms: number) => number, ms: number): number {
  let sum = 0;
  for (let i = -3; i <= 2; i += 1) sum += read(ms + i * 40);
  return sum / 6;
}

/** Draws the episode as it looks at one moment. With standIn, a pretend voice moves the speakers when there is no recording. */
export function drawPodcastAt(
  ctx: CanvasRenderingContext2D,
  scene: PodcastScene,
  plan: ReelPlan,
  levels: Float32Array | null,
  ms: number,
  captions: boolean,
  standIn = false,
  voice: AudioBuffer | null = null,
) {
  const read = (at: number) =>
    levels ? levelAt(levels, at - NARRATION_LEAD_MS) : standIn ? standInLevel(at) : 0;
  const { w, h } = podcastShape(scene.shape);
  const turn = beatAt(plan, ms);
  const active = scene.turns[turn]?.speaker ?? 0;
  const previous = turn > 0 ? (scene.turns[turn - 1]?.speaker ?? active) : active;
  // The speaker's clip is shown only while it has a picture for this moment; otherwise their still photo stays.
  const clip = scene.talks?.[turn] ?? null;
  const talk =
    clip &&
    clip.readyState >= 2 &&
    talkSecondsAt(ms, talkStarts(plan, voice)[turn] ?? 0, clip.duration) !== null
      ? clip
      : null;
  drawPodcastFrame(ctx, w, h, {
    title: scene.title,
    format: podcastFormat(scene.format).label,
    speakers: studioSpeakers(scene, active, talk, ms),
    tiles: focusTiles(
      studioTiles(scene.speakers.length, w, h),
      cameraAt(
        scene.camera,
        plan.beatStarts,
        plan.durationMs,
        scene.turns.map((t) => t.speaker),
        ms,
      ),
    ),
    active,
    previous,
    sinceMs: ms - (plan.beatStarts[turn] ?? 0),
    level: read(ms),
    energy: smoothLevel(read, ms),
    ms,
    logo: scene.logo,
    words: captions ? plan.words[turn] : undefined,
  });
}

function studioCanvas(scene: PodcastScene) {
  const { w, h } = podcastShape(scene.shape);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the episode.");
  return { canvas, ctx };
}

/** Draws the episode's cover: the studio picture with the title and the people, or the opening frame when the picture is missing. */
export function drawPodcastCoverFor(ctx: CanvasRenderingContext2D, scene: PodcastScene) {
  const { w, h } = podcastShape(scene.shape);
  if (scene.backdrop)
    drawPodcastCover(ctx, w, h, {
      title: scene.title,
      format: podcastFormat(scene.format).label,
      speakers: studioSpeakers(scene),
      backdrop: scene.backdrop,
    });
  else
    drawPodcastAt(
      ctx,
      scene,
      podcastPlan(scene.turns.length ? scene.turns : [{ speaker: 0, text: "", cutIn: false }]),
      null,
      0,
      false,
    );
}

/** The episode's cover as a JPEG. */
export async function renderPodcastPoster(scene: PodcastScene): Promise<Blob> {
  await loadTvFonts();
  const { canvas, ctx } = studioCanvas(scene);
  drawPodcastCoverFor(ctx, scene);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The episode cover could not be made."))),
      "image/jpeg",
      0.9,
    ),
  );
}

/** Makes the episode's video file from the joined voices. */
export async function renderPodcast(
  scene: PodcastScene,
  voice: AudioBuffer,
  onProgress?: (p: number) => void,
  options?: { captions?: boolean },
): Promise<{ blob: Blob; mime: string; ext: string; durationMs: number }> {
  const plan = podcastPlan(scene.turns, voice);
  const tooLong = reelLengthIssue(plan.durationMs);
  if (tooLong) throw new Error(tooLong.replace("make the video again", "make the episode again"));
  await loadTvFonts();
  const { canvas, ctx } = studioCanvas(scene);
  const levels = voiceLevels(voice.getChannelData(0), voice.sampleRate);
  const captions = options?.captions !== false;
  const made = await encodeReel({
    canvas,
    durationMs: plan.durationMs,
    fps: MOTION_FPS,
    bitrate: reelBitrate(plan.durationMs),
    drawFrame: async (ms) => {
      await seekPodcastTalk(scene, plan, ms, voice);
      drawPodcastAt(ctx, scene, plan, levels, ms, captions, false, voice);
    },
    voice,
    voiceLeadMs: NARRATION_LEAD_MS,
    ...(onProgress ? { onProgress } : {}),
  });
  if (!made)
    throw new Error(
      "This browser cannot make the episode's video file. Open the newsroom in a current version of Chrome or Edge and try again.",
    );
  return { ...made, durationMs: plan.durationMs };
}
