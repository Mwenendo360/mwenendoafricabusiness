// Mwenendo TV: the videos shown on the public TV page.
// Only Mwenendo's own videos: story videos made in the newsroom video tool once
// they have gone out, plus finished videos an editor uploaded.
import { cleanNewsMediaUrl } from "@/lib/newsroom/media-url";
import { shapeFrom, type TvItem, type TvShape } from "@/lib/tv";
import { pickUpNext, type UpNextItem } from "@/lib/tv-air";

const STORY_COLUMNS =
  "id, post_id, headline, published_at, updated_at, status, video_url:card_spec->>videoUrl, poster_url:card_spec->>videoPosterUrl, kicker:card_spec->>reelKicker, aspect:card_spec->>aspect, seconds:card_spec->>videoSeconds, chart_id:card_spec->>marketChartId, chart_shape:card_spec->marketChart->>shape, episode_id:card_spec->>podcastEpisodeId";

type StoryRow = {
  id: string;
  post_id: string | null;
  headline: string | null;
  published_at: string | null;
  updated_at: string | null;
  status: string;
  video_url: string | null;
  poster_url: string | null;
  kicker: string | null;
  aspect: string | null;
  seconds: string | number | null;
  chart_id?: string | null;
  chart_shape?: string | null;
  episode_id?: string | null;
};

