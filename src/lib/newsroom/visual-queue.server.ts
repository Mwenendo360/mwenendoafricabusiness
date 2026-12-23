// Mwenendo Newsroom — visual task queue for the connected assistant.
//
// Mwenendo never pushes work to the assistant: the assistant pulls tasks from
// this queue through the existing agent connection. The app only enqueues a
// task when nothing reusable already exists, and one article can never hold two
// live tasks for the same asset type and shape.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import {
  findReusableAsset,
  noteReuse,
  recordVisualAsset,
  recordVisualMetric,
  type VisualPurpose,
  type VisualRef,
} from "./visual-assets.server";

export const VISUAL_ASSET_TYPES = [
  "article-image",
  "picture-post-image",
  "infographic",
  "collage-component",
  "social-adaptation",
] as const;
export type VisualAssetType = (typeof VISUAL_ASSET_TYPES)[number];

export type VisualTask = {
  id: string;
  article_id: string | null;
  story_id: string | null;
  asset_type: string;
  aspect: string;
  width: number | null;
  height: number | null;
  prompt: string;
  instructions: string | null;
  priority: number;
  status: string;
  asset_url: string | null;
  error_message: string | null;
  attempts: number;
  lease_until: string | null;
  completed_at: string | null;
  created_at: string;
};

const SELECT =
  "id, article_id, story_id, asset_type, aspect, width, height, prompt, instructions, priority, status, asset_url, error_message, attempts, lease_until, completed_at, created_at";

/** How long the app waits for the assistant before paying for a render. */
export const AGENT_WAIT_MS = 25_000;
const LEASE_MS = 10 * 60 * 1000;

/**
 * News artwork has the same shelf life as the news it illustrates. A visual
 * task nobody produced within 4 hours is dead work: the story has either
 * published on another picture or gone stale itself. Keeping it only clogs
 * the queue and hides today's requests from the assistant.
 */
export const STALE_TASK_MAX_AGE_MS = 4 * 60 * 60 * 1000;

/**
 * Retire open tasks whose story already went live. Once the article or its
 * social posts publish, the picture request is history, not work.
 */
export async function retireVisualTasksForLiveStories(): Promise<number> {
  const { data: live } = await firestoreAdmin
    .from("news_posts")
    .select("id")
    .in("status", ["published", "scheduled"])
    .order("updated_at", { ascending: false })
    .limit(500);
  const ids = ((live ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) return 0;

  let removed = 0;
  for (const column of ["article_id", "story_id"] as const) {
    const { data } = await firestoreAdmin
      .from("newsroom_visual_tasks")
      .delete()
      .in("status", ["pending", "processing"])
      .in(column, ids)
      .select("id");
    removed += (data ?? []).length;
  }
  if (removed > 0) await recordVisualMetric("image_task_expired", { skipped: removed });
  return removed;
}

/** Delete every unproduced task past the freshness window. Returns how many went. */
export async function pruneStaleVisualTasks(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_TASK_MAX_AGE_MS).toISOString();
  const { data } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .delete()
    .in("status", ["pending", "processing"])
    .lt("created_at", cutoff)
    .select("id");
  let removed = (data ?? []).length;
  if (removed > 0) await recordVisualMetric("image_task_expired", { skipped: removed });
  removed += await retireVisualTasksForLiveStories();
  return removed;
}

function freshCutoff(): string {
  return new Date(Date.now() - STALE_TASK_MAX_AGE_MS).toISOString();
}

const PURPOSE_OF: Record<VisualAssetType, VisualPurpose> = {
  "article-image": "source-photo",
  "picture-post-image": "picture-post",
  infographic: "infographic",
  "collage-component": "collage",
  "social-adaptation": "social-adaptation",
};

function refKey(ref: VisualRef): string | null {
  return ref.articleId ?? ref.storyId ?? null;
}

/**
 * Queue a visual task, unless the same asset already exists or is already
 * queued. Returns the task plus whether a duplicate was prevented.
 */
