// Newsroom analytics — turns raw page_views into editorial intelligence.
// Server-only. Everything here is read-only aggregation over page_views +
// news_posts; the numbers feed the Command Centre dashboard, the follow-up
// engine and the editorial memory briefing.

import { firestoreAdmin, type FirestoreDbClient } from "@/lib/firebase/db.server";

export const ANALYTICS_RANGES = ["today", "7d", "30d", "90d", "all"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export function rangeStart(range: AnalyticsRange): string | null {
  const now = Date.now();
  switch (range) {
    case "today": {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      return d.toISOString();
    }
    case "7d":
      return new Date(now - 7 * 864e5).toISOString();
    case "30d":
      return new Date(now - 30 * 864e5).toISOString();
    case "90d":
      return new Date(now - 90 * 864e5).toISOString();
    default:
      return null;
  }
}

type ViewRow = {
  path: string;
  created_at: string;
  session_id: string | null;
  referrer: string | null;
  country: string | null;
  device: string | null;
  user_id: string | null;
  user_agent?: string | null;
  engaged_seconds?: number | null;
  max_scroll?: number | null;
  completed?: boolean | null;
  internal_clicks?: number | null;
};

const BOT_UA =
  /bot|spider|crawl|slurp|headless|lighthouse|facebookexternalhit|meta-externalagent|googleother|preview|python-requests|curl|wget/i;
export function isBotUserAgent(ua: string | null | undefined): boolean {
  return !!ua && BOT_UA.test(ua);
}

export type ArticleStat = {
  post_id: string | null;
  slug: string;
  path: string;
  title: string;
  topic: string;
  published_at: string | null;
  views: number;
  franchise: string | null;
  visitors: number;
  velocity: number; // views per hour since publication (or first view)
  viewsPerDay: number;
};

export type NewsroomAnalytics = {
  range: AnalyticsRange;
  totals: {
    pageViews: number;
    uniqueVisitors: number;
    sessions: number;
    avgViewsPerDay: number;
    bounceRate: number; // % of single-page sessions with no real engagement (<15s, <50% scroll, no clicks)
    returningRate: number; // % of visitors seen on more than one day
    articlesPublished: number;
  };
  daily: { date: string; views: number; visitors: number }[];
  topArticles: ArticleStat[];
  trending: ArticleStat[];
  topics: { name: string; views: number; articles: number; avgViews: number }[];
  franchises: { name: string; views: number; articles: number; avgViews: number }[];
  referrers: { name: string; value: number }[];
  countries: { name: string; value: number }[];
  devices: { name: string; value: number }[];
};

function hostOf(ref: string | null): string {
  if (!ref) return "Direct";
  try {
    const h = new URL(ref).hostname.replace(/^www\./, "");
    return h || "Direct";
  } catch {
    return "Direct";
  }
}

function slugFromPath(path: string): string | null {
  const m = /^\/news\/([^/?#]+)/.exec(path);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Aggregate newsroom audience analytics for a time range. */
export async function getNewsroomAnalyticsData(
  range: AnalyticsRange,
  db: FirestoreDbClient = firestoreAdmin,
): Promise<NewsroomAnalytics> {
  const start = rangeStart(range);

  const all: ViewRow[] = [];
  const PAGE = 1000;
  for (let from = 0; from < 200_000; from += PAGE) {
    let q = db
      .from("page_views")
      .select(
        "path, created_at, session_id, referrer, country, device, user_id, user_agent, engaged_seconds, max_scroll, completed, internal_clicks",
      )
      .like("path", "/news/%")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (start) q = q.gte("created_at", start);
    const { data, error } = await q;
    if (error || !data?.length) break;
    all.push(...(data as ViewRow[]));
    if (data.length < PAGE) break;
  }
  const views = all.filter((v) => !isBotUserAgent(v.user_agent));

  let pq = db
    .from("news_posts")
    .select("id, slug, title, category, franchise, published_at, status")
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(2000);
  if (start) pq = pq.gte("published_at", start);
  const { data: postRows } = await pq;
  const posts = (postRows ?? []) as Array<Record<string, any>>;

  // A published article can attract views long after the range start, so also
  // resolve slugs seen in the traffic that fall outside the published window.
  const seenSlugs = new Set(views.map((v) => slugFromPath(v.path)).filter(Boolean) as string[]);
  const known = new Map<string, Record<string, any>>();
  for (const p of posts) known.set(String(p.slug), p);
  const missing = [...seenSlugs].filter((s) => !known.has(s)).slice(0, 500);
  if (missing.length) {
    const { data: extra } = await db
      .from("news_posts")
      .select("id, slug, title, category, franchise, published_at, status")
      .in("slug", missing);
    for (const p of (extra ?? []) as Array<Record<string, any>>) known.set(String(p.slug), p);
  }

  // ── Aggregations ─────────────────────────────────────────────────────────
  const perSlug = new Map<
    string,
    { views: number; sessions: Set<string>; first: number; last: number }
  >();
  const perDay = new Map<string, { views: number; visitors: Set<string> }>();
  const sessionHits = new Map<string, number>();
  const sessionEngaged = new Set<string>();
  const visitorDays = new Map<string, Set<string>>();
  const refs = new Map<string, number>();
  const countries = new Map<string, number>();
  const devices = new Map<string, number>();

  for (const v of views) {
    const slug = slugFromPath(v.path);
    const ts = Date.parse(v.created_at);
    const day = v.created_at.slice(0, 10);
    const sid = v.session_id ?? `anon-${day}`;

    if (slug) {
      const e = perSlug.get(slug) ?? { views: 0, sessions: new Set<string>(), first: ts, last: ts };
      e.views++;
      e.sessions.add(sid);
      e.first = Math.min(e.first, ts);
      e.last = Math.max(e.last, ts);
      perSlug.set(slug, e);
    }
    const d = perDay.get(day) ?? { views: 0, visitors: new Set<string>() };
    d.views++;
    d.visitors.add(sid);
    perDay.set(day, d);

    sessionHits.set(sid, (sessionHits.get(sid) ?? 0) + 1);
    if (
      (v.engaged_seconds ?? 0) >= 15 ||
      (v.max_scroll ?? 0) >= 50 ||
      v.completed ||
      (v.internal_clicks ?? 0) > 0
    ) {
      sessionEngaged.add(sid);
    }
    const vd = visitorDays.get(sid) ?? new Set<string>();
    vd.add(day);
    visitorDays.set(sid, vd);

    refs.set(hostOf(v.referrer), (refs.get(hostOf(v.referrer)) ?? 0) + 1);
    const c = v.country ?? "Unknown";
    countries.set(c, (countries.get(c) ?? 0) + 1);
    const dev = v.device ?? "Unknown";
    devices.set(dev, (devices.get(dev) ?? 0) + 1);
  }

  const now = Date.now();
  const articles: ArticleStat[] = [...perSlug.entries()].map(([slug, e]) => {
    const post = known.get(slug);
    const publishedAt = (post?.published_at as string | null) ?? new Date(e.first).toISOString();
    const ageHours = Math.max(1, (now - Date.parse(publishedAt)) / 3600_000);
    return {
      post_id: (post?.id as string | undefined) ?? null,
      slug,
      path: `/news/${slug}`,
      title: (post?.title as string | undefined) ?? slug.replace(/-/g, " "),
      topic: (post?.category as string | undefined) ?? "general",
      franchise: (post?.franchise as string | null | undefined) ?? null,
      published_at: publishedAt,
      views: e.views,
      visitors: e.sessions.size,
      velocity: Math.round((e.views / ageHours) * 10) / 10,
      viewsPerDay: Math.round((e.views / Math.max(1, ageHours / 24)) * 10) / 10,
    };
  });

  const topArticles = [...articles].sort((a, b) => b.views - a.views).slice(0, 25);
  const trending = [...articles]
    .filter((a) => Date.parse(a.published_at ?? "") > now - 3 * 864e5)
    .sort((a, b) => b.velocity - a.velocity)
    .slice(0, 12);

  const topicMap = new Map<string, { views: number; articles: number }>();
  for (const a of articles) {
    const t = topicMap.get(a.topic) ?? { views: 0, articles: 0 };
    t.views += a.views;
    t.articles++;
    topicMap.set(a.topic, t);
  }

  // Which signature franchises actually resonate — the engine uses this to
  // decide which recurring formats to commission more of.
  const franchiseMap = new Map<string, { views: number; articles: number }>();
  for (const a of articles) {
    if (!a.franchise) continue;
    const f = franchiseMap.get(a.franchise) ?? { views: 0, articles: 0 };
    f.views += a.views;
    f.articles++;
    franchiseMap.set(a.franchise, f);
  }

  const daily = [...perDay.entries()]
    .map(([date, d]) => ({ date, views: d.views, visitors: d.visitors.size }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const totalSessions = sessionHits.size;
  const singleHit = [...sessionHits.entries()].filter(
    ([sid, n]) => n === 1 && !sessionEngaged.has(sid),
  ).length;
  const returning = [...visitorDays.values()].filter((s) => s.size > 1).length;
  const spanDays = Math.max(1, daily.length);

  const sortTop = (m: Map<string, number>, n: number) =>
    [...m.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, n);

  return {
    range,
    totals: {
      pageViews: views.length,
      uniqueVisitors: totalSessions,
      sessions: totalSessions,
      avgViewsPerDay: Math.round(views.length / spanDays),
      bounceRate: totalSessions ? Math.round((singleHit / totalSessions) * 100) : 0,
      returningRate: totalSessions ? Math.round((returning / totalSessions) * 100) : 0,
      articlesPublished: posts.length,
    },
    daily,
    topArticles,
    trending,
    topics: [...topicMap.entries()]
      .map(([name, t]) => ({
        name,
        views: t.views,
        articles: t.articles,
        avgViews: Math.round(t.views / Math.max(1, t.articles)),
      }))
      .sort((a, b) => b.views - a.views),
    franchises: [...franchiseMap.entries()]
      .map(([name, f]) => ({
        name,
        views: f.views,
        articles: f.articles,
        avgViews: Math.round(f.views / Math.max(1, f.articles)),
      }))
      .sort((a, b) => b.avgViews - a.avgViews),
    referrers: sortTop(refs, 10),
    countries: sortTop(countries, 10),
    devices: sortTop(devices, 6),
  };
}

/** Compact audience briefing injected into triage/writing prompts. */
export async function buildAudienceBriefing(
  enabled: boolean,
  db: FirestoreDbClient = firestoreAdmin,
): Promise<string> {
  if (!enabled) return "";
  try {
    const a = await getNewsroomAnalyticsData("30d", db);
    if (!a.totals.pageViews) return "";
    const lines: string[] = [
      "AUDIENCE INTELLIGENCE (last 30 days — inform, never dictate, editorial judgement):",
    ];
    const topics = a.topics.slice(0, 6).map((t) => `${t.name} (${t.avgViews} avg views/story)`);
    if (topics.length) lines.push(`- Topics readers engage with most: ${topics.join(", ")}.`);
    const weak = a.topics
      .filter((t) => t.articles >= 3)
      .slice(-3)
      .map((t) => t.name);
    if (weak.length)
      lines.push(
        `- Consistently low-performing topics: ${weak.join(", ")} — only cover when genuinely important.`,
      );
    const top = a.topArticles
      .slice(0, 5)
      .map((t) => `"${t.title.slice(0, 80)}" (${t.views} views)`);
    if (top.length) lines.push(`- Best-read recent stories: ${top.join("; ")}.`);
    const franchises = a.franchises
      .filter((f) => f.articles >= 2)
      .slice(0, 5)
      .map((f) => `${f.name} (${f.avgViews} avg views/story)`);
    if (franchises.length)
      lines.push(
        `- Signature franchises that resonate: ${franchises.join(", ")} — commission more of these when a story genuinely fits.`,
      );
    const geo = a.countries
      .slice(0, 4)
      .map((c) => c.name)
      .join(", ");
    if (geo) lines.push(`- Audience is concentrated in: ${geo}.`);
    lines.push(
      "- Use this as a relevance signal only. Never chase clicks, never sensationalise, and keep public-interest reporting even when it under-performs.",
    );
    return lines.join("\n");
  } catch {
    return "";
  }
}