function shapeOfAspect(aspect: string | null): TvShape {
  const [w = 0, h = 0] = (aspect ?? "").split("x").map((n) => Number(n));
  if (!w || !h) return "reel";
  const r = w / h;
  return r > 1.2 ? "wide" : r < 0.7 ? "tall" : "reel";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** The database as the public TV reads use it. The page asks for its videos and its ticker at the same moment, so both share one load. */
let shared: Promise<Db> | null = null;
export function tvDb(): Promise<Db> {
  // A failed load is forgotten, so the next request tries again.
  shared ??= import("@/lib/firebase/db.server")
    .then((m) => m.firestoreAdmin)
    .catch((e) => {
      shared = null;
      throw e;
    });
  return shared;
}

/**
 * One entry per story video or data infographic that has gone out on at least one page, newest first.
 * A video goes out as one row per page, so rows are folded by story, by chart, else by the file itself.
 * Podcast rows are left out here: the episode list carries them.
 */
export async function listStoryVideos(db: Db): Promise<TvItem[]> {
  const { data } = await db
    .from("newsroom_social_queue")
    .select(STORY_COLUMNS)
    .eq("post_kind", "video")
    .in("status", ["published", "sent"])
    .not("card_spec->>videoUrl", "is", null)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(400);
  const seen = new Set<string>();
  const rows: StoryRow[] = [];
  for (const row of (data ?? []) as StoryRow[]) {
    if (!row.video_url || !["published", "sent"].includes(row.status)) continue;
    if (row.episode_id) continue;
    const key = row.post_id ?? (row.chart_id ? `chart:${row.chart_id}` : row.video_url);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  const shown = rows.slice(0, 60);
  const postIds = shown.map((r) => r.post_id).filter((v): v is string => !!v);
  const slugs = new Map<string, string>();
  if (postIds.length > 0) {
    const { data: posts } = await db
      .from("news_posts")
      .select("id, slug")
      .eq("status", "published")
      .in("id", postIds);
    for (const p of (posts ?? []) as Array<{ id: string; slug: string | null }>)
      if (p.slug) slugs.set(p.id, p.slug);
  }
  return shown.map((r) => {
    const videoUrl = cleanNewsMediaUrl(r.video_url ?? "");
    const seconds = Number(r.seconds);
    return {
      id: r.chart_id && !r.post_id ? `chart-${r.chart_id}` : `story-${r.post_id ?? r.id}`,
      ...(r.chart_id && !r.post_id ? { section: "chart" as const } : {}),
      title: r.headline || "Mwenendo TV",
      embedPath: videoUrl,
      shape:
        r.chart_shape === "wide" || r.chart_shape === "tall"
          ? r.chart_shape
          : shapeOfAspect(r.aspect),
      thumbnail: r.poster_url ? cleanNewsMediaUrl(r.poster_url) : null,
      videoUrl,
      voiceUrl: null,
      kicker: r.kicker,
      subtitle: null,
      format: null,
      dateLabel: null,
      publishedAt: r.published_at ?? r.updated_at,
      seconds: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null,
      storySlug: r.post_id ? (slugs.get(r.post_id) ?? null) : null,
    };
  });
}

/** Finished videos editors uploaded in the newsroom TV tab (safe columns only). */
export async function listUploadedVideos(db: Db): Promise<TvItem[]> {
  const { data } = await db
    .from("ready_video_uploads")
    .select("id, title, public_url, format_preset, created_at")
    .like("storage_path", "%/tv/%")
    .order("created_at", { ascending: false })
    .limit(30);
  return (
    (data ?? []) as Array<{
      id: string;
      title: string | null;
      public_url: string;
      format_preset: string | null;
      created_at: string;
    }>
  ).map((r) => ({
    id: `upload-${r.id}`,
    title: r.title || "Mwenendo TV",
    embedPath: r.public_url,
    shape: shapeFrom(r.format_preset),
    thumbnail: null,
    videoUrl: r.public_url,
    voiceUrl: null,
    kicker: null,
    subtitle: null,
    format: null,
    dateLabel: null,
    publishedAt: r.created_at,
    seconds: null,
    storySlug: null,
  }));
}

/** Podcast episodes an editor has cleared and published, made in the newsroom podcast studio. */
export async function listPodcastVideos(db: Db): Promise<TvItem[]> {
  const { data } = await db
    .from("podcast_episodes")
    .select("id, post_id, title, shape, video_url, poster_url, seconds, published_at")
    .eq("status", "published")
    .not("video_url", "is", null)
    .order("published_at", { ascending: false })
    .limit(40);
  const rows = (data ?? []) as Array<{
    id: string;
    post_id: string | null;
    title: string;
    shape: string | null;
    video_url: string | null;
    poster_url: string | null;
    seconds: number | null;
    published_at: string | null;
  }>;
  const postIds = rows.map((r) => r.post_id).filter((v): v is string => !!v);
  const slugs = new Map<string, string>();
  if (postIds.length > 0) {
    const { data: posts } = await db
      .from("news_posts")
      .select("id, slug")
      .eq("status", "published")
      .in("id", postIds);
    for (const p of (posts ?? []) as Array<{ id: string; slug: string | null }>)
      if (p.slug) slugs.set(p.id, p.slug);
  }
  return rows
    .filter((r) => r.video_url)
    .map((r) => ({
      id: `podcast-${r.id}`,
      section: "podcast" as const,
      title: r.title || "Mwenendo Podcast",
      embedPath: r.video_url ?? "",
      shape: r.shape === "tall" ? "tall" : "wide",
      thumbnail: r.poster_url,
      videoUrl: r.video_url,
      voiceUrl: null,
      kicker: "PODCAST",
      subtitle: null,
      format: "Podcast",
      dateLabel: null,
      publishedAt: r.published_at,
      seconds: r.seconds && r.seconds > 0 ? r.seconds : null,
      storySlug: r.post_id ? (slugs.get(r.post_id) ?? null) : null,
    }));
}

const PIN_ROW = "default";
let fallbackTvPin: string | null = null;

/** The video an admin pinned to the featured place, if any. */
export async function readTvPin(db: Db): Promise<string | null> {
  if (!db) return fallbackTvPin;
  const { data } = await db.from("tv_featured").select("video_id").eq("id", PIN_ROW).maybeSingle();
  return (data?.video_id as string | undefined) ?? null;
}

/** Pins one video to the featured place, or clears the pin. The caller checks the admin role first. */
export async function writeTvPin(db: Db, videoId: string | null, userId: string): Promise<void> {
  if (!db) {
    fallbackTvPin = videoId;
    return;
  }
  const { error } = videoId
    ? await db
        .from("tv_featured")
        .upsert({
          id: PIN_ROW,
          video_id: videoId,
          pinned_by: userId,
          pinned_at: new Date().toISOString(),
        })
    : await db.from("tv_featured").delete().eq("id", PIN_ROW);
  if (error) throw new Error("Could not save the pinned video.");
}

/**
 * Everything on Mwenendo TV: the pinned video first when there is one, then newest first.
 * A failed read shows an empty shelf, never an error page.
 */
export async function listTvVideos(db: Db): Promise<TvItem[]> {
  const safe = (p: Promise<TvItem[]>) => p.catch(() => [] as TvItem[]);
  const [stories, uploads, podcasts, pin] = await Promise.all([
    safe(listStoryVideos(db)),
    safe(listUploadedVideos(db)),
    safe(listPodcastVideos(db)),
    readTvPin(db).catch(() => null),
  ]);
  const all = [...stories, ...uploads, ...podcasts].sort((a, b) =>
    (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
  );
  const pinned = pin ? all.find((v) => v.id === pin) : undefined;
  if (!pinned) return all.slice(0, 60);
  return [{ ...pinned, pinned: true }, ...all.filter((v) => v !== pinned)].slice(0, 60);
}

/**
 * The ticker: the next cleared podcast and the next cleared chart an editor has given an air time.
 * Only the title and the time leave the newsroom.
 */
export async function listUpNext(db: Db, nowMs: number): Promise<UpNextItem[]> {
  const { data } = await db
    .from("newsroom_social_queue")
    .select(
      "headline, status, approval_state, air_at:card_spec->>airAt, chart_id:card_spec->>marketChartId, episode_id:card_spec->>podcastEpisodeId",
    )
    .eq("post_kind", "video")
    .eq("status", "pending")
    .eq("approval_state", "approved")
    .not("card_spec->>airAt", "is", null)
    .limit(200);
  const rows = (
    (data ?? []) as Array<{
      headline: string | null;
      status: string;
      approval_state: string | null;
      air_at?: string | null;
      chart_id?: string | null;
      episode_id?: string | null;
    }>
  ).filter((r) => r.status === "pending" && r.approval_state === "approved");
  return pickUpNext(
    rows.map((r) => ({
      title: r.headline,
      airAt: r.air_at ?? null,
      episodeId: r.episode_id ?? null,
      chartId: r.chart_id ?? null,
    })),
    nowMs,
  );
}
