// Read-only public API v1 helpers. Server-only.
// Only rows with status = 'published', visibility = 'public' and a past
// published_at are ever returned. Columns are explicitly projected so private
// newsroom fields (user_id, classification meta, internal notes) never leak.
import { z } from "zod";
import { CANONICAL_ORIGIN } from "@/lib/clean-urls";
import { normalizeCategory, NEWS_CATEGORIES } from "@/lib/news-categories";

export const SITE = CANONICAL_ORIGIN;
export const API_VERSION = "v1";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
  "Access-Control-Max-Age": "86400",
} as const;

export function ok(data: unknown, maxAge = 60): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAge}, s-maxage=${maxAge}`,
      "X-Robots-Tag": "noindex",
      ...CORS,
    },
  });
}

export function fail(
  status: number,
  code: string,
  message: string,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Robots-Tag": "noindex",
      ...CORS,
      ...extra,
    },
  });
}

export const options = () => new Response(null, { status: 204, headers: CORS });

// Best-effort per-isolate rate limit (60 requests/minute per IP). Edge
// isolates are not shared, so this is a floor, not a global guarantee.
const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimited(request: Request): Response | null {
  const ip =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anon";
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || b.reset < now) {
    buckets.set(ip, { count: 1, reset: now + 60_000 });
    if (buckets.size > 5000) buckets.clear();
    return null;
  }
  b.count += 1;
  if (b.count > 60) {
    return fail(429, "rate_limited", "Too many requests. Limit is 60 per minute.", {
      "Retry-After": String(Math.ceil((b.reset - now) / 1000)),
    });
  }
  return null;
}

const slugish = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{1,80}$/);

export const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  page: z.coerce.number().int().min(1).max(500).default(1),
  category: z.string().trim().max(60).optional(),
  section: slugish.optional(),
  sector: slugish.optional(),
  geography: z.string().trim().max(60).optional(),
  from: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  to: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  q: z.string().trim().min(2).max(120).optional(),
});
export type ListParams = z.infer<typeof ListQuery>;

export function parseQuery(request: Request): { params: ListParams } | { error: Response } {
  const raw = Object.fromEntries(new URL(request.url).searchParams.entries());
  const r = ListQuery.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    return {
      error: fail(
        400,
        "invalid_parameter",
        `Invalid parameter "${first?.path.join(".")}": ${first?.message}`,
      ),
    };
  }
  return { params: r.data };
}

export function resolveCategory(input: string): string | null {
  const slug = normalizeCategory(input, "");
  return NEWS_CATEGORIES.some((c) => c.slug === slug && c.primary) ? slug : null;
}

const LIST_COLS =
  "id, title, slug, excerpt, cover_image_url, cover_alt, image_credit, category, section, subsection, sectors, geographies, tags, author_name, franchise, published_at, updated_at";
const FULL_COLS = `${LIST_COLS}, body, image_caption, source_article_url, attribution_credits, original_label`;

type Row = Record<string, any>;

function cleanAuthor(a: string | null): string {
  return (a ?? "").replace(/^\s*by\s+/i, "").trim() || "Mwenendo";
}
function categoryLabel(slug: string): string {
  return NEWS_CATEGORIES.find((c) => c.slug === slug)?.label ?? slug;
}

export function summarise(r: Row) {
  return {
    id: r.id,
    slug: r.slug,
    headline: r.title,
    summary: r.excerpt ?? null,
    url: `${SITE}/${r.slug}`,
    category: r.category,
    category_label: categoryLabel(r.category),
    section: r.section ?? null,
    subsection: r.subsection ?? null,
    sectors: r.sectors ?? [],
    geographies: r.geographies ?? [],
    tags: r.tags ?? [],
    author: cleanAuthor(r.author_name),
    published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
    updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    image_url:
      r.cover_image_url && /^https?:\/\//.test(r.cover_image_url) ? r.cover_image_url : null,
    image_alt: r.cover_alt ?? null,
    image_credit: r.image_credit ?? null,
    publisher: "Mwenendo",
  };
}

function publicSources(r: Row) {
  const credits = Array.isArray(r.attribution_credits) ? r.attribution_credits : [];
  const out = credits
    .map((c: Row) => ({
      name: typeof c?.name === "string" ? c.name : null,
      url: typeof c?.url === "string" ? c.url : null,
    }))
    .filter((c: { name: string | null; url: string | null }) => c.name || c.url);
  if (!out.length && r.source_article_url) out.push({ name: null, url: r.source_article_url });
  return out;
}

export function fullArticle(r: Row) {
  return {
    ...summarise(r),
    kicker: r.franchise ?? null,
    image_caption: r.image_caption ?? null,
    content_markdown: r.body ?? "",
    sources: publicSources(r),
    canonical_url: `${SITE}/${r.slug}`,
  };
}

async function db() {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  return firestoreAdmin;
}

function publicBase(client: any, cols: string, count = false) {
  return client
    .from("news_posts")
    .select(cols, count ? { count: "exact" } : undefined)
    .eq("status", "published")
    .eq("visibility", "public")
    .not("published_at", "is", null)
    .lte("published_at", new Date().toISOString());
}

export async function listArticles(p: ListParams) {
  const client = await db();
  let q = publicBase(client, LIST_COLS, true);
  if (p.category) {
    const cat = resolveCategory(p.category);
    if (!cat) return { error: fail(400, "invalid_category", "Unknown category.") };
    q = q.or(`category.eq.${cat},extra_categories.cs.{${cat}}`);
  }
  if (p.section) q = q.eq("section", p.section);
  if (p.sector) q = q.contains("sectors", [p.sector]);
  if (p.geography) q = q.contains("geographies", [p.geography.toLowerCase()]);
  if (p.from) q = q.gte("published_at", new Date(p.from).toISOString());
  if (p.to)
    q = q.lte(
      "published_at",
      new Date(p.to.length === 10 ? `${p.to}T23:59:59Z` : p.to).toISOString(),
    );
  if (p.q) {
    const term = p.q.replace(/[%_,()*\\]/g, " ").trim();
    if (term.length < 2)
      return { error: fail(400, "invalid_parameter", "Search query too short.") };
    q = q.or(`title.ilike.%${term}%,excerpt.ilike.%${term}%,body.ilike.%${term}%`);
  }
  const from = (p.page - 1) * p.limit;
  const { data, count, error } = await q
    .order("published_at", { ascending: false })
    .range(from, from + p.limit - 1);
  if (error) {
    console.error("public api list", error.message);
    return { error: fail(500, "server_error", "Could not load articles.") };
  }
  const total = count ?? 0;
  return {
    data: {
      articles: (data ?? []).map(summarise),
      pagination: {
        page: p.page,
        limit: p.limit,
        total,
        has_more: from + (data?.length ?? 0) < total,
      },
    },
  };
}

export async function getArticle(idOrSlug: string) {
  const client = await db();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
  if (!isUuid && !/^[a-z0-9-]{1,120}$/.test(idOrSlug))
    return { error: fail(400, "invalid_id", "Invalid article id or slug.") };
  let { data } = await publicBase(client, FULL_COLS)
    .eq(isUuid ? "id" : "slug", idOrSlug)
    .maybeSingle();
  if (!data && !isUuid) {
    const { data: redir } = await client
      .from("news_slug_redirects")
      .select("target_slug")
      .eq("slug", idOrSlug)
      .maybeSingle();
    if (redir?.target_slug) {
      ({ data } = await publicBase(client, FULL_COLS).eq("slug", redir.target_slug).maybeSingle());
    }
  }
  if (!data) return { error: fail(404, "not_found", "Article not found.") };
  return { data: { article: fullArticle(data) } };
}

// Trending: unique visitors on each article page over the last 48 hours,
// read from the site's own page_views log. Falls back to the newest stories
// (flagged with basis "latest") when there is not enough traffic.
export async function trending(limit: number) {
  const client = await db();
  const since = new Date(Date.now() - 48 * 3600_000).toISOString();
  const { data: views } = await client
    .from("page_views")
    .select("path, visitor_id, session_id")
    .like("path", "/news/%")
    .gte("created_at", since)
    .limit(20000);
  const seen = new Map<string, Set<string>>();
  for (const v of views ?? []) {
    const slug = String(v.path)
      .replace(/^\/news\//, "")
      .split(/[/?#]/)[0];
    if (!slug || ["about", "editorial-policy", "category"].includes(slug)) continue;
    const who = v.visitor_id || v.session_id || Math.random().toString();
    if (!seen.has(slug)) seen.set(slug, new Set());
    seen.get(slug)!.add(who);
  }
  const ranked = [...seen.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, limit * 3);
  let articles: any[] = [];
  if (ranked.length) {
    const { data } = await publicBase(client, LIST_COLS).in(
      "slug",
      ranked.map(([s]) => s),
    );
    const bySlug = new Map((data ?? []).map((r: Row) => [r.slug, r]));
    articles = ranked
      .filter(([s]) => bySlug.has(s))
      .slice(0, limit)
      .map(([s, set]) => ({ ...summarise(bySlug.get(s)!), unique_readers_48h: set.size }));
  }
  if (articles.length >= Math.min(3, limit)) {
    return { articles, basis: "unique_readers_48h", window_hours: 48 };
  }
  const { data } = await publicBase(client, LIST_COLS)
    .order("published_at", { ascending: false })
    .limit(limit);
  return { articles: (data ?? []).map(summarise), basis: "latest", window_hours: 48 };
}

export async function dataFocus(p: ListParams) {
  const client = await db();
  let q = client
    .from("newsroom_data_cards")
    .select(
      "id, headline, primary_value, primary_unit, primary_qualifier, period_label, comparison_value, comparison_label, explanation, category, geography, source_name, source_url, source_event_at, image_url, published_at",
      { count: "exact" },
    )
    .eq("status", "published")
    .not("published_at", "is", null);
  if (p.category) {
    const cat = resolveCategory(p.category);
    if (!cat) return { error: fail(400, "invalid_category", "Unknown category.") };
    q = q.eq("category", cat);
  }
  if (p.geography) q = q.ilike("geography", p.geography);
  const from = (p.page - 1) * p.limit;
  const { data, count, error } = await q
    .order("published_at", { ascending: false })
    .range(from, from + p.limit - 1);
  if (error) {
    console.error("public api data-focus", error.message);
    return { error: fail(500, "server_error", "Could not load Data Focus cards.") };
  }
  const notReported = (v: string | null) => (v && !/not reported/i.test(v) ? v : null);
  const total = count ?? 0;
  return {
    data: {
      cards: (data ?? []).map((c: Row) => ({
        id: c.id,
        headline: c.headline,
        value: c.primary_value,
        unit: c.primary_unit ?? null,
        qualifier: notReported(c.primary_qualifier),
        period: notReported(c.period_label),
        comparison: notReported(c.comparison_value)
          ? { value: c.comparison_value, label: notReported(c.comparison_label) }
          : null,
        explanation: c.explanation ?? null,
        category: c.category ?? null,
        geography: c.geography ?? null,
        source: { name: c.source_name ?? null, url: c.source_url ?? null },
        source_date: c.source_event_at ? new Date(c.source_event_at).toISOString() : null,
        image_url: c.image_url && /^https?:\/\//.test(c.image_url) ? c.image_url : null,
        published_at: new Date(c.published_at).toISOString(),
        publisher: "Mwenendo",
      })),
      pagination: {
        page: p.page,
        limit: p.limit,
        total,
        has_more: from + (data?.length ?? 0) < total,
      },
    },
  };
}

export async function guarded(request: Request, fn: () => Promise<Response>): Promise<Response> {
  const limited = rateLimited(request);
  if (limited) return limited;
  try {
    return await fn();
  } catch (e) {
    console.error("public api", e instanceof Error ? e.message : e);
    return fail(500, "server_error", "Unexpected error.");
  }
}
