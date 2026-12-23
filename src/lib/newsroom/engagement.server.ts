// Reader-engagement intelligence for Mwenendo.
//
// The newsroom's old "bounce rate" was simply the share of sessions with a
// single page view. That definition counts a reader who arrives from Facebook,
// reads an entire story and leaves satisfied as a bounce, which is why the
// reported figure sat around 90%. This module measures what actually matters:
// engaged sessions, engagement time, scroll depth, article completion, pages
// per session and returning readers — and turns them into concrete, per
// article editorial recommendations.
//
// Server-only, deterministic (no AI credits burned).

import { firestoreAdmin, type FirestoreDbClient } from "@/lib/firebase/db.server";
import { dropAutomatedViews } from "@/lib/analytics-filter";
import { highlightAdvice } from "@/lib/newsroom/key-highlights";
import { linkCounts } from "@/lib/newsroom/structure-guard";

export const ENGAGEMENT_RANGES = ["7d", "30d", "90d", "all"] as const;
export type EngagementRange = (typeof ENGAGEMENT_RANGES)[number];

const DAY = 864e5;

export function engagementRangeStart(range: EngagementRange): string | null {
  const now = Date.now();
  if (range === "7d") return new Date(now - 7 * DAY).toISOString();
  if (range === "30d") return new Date(now - 30 * DAY).toISOString();
  if (range === "90d") return new Date(now - 90 * DAY).toISOString();
  return null;
}

type Row = {
  id: number;
  path: string;
  created_at: string;
  session_id: string | null;
  visitor_id: string | null;
  referrer: string | null;
  country: string | null;
  device: string | null;
  engaged_seconds: number | null;
  max_scroll: number | null;
  completed: boolean | null;
  internal_clicks?: number | null;
};

export type Breakdown = {
  name: string;
  sessions: number;
  entries: number;
  engagedRate: number;
  bounceRate: number;
  avgEngagedSeconds: number;
  avgScroll: number;
  completionRate: number;
  pagesPerSession: number;
};

export type ArticleEngagement = {
  slug: string;
  title: string;
  category: string;
  published_at: string | null;
  views: number;
  entries: number; // sessions that started on this article
  continued: number; // entries that went on to read something else
  bounceRate: number; // entries that ended here without engaging
  engagedRate: number;
  avgEngagedSeconds: number;
  avgScroll: number;
  completionRate: number;
  topSource: string;
  recommendations: string[];
};

export type EngagementReport = {
  range: EngagementRange;
  tracking: {
    viewsWithEngagement: number;
    totalViews: number;
    coverage: number; // % of views carrying engagement telemetry
    automatedViews: number; // visits with no sign of a reader, left out of every figure
    note: string;
  };
  totals: {
    pageViews: number;
    sessions: number;
    visitors: number;
    engagedSessions: number;
    engagementRate: number;
    bounceRate: number; // true bounce: single page, no engagement
    legacyBounceRate: number; // old single-pageview definition, for comparison
    pagesPerSession: number;
    avgEngagedSeconds: number;
    avgScroll: number;
    completionRate: number;
    returningVisitorRate: number;
  };
  daily: { date: string; sessions: number; engagementRate: number; bounceRate: number }[];
  bySource: Breakdown[];
  byDevice: Breakdown[];
  byCountry: Breakdown[];
  byCategory: Breakdown[];
  worstArticles: ArticleEngagement[];
  bestArticles: ArticleEngagement[];
  playbook: string[];
};

function sourceOf(ref: string | null): string {
  if (!ref) return "Direct";
  try {
    const host = new URL(ref).hostname.replace(/^www\./, "");
    if (host.includes("google.")) return "Google";
    if (host.includes("facebook.") || host.includes("fb.")) return "Facebook";
    if (host === "t.co" || host.includes("twitter.") || host.includes("x.com"))
      return "X (Twitter)";
    if (host.includes("whatsapp") || host === "wa.me") return "WhatsApp";
    if (host.includes("linkedin.")) return "LinkedIn";
    if (host.includes("instagram.")) return "Instagram";
    if (host.includes("tiktok.")) return "TikTok";
    if (host.includes("mwenendo")) return "Internal";
    return host;
  } catch {
    return "Direct";
  }
}

