// Browser-safe camera and listening rules for podcast episodes. Everything here
// depends only on the moment of the episode, so any frame can be drawn on its
// own and the preview matches the recording.
import type { Tile } from "./podcast-template";

/** How the studio is framed: every speaker the same size throughout, or the picture moving in on whoever has the floor. */
export const PODCAST_CAMERAS = [
  { id: "wide", label: "All speakers, side by side" },
  { id: "follow", label: "Follow the speaker" },
] as const;
export type PodcastCameraId = (typeof PODCAST_CAMERAS)[number]["id"];
export function podcastCamera(id: string | null | undefined) {
  return PODCAST_CAMERAS.find((c) => c.id === id) ?? PODCAST_CAMERAS[0];
}

/** Who the picture has moved in on, and how far: 0 is everyone side by side, 1 is fully on that speaker. */
export type CameraShot = { focus: number; amount: number };

/** A turn opens on everyone before the picture moves in. */
export const CAMERA_OPEN_MS = 1200;
/** How long the picture takes to move in or back out. */
export const CAMERA_MOVE_MS = 700;
/** A shorter turn is a quick exchange and stays on everyone. */
export const CAMERA_MIN_TURN_MS = 6000;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/**
 * Where the camera is at a moment. With "follow", a long turn opens on everyone, moves in on its
 * speaker and is back on everyone as the turn ends, so every change of speaker happens in the wide
 * picture. The opening and closing turns and quick exchanges stay wide.
 */
export function cameraAt(
  camera: string | null | undefined,
  beatStarts: number[],
  durationMs: number,
  speakerOfTurn: number[],
  ms: number,
): CameraShot {
  let turn = 0;
  for (let i = 0; i < beatStarts.length; i += 1) if ((beatStarts[i] ?? 0) <= ms) turn = i;
  const focus = speakerOfTurn[turn] ?? 0;
  if (podcastCamera(camera).id !== "follow" || turn === 0 || turn >= beatStarts.length - 1)
    return { focus, amount: 0 };
  const start = beatStarts[turn] ?? 0;
  const end = beatStarts[turn + 1] ?? durationMs;
  if (end - start < CAMERA_MIN_TURN_MS) return { focus, amount: 0 };
  return {
    focus,
    amount: smooth(
      Math.min((ms - start - CAMERA_OPEN_MS) / CAMERA_MOVE_MS, (end - ms) / CAMERA_MOVE_MS),
    ),
  };
}

/** How much more room the speaker in focus gets than each listener. */
const FOCUS_WEIGHT_WIDE = 2.4;
const FOCUS_WEIGHT_TALL = 2;

/**
 * The speakers' frames for a camera position, moving smoothly from the even row (or column) to one
 * where the speaker in focus has most of the room. Everyone keeps their place in the order and stays
 * on screen. A two-by-two picture has no single row to share out, so it stays as it is.
 */
export function focusTiles(even: Tile[], shot: CameraShot): Tile[] {
  const amount = clamp01(shot.amount);
  const first = even[0];
  const last = even[even.length - 1];
  if (amount <= 0 || even.length < 2 || !first || !last || !even[shot.focus]) return even;
  const row = even.every((t) => Math.abs(t.y - first.y) < 0.5);
  const column = even.every((t) => Math.abs(t.x - first.x) < 0.5);
  if (!row && !column) return even;
  const second = even[1] ?? first;
  const gap = row ? second.x - first.x - first.w : second.y - first.y - first.h;
  const room =
    (row ? last.x + last.w - first.x : last.y + last.h - first.y) - gap * (even.length - 1);
  const weight = (i: number) =>
    i === shot.focus ? (row ? FOCUS_WEIGHT_WIDE : FOCUS_WEIGHT_TALL) : 1;
  const total = even.reduce((sum, _t, i) => sum + weight(i), 0);
  let at = row ? first.x : first.y;
  return even.map((tile, i) => {
    const size = (room * weight(i)) / total;
    const from = row ? tile.x : tile.y;
    const was = row ? tile.w : tile.h;
    const pos = from + (at - from) * amount;
    const len = was + (size - was) * amount;
    at += size + gap;
    return row ? { ...tile, x: pos, w: len } : { ...tile, y: pos, h: len };
  });
}

/**
 * The moment of a speaker's listening clip to show at a moment of the episode, in seconds. The clip
 * runs forwards and then backwards, so it never jumps where it starts again, and each speaker is at
 * a different point of theirs, so they do not blink or smile together.
 */
export function listenSecondsAt(ms: number, index: number, clipSeconds: number): number | null {
  if (!Number.isFinite(clipSeconds) || clipSeconds <= 0.2) return null;
  const span = clipSeconds - 0.08;
  const at = (Math.max(0, ms) / 1000 + index * 2.7) % (span * 2);
  return at <= span ? at : span * 2 - at;
}
