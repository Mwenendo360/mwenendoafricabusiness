// Puts an animated market chart on the social pages through the same queue and
// sender as story videos and podcast episodes. Rows are created only when an
// editor clears a chart and are tied to it by card_spec.marketChartId, never by
// a story id.
import type { NewsroomConfig } from "./config";
import {
  PODCAST_POST_SENT,
  podcastCleared,
  podcastDeliveries,
  type PodcastPostRow,
} from "./podcast-social";
import { marketCaption, type MarketChart } from "./market-social";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const unsent = (row: Row) => !PODCAST_POST_SENT.includes(String(row["status"]));

/** True for a queue row that carries an animated market chart rather than a story video. */
export function isMarketChartPost(row: { card_spec?: unknown }): boolean {
  return Boolean((row.card_spec as Row | null)?.["marketChart"]);
}

/** Every social post of one chart, newest first. */
export async function marketChartPosts(db: Db, chartId: string): Promise<Row[]> {
  const { data, error } = await db
    .from("newsroom_social_queue")
    .select("*")
    .eq("post_kind", "video")
    .contains("card_spec", { marketChart: true, marketChartId: chartId })
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) throw new Error("The chart's social posts could not be read.");
  return (data ?? []) as Row[];
}

/**
 * Clears a chart for the social pages: one video post per page, cleared and
 * waiting for Publish now. A page the chart has already reached is left alone.
 */
export async function clearMarketChartForSocial(
  db: Db,
  cfg: NewsroomConfig,
  chart: MarketChart,
  media: { videoUrl: string; posterUrl: string | null },
): Promise<string[]> {
  if (!/^https:\/\//i.test(media.videoUrl))
    throw new Error("Make the chart's video before clearing it.");
  const { articleSocialBasics, composeLinkComment } = await import("./autopost.server");
  const basics = articleSocialBasics(cfg, { title: chart.title });
  const platforms = [...new Set([...basics.platforms, "youtube"])];
  const caption = marketCaption(chart);
  // The post sends people to the chart's listicle once that is live, and to the front page until then.
  const { marketChartLink } = await import("./market-listicle.server");
  const link = await marketChartLink(db, chart.id);
  const spec = {
    marketChart: true,
    marketChartId: chart.id,
    videoAssetId: chart.id,
    videoUrl: media.videoUrl,
    ...(media.posterUrl ? { videoPosterUrl: media.posterUrl } : {}),
    videoSeconds: chart.seconds,
    videoWide: chart.shape === "wide",
    reelHeadline: chart.title,
    headline: chart.title,
  };
  const existing = await marketChartPosts(db, chart.id);
  const now = new Date().toISOString();
  const ids: string[] = [];
  const inserts: Row[] = [];
  for (const platform of platforms) {
    const mine = existing.filter((r) => r["platform"] === platform);
    if (mine.some((r) => !unsent(r))) continue;
    // The link travels the way it does for videos and podcast episodes: as a first comment where the page takes one.
    const commentLink = platform !== "youtube" && basics.usesComment(platform);
    const fields = {
      headline: chart.title.slice(0, 300),
      text: caption,
      image_url: media.posterUrl,
      link_url: link,
      slug: null,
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
      if (error) throw new Error("The chart could not be cleared for the social pages.");
      ids.push(String(waiting["id"]));
      continue;
    }
    const id = crypto.randomUUID();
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
    if (error) throw new Error("The chart could not be cleared for the social pages.");
  }
  return ids;
}

/** Posts of a cleared chart that still have to go out. Refuses a chart no editor has cleared. */
export function marketChartPostsToSend(rows: Row[]): string[] {
  if (!podcastCleared(podcastDeliveries(rows as PodcastPostRow[])))
    throw new Error("Clear the chart before publishing it.");
  const newest = new Map<string, Row>();
  for (const row of rows)
    if (!newest.has(String(row["platform"]))) newest.set(String(row["platform"]), row);
  return [...newest.values()].filter(unsent).map((r) => String(r["id"]));
}
