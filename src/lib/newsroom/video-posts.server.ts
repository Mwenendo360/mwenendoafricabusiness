import type { FirestoreDbClient } from "@/lib/firebase/db.server";
import type { ReelSlide } from "./card-canvas";

type Db = FirestoreDbClient;
const SENT = ["sending", "sent", "published", "scheduled"];
/** Written only when a video is saved; an ordinary edit of the post must never drop or replace them. */
const SAVED_VIDEO_KEYS = [
  "videoUrl",
  "videoPosterUrl",
  "videoAssetId",
  "videoSeconds",
  "sourceQueueIds",
];
/** The edited design with the post's saved video carried over from the stored one. */
export function keepSavedVideo(
  stored: Record<string, unknown> | null,
  edited: Record<string, unknown>,
): Record<string, unknown> {
  const kept = { ...edited };
  for (const key of SAVED_VIDEO_KEYS) {
    if (stored?.[key] != null) kept[key] = stored[key];
    else delete kept[key];
  }
  return kept;
}
/**
 * Saves a reel as its own video posts. A video that has not gone out yet is
 * replaced in place; one that has already gone out is kept and a new post is made.
 */
export async function createIndependentVideo(
  db: Db,
  sources: Record<string, unknown>[],
  url: string,
  spec: Record<string, unknown>,
  slides: ReelSlide[],
  assetId = crypto.randomUUID(),
): Promise<string[]> {
  if (!sources.length) throw new Error("No source posts were found.");
  const now = new Date().toISOString();
  const sourceIds = sources.filter((r) => r["post_kind"] !== "video").map((r) => String(r["id"]));
  const postIds = [
    ...new Set(
      sources
        .map((r) => r["post_id"])
        .filter(Boolean)
        .map(String),
    ),
  ];
  let existing: Record<string, unknown>[] = [];
  if (postIds.length) {
    const { data, error } = await db
      .from("newsroom_social_queue")
      .select("*")
      .eq("post_kind", "video")
      .in("post_id", postIds);
    if (error) throw new Error(`Could not save the video posts: ${error.message}`);
    existing = ((data ?? []) as Record<string, unknown>[]).filter(
      (r) => r["post_kind"] === "video",
    );
  }
  const unsent = (r: Record<string, unknown>) => !SENT.includes(String(r["status"]));
  const ids: string[] = [];
  const inserts: Record<string, unknown>[] = [];
  // Older reels have only the original networks: saving adds the video-only
  // destination with the same asset, never alters the still queue.
  const destinations = [...sources];
  for (const postId of postIds) {
    if (destinations.some((r) => r["post_id"] === postId && r["platform"] === "youtube")) continue;
    const source = sources.find((r) => r["post_id"] === postId);
    if (source)
      destinations.push({
        ...source,
        id: crypto.randomUUID(),
        platform: "youtube",
        post_kind: "video",
        status: "published",
        account_id: null,
        link_in_comment: false,
      });
  }
  // Every page's unsent video for the story takes the saved video, whichever of them the editor opened.
  for (const row of existing) {
    if (
      unsent(row) &&
      !destinations.some(
        (r) => r["post_id"] === row["post_id"] && r["platform"] === row["platform"],
      )
    )
      destinations.push(row);
  }
  for (const source of destinations) {
    const same = existing.filter(
      (r) =>
        r["post_id"] != null &&
        r["post_id"] === source["post_id"] &&
        r["platform"] === source["platform"],
    );
    const editable = source["post_kind"] === "video" && unsent(source) ? source : same.find(unsent);
    if (editable) {
      const old = (editable["card_spec"] as Record<string, unknown> | null) ?? {};
      const { error } = await db
        .from("newsroom_social_queue")
        .update({
          card_spec: {
            ...old,
            ...spec,
            videoUrl: url,
            videoAssetId: assetId,
            sourceQueueIds: sourceIds.length ? sourceIds : (old["sourceQueueIds"] ?? []),
            reelSlides: slides,
          },
          status: "pending",
          approval_state: "pending",
          control_mode: "manual",
          paused: true,
          attempts: 0,
          last_error: null,
          updated_at: now,
        } as never)
        .eq("id", String(editable["id"]));
      if (error) throw new Error(`Could not save the video posts: ${error.message}`);
      ids.push(String(editable["id"]));
      continue;
    }
    const old = (source["card_spec"] as Record<string, unknown> | null) ?? {};
    const id = crypto.randomUUID();
    inserts.push({
      id,
      post_id: source["post_id"],
      lead_id: source["lead_id"],
      slug: source["slug"],
      headline: source["headline"],
      platform: source["platform"],
      text: source["text"],
      image_url: source["image_url"],
      link_url: source["link_url"],
      link_in_comment: source["link_in_comment"],
      account_id: source["account_id"],
      image_aspect: source["image_aspect"],
      channel: "publer",
      post_kind: "video",
      status: "pending",
      approval_state: "pending",
      control_mode: "manual",
      paused: true,
      attempts: 0,
      repost_seq: same.length ? Math.max(...same.map((r) => Number(r["repost_seq"] ?? 0))) + 1 : 0,
      published_at: null,
      sent_at: null,
      scheduled_at: null,
      created_at: now,
      updated_at: now,
      locked_fields: ["card_spec"],
      card_spec: {
        ...old,
        ...spec,
        videoUrl: url,
        videoAssetId: assetId,
        sourceQueueIds: sourceIds.length ? sourceIds : (old["sourceQueueIds"] ?? []),
        reelSlides: slides,
      },
    });
    ids.push(id);
  }
  if (inserts.length) {
    const { error } = await db.from("newsroom_social_queue").insert(inserts as never);
    if (error) throw new Error(`Could not save the video posts: ${error.message}`);
  }
  return ids;
}

export function videoClearanceIssue(row: Record<string, unknown>): string | null {
  if (row["post_kind"] !== "video") return "This is not an independent video post.";
  const spec = row["card_spec"] as Record<string, unknown> | null;
  if (!spec?.["videoUrl"] || !/^https:\/\//i.test(String(spec["videoUrl"])))
    return "Save the video before clearing it.";
  if (!String(row["text"] ?? "").trim()) return "Add the social lead before clearing the video.";
  if (!String(row["link_url"] ?? "").trim())
    return "Add the article link before clearing the video.";
  return null;
}
