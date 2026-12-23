// The Animated Market Data card: saved charts joined with their social posts
// and repeat schedules. A chart's stage comes from marketStage, so the card,
// the studio and Publish now agree on where it stands.
import { repeatSummaryOf } from "./repost-cadence";
import { PODCAST_POST_SENT, podcastDeliveries, type PodcastPostRow } from "./podcast-social";
import { marketStage, type MarketDeskChart } from "./market-social";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const text = (v: unknown) => (typeof v === "string" && v ? v : null);

export async function readMarketDesk(db: Db): Promise<MarketDeskChart[]> {
  const [saved, queued, schedules] = await Promise.all([
    db
      .from("market_charts")
      .select(
        "id, title, idea_id, status, video_url, poster_url, published_at, updated_at, article_id, shape:project->>shape",
      )
      .order("updated_at", { ascending: false })
      .limit(120),
    db
      .from("newsroom_social_queue")
      .select(
        "id, platform, status, approval_state, permalink, last_error, headline, published_at, created_at, card_spec",
      )
      .eq("post_kind", "video")
      .contains("card_spec", { marketChart: true })
      .order("created_at", { ascending: false })
      .limit(600),
    db
      .from("newsroom_repost_schedules")
      .select(
        "id, market_chart_id, frequency, custom_every, custom_unit, run_dates, next_run_at, status",
      )
      .not("market_chart_id", "is", null)
      .in("status", ["active", "paused"]),
  ]);
  if (saved.error || queued.error) throw new Error("The charts could not be loaded.");
  const posts = new Map<string, Row[]>();
  for (const row of (queued.data ?? []) as Row[]) {
    const id = text((row["card_spec"] as Row | null)?.["marketChartId"]);
    if (id) posts.set(id, [...(posts.get(id) ?? []), row]);
  }
  const repeats = new Map<string, MarketDeskChart["repeat"]>();
  for (const s of (schedules.data ?? []) as Row[]) {
    repeats.set(String(s["market_chart_id"]), repeatSummaryOf(s));
  }
  const articleIds = ((saved.data ?? []) as Row[])
    .map((r) => text(r["article_id"]))
    .filter((v): v is string => v !== null);
  const articles = new Map<string, Row>();
  if (articleIds.length) {
    const { data } = await db
      .from("news_posts")
      .select("id, title, slug, status, visibility")
      .in("id", articleIds);
    for (const post of (data ?? []) as Row[]) articles.set(String(post["id"]), post);
  }
  const build = (id: string, row: Row | null): MarketDeskChart | null => {
    const mine = posts.get(id) ?? [];
    const social = podcastDeliveries(mine as PodcastPostRow[]);
    const stage = marketStage(row ? String(row["status"]) : null, social);
    if (!stage) return null;
    const spec = (mine[0]?.["card_spec"] ?? {}) as Row;
    const waiting = mine.find(
      (r) =>
        !PODCAST_POST_SENT.includes(String(r["status"])) &&
        text((r["card_spec"] as Row | null)?.["airAt"]),
    );
    const sentAt =
      mine
        .map((r) => text(r["published_at"]))
        .filter((v): v is string => v !== null)
        .sort()
        .at(-1) ?? null;
    return {
      id,
      stage,
      saved: row !== null,
      social,
      title: text(row?.["title"]) ?? text(mine[0]?.["headline"]) ?? "Market chart",
      ideaId: text(row?.["idea_id"]),
      // A chart being changed shows no video: the saved one no longer matches it.
      videoUrl: stage === "draft" ? null : (text(spec["videoUrl"]) ?? text(row?.["video_url"])),
      posterUrl:
        stage === "draft" ? null : (text(spec["videoPosterUrl"]) ?? text(row?.["poster_url"])),
      wide: row ? row["shape"] === "wide" : spec["videoWide"] === true,
      updatedAt: text(row?.["updated_at"]) ?? text(mine[0]?.["created_at"]),
      publishedAt: stage === "published" ? (sentAt ?? text(row?.["published_at"])) : null,
      airAt:
        stage === "cleared" ? text((waiting?.["card_spec"] as Row | undefined)?.["airAt"]) : null,
      repeat: repeats.get(id) ?? null,
      article: (() => {
        const post = articles.get(text(row?.["article_id"]) ?? "");
        return post
          ? {
              id: String(post["id"]),
              title: String(post["title"] ?? ""),
              slug: String(post["slug"] ?? ""),
              live: post["status"] === "published" && (post["visibility"] ?? "public") === "public",
            }
          : null;
      })(),
    };
  };
  const rows = (saved.data ?? []) as Row[];
  const known = new Set(rows.map((r) => String(r["id"])));
  const list = [
    ...rows.map((r) => build(String(r["id"]), r)),
    ...[...posts.keys()].filter((id) => !known.has(id)).map((id) => build(id, null)),
  ];
  return list.filter((c): c is MarketDeskChart => c !== null);
}

/** Removes a chart that has not gone out: the saved chart, its waiting posts and any schedule. */
export async function removeMarketChart(db: Db, id: string, posts: Row[]): Promise<void> {
  if (posts.some((r) => PODCAST_POST_SENT.includes(String(r["status"]))))
    throw new Error("This chart has already gone out, so it stays under Published.");
  const ids = posts.map((r) => String(r["id"]));
  if (ids.length) {
    const { error } = await db.from("newsroom_social_queue").delete().in("id", ids);
    if (error) throw new Error("The chart's waiting posts could not be removed.");
  }
  await db
    .from("newsroom_repost_schedules")
    .update({ status: "cancelled", next_run_at: null } as never)
    .eq("market_chart_id", id)
    .in("status", ["active", "paused"]);
  const { error } = await db.from("market_charts").delete().eq("id", id);
  if (error) throw new Error("The chart could not be removed.");
}
