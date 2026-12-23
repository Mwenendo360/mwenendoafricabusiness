// Sends every published story to the video queue on its own, without waiting
// for (or depending on) the story's Picture Posts. Rows arrive with their
// slides written from the article and no video yet: an editor makes the reel
// in the video editor. No AI and no picture generation happen here.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import type { NewsroomConfig } from "./config";
import { articleSocialBasics, composeLinkComment } from "./autopost.server";
import { autoReelSlides } from "./reel-autofill";
import { deletionCovers } from "./queue-channels";

const WINDOW_MS = 24 * 3600_000;

type Story = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  body: string | null;
  category: string | null;
  content_type: string | null;
  cover_image_url: string | null;
  published_at: string | null;
  created_at: string | null;
  geographies: string[] | null;
  geo_scope: string | null;
  image_type: string | null;
  image_credit: string | null;
};
type QueueRow = {
  id: string;
  post_id: string | null;
  platform: string;
  post_kind: string | null;
  text: string | null;
  status: string;
  card_spec?: Record<string, unknown> | null;
};

export async function channelStoriesToVideoQueue(
  cfg: NewsroomConfig,
  opts: { limit?: number } = {},
): Promise<Record<string, unknown>> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { data: published, error } = await firestoreAdmin
    .from("news_posts")
    .select(
      "id, slug, title, excerpt, body, category, content_type, cover_image_url, published_at, created_at, geographies, geo_scope, image_type, image_credit",
    )
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(60);
  if (error) return { error: error.message };
  const stories = (published ?? []) as Story[];
  if (!stories.length) return { checked: 0, queued: 0 };

  const postIds = stories.map((s) => s.id);
  const [{ data: videoRows }, { data: pictureRows }, { data: deletedRows }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_social_queue")
      .select("id, post_id, platform, post_kind, text, status, card_spec")
      .eq("post_kind", "video")
      .in("post_id", postIds),
    firestoreAdmin
      .from("newsroom_social_queue")
      .select("id, post_id, platform, post_kind, text, status")
      .eq("post_kind", "picture")
      .in("post_id", postIds),
    firestoreAdmin
      .from("newsroom_social_deleted")
      .select("post_id, post_kind")
      .in("post_id", postIds),
  ]);
  const videos = (videoRows ?? []) as QueueRow[];
  const pictures = (pictureRows ?? []) as QueueRow[];
  const pictureLead = (postId: string, platform: string) =>
    pictures.find((r) => r.post_id === postId && r.platform === platform && r.text?.trim())?.text ??
    null;

  // A video that has not been made or edited yet takes the story's social
  // lead once the social editor has written it, so both posts read alike.
  let leads = 0;
  for (const row of videos) {
    const spec = row.card_spec ?? {};
    if (
      row.status !== "pending" ||
      !row.post_id ||
      spec["videoUrl"] ||
      !spec["autoLead"] ||
      spec["autoLead"] !== row.text
    )
      continue;
    const lead = pictureLead(row.post_id, row.platform);
    if (!lead || lead === row.text) continue;
    const { autoLead: _drop, ...rest } = spec;
    void _drop;
    const { error: leadError } = await firestoreAdmin
      .from("newsroom_social_queue")
      .update({ text: lead, card_spec: rest, updated_at: new Date().toISOString() } as never)
      .eq("id", row.id);
    if (!leadError) leads += 1;
  }

  const platformsFor = (story: Story) => [
    ...new Set([...articleSocialBasics(cfg, story).platforms, "youtube"]),
  ];
  const removed = new Set(
    ((deletedRows ?? []) as QueueRow[])
      .filter((r) => deletionCovers("video", r.post_kind))
      .map((r) => r.post_id),
  );
  const missing = stories
    .filter(
      (story) =>
        !removed.has(story.id) &&
        platformsFor(story).some(
          (platform) =>
            !videos.some((row) => row.post_id === story.id && row.platform === platform),
        ),
    )
    .slice(0, opts.limit ?? 6);
  if (!missing.length) return { checked: stories.length, queued: 0, ...(leads ? { leads } : {}) };

  const { articleUrlForSlug } = await import("./publish-guard.server");
  const { distributionUrlFor } = await import("@/lib/shortlink.server");
  let queued = 0;
  const skipped: string[] = [];
  for (const story of missing) {
    const basics = articleSocialBasics(cfg, story);
    if (basics.paused) return { skipped: "paused" };
    const articleUrl = articleUrlForSlug(story.slug);
    if (!articleUrl) {
      skipped.push(`${story.slug}: invalid article link`);
      continue;
    }
    const url = await distributionUrlFor({
      destinationUrl: articleUrl,
      articleId: story.id,
      slug: story.slug,
      platform: basics.platforms[0] ?? null,
    });
    const now = new Date().toISOString();
    // One shared identity, so the three networks show as one video in the queue.
    const priorSpec = videos.find((row) => row.post_id === story.id)?.card_spec;
    const videoAssetId = priorSpec?.["videoAssetId"] ?? crypto.randomUUID();
    const rows = platformsFor(story)
      .filter(
        (platform) => !videos.some((row) => row.post_id === story.id && row.platform === platform),
      )
      .map((platform) => {
        const fromPicture = pictureLead(story.id, platform);
        const lead = fromPicture ?? basics.lead(platform, url);
        const commentLink = platform !== "youtube" && basics.usesComment(platform);
        return {
          post_id: story.id,
          slug: story.slug,
          headline: story.title.slice(0, 300),
          platform,
          post_kind: "video",
          channel: "publer",
          status: "pending",
          // Nothing goes out until an editor has made the video and cleared it.
          approval_state: "pending",
          control_mode: "manual",
          paused: true,
          attempts: 0,
          repost_seq: 0,
          text: lead,
          image_url: story.cover_image_url,
          image_aspect: "1200x1416",
          link_url: url,
          link_in_comment: commentLink,
          comment_text: commentLink ? composeLinkComment(platform, url, "video") : null,
          comment_status: commentLink ? "pending" : "none",
          locked_fields: ["card_spec"],
          created_at: now,
          updated_at: now,
          card_spec: {
            aspect: "1200x1416",
            photoUrl: story.cover_image_url,
            category: basics.cardLabel,
            breaking: basics.breaking,
            headline: story.title,
            headlineLines: [],
            headlineSize: 64,
            headlineAlign: "left",
            context: null,
            reelSlides: autoReelSlides({
              headline: story.title,
              excerpt: story.excerpt ?? "",
              body: story.body ?? "",
            }),
            country: basics.country,
            publishedDate: basics.publishedDate,
            photo: { offsetX: 0, offsetY: 0, zoom: 1 },
            ribbon: { enabled: true, color: "#C8102E", height: 88 },
            accentColor: "#00843D",
            margin: 64,
            composed: false,
            videoAssetId,
            sourceQueueIds: [],
            ...(fromPicture ? {} : { autoLead: lead }),
            // A newly added destination can use an existing saved reel, but
            // still waits for its own manual clearance and publication.
            ...(priorSpec ?? {}),
          },
        };
      });
    const { error: writeError } = await firestoreAdmin
      .from("newsroom_social_queue")
      .upsert(rows as never, {
        onConflict: "post_id,platform,repost_seq,post_kind",
        ignoreDuplicates: true,
      });
    if (writeError) skipped.push(`${story.slug}: ${writeError.message}`);
    else queued += rows.length;
  }
  return {
    checked: stories.length,
    queued,
    ...(leads ? { leads } : {}),
    ...(skipped.length ? { skipped } : {}),
  };
}
