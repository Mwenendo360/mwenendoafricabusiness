import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";

export type EvergreenAngleView = {
  headline: string;
  format: string;
  rationale: string;
  reader_value: string;
  score: number;
};

export type EvergreenOpportunityView = {
  id: string;
  created_at: string;
  source_title: string;
  source_url: string | null;
  source_domain: string | null;
  source_count: number;
  topic: string;
  region: string;
  opportunity_score: number;
  score_breakdown: Record<string, number>;
  angles: EvergreenAngleView[];
  headline: string | null;
  format_slug: string;
  shelf_life: string;
  seo: {
    primary_keyword?: string;
    secondary_keywords?: string[];
    search_intent?: string;
    meta_title?: string;
    meta_description?: string;
    slug?: string;
    related_questions?: string[];
  };
  visuals: string[];
  internal_links: string[];
  research_brief: string | null;
  stage: string;
  quality_score: number | null;
  lead_id: string | null;
  post_id: string | null;
  freshness: string;
  review_due_at: string | null;
  reason: string | null;
};

type Row = Record<string, unknown>;

function view(r: Row): EvergreenOpportunityView {
  const seo = (r.seo ?? {}) as EvergreenOpportunityView["seo"];
  return {
    id: String(r.id),
    created_at: String(r.created_at),
    source_title: String(r.source_title ?? ""),
    source_url: (r.source_url as string | null) ?? null,
    source_domain: (r.source_domain as string | null) ?? null,
    source_count: Number(r.source_count ?? 1),
    topic: String(r.topic ?? "world"),
    region: String(r.region ?? "KE"),
    opportunity_score: Number(r.opportunity_score ?? 0),
    score_breakdown: (r.score_breakdown ?? {}) as Record<string, number>,
    angles: Array.isArray(r.angles) ? (r.angles as EvergreenAngleView[]) : [],
    headline: (r.headline as string | null) ?? null,
    format_slug: String(r.format_slug ?? "explainer"),
    shelf_life: String(r.shelf_life ?? "evergreen"),
    seo,
    visuals: Array.isArray(r.visuals) ? (r.visuals as string[]) : [],
    internal_links: Array.isArray(r.internal_links) ? (r.internal_links as string[]) : [],
    research_brief: (r.research_brief as string | null) ?? null,
    stage: String(r.stage ?? "detected"),
    quality_score: (r.quality_score as number | null) ?? null,
    lead_id: (r.lead_id as string | null) ?? null,
    post_id: (r.post_id as string | null) ?? null,
    freshness: String(r.freshness ?? "current"),
    review_due_at: (r.review_due_at as string | null) ?? null,
    reason: (r.reason as string | null) ?? null,
  };
}

