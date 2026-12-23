// Puts a podcast episode on the social pages through the same queue and sender
// as story videos. Rows are created only when an editor clears an episode, and
// are tied to it by card_spec.podcastEpisodeId, never by a story id, so they
// cannot collide with that story's own video.
import type { NewsroomConfig } from "./config";
import {
  PODCAST_POST_SENT,
  podcastCaption,
  podcastCleared,
  podcastDeliveries,
  type PodcastPostRow,
} from "./podcast-social";
import { readSpeakers } from "./podcast-script";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const unsent = (row: Row) => !PODCAST_POST_SENT.includes(String(row["status"]));

/** True for a queue row that carries a podcast episode rather than a story video. */
export function isPodcastPost(row: { card_spec?: unknown }): boolean {
  return Boolean((row.card_spec as Row | null)?.["podcast"]);
}

export function podcastClearanceIssue(episode: Row): string | null {
  if (!/^https:\/\//i.test(text(episode["video_url"])))
    return "Make and save the episode's video before clearing it.";
  if (text(episode["title"]).trim().length < 3)
    return "Give the episode a title before clearing it.";
  return null;
}

/** Every social post of the given episodes, newest first, grouped by episode. */
export async function podcastPosts(db: Db, episodeIds: string[]): Promise<Map<string, Row[]>> {
  const grouped = new Map<string, Row[]>();
  if (!episodeIds.length) return grouped;
  const { data, error } = await db
    .from("newsroom_social_queue")
    .select("*")
    .eq("post_kind", "video")
    .contains("card_spec", { podcast: true })
    .order("created_at", { ascending: false })
    .limit(600);
  if (error) throw new Error("The episode's social posts could not be read.");
  for (const row of (data ?? []) as Row[]) {
    const id = text((row["card_spec"] as Row | null)?.["podcastEpisodeId"]);
    if (!id || !episodeIds.includes(id)) continue;
    grouped.set(id, [...(grouped.get(id) ?? []), row]);
  }
  return grouped;
}

/** Removes an episode's posts that have not gone out, because its video changed or the episode was removed. */
export async function dropUnsentPodcastPosts(db: Db, episodeId: string): Promise<void> {
  const ids = ((await podcastPosts(db, [episodeId])).get(episodeId) ?? [])
    .filter(unsent)
    .map((r) => String(r["id"]));
  if (!ids.length) return;
  const { error } = await db.from("newsroom_social_queue").delete().in("id", ids);
  if (error) throw new Error("The episode's waiting social posts could not be removed.");
}

/**
 * Clears an episode for the social pages: one video post per page, cleared and
 * waiting for Publish now. A page the episode has already reached is left alone.
 */
export async function clearPodcastForSocial(
  db: Db,
  cfg: NewsroomConfig,
  episode: Row,
): Promise<string[]> {
  const issue = podcastClearanceIssue(episode);
  if (issue) throw new Error(issue);
  const { articleSocialBasics, composeLinkComment } = await import("./autopost.server");
  const { absolutePublicUrl } = await import("@/lib/social-url");
  const episodeId = String(episode["id"]);
  const title = text(episode["title"]).trim();
  const basics = articleSocialBasics(cfg, { title });
  const platforms = [...new Set([...basics.platforms, "youtube"])];
  // An episode made from a story sends people to that story; one on its own topic sends them to Mwenendo TV.
  let link = absolutePublicUrl("/tv");
  let story: { id: string; slug: string } | null = null;
  if (episode["post_id"]) {
    const { data: post } = await db
      .from("news_posts")
      .select("id, slug, status")
      .eq("id", episode["post_id"])
      .maybeSingle();
    const { articleUrlForSlug } = await import("./publish-guard.server");
    const url = post && post.status === "published" ? articleUrlForSlug(post.slug) : null;
    if (url) {
      const { distributionUrlFor } = await import("@/lib/shortlink.server");
      story = { id: String(post.id), slug: String(post.slug) };
      link = await distributionUrlFor({
        destinationUrl: url,
        articleId: story.id,
        slug: story.slug,
        platform: basics.platforms[0] ?? null,
      });
    }
  }
  const caption = podcastCaption(title, text(episode["format"]), readSpeakers(episode["speakers"]));
  const poster = text(episode["poster_url"]) || null;
  const seconds = typeof episode["seconds"] === "number" ? episode["seconds"] : null;
  const spec = {
    podcast: true,
    podcastEpisodeId: episodeId,
    videoAssetId: episodeId,
    videoUrl: text(episode["video_url"]),
    ...(poster ? { videoPosterUrl: poster } : {}),
    ...(seconds ? { videoSeconds: seconds } : {}),
    videoWide: text(episode["shape"]) !== "tall",
    reelHeadline: title,
    headline: title,
  };
  const existing = (await podcastPosts(db, [episodeId])).get(episodeId) ?? [];
  const now = new Date().toISOString();
  const ids: string[] = [];
  const inserts: Row[] = [];
  for (const platform of platforms) {
    const mine = existing.filter((r) => r["platform"] === platform);
    if (mine.some((r) => !unsent(r))) continue;
    const commentLink = platform !== "youtube" && basics.usesComment(platform);
    const fields = {
      headline: title.slice(0, 300),
      text: caption,
      image_url: poster,
      link_url: link,
      slug: story?.slug ?? null,
      link_in_comment: commentLink,
      comment_text: commentLink ? composeLinkComment(platform, link, "video") : null,
      comment_status: commentLink ? "pending" : "none",
      status: "pending",
      approval_state: "approved",
      control_mode: "manual",
      paused: false,
      attempts: 0,
      last_error: null,
      cancelled_at: null,
      scheduled_at: null,
      editing_until: null,
      card_spec: spec,
      created_at: now,
      updated_at: now,
    };
    const waiting = mine[0];
    if (waiting) {
      const { error } = await db
        .from("newsroom_social_queue")
        .update(fields as never)
        .eq("id", String(waiting["id"]));
      if (error) throw new Error("The episode could not be cleared for the social pages.");
      ids.push(String(waiting["id"]));
      continue;
    }
    const id = crypto.randomUUID();
    // No story id on the row: the story's own video owns that place in the queue.
    inserts.push({
      id,
      post_id: null,
      platform,
      post_kind: "video",
      channel: "publer",
      repost_seq: 0,
      locked_fields: ["card_spec"],
      ...fields,
    });
    ids.push(id);
  }
  if (inserts.length) {
    const { error } = await db.from("newsroom_social_queue").insert(inserts as never);
    if (error) throw new Error("The episode could not be cleared for the social pages.");
  }
  return ids;
}

/** Posts of a cleared episode that still have to go out. Refuses an episode no editor has cleared. */
export function podcastPostsToSend(rows: Row[]): string[] {
  if (!podcastCleared(podcastDeliveries(rows as PodcastPostRow[])))
    throw new Error("Clear the episode before publishing it.");
  const newest = new Map<string, Row>();
  for (const row of rows)
    if (!newest.has(String(row["platform"]))) newest.set(String(row["platform"]), row);
  return [...newest.values()].filter(unsent).map((r) => String(r["id"]));
}
