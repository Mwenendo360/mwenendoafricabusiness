// One entry point that sends published stories to both social queues. Each
// queue is filled by its own step: a failure or a slow run in one never stops
// the other from receiving the story.

import type { NewsroomConfig } from "./config";

const PICTURE_BUDGET_MS = 40_000;

async function channelVideos(cfg: NewsroomConfig): Promise<unknown> {
  try {
    const { channelStoriesToVideoQueue } = await import("./video-channel.server");
    return await channelStoriesToVideoQueue(cfg, { limit: 6 });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

async function channelPictures(cfg: NewsroomConfig): Promise<unknown> {
  try {
    const { backfillMissingAutoPosts } = await import("./autopost.server");
    return await backfillMissingAutoPosts(cfg, { limit: 2 });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function channelPublishedStories(
  cfg: NewsroomConfig,
): Promise<Record<string, unknown>> {
  const video = await channelVideos(cfg);
  // Finished rows are saved as they are built, so a run that outlives this
  // wait still leaves its posts behind.
  const picture = await Promise.race([
    channelPictures(cfg),
    new Promise<Record<string, unknown>>((resolve) =>
      setTimeout(() => resolve({ pending: "still_preparing" }), PICTURE_BUDGET_MS),
    ),
  ]);
  return { video, picture };
}

/**
 * Called the moment a story goes live. The video queue is filled before the
 * publisher gets an answer; the slower Picture Posts are prepared behind the
 * answer. It never throws: a queue problem must not undo a publication, and
 * the scheduled run picks up whatever is left.
 */
export async function channelAfterPublish(): Promise<void> {
  try {
    const { loadSettings } = await import("./pipeline.server");
    const { config } = await loadSettings();
    await channelVideos(config);
    const pictures = channelPictures(config);
    let request: (Request & { waitUntil?: (work: Promise<unknown>) => void }) | undefined;
    try {
      const { getRequest } = await import("@tanstack/react-start/server");
      request = getRequest();
    } catch {
      /* no request in scope: the work simply runs on */
    }
    if (typeof request?.waitUntil === "function") request.waitUntil(pictures);
  } catch (e) {
    console.warn(
      "[channels] could not queue the published story:",
      e instanceof Error ? e.message : e,
    );
  }
}