export async function enqueueVisualTask(args: {
  ref: VisualRef;
  assetType: VisualAssetType;
  aspect: string;
  width?: number | null;
  height?: number | null;
  prompt: string;
  instructions?: string | null;
  priority?: number;
}): Promise<{ task: VisualTask | null; duplicate: boolean; assetUrl: string | null }> {
  const id = refKey(args.ref);
  if (!id) return { task: null, duplicate: false, assetUrl: null };

  // 1. An equivalent completed asset means no task at all.
  const existing = await findReusableAsset(args.ref, PURPOSE_OF[args.assetType], args.aspect);
  if (existing) {
    await noteReuse(existing.id);
    await recordVisualMetric("image_task_duplicate_prevented", { skipped: 1 });
    return { task: null, duplicate: true, assetUrl: existing.asset_url };
  }

  // 2. An equivalent live task means no second task either.
  const { data: live } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .select(SELECT)
    .or(`article_id.eq.${id},story_id.eq.${id}`)
    .eq("asset_type", args.assetType)
    .eq("aspect", args.aspect)
    .limit(1)
    .maybeSingle();
  const current = (live ?? null) as VisualTask | null;
  if (current) {
    if (current.status === "completed" && current.asset_url) {
      await recordVisualMetric("image_task_duplicate_prevented", { skipped: 1 });
      return { task: current, duplicate: true, assetUrl: current.asset_url };
    }
    const stale = Date.parse(current.created_at) < Date.now() - STALE_TASK_MAX_AGE_MS;
    if ((current.status === "pending" || current.status === "processing") && !stale) {
      await recordVisualMetric("image_task_duplicate_prevented", { skipped: 1 });
      return { task: current, duplicate: true, assetUrl: null };
    }
    // A failed or expired task is retried in place rather than duplicated.
    const { data: reopened } = await firestoreAdmin
      .from("newsroom_visual_tasks")
      .update({
        status: "pending",
        error_message: null,
        claimed_by: null,
        lease_until: null,
        // The retry starts its own 12 hour clock.
        created_at: new Date().toISOString(),
      } as never)
      .eq("id", current.id)
      .select(SELECT)
      .maybeSingle();
    await recordVisualMetric("image_task_created", { calls: 0 });
    return { task: (reopened ?? current) as VisualTask, duplicate: false, assetUrl: null };
  }

  // 3. Same picture brief already waiting under another story id: reuse it.
  const { data: samePrompt } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .select(SELECT)
    .eq("prompt", args.prompt.slice(0, 4000))
    .eq("asset_type", args.assetType)
    .eq("aspect", args.aspect)
    .in("status", ["pending", "processing"])
    .gte("created_at", new Date(Date.now() - STALE_TASK_MAX_AGE_MS).toISOString())
    .limit(1)
    .maybeSingle();
  if (samePrompt) {
    await recordVisualMetric("image_task_duplicate_prevented", { skipped: 1 });
    return { task: samePrompt as VisualTask, duplicate: true, assetUrl: null };
  }

  const { data, error } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .insert({
      article_id: args.ref.articleId ?? null,
      story_id: args.ref.storyId ?? null,
      asset_type: args.assetType,
      aspect: args.aspect,
      width: args.width ?? null,
      height: args.height ?? null,
      prompt: args.prompt.slice(0, 4000),
      instructions: args.instructions ?? null,
      priority: args.priority ?? 50,
      status: "pending",
    } as never)
    .select(SELECT)
    .maybeSingle();

  if (error) {
    // The uniqueness rule fired: another process queued it first.
    await recordVisualMetric("image_task_duplicate_prevented", { skipped: 1 });
    return { task: null, duplicate: true, assetUrl: null };
  }
  await recordVisualMetric("image_task_created", {});
  return { task: (data ?? null) as VisualTask | null, duplicate: false, assetUrl: null };
}

/** Poll cheaply for a finished asset from the assistant. */
export async function awaitAgentAsset(
  taskId: string,
  waitMs = AGENT_WAIT_MS,
): Promise<string | null> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const { data } = await firestoreAdmin
      .from("newsroom_visual_tasks")
      .select("status, asset_url")
      .eq("id", taskId)
      .maybeSingle();
    const row = (data ?? null) as { status: string; asset_url: string | null } | null;
    if (!row) return null;
    if (row.status === "completed" && row.asset_url) return row.asset_url;
    if (row.status === "failed") return null;
  }
  return null;
}

