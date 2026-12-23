import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { hasFirestoreAdmin } from "@/lib/firebase/env.server";
import { getRequestHeader } from "@tanstack/react-start/server";
import { dropAutomatedViews, isBotUserAgent } from "@/lib/analytics-filter";

// ─── helpers ────────────────────────────────────────────────────────────────
function detectDevice(ua: string): "mobile" | "tablet" | "desktop" {
  const s = ua.toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(s)) return "tablet";
  if (/mobi|iphone|ipod|android.*mobile|blackberry|opera mini/.test(s)) return "mobile";
  return "desktop";
}
function detectBrowser(ua: string): string {
  if (/edg\//i.test(ua)) return "Edge";
  if (/chrome\//i.test(ua) && !/edg\//i.test(ua)) return "Chrome";
  if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) return "Safari";
  if (/firefox\//i.test(ua)) return "Firefox";
  if (/opr\//i.test(ua)) return "Opera";
  return "Other";
}

async function assertAdmin(userId: string, claims?: Record<string, unknown> | null) {
  const { assertAdministrator } = await import("@/lib/newsroom/admin.server");
  await assertAdministrator(userId, claims);
}

// ─── public: record page view ───────────────────────────────────────────────
export const recordPageView = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        path: z.string().min(1).max(1024),
        referrer: z.string().max(1024).optional().nullable(),
        session_id: z.string().min(1).max(128),
        visitor_id: z.string().min(1).max(128).optional().nullable(),
        user_id: z.string().min(1).max(128).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const ua = getRequestHeader("user-agent") ?? "";
    const country =
      getRequestHeader("cf-ipcountry") || getRequestHeader("x-vercel-ip-country") || null;
    // Crawlers, link previewers and scripts are not readers.
    if (isBotUserAgent(ua)) return { ok: true, skipped: "bot" as const, id: null };
    if (!hasFirestoreAdmin()) {
      return { ok: true, id: null };
    }
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");

    // Organic traffic only — internal (admin/moderator) views are never counted.
    if (data.user_id) {
      const { data: roles } = await firestoreAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", data.user_id)
        .in("role", ["admin", "moderator"]);
      if (roles && roles.length > 0) return { ok: true, skipped: "staff" as const, id: null };
    }

    const { data: inserted } = await firestoreAdmin
      .from("page_views")
      .insert({
        path: data.path,
        referrer: data.referrer ?? null,
        user_id: data.user_id ?? null,
        session_id: data.session_id,
        visitor_id: data.visitor_id ?? data.session_id,
        device: detectDevice(ua),
        browser: detectBrowser(ua),
        country,
        user_agent: ua.slice(0, 512),
      })
      .select("id")
      .maybeSingle();
    // best-effort; ignore errors
    return { ok: true, id: (inserted as { id?: number | string } | null)?.id ?? null };
  });

// ─── public: record PWA install ─────────────────────────────────────────────
// Fired once per device when the browser confirms appinstalled. Public like
// page views: anonymous readers must be countable, dedup happens client-side.
export const recordAppInstall = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        app: z.string().min(1).max(32).default("news"),
        visitor_id: z.string().min(1).max(128).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const ua = getRequestHeader("user-agent") ?? "";
    const country =
      getRequestHeader("cf-ipcountry") || getRequestHeader("x-vercel-ip-country") || null;
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    await firestoreAdmin.from("app_installs").insert({
      app: data.app,
      visitor_id: data.visitor_id ?? null,
      device: detectDevice(ua),
      browser: detectBrowser(ua),
      country,
    });
    return { ok: true };
  });

// ─── admin analytics ────────────────────────────────────────────────────────
const RangeInput = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
});
function resolveRange(input: { from?: string; to?: string }) {
  const to = input.to ? new Date(input.to) : new Date();
  const from = input.from ? new Date(input.from) : new Date(Date.now() - 30 * 24 * 3600 * 1000);
  return { from: from.toISOString(), to: to.toISOString() };
}

type PVRow = {
  path: string;
  referrer: string | null;
  session_id: string | null;
  user_id: string | null;
  device: string | null;
  country: string | null;
  created_at: string;
  engaged_seconds?: number | null;
  max_scroll?: number | null;
  completed?: boolean | null;
  internal_clicks?: number | null;
  visitor_id?: string | null;
};