function slugOf(path: string): string | null {
  const m = /^\/news\/([^/?#]+)$/.exec(path);
  if (!m) return null;
  const s = decodeURIComponent(m[1]);
  return ["about", "editorial-policy", "index"].includes(s) ? null : s;
}

const ENGAGED_SECONDS = 10;

function isEngagedView(r: Row): boolean {
  return (
    (r.engaged_seconds ?? 0) >= ENGAGED_SECONDS || (r.max_scroll ?? 0) >= 50 || Boolean(r.completed)
  );
}

type SessionAgg = {
  views: Row[];
  engaged: boolean;
  seconds: number;
  scroll: number;
  completed: boolean;
};

function emptyBreakdown(
  name: string,
): Breakdown & { _s: number; _sc: number; _c: number; _v: number; _e: number } {
  return {
    name,
    sessions: 0,
    entries: 0,
    engagedRate: 0,
    bounceRate: 0,
    avgEngagedSeconds: 0,
    avgScroll: 0,
    completionRate: 0,
    pagesPerSession: 0,
    _s: 0,
    _sc: 0,
    _c: 0,
    _v: 0,
    _e: 0,
  };
}

function finalise(m: Map<string, ReturnType<typeof emptyBreakdown>>, limit = 12): Breakdown[] {
  return [...m.values()]
    .map((b) => ({
      name: b.name,
      sessions: b.sessions,
      entries: b.entries,
      engagedRate: b.sessions ? Math.round((b._e / b.sessions) * 100) : 0,
      bounceRate: b.sessions ? Math.round(((b.sessions - b._e) / b.sessions) * 100) : 0,
      avgEngagedSeconds: b.sessions ? Math.round(b._s / b.sessions) : 0,
      avgScroll: b._v ? Math.round(b._sc / b._v) : 0,
      completionRate: b._v ? Math.round((b._c / b._v) * 100) : 0,
      pagesPerSession: b.sessions ? Math.round((b._v / b.sessions) * 10) / 10 : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, limit);
}

function bump(map: Map<string, ReturnType<typeof emptyBreakdown>>, key: string, s: SessionAgg) {
  const b = map.get(key) ?? emptyBreakdown(key);
  b.sessions += 1;
  b.entries += 1;
  b._v += s.views.length;
  b._s += s.seconds;
  b._sc += s.views.reduce((n, v) => n + (v.max_scroll ?? 0), 0);
  b._c += s.views.filter((v) => v.completed).length;
  if (s.engaged) b._e += 1;
  map.set(key, b);
}

/** Rule-based, per-article improvement recommendations. */
function recommend(a: {
  bounceRate: number;
  avgScroll: number;
  avgEngagedSeconds: number;
  completionRate: number;
  continuedRate: number;
  topSource: string;
  body: string;
  excerpt: string | null;
  title: string;
  hasCover: boolean;
  hasMedia: boolean;
}): string[] {
  const out: string[] = [];
  const words = a.body.split(/\s+/).filter(Boolean).length;
  const paras = a.body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const longParas = paras.filter((p) => p.split(/\s+/).length > 60).length;
  const subheads = (a.body.match(/^#{2,3}\s+/gm) ?? []).length;
  const internalLinks = linkCounts(a.body).internal;
  const images = (a.body.match(/!\[/g) ?? []).length;

  if (a.avgScroll < 35) {
    out.push(
      "Readers stop in the first third: rewrite the standfirst and opening two paragraphs so they immediately deliver the specific promise made by the headline.",
    );
  }
  if (a.avgEngagedSeconds < 15 && words > 300) {
    out.push(
      "Very short engagement time for the length — front-load the news line and cut throat-clearing background.",
    );
  }
  if (!a.hasCover)
    out.push(
      "No cover image: add a strong lead image so the story renders properly in feeds and on social.",
    );
  if (!a.hasMedia && words > 600)
    out.push(
      "Add supporting media (photo, infographic or embed) to break up a long text-only read.",
    );
  if (longParas >= 2)
    out.push(
      `${longParas} paragraphs run over 60 words — split them into 2-3 sentence paragraphs for mobile.`,
    );
  if (words > 500 && subheads < 2)
    out.push("Add clear subheadings every 250-300 words so the story is scannable.");
  if (a.avgScroll < 50 && highlightAdvice(a.excerpt, a.body).length) {
    out.push(
      "The Key Highlights give the story away or repeat the opening paragraph: rewrite them as a hook, a tension and an open question.",
    );
  }
  if (internalLinks === 0)
    out.push(
      "No internal links: link to previous Mwenendo coverage and an explainer inside the body.",
    );
  if (images === 0 && words > 800)
    out.push("Add at least one in-body image or chart around the halfway point.");
  if (a.continuedRate < 15)
    out.push(
      "Almost nobody reads a second story: strengthen Read Next placement and pick closer-matched related stories.",
    );
  if (a.completionRate < 20 && words > 900)
    out.push(
      "Low completion on a long piece — tighten to the essentials or split into a story plus an explainer.",
    );
  if (["Facebook", "X (Twitter)", "WhatsApp"].includes(a.topSource) && a.bounceRate > 75) {
    out.push(
      `Most traffic arrives from ${a.topSource} and leaves immediately: the social lead is likely over-promising. Rewrite the lead to match exactly what the article delivers.`,
    );
  }
  if (a.excerpt && a.excerpt.split(/\s+/).length > 45)
    out.push("Trim the kicker: it is longer than a scannable standfirst.");
  if (!out.length)
    out.push("Metrics are healthy — use this structure as a template for similar stories.");
  return out.slice(0, 6);
}

export async function getEngagementReportData(
  range: EngagementRange,
  db: FirestoreDbClient = firestoreAdmin,
): Promise<EngagementReport> {
  const start = engagementRangeStart(range);

  let q = db
    .from("page_views")
    .select(
      "id, path, created_at, session_id, visitor_id, referrer, country, device, engaged_seconds, max_scroll, completed, internal_clicks",
    )
    .order("created_at", { ascending: true })
    .limit(50_000);
  if (start) q = q.gte("created_at", start);
  const { data } = await q;
  const all = (data ?? []) as Row[];
  // Crawlers and uptime checks open one page and do nothing: counted as
  // readers they turn every report into a bounce.
  const { rows: human, automated: automatedViews } = dropAutomatedViews(all);
  const rows = human.filter((r) => r.path.startsWith("/news"));

  // ── group into sessions ──────────────────────────────────────────────────
  const sessions = new Map<string, SessionAgg>();
  const visitorFirstSeen = new Map<string, Set<string>>();
  for (const r of rows) {
    const sid = r.session_id ?? `anon-${r.created_at.slice(0, 10)}`;
    const s = sessions.get(sid) ?? {
      views: [],
      engaged: false,
      seconds: 0,
      scroll: 0,
      completed: false,
    };
    s.views.push(r);
    s.seconds += r.engaged_seconds ?? 0;
    s.scroll = Math.max(s.scroll, r.max_scroll ?? 0);
    s.completed = s.completed || Boolean(r.completed);
    sessions.set(sid, s);

    const vid = r.visitor_id ?? sid;
    const days = visitorFirstSeen.get(vid) ?? new Set<string>();
    days.add(r.created_at.slice(0, 10));
    visitorFirstSeen.set(vid, days);
  }
  for (const s of sessions.values()) {
    s.engaged = s.views.length >= 2 || s.views.some(isEngagedView) || s.seconds >= ENGAGED_SECONDS;
  }

  const bySource = new Map<string, ReturnType<typeof emptyBreakdown>>();
  const byDevice = new Map<string, ReturnType<typeof emptyBreakdown>>();
  const byCountry = new Map<string, ReturnType<typeof emptyBreakdown>>();
  const daily = new Map<string, { sessions: number; engaged: number }>();

  type Art = {
    views: number;
    entries: number;
    continued: number;
    engagedEntries: number;
    seconds: number;
    scroll: number;
    completed: number;
    sources: Map<string, number>;
  };
  const arts = new Map<string, Art>();
  const artOf = (slug: string) =>
    arts.get(slug) ??
    (arts.set(slug, {
      views: 0,
      entries: 0,
      continued: 0,
      engagedEntries: 0,
      seconds: 0,
      scroll: 0,
      completed: 0,
      sources: new Map(),
    }),
    arts.get(slug)!);

  for (const s of sessions.values()) {
    const entry = s.views[0];
    const src = sourceOf(entry.referrer);
    bump(bySource, src, s);
    bump(byDevice, entry.device ?? "unknown", s);
    bump(byCountry, entry.country ?? "Unknown", s);

    const day = entry.created_at.slice(0, 10);
    const d = daily.get(day) ?? { sessions: 0, engaged: 0 };
    d.sessions += 1;
    if (s.engaged) d.engaged += 1;
    daily.set(day, d);

    for (const v of s.views) {
      const slug = slugOf(v.path);
      if (!slug) continue;
      const a = artOf(slug);
      a.views += 1;
      a.seconds += v.engaged_seconds ?? 0;
      a.scroll += v.max_scroll ?? 0;
      if (v.completed) a.completed += 1;
    }
    const entrySlug = slugOf(entry.path);
    if (entrySlug) {
      const a = artOf(entrySlug);
      a.entries += 1;
      if (s.views.length >= 2) a.continued += 1;
      if (s.engaged) a.engagedEntries += 1;
      a.sources.set(src, (a.sources.get(src) ?? 0) + 1);
    }
  }

  // ── article metadata ─────────────────────────────────────────────────────
  // URL-length limits can silently lose metadata on a large .in() request.
  // Resolve every tracked article in small batches, never infer missing media
  // or editorial defects from an unresolved record.
  const slugs = [...arts.keys()];
  const postRows: Array<Record<string, any>> = [];
  const aliases = new Map<string, string>();
  for (let i = 0; i < slugs.length; i += 50) {
    const { data: batch, error } = await db
      .from("news_posts")
      .select("slug, title, excerpt, body, category, published_at, cover_image_url")
      .in("slug", slugs.slice(i, i + 50));
    if (error) throw new Error(`Could not load article engagement details: ${error.message}`);
    postRows.push(...(batch ?? []));
    const { data: redirects, error: redirectError } = await db
      .from("news_slug_redirects")
      .select("slug, target_slug")
      .in("slug", slugs.slice(i, i + 50));
    if (redirectError)
      throw new Error(`Could not resolve article addresses: ${redirectError.message}`);
    for (const redirect of redirects ?? []) aliases.set(redirect.slug, redirect.target_slug);
  }
  const targets = [...new Set(aliases.values())];
  for (let i = 0; i < targets.length; i += 50) {
    const { data: batch, error } = await db
      .from("news_posts")
      .select("slug, title, excerpt, body, category, published_at, cover_image_url")
      .in("slug", targets.slice(i, i + 50));
    if (error) throw new Error(`Could not load renamed articles: ${error.message}`);
    postRows.push(...(batch ?? []));
  }
  const posts = new Map<string, Record<string, any>>();
  for (const p of (postRows ?? []) as Array<Record<string, any>>) posts.set(String(p.slug), p);
  for (const [alias, target] of aliases) {
    const post = posts.get(target);
    if (post) posts.set(alias, post);
  }

  const byCategory = new Map<string, ReturnType<typeof emptyBreakdown>>();

  const articles: ArticleEngagement[] = [...arts.entries()]
    .filter(([slug, a]) => a.views > 0 && posts.has(slug))
    .map(([slug, a]) => {
      const p = posts.get(slug);
      const body = String(p?.body ?? "");
      const topSource = [...a.sources.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "Direct";
      const entries = Math.max(1, a.entries);
      const bounceRate = a.entries
        ? Math.round(((a.entries - a.engagedEntries) / a.entries) * 100)
        : 0;
      const engagedRate = 100 - bounceRate;
      const avgEngagedSeconds = Math.round(a.seconds / a.views);
      const avgScroll = Math.round(a.scroll / a.views);
      const completionRate = Math.round((a.completed / a.views) * 100);
      const continuedRate = Math.round((a.continued / entries) * 100);
      const category = String(p?.category ?? "general");

      // category rollup
      const cb = byCategory.get(category) ?? emptyBreakdown(category);
      cb.sessions += a.entries;
      cb.entries += a.entries;
      cb._v += a.views;
      cb._s += a.seconds;
      cb._sc += a.scroll;
      cb._c += a.completed;
      cb._e += a.engagedEntries;
      byCategory.set(category, cb);

      return {
        slug,
        title: String(p?.title ?? slug.replace(/-/g, " ")),
        category,
        published_at: (p?.published_at as string | null) ?? null,
        views: a.views,
        entries: a.entries,
        continued: a.continued,
        bounceRate,
        engagedRate,
        avgEngagedSeconds,
        avgScroll,
        completionRate,
        topSource,
        recommendations: recommend({
          bounceRate,
          avgScroll,
          avgEngagedSeconds,
          completionRate,
          continuedRate,
          topSource,
          body,
          excerpt: (p?.excerpt as string | null) ?? null,
          title: String(p?.title ?? slug),
          hasCover: Boolean(p?.cover_image_url),
          hasMedia: Boolean(p?.cover_image_url) || /!\[|<figure|infographic/i.test(body),
        }),
      };
    });

  const measurable = articles.filter((a) => a.entries >= 2);
  const worstArticles = [...(measurable.length ? measurable : articles)]
    .sort((a, b) => b.bounceRate - a.bounceRate || b.entries - a.entries)
    .slice(0, 20);
  const bestArticles = [...(measurable.length ? measurable : articles)]
    .sort(
      (a, b) =>
        b.engagedRate - a.engagedRate ||
        b.avgEngagedSeconds - a.avgEngagedSeconds ||
        b.completionRate - a.completionRate,
    )
    .slice(0, 10);

  const totalSessions = sessions.size;
  const engagedSessions = [...sessions.values()].filter((s) => s.engaged).length;
  const singleView = [...sessions.values()].filter((s) => s.views.length === 1).length;
  const viewsWithEngagement = rows.filter(
    (r) => (r.engaged_seconds ?? 0) > 0 || (r.max_scroll ?? 0) > 0,
  ).length;
  const totalScroll = rows.reduce((n, r) => n + (r.max_scroll ?? 0), 0);
  const totalSeconds = rows.reduce((n, r) => n + (r.engaged_seconds ?? 0), 0);
  const completedViews = rows.filter((r) => r.completed).length;
  const returning = [...visitorFirstSeen.values()].filter((d) => d.size > 1).length;

  // ── replication playbook from the best performers ────────────────────────
  const playbook: string[] = [];
  if (bestArticles.length) {
    const bestCats = [...new Set(bestArticles.map((a) => a.category))].slice(0, 3).join(", ");
    playbook.push(
      `Highest-engagement categories right now: ${bestCats}. Commission more in these lanes.`,
    );
    const avgBestScroll = Math.round(
      bestArticles.reduce((n, a) => n + a.avgScroll, 0) / bestArticles.length,
    );
    playbook.push(
      `Top stories reach ${avgBestScroll}% average scroll depth: match their structure with a tight news line, subheads every 250-300 words, short paragraphs and an in-body image.`,
    );
    const bestSources = [...new Set(bestArticles.map((a) => a.topSource))].slice(0, 3).join(", ");
    playbook.push(
      `Best-converting entry sources: ${bestSources}. Prioritise distribution there and copy the lead style used for those posts.`,
    );
  }
  const socialRow = finalise(bySource, 20).filter((b) =>
    ["Facebook", "X (Twitter)", "WhatsApp"].includes(b.name),
  );
  for (const s of socialRow) {
    if (s.bounceRate > 70 && s.sessions >= 5) {
      playbook.push(
        `${s.name} arrivals bounce at ${s.bounceRate}% with ${s.avgEngagedSeconds}s engaged. Review those leads for specific, accurate promises answered early in the article. These figures signal a possible mismatch, not proof of its cause.`,
      );
    }
  }

  const coverage = rows.length ? Math.round((viewsWithEngagement / rows.length) * 100) : 0;

  return {
    range,
    tracking: {
      viewsWithEngagement,
      totalViews: rows.length,
      coverage,
      automatedViews,
      note:
        (coverage < 40
          ? "Engagement telemetry is still filling up. Percentages below stabilise once most page views carry scroll and engagement data."
          : "Engagement telemetry is healthy.") +
        (automatedViews
          ? ` ${automatedViews.toLocaleString("en-GB")} visits with no sign of a reader (crawlers and automatic checks) are left out.`
          : ""),
    },
    totals: {
      pageViews: rows.length,
      sessions: totalSessions,
      visitors: visitorFirstSeen.size,
      engagedSessions,
      engagementRate: totalSessions ? Math.round((engagedSessions / totalSessions) * 100) : 0,
      bounceRate: totalSessions
        ? Math.round(((totalSessions - engagedSessions) / totalSessions) * 100)
        : 0,
      legacyBounceRate: totalSessions ? Math.round((singleView / totalSessions) * 100) : 0,
      pagesPerSession: totalSessions ? Math.round((rows.length / totalSessions) * 100) / 100 : 0,
      avgEngagedSeconds: rows.length ? Math.round(totalSeconds / rows.length) : 0,
      avgScroll: rows.length ? Math.round(totalScroll / rows.length) : 0,
      completionRate: rows.length ? Math.round((completedViews / rows.length) * 100) : 0,
      returningVisitorRate: visitorFirstSeen.size
        ? Math.round((returning / visitorFirstSeen.size) * 100)
        : 0,
    },
    daily: [...daily.entries()]
      .map(([date, d]) => ({
        date,
        sessions: d.sessions,
        engagementRate: d.sessions ? Math.round((d.engaged / d.sessions) * 100) : 0,
        bounceRate: d.sessions ? Math.round(((d.sessions - d.engaged) / d.sessions) * 100) : 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    bySource: finalise(bySource),
    byDevice: finalise(byDevice, 6),
    byCountry: finalise(byCountry, 10),
    byCategory: finalise(byCategory, 12),
    worstArticles,
    bestArticles,
    playbook,
  };
}
