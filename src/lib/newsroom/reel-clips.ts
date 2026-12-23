// Browser-safe shapes for the video clips an editor can put on a reel slide.

/** One piece of free library footage offered for a slide. */
export type StockClip = {
  id: number;
  /** Still frame shown while choosing. */
  thumb: string;
  seconds: number;
  /** Who filmed it, shown beside the result. */
  credit: string;
};

export type StockSearchResult = { clips: StockClip[]; error: string | null; connected: boolean };

export type AiClipStart = { jobId: string | null; error: string | null };
export type AiClipState =
  | { status: "working"; progress: number }
  | { status: "done"; url: string }
  | { status: "failed"; error: string };

/** Length of an AI-made clip: one full slide. */
export const AI_CLIP_SECONDS = 7;

/** The moving-picture brief: the photograph comes to life, nothing is invented. */
export const AI_CLIP_BRIEF =
  "Bring this news photograph to life as a few seconds of documentary B-roll footage. Gentle, realistic movement of the people and the scene with one slow, steady camera move. Stay true to the photograph: add no new people, objects, text, captions, logos or graphics. No speech and no music.";