async function fetchRange(fromISO: string, toISO: string) {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const out: PVRow[] = [];
  let offset = 0;
  const pageSize = 1000;
  // page through to keep memory bounded
  for (let i = 0; i < 50; i++) {
    const { data, error } = await firestoreAdmin
      .from("page_views")
      .select(
        "path, referrer, session_id, user_id, device, country, created_at, engaged_seconds, max_scroll, completed, internal_clicks, visitor_id",
      )
      .gte("created_at", fromISO)
      .lte("created_at", toISO)
      .order("created_at", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as PVRow[];
    out.push(...rows);
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return out;
}

export const getAnalyticsOverview = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => RangeInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { from, to } = resolveRange(data);
    // Visits with no sign of a reader are left out of every figure below.
    const { rows, automated: automatedViews } = dropAutomatedViews(await fetchRange(from, to));

    const sessions = new Set<string>();
    const users = new Set<string>();
    const visitors = new Set<string>(); // unique by session if no user
    const dailyMap = new Map<string, { date: string; views: number; visitors: Set<string> }>();
    const deviceMap = new Map<string, number>();
    const countryMap = new Map<string, number>();
    const referrerMap = new Map<string, number>();
    const pathMap = new Map<string, { views: number; visitors: Set<string> }>();
    const sessionFirst = new Map<string, number>();
    const sessionLast = new Map<string, number>();

    for (const r of rows) {
      if (r.session_id) sessions.add(r.session_id);
      if (r.user_id) users.add(r.user_id);
      const visitorKey = r.user_id ?? r.session_id ?? "anon";
      visitors.add(visitorKey);

      const day = r.created_at.slice(0, 10);
      const d = dailyMap.get(day) ?? { date: day, views: 0, visitors: new Set() };
      d.views += 1;
      d.visitors.add(visitorKey);
      dailyMap.set(day, d);

      deviceMap.set(r.device ?? "unknown", (deviceMap.get(r.device ?? "unknown") ?? 0) + 1);
      countryMap.set(r.country ?? "unknown", (countryMap.get(r.country ?? "unknown") ?? 0) + 1);

      const ref = normalizeReferrer(r.referrer);
      referrerMap.set(ref, (referrerMap.get(ref) ?? 0) + 1);

      const p = pathMap.get(r.path) ?? { views: 0, visitors: new Set() };
      p.views += 1;
      p.visitors.add(visitorKey);
      pathMap.set(r.path, p);

      if (r.session_id) {
        const t = new Date(r.created_at).getTime();
        if (!sessionFirst.has(r.session_id)) sessionFirst.set(r.session_id, t);
        sessionLast.set(r.session_id, t);
      }
    }

    let totalSeconds = 0;
    let countedSessions = 0;
    for (const sid of sessionFirst.keys()) {
      const dur = (sessionLast.get(sid) ?? 0) - (sessionFirst.get(sid) ?? 0);
      if (dur > 0) {
        totalSeconds += dur / 1000;
        countedSessions += 1;
      }
    }
    const avgSessionSeconds = countedSessions ? Math.round(totalSeconds / countedSessions) : 0;

    // ── True engagement / bounce measurement ──────────────────────────────
    // A "bounce" here follows the GA4 definition inverted: a session is
    // *engaged* when it has more than one page view, 10+ seconds of active
    // engagement, an internal link click, or the reader finished the article.
    // Counting single-page-view sessions as bounces (the old naive reading)
    // massively overstates bounce rate for social traffic that lands on one
    // story and reads it to the end.
    type Agg = {
      views: number;
      engaged: number;
      clicks: number;
      completed: boolean;
      scroll: number;
    };
    const sessionAgg = new Map<string, Agg>();
    for (const r of rows) {
      const key = r.session_id ?? r.visitor_id ?? "anon";
      const a = sessionAgg.get(key) ?? {
        views: 0,
        engaged: 0,
        clicks: 0,
        completed: false,
        scroll: 0,
      };
      a.views += 1;
      a.engaged += r.engaged_seconds ?? 0;
      a.clicks += r.internal_clicks ?? 0;
      a.completed = a.completed || Boolean(r.completed);
      a.scroll = Math.max(a.scroll, r.max_scroll ?? 0);
      sessionAgg.set(key, a);
    }
    const sessionList = Array.from(sessionAgg.values());
    const engagedSessions = sessionList.filter(
      (a) => a.views > 1 || a.engaged >= 10 || a.clicks > 0 || a.completed,
    ).length;
    const measuredSessions = sessionList.filter(
      (a) => a.engaged > 0 || a.scroll > 0 || a.clicks > 0,
    ).length;
    const totalEngaged = sessionList.reduce((n, a) => n + a.engaged, 0);
    const engagement = {
      sessions: sessionList.length,
      automatedViews,
      engagedSessions,
      // Sessions where the beacon reported anything at all. If this is far
      // below total sessions, the numbers below are under-reported rather
      // than the audience being disengaged.
      measuredSessions,
      bounceRate: sessionList.length
        ? Math.round(((sessionList.length - engagedSessions) / sessionList.length) * 100)
        : 0,
      engagedRate: sessionList.length
        ? Math.round((engagedSessions / sessionList.length) * 100)
        : 0,
      pagesPerSession: sessionList.length
        ? Math.round((rows.length / sessionList.length) * 100) / 100
        : 0,
      avgEngagedSeconds: sessionList.length ? Math.round(totalEngaged / sessionList.length) : 0,
      articleCompletionRate: sessionList.length
        ? Math.round((sessionList.filter((a) => a.completed).length / sessionList.length) * 100)
        : 0,
      internalClickRate: sessionList.length
        ? Math.round((sessionList.filter((a) => a.clicks > 0).length / sessionList.length) * 100)
        : 0,
    };

    const daily = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ date: d.date, views: d.views, visitors: d.visitors.size }));

    const topPages = Array.from(pathMap.entries())
      .map(([path, v]) => ({ path, views: v.views, visitors: v.visitors.size }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 20);

    const devices = Array.from(deviceMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const countries = Array.from(countryMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15);

    const referrers = Array.from(referrerMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15);

    // Section breakdown
    const sectionMap = new Map<string, number>();
    for (const r of rows) {
      const sec = sectionOfPath(r.path);
      sectionMap.set(sec, (sectionMap.get(sec) ?? 0) + 1);
    }
    const sections = Array.from(sectionMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    // App installs in range (all-time total for context).
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const [rangeRes, totalRes] = await Promise.all([
      firestoreAdmin
        .from("app_installs")
        .select("id", { count: "exact", head: true })
        .gte("installed_at", from)
        .lte("installed_at", to),
      firestoreAdmin.from("app_installs").select("id", { count: "exact", head: true }),
    ]);

    return {
      range: { from, to },
      totals: {
        pageViews: rows.length,
        sessions: sessions.size,
        uniqueVisitors: visitors.size,
        signedInUsers: users.size,
        avgSessionSeconds,
        appInstalls: rangeRes.count ?? 0,
        appInstallsTotal: totalRes.count ?? 0,
      },
      engagement,
      daily,
      topPages,
      devices,
      countries,
      referrers,
      sections,
    };
  });

function sectionOfPath(p: string): string {
  if (p === "/" || p === "") return "Home";
  if (p.startsWith("/news")) return "News";
  if (p.startsWith("/blog")) return "Blog";
  if (p.startsWith("/marketplace")) return "Marketplace";
  if (p.startsWith("/studio")) return "Studio";
  if (p.startsWith("/admin")) return "Admin";
  if (p.startsWith("/studios")) return "Studios";
  if (p.startsWith("/pricing")) return "Pricing";
  if (p.startsWith("/about")) return "About";
  if (p.startsWith("/auth")) return "Auth";
  if (p.startsWith("/share")) return "Share";
  return "Other";
}
function normalizeReferrer(r: string | null): string {
  if (!r) return "Direct";
  try {
    const u = new URL(r);
    const host = u.hostname.replace(/^www\./, "");
    if (host.includes("google.")) return "Google";
    if (host.includes("bing.")) return "Bing";
    if (host.includes("duckduckgo.")) return "DuckDuckGo";
    if (host.includes("facebook.") || host.includes("fb.")) return "Facebook";
    if (host.includes("twitter.") || host === "t.co" || host.includes("x.com"))
      return "X (Twitter)";
    if (host.includes("linkedin.")) return "LinkedIn";
    if (host.includes("instagram.")) return "Instagram";
    if (host.includes("tiktok.")) return "TikTok";
    if (host.includes("youtube.") || host === "youtu.be") return "YouTube";
    if (host.includes("reddit.")) return "Reddit";
    return host;
  } catch {
    return "Direct";
  }
}

// ─── Top content (joined): articles, videos, ebooks, listings ───────────────
export const getTopContent = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => RangeInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { from, to } = resolveRange(data);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");

    const { data: rows } = await firestoreAdmin
      .from("page_views")
      .select("path")
      .gte("created_at", from)
      .lte("created_at", to)
      .limit(50000);

    const counts = new Map<string, number>();
    for (const r of (rows ?? []) as { path: string }[]) {
      counts.set(r.path, (counts.get(r.path) ?? 0) + 1);
    }

    // News articles: /news/<slug>
    const newsSlugs: string[] = [];
    const ebookIds: string[] = [];
    const listingIds: string[] = [];
    for (const path of counts.keys()) {
      const news = path.match(/^\/news\/([^/?#]+)$/);
      if (news && news[1] !== "index") newsSlugs.push(decodeURIComponent(news[1]));
      const ebookPrev = path.match(/^\/ebook-preview\/([0-9a-f-]+)$/i);
      if (ebookPrev) ebookIds.push(ebookPrev[1]);
      const listing = path.match(/^\/marketplace\/([0-9a-f-]+)$/i);
      if (listing) listingIds.push(listing[1]);
    }

    const [newsRes, ebooksRes, listingsRes] = await Promise.all([
      newsSlugs.length
        ? firestoreAdmin
            .from("news_posts")
            .select("slug, title")
            .in("slug", Array.from(new Set(newsSlugs)))
        : Promise.resolve({ data: [] as { slug: string; title: string }[] }),
      ebookIds.length
        ? firestoreAdmin
            .from("ebooks" as never)
            .select("id, title")
            .in("id", Array.from(new Set(ebookIds)))
        : Promise.resolve({ data: [] as { id: string; title: string }[] }),
      listingIds.length
        ? firestoreAdmin
            .from("marketplace_listings")
            .select("id, title, project_kind")
            .in("id", Array.from(new Set(listingIds)))
        : Promise.resolve({ data: [] as { id: string; title: string; project_kind: string }[] }),
    ]);

    const newsByTitle = new Map(
      ((newsRes.data ?? []) as { slug: string; title: string }[]).map((n) => [n.slug, n.title]),
    );
    const ebookByTitle = new Map(
      ((ebooksRes.data ?? []) as { id: string; title: string }[]).map((e) => [e.id, e.title]),
    );
    const listingByMeta = new Map(
      ((listingsRes.data ?? []) as { id: string; title: string; project_kind: string }[]).map(
        (l) => [l.id, l],
      ),
    );

    const articles: { title: string; path: string; views: number }[] = [];
    const ebooks: { title: string; path: string; views: number }[] = [];
    const listings: { title: string; kind: string; path: string; views: number }[] = [];
    const videos: { title: string; kind: string; path: string; views: number }[] = [];

    for (const [path, views] of counts.entries()) {
      const news = path.match(/^\/news\/([^/?#]+)$/);
      if (news && news[1] !== "index") {
        const slug = decodeURIComponent(news[1]);
        articles.push({ title: newsByTitle.get(slug) ?? slug, path, views });
        continue;
      }
      const ebookPrev = path.match(/^\/ebook-preview\/([0-9a-f-]+)$/i);
      if (ebookPrev) {
        ebooks.push({ title: ebookByTitle.get(ebookPrev[1]) ?? "Untitled", path, views });
        continue;
      }
      const listing = path.match(/^\/marketplace\/([0-9a-f-]+)$/i);
      if (listing) {
        const meta = listingByMeta.get(listing[1]);
        const item = {
          title: meta?.title ?? "Listing",
          kind: meta?.project_kind ?? "—",
          path,
          views,
        };
        listings.push(item);
        if (meta?.project_kind === "video") videos.push(item);
      }
    }

    const sortDesc = <T extends { views: number }>(a: T[]) =>
      a.sort((x, y) => y.views - x.views).slice(0, 10);

    return {
      articles: sortDesc(articles),
      ebooks: sortDesc(ebooks),
      videos: sortDesc(videos),
      listings: sortDesc(listings),
    };
  });

// ─── reader engagement (bounce-rate truth + recommendations) ────────────────
export const getEngagementReport = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ range: z.enum(["7d", "30d", "90d", "all"]).default("30d") }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { getEngagementReportData } = await import("@/lib/newsroom/engagement.server");
    return getEngagementReportData(data.range);
  });