// ── Dashboard ──────────────────────────────────────────────────────────────
export const getEvergreenDashboard = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { syncEvergreenState } = await import("./evergreen-engine.server");
    try {
      await syncEvergreenState();
    } catch {
      /* the dashboard must render even if the sync pass fails */
    }

    const [oppRes, settingsRes] = await Promise.all([
      db
        .from("evergreen_opportunities")
        .select(
          "id, created_at, source_title, source_url, source_domain, source_count, topic, region, opportunity_score, score_breakdown, angles, headline, format_slug, shelf_life, seo, visuals, internal_links, research_brief, stage, quality_score, lead_id, post_id, freshness, review_due_at, reason",
        )
        .order("created_at", { ascending: false })
        .limit(120),
      db.from("newsroom_settings").select("config").eq("id", "default").maybeSingle(),
    ]);

    const rows = ((oppRes.data ?? []) as Row[]).map(view);
    const stage = (s: string) => rows.filter((r) => r.stage === s).length;
    const cfg = (settingsRes.data?.config ?? {}) as Record<string, unknown>;

    // Performance for the published pieces, from the site's own page views.
    const postIds = rows.map((r) => r.post_id).filter((v): v is string => Boolean(v));
    const performance: Array<{
      id: string;
      title: string;
      slug: string;
      published_at: string | null;
      views: number;
      avgSeconds: number;
    }> = [];
    if (postIds.length) {
      const { data: posts } = await db
        .from("news_posts")
        .select("id, title, slug, published_at")
        .in("id", postIds.slice(0, 40));
      const list = (posts ?? []) as Array<{
        id: string;
        title: string;
        slug: string;
        published_at: string | null;
      }>;
      if (list.length) {
        const paths = list.map((p) => `/news/${p.slug}`);
        const { data: views } = await db
          .from("page_views")
          .select("path, engaged_seconds")
          .in("path", paths)
          .limit(5000);
        const agg = new Map<string, { n: number; secs: number }>();
        for (const v of (views ?? []) as Array<{ path: string; engaged_seconds: number }>) {
          const a = agg.get(v.path) ?? { n: 0, secs: 0 };
          a.n += 1;
          a.secs += Number(v.engaged_seconds ?? 0);
          agg.set(v.path, a);
        }
        for (const p of list) {
          const a = agg.get(`/news/${p.slug}`) ?? { n: 0, secs: 0 };
          performance.push({
            id: p.id,
            title: p.title,
            slug: p.slug,
            published_at: p.published_at,
            views: a.n,
            avgSeconds: a.n ? Math.round(a.secs / a.n) : 0,
          });
        }
        performance.sort((a, b) => b.views - a.views);
      }
    }

    return {
      opportunities: rows,
      counts: {
        analysed: rows.length,
        detected: stage("detected") + stage("scored"),
        highPotential: rows.filter((r) => r.opportunity_score >= 85).length,
        commissioned: stage("commissioned"),
        researching: stage("researching"),
        writing: stage("writing"),
        awaitingApproval: stage("awaiting_approval"),
        published: stage("published"),
        rejected: stage("rejected"),
        needsUpdate: rows.filter((r) => r.freshness === "review_recommended").length,
        outdated: rows.filter((r) => r.freshness === "outdated").length,
        missingLinks: rows.filter((r) => r.stage === "published" && r.internal_links.length === 0)
          .length,
      },
      performance: performance.slice(0, 10),
      thresholds: {
        opportunity: Number(cfg.evergreen_min_score ?? 75),
        quality: Number(cfg.evergreen_min_quality ?? 85),
        perDay: Number(cfg.evergreen_per_day ?? 3),
      },
    };
  });

// ── Manual run ─────────────────────────────────────────────────────────────
export const runEvergreenNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().min(1).max(3).optional() }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { loadSettings } = await import("./pipeline.server");
    const { runEvergreenEngine } = await import("./evergreen-engine.server");
    const settings = await loadSettings();
    const r = await runEvergreenEngine(settings.config, {
      trigger: "manual",
      limit: data.limit ?? 1,
      budgetMs: 50_000,
    });
    return {
      analysed: r.analysed,
      shortlisted: r.shortlisted,
      opportunities: r.opportunities,
      commissioned: r.commissioned,
      threshold: r.threshold,
      headlines: r.headlines,
      skipped: r.skipped ?? null,
      error: r.error ?? null,
    };
  });

// ── Opportunity actions ────────────────────────────────────────────────────
export const updateEvergreenOpportunity = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1),
        action: z.enum(["commission", "reject", "delete", "mark_reviewed", "mark_outdated"]),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);

    if (data.action === "delete") {
      const { error } = await db.from("evergreen_opportunities").delete().eq("id", data.id);
      if (error) throw new Error(error.message);
      return { ok: true, message: "Opportunity deleted" };
    }

    if (data.action === "commission") {
      const { commissionOpportunity } = await import("./evergreen-engine.server");
      const r = await commissionOpportunity(data.id);
      return { ok: r.ok, message: r.message };
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.action === "reject") patch.stage = "rejected";
    if (data.action === "mark_reviewed") {
      patch.freshness = "current";
      patch.last_reviewed_at = new Date().toISOString();
      patch.review_due_at = new Date(Date.now() + 180 * 86_400_000).toISOString();
    }
    if (data.action === "mark_outdated") patch.freshness = "outdated";
    const { error } = await db
      .from("evergreen_opportunities")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true, message: "Opportunity updated" };
  });