export async function listPendingVisualTasks(limit = 5): Promise<VisualTask[]> {
  const now = new Date().toISOString();
  // Expired work is cleared before anything is handed out, so the assistant
  // never sees a task for a story that has already moved on.
  await pruneStaleVisualTasks();
  const { data } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .select(SELECT)
    .or(`status.eq.pending,and(status.eq.processing,lease_until.lt.${now})`)
    .gte("created_at", freshCutoff())
    .order("priority", { ascending: false })
    // Freshest first: today's news must never queue behind yesterday's.
    .order("created_at", { ascending: false })
    .limit(Math.min(20, Math.max(1, limit)));
  return (data ?? []) as VisualTask[];
}

/**
 * Atomically take a task. The status filter is the lock: a second assistant
 * updating the same row matches nothing and gets null.
 */
export async function claimVisualTask(taskId: string, client: string): Promise<VisualTask | null> {
  const now = Date.now();
  const { data } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .update({
      status: "processing",
      claimed_by: client,
      claimed_at: new Date(now).toISOString(),
      lease_until: new Date(now + LEASE_MS).toISOString(),
    } as never)
    .eq("id", taskId)
    .or(`status.eq.pending,and(status.eq.processing,lease_until.lt.${new Date(now).toISOString()})`)
    .select(SELECT)
    .maybeSingle();
  return (data ?? null) as VisualTask | null;
}

export async function completeVisualTask(
  taskId: string,
  assetUrl: string,
): Promise<VisualTask | null> {
  const { data } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .update({
      status: "completed",
      asset_url: assetUrl,
      error_message: null,
      completed_at: new Date().toISOString(),
      lease_until: null,
    } as never)
    .eq("id", taskId)
    .select(SELECT)
    .maybeSingle();
  const task = (data ?? null) as VisualTask | null;
  if (task) {
    const { archiveExternalImage } = await import("./visual-assets.server");
    const stored = await archiveExternalImage({
      url: assetUrl,
      ref: { articleId: task.article_id, storyId: task.story_id },
      aspect: task.aspect,
      source: "agent",
      originTaskId: task.id,
    });
    if (stored !== assetUrl) {
      await firestoreAdmin
        .from("newsroom_visual_tasks")
        .update({ asset_url: stored } as never)
        .eq("id", task.id);
      assetUrl = stored;
      task.asset_url = stored as never;
    }
    if (stored === assetUrl && !/\/api\/public\/news-image\//.test(stored))
      await recordVisualAsset({
        ref: { articleId: task.article_id, storyId: task.story_id },
        purpose:
          PURPOSE_OF[(task.asset_type as VisualAssetType) ?? "article-image"] ?? "source-photo",
        aspect: task.aspect,
        width: task.width,
        height: task.height,
        assetUrl,
        source: "agent",
        originTaskId: task.id,
        creditsEstimate: 0,
      });
    await recordVisualMetric("agent_visual_asset", { reused: 1 });
    // A story that published on the branded placeholder (because no picture
    // existed yet) picks up the agent's photograph as soon as it lands, so
    // the Mwenendo card never stays on an article as its permanent artwork.
    const storyId = task.story_id ?? task.article_id;
    if (
      storyId &&
      (task.asset_type === "article-image" || task.asset_type === "picture-post-image")
    ) {
      const { data: story } = await firestoreAdmin
        .from("news_stories")
        .select("id, cover_image_url")
        .eq("id", storyId)
        .maybeSingle();
      const current = String((story as { cover_image_url?: string } | null)?.cover_image_url ?? "");
      if (story && (!current || current.includes("mwenendo-social-card"))) {
        await firestoreAdmin
          .from("news_stories")
          .update({ cover_image_url: assetUrl, cover_kind: "image" } as never)
          .eq("id", storyId);
      }
    }
  }
  return task;
}

export async function failVisualTask(taskId: string, message: string): Promise<void> {
  const { data } = await firestoreAdmin
    .from("newsroom_visual_tasks")
    .select("attempts")
    .eq("id", taskId)
    .maybeSingle();
  await firestoreAdmin
    .from("newsroom_visual_tasks")
    .update({
      status: "failed",
      error_message: message.slice(0, 500),
      attempts: Number((data as { attempts?: number } | null)?.attempts ?? 0) + 1,
      lease_until: null,
    } as never)
    .eq("id", taskId);
  await recordVisualMetric("agent_visual_failed", {});
}
