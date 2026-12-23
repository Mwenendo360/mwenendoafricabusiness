// Server-only clip sources for reel slides: free library footage and AI-made clips.
// Both run only when an editor asks; the AI clip is metered against the newsroom AI budget.
import {
  GEMINI_MODELS,
  GeminiApiError,
  geminiGenerateVideo,
  hasGeminiApiKey,
} from "@/lib/gemini/server";
import { meterAiCall, overBudget } from "./ai.server";
import {
  AI_CLIP_BRIEF,
  AI_CLIP_SECONDS,
  type AiClipStart,
  type StockClip,
  type StockSearchResult,
} from "./reel-clips";

/** One constant so the clip model can be changed in a single place. */
const CLIP_MODEL = GEMINI_MODELS.video;
/** Rough cost of one AI-made clip, for the newsroom's daily AI budget. */
const USD_PER_AI_CLIP = 0.5;

type AiClipJobState = {
  status: "working" | "done" | "failed";
  progress: number;
  bytes?: Uint8Array;
  error?: string;
  createdAt: number;
};

const aiClipJobs = new Map<string, AiClipJobState>();

function pruneOldJobs() {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [id, job] of aiClipJobs.entries()) {
    if (job.createdAt < cutoff) aiClipJobs.delete(id);
  }
}
/** Stock Pexels library removed; reels use uploaded clips or Gemini AI clips. */
export async function searchStockClips(
  _query: string,
  _portrait: boolean,
): Promise<StockSearchResult> {
  return {
    clips: [],
    connected: false,
    error: "Stock footage search is disabled. Upload a clip or generate an AI clip instead.",
  };
}

export async function fetchStockClip(_id: number): Promise<{ bytes: Uint8Array; credit: string }> {
  throw new Error("Stock footage library is disabled. Upload a clip or generate an AI clip.");
}

/** Starts turning a slide's photograph into a moving clip. Returns a job to collect later. */
export async function startAiClip(
  imageBase64: string,
  mime: string,
  portrait: boolean,
): Promise<AiClipStart> {
  if (!hasGeminiApiKey()) {
    return {
      jobId: null,
      error: "GEMINI_API_KEY is not configured. Add it in Settings > Secrets to make AI clips.",
    };
  }
  if (await overBudget()) {
    return {
      jobId: null,
      error:
        "Today's AI budget is used up, so AI clips are unavailable. Use the picture, upload a clip or search free footage instead.",
    };
  }
  pruneOldJobs();
  const jobId = `gemini-clip-${crypto.randomUUID()}`;
  const state: AiClipJobState = { status: "working", progress: 15, createdAt: Date.now() };
  aiClipJobs.set(jobId, state);

  void meterAiCall({ name: "reel_ai_clip", model: CLIP_MODEL, calls: 1, usd: USD_PER_AI_CLIP });

  void geminiGenerateVideo({
    prompt: AI_CLIP_BRIEF,
    image: { data: imageBase64, mimeType: mime || "image/png" },
    aspectRatio: portrait ? "9:16" : "16:9",
    durationSeconds: AI_CLIP_SECONDS,
    resolution: "720p",
  })
    .then((buf) => {
      state.bytes = new Uint8Array(buf);
      state.progress = 100;
      state.status = state.bytes.length ? "done" : "failed";
      if (!state.bytes.length) state.error = "The AI clip came back empty. Try again.";
    })
    .catch((e) => {
      console.error(
        "[reel-clips] start",
        e instanceof GeminiApiError ? `${e.status} ${e.message}` : e,
      );
      const status = e instanceof GeminiApiError ? e.status : 500;
      state.status = "failed";
      state.error =
        status === 402 || status === 403
          ? "Please check your Gemini API key or billing tier in Settings > Secrets."
          : status === 429
            ? "The clip maker is busy right now. Try again in a moment."
            : "The AI clip could not be made from this picture. Try again or use a different picture.";
    });

  return { jobId, error: null };
}

/** One look at a clip job: still working, failed, or finished with the file. */
export async function collectAiClip(
  jobId: string,
): Promise<
  | { status: "working"; progress: number }
  | { status: "failed"; error: string }
  | { status: "done"; bytes: Uint8Array }
> {
  const job = aiClipJobs.get(jobId);
  if (!job) {
    return { status: "failed", error: "The clip job could not be found. Try again." };
  }
  if (job.status === "done" && job.bytes) {
    const bytes = job.bytes;
    aiClipJobs.delete(jobId);
    return { status: "done", bytes };
  }
  if (job.status === "failed") {
    const error = job.error ?? "The AI clip could not be made. Try again.";
    aiClipJobs.delete(jobId);
    return { status: "failed", error };
  }
  job.progress = Math.min(90, job.progress + 12);
  return { status: "working", progress: job.progress };
}
