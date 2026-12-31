// Mwenendo — Top Stories discovery engine (server only).
//
//   Enabled sources → parallel fetch → aggregate → deduplicate → cluster →
//   rank → top stories
//
// Design rules:
//  * Only sources that are enabled in the newsroom registry are ever queried.
//  * Every lane runs in parallel and failures are isolated: a broken outlet,
//    an exhausted API key or a blocked aggregator can never empty the desk.
//  * When the first pass is thin the window and query are broadened
//    automatically instead of returning nothing.
//  * The last good result set is cached, so a temporary outage still shows a
//    ranked list (clearly marked as cached).
//  * Everything is measured: sources queried / succeeded / failed, stories
//    retrieved, stories after dedupe, and the real reason for an empty result.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import {
  bingNews,
  clusterKeyFor,
  domainOf,
  fetchFeed,
  googleNews,
  googleWebSearch,
  type FeedItem,
} from "./ai.server";
import { similarity, tokenise } from "./dedupe";
import { FAST_TRACK_MIN_SOURCES, independentCredibleSources } from "./fasttrack";
import { isAggregatorHost, isAggregatorName } from "./heuristics";
import { loadSourceRegistry } from "./source-registry.server";

// ── Public types ───────────────────────────────────────────────────────────

export type RelatedSource = {
  url: string;
  source: string;
  domain: string;
  title: string;
  /** Publication time as reported by that outlet, when known. */
  publishedAt?: string | null;
  /** Extracted lead/snippet from that outlet, for fast cross-checking. */
  snippet?: string;
  lane?: string;
};

export type TopStory = {
  headline: string;
  url: string;
  snippet: string;
  source: string;
  domain: string;
  publishedAt: string | null;
  related_sources: RelatedSource[];
  /** How many independent outlets carried this story in this sweep. */
  source_count: number;
  /** 0-100 composite ranking score (recency, credibility, spread, weight). */
  score: number;
  lane: string;
  /** True when backed by 2+ independent credible news sources. */
  corroborated?: boolean;
  /** True when currently backed by a single credible news source (2+ preferred). */
  single_source?: boolean;
  /** True when the primary URL is an aggregator link backed by a credible publisher. */
  via_aggregator?: boolean;
};

export type LaneReport = {
  lane: string;
  status: "ok" | "empty" | "error" | "skipped";
  queried: number;
  succeeded: number;
  failed: number;
  items: number;
  reason?: string;
};

export type DiscoveryDiagnostics = {
  sourcesQueried: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  sourcesSkipped: number;
  storiesRetrieved: number;
  storiesAfterDedupe: number;
  clusters: number;
  /** Clusters dropped for lacking a credible source or a substantive headline. */
  filteredUnready?: number;
  /** Count of returned stories backed by 2+ independent credible sources. */
  corroboratedCount?: number;
  /** Count of returned stories currently backed by 1 credible source. */
  singleSourceCount?: number;
  windowHours: number;
  broadened: number;
  lanes: LaneReport[];
  /** Plain-language explanation, always set. */
  reason: string;
  cache: "none" | "written" | "served";
  tookMs: number;
};

export type DiscoverOptions = {
  region: string;
  category: string;
  topic?: string | undefined;
  freshness: string;
  customFrom?: string | undefined;
  customTo?: string | undefined;
  count: number;
  /** Minimum independent credible publisher sources required (defaults to 1; 2+ preferred). */
  minCredibleSources?: number;
  /** Curated fallback outlets, used only when the registry has none enabled. */
  curated?: { domain: string; name: string }[];
};

// ── Tuning ─────────────────────────────────────────────────────────────────

const OUTLET_CONCURRENCY = 14;
const LANE_DEADLINE_MS = 26_000;
const CACHE_TTL_MIN = 8;
/** Nothing older than this ever reaches the desk, whatever the window says. */
const HARD_MAX_AGE_H = 36;
const CACHE_NAME = "top_stories";

const FRESHNESS_HOURS: Record<string, number> = {
  h1: 1,
  h3: 3,
  h6: 6,
  h12: 12,
  h24: 24,
  day: 24,
  h48: 48,
  week: 168,
  month: 720,
};

const CATEGORY_TERMS: Record<string, string> = {
  general: "news",
  politics: "politics",
  business: "business economy",
  technology: "technology",
  science: "science research",
  health: "health",
  sports: "sports",
  entertainment: "entertainment",
  world: "world news",
  climate: "climate environment",
  education: "education",
};

/** Words that mark a story as nationally or globally significant. */
const SIGNIFICANCE_RE =
  /\b(breaking|dies|died|killed|death toll|crash|explosion|attack|arrest|resign|impeach|coup|court|ruling|verdict|election|protest|strike|budget|inflation|shilling|imf|world bank|parliament|senate|president|cabinet|sacked|ban|emergency|flood|drought|famine|outbreak|cholera|war|ceasefire|treaty|record|billion|million)\b/i;

const KENYA_RE =
  /\b(kenya|kenyan|nairobi|mombasa|kisumu|nakuru|eldoret|ruto|gachagua|odinga|county|counties|kra|nssf|shif|matatu|safaricom|kplc|ksh|shilling)\b/i;

const EAST_AFRICA_RE =
  /\b(uganda|tanzania|rwanda|burundi|ethiopia|somalia|south sudan|east africa|african union)\b/i;

/**
 * Institutional pages that are not journalism: procurement documents, help and
 * navigation pages, library records, tender notices, staff reports. Official
 * domains are valuable for verification but their sitemaps are full of these,
 * and they must never occupy a Top Stories slot.
 */
const NON_STORY_RE =
  /(^|\b)(help|faq|contact us|about us|sign in|log in|newsletter|subscribe|privacy policy|terms of use|sitemap|bookstore|elibrary|e-library|catalog|catalogue|procurement plan|tender|request for (proposals|quotation)|expression of interest|prequalification|vacancy|vacancies|job opening|terms of reference|annual report|staff report|country report|working paper|article iv|consultation-press release|budget outturn|data portal|dashboard|search results|page not found|404)\b/i;

/** Document-ish URL paths that rarely hold a news story. */
const NON_STORY_PATH_RE =
  /\/(tenders?|procurement|careers?|jobs?|vacancies|downloads?|documents?|publications?|library|catalog|bookstore|elibrary|help|faq|about|contact|privacy|terms|sitemap|search)(\/|$|\?)/i;

/**
 * Official / institutional domains. They are excellent for verification and
 * primary-source attribution, but their feeds are dominated by documents, so
 * they only earn a Top Stories slot when the item is dated and newsworthy.
 */
const OFFICIAL_DOMAIN_RE =
  /(^|\.)(go\.ke|gov|gov\.[a-z]{2}|govt\.[a-z]{2}|parliament\.[a-z.]+|worldbank\.org|imf\.org|un\.org|who\.int|unicef\.org|oecd\.org|africanunion\.org|au\.int|centralbank\.go\.ke|kra\.go\.ke)(\.|$)/i;

function isOfficialDomain(domain: string): boolean {
  return OFFICIAL_DOMAIN_RE.test(domain) || /\.gov(\.|$)/i.test(domain);
}

/** Filters out non-editorial clutter before clustering. */
function isLikelyStory(r: Raw): boolean {
  const title = r.headline.trim();
  if (title.length < 18) return false;
  if (/^untitled\b/i.test(title)) return false;
  // Scraped data tables and price sheets, not headlines.
  if (
    /\b(isin|open interest|mtm|price list|market report|closing bell table|turnover summary)\b/i.test(
      title,
    )
  ) {
    return false;
  }
  // A long run of words with no sentence punctuation is table text.
  if (title.length > 120 && !/[.,;:!?'"’]/.test(title)) return false;
  // A "headline" that is only the outlet's own name is a landing page.
  if (title.toLowerCase() === r.source.trim().toLowerCase()) return false;
  // Titles that are just the outlet name, or breadcrumb-style repetition.
  if (NON_STORY_RE.test(title)) return false;
  try {
    if (NON_STORY_PATH_RE.test(new URL(r.url).pathname)) return false;
  } catch {
    return false;
  }
  // Undated institutional pages from official/registry domains are almost
  // always evergreen documents rather than today's news.
  if (!r.publishedAt && r.lane === "outlet" && r.tier >= 3) return false;
  return true;
}

/** True when a URL points directly at a publisher article rather than an aggregator wrapper. */
function isSubstantivePublisherUrl(url: string | null | undefined): boolean {
  if (!url || isAggregatorHost(url)) return false;
  try {
    return new URL(url).pathname.replace(/\/+$/, "").length > 1;
  } catch {
    return false;
  }
}

/** True when a URL is an http(s) aggregator link backed by a resolved credible news source. */
function isCredibleAggregatorMember(m: {
  url?: string | null;
  domain?: string | null;
  source?: string | null;
  tier?: number;
}): boolean {
  if (!m.url) return false;
  try {
    const parsed = new URL(m.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  } catch {
    return false;
  }
  const domain = String(m.domain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (!domain || !domain.includes(".") || isAggregatorHost(`https://${domain}`)) return false;
  if (isAggregatorName(m.source)) return false;
  return (m.tier ?? 3) <= 2;
}

/** True when a candidate is either a direct publisher article or a credible-source aggregator link. */
function isAcceptableSourceMember(m: {
  url?: string | null;
  domain?: string | null;
  source?: string | null;
  tier?: number;
}): boolean {
  return isSubstantivePublisherUrl(m.url) || isCredibleAggregatorMember(m);
}

/** True when a headline is rich enough to anchor writing and publishing. */
function isSubstantiveHeadline(headline: string, source: string): boolean {
  const title = headline.trim();
  if (title.length < 30) return false;
  if (title.toLowerCase() === source.trim().toLowerCase()) return false;
  if (NON_STORY_RE.test(title)) return false;
  const words = tokenise(title).filter((w) => w.length >= 2);
  return words.length >= 5;
}

/** Count genuinely independent credible news sources (direct publisher or credible aggregator-backed). */
function credibleSourcesForCluster(c: Cluster) {
  const substantive = c.members.filter(
    (m) => m.lane !== "social" && m.domain && isAcceptableSourceMember(m),
  );
  return independentCredibleSources(
    substantive.map((m) => ({
      url: m.url,
      title: m.headline,
      publisher: m.source,
      domain: m.domain,
      published_at: m.publishedAt,
      snippet: m.snippet,
      tier: m.tier,
    })),
    { minTier: 2 },
  );
}

// ── Per-source backoff (in-memory, never permanent) ────────────────────────

type Health = { failures: number; nextAttempt: number };
const health = new Map<string, Health>();

function inCooldown(key: string): boolean {
  const h = health.get(key);
  return Boolean(h && h.nextAttempt > Date.now());
}

function markFailure(key: string) {
  const h = health.get(key) ?? { failures: 0, nextAttempt: 0 };
  h.failures += 1;
  // 2m, 4m, 8m … capped at 2h. Retries resume automatically.
  h.nextAttempt = Date.now() + Math.min(2 * 3600_000, 120_000 * 2 ** Math.min(h.failures - 1, 6));
  health.set(key, h);
}

function markSuccess(key: string) {
  health.delete(key);
}

// ── Helpers ────────────────────────────────────────────────────────────────

async function pool<T, R>(
  items: T[],
  concurrency: number,
  deadline: number,
  fn: (item: T) => Promise<R>,
): Promise<{ results: R[]; skipped: number }> {
  const results: R[] = [];
  let skipped = 0;
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, () =>
    (async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        if (Date.now() > deadline) {
          skipped++;
          continue;
        }
        try {
          results.push(await fn(items[i]!));
        } catch {
          /* per-item failures are reported by fn */
        }
      }
    })(),
  );
  await Promise.all(workers);
  return { results, skipped };
}

function windowHoursFor(o: DiscoverOptions): number {
  if (o.freshness === "custom" && o.customFrom && o.customTo) {
    const from = Date.parse(o.customFrom);
    const to = Date.parse(o.customTo);
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
      return Math.max(1, Math.round((Date.now() - from) / 3600_000));
    }
  }
  return FRESHNESS_HOURS[o.freshness] ?? 24;
}

function regionCode(region: string): string {
  const r = region.trim().toLowerCase();
  if (!r || r === "global" || r === "world") return "WORLD";
  if (r.includes("kenya")) return "KE";
  if (r.includes("nigeria")) return "NG";
  if (r.includes("south africa")) return "ZA";
  if (r.includes("uk") || r.includes("united kingdom") || r.includes("britain")) return "GB";
  if (r.includes("us") || r.includes("united states") || r.includes("america")) return "US";
  if (r.includes("india")) return "IN";
  return region.trim().toUpperCase();
}

function tsOf(value: string | null): number {
  if (!value) return 0;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}

// ── Aggregation model ──────────────────────────────────────────────────────

type Raw = {
  headline: string;
  url: string;
  snippet: string;
  source: string;
  domain: string;
  publishedAt: string | null;
  lane: string;
  /** Registry tier (1 = most credible). */
  tier: number;
};

type Cluster = {
  key: string;
  best: Raw;
  members: Raw[];
  domains: Set<string>;
  lanes: Set<string>;
  newestAt: number;
  bestTier: number;
  score: number;
};

function toRaw(item: FeedItem, lane: string, fallbackName: string, tier: number): Raw | null {
  const headline = (item.title ?? "").trim();
  const url = (item.url ?? "").trim();
  if (!headline || headline.length < 12 || !url) return null;
  const domain = domainOf(item.sourceUrl || url) || domainOf(url);
  const source = (item.source || fallbackName || domain || "Newsroom source").trim();
  const tidy = headline
    .replace(
      new RegExp(`\\s*[-–|]\\s*${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"),
      "",
    )
    .trim();
  return {
    headline: (tidy.length >= 18 ? tidy : headline).slice(0, 300),
    url,
    snippet: (item.snippet ?? "").trim().slice(0, 320),
    source,
    domain,
    publishedAt: item.publishedAt ?? null,
    lane,
    tier,
  };
}

// ── Lane: enabled outlets, fetched in parallel ─────────────────────────────

type OutletRow = {
  id: string;
  name: string;
  domain: string;
  url: string | null;
  kind: string;
  tier: number;
  topics: string[] | null;
  regions: string[] | null;
  consecutive_failures: number | null;
};

async function loadEnabledOutlets(): Promise<OutletRow[]> {
  const { data } = await firestoreAdmin
    .from("newsroom_sources")
    .select("id, name, domain, url, kind, tier, topics, regions, consecutive_failures")
    .eq("enabled", true)
    .order("tier", { ascending: true })
    .limit(4000);
  return ((data ?? []) as OutletRow[]).filter((s) => s.kind !== "social" && s.domain);
}

/** Outlets that match the requested region/category float to the front. */
function rankOutlets(rows: OutletRow[], region: string, category: string): OutletRow[] {
  const code = regionCode(region);
  const cat = category.toLowerCase();
  const weight = (r: OutletRow) => {
    let w = 10 - Math.min(r.tier ?? 3, 9);
    const regions = (r.regions ?? []).map((x) => String(x).toUpperCase());
    const topics = (r.topics ?? []).map((x) => String(x).toLowerCase());
    if (code !== "WORLD" && regions.some((x) => x === code || x.includes(code))) w += 8;
    if (code === "WORLD" && regions.includes("WORLD")) w += 3;
    if (topics.includes(cat)) w += 5;
    if (cat === "general" && topics.includes("general")) w += 2;
    return w;
  };
  return [...rows].sort((a, b) => weight(b) - weight(a));
}

async function scanOutlet(
  src: OutletRow,
  hours: number,
  region: string,
): Promise<{ ok: boolean; items: Raw[]; error?: string }> {
  const key = `outlet:${src.domain}`;
  try {
    let feed: FeedItem[] = [];
    if (src.url && ["rss", "atom", "json", "feed"].includes(String(src.kind).toLowerCase())) {
      feed = await fetchFeed(src.url);
    }
    if (!feed.length) {
      // Every approved outlet contributes, even without a published feed.
      feed = await googleNews({
        query: `site:${src.domain}`,
        region: regionCode(region),
        withinHours: Math.max(hours, 12),
      });
    }
    const items = feed
      .slice(0, 12)
      .map((f) => toRaw(f, "outlet", src.name, src.tier ?? 3))
      .filter((x): x is Raw => Boolean(x))
      .map((x) => ({ ...x, domain: x.domain || src.domain, source: x.source || src.name }));
    if (items.length) markSuccess(key);
    return { ok: items.length > 0, items };
  } catch (e) {
    markFailure(key);
    return { ok: false, items: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Lane: approved aggregators (Google News top stories for the locale) ────

async function scanAggregators(
  o: DiscoverOptions,
  hours: number,
): Promise<{ items: Raw[]; error?: string }> {
  const code = regionCode(o.region);
  const term = o.topic?.trim() || CATEGORY_TERMS[o.category] || "news";
  const regionWord = code === "WORLD" ? "" : o.region.trim();
  const queries = [
    [term, regionWord].filter(Boolean).join(" "),
    [CATEGORY_TERMS[o.category] || "news", regionWord].filter(Boolean).join(" "),
    regionWord ? `${regionWord} top stories` : "top stories",
  ];
  const out: Raw[] = [];
  const errors: string[] = [];
  await Promise.all(
    queries.map(async (q, idx) => {
      const key = `aggregator:${idx}`;
      if (inCooldown(key)) return;
      try {
        const feed = await googleNews({ query: q, region: code, withinHours: hours });
        if (!feed.length) return;
        markSuccess(key);
        for (const f of feed.slice(0, 30)) {
          const raw = toRaw(f, "aggregator", "Google News", 2);
          if (raw) out.push(raw);
        }
      } catch (e) {
        markFailure(key);
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }),
  );
  return errors.length && !out.length ? { items: out, error: errors[0]! } : { items: out };
}

// ── Search layer: multi-provider with automatic failover ───────────────────
//
//   Firecrawl (primary) → Jina Reader search (fallback 1) → Google News
//   (fallback 2, always available and key-free).
//
// Every provider has its own timeout, bounded retries with backoff, 429/402
// handling and an in-memory circuit breaker, so a stalled or throttled
// provider is skipped instead of holding up the sweep.

export type SearchHit = {
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
};

const SEARCH_TIMEOUT_MS = 14_000;
const SEARCH_RETRIES = 2;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function timedFetch(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

type ProviderResult = { hits: SearchHit[]; error?: string; fatal?: boolean };

/** Primary: Jina Reader search. Works keyless, better with JINA_API_KEY. */
async function jinaSearch(query: string, limit: number): Promise<ProviderResult> {
  const key = process.env["JINA_API_KEY"];
  let lastError = "Jina search failed";
  for (let attempt = 0; attempt <= 1; attempt++) {
    try {
      const res = await timedFetch(
        `https://s.jina.ai/?q=${encodeURIComponent(query.slice(0, 380))}`,
        {
          headers: {
            Accept: "application/json",
            "X-Respond-With": "no-content",
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
          },
        },
        SEARCH_TIMEOUT_MS,
      );
      if (res.status === 429 || res.status >= 500) {
        lastError = res.status === 429 ? "Jina rate limit reached" : `Jina responded ${res.status}`;
        if (attempt < 1) {
          await sleep(900);
          continue;
        }
        return { hits: [], error: lastError };
      }
      if (res.status === 401 || res.status === 402 || res.status === 403)
        return { hits: [], error: `Jina responded ${res.status}`, fatal: true };
      if (!res.ok) return { hits: [], error: `Jina responded ${res.status}` };
      const body: any = await res.json();
      const list: any[] = Array.isArray(body?.data) ? body.data : [];
      return {
        hits: list
          .slice(0, limit)
          .map((r: any) => ({
            title: String(r?.title ?? "").trim(),
            url: String(r?.url ?? "").trim(),
            snippet: String(r?.description ?? r?.content ?? "")
              .trim()
              .slice(0, 320),
            publishedAt: extractDate(r) ?? null,
          }))
          .filter((h: SearchHit) => h.title && h.url),
      };
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Jina request failed";
      if (attempt < 1) await sleep(900);
    }
  }
  return { hits: [], error: lastError };
}

/** Fallback 1: Bing News RSS. Returns direct publisher URLs and readable summaries. */
async function bingNewsSearch(query: string, limit: number): Promise<ProviderResult> {
  try {
    const feed = await bingNews({ query, limit, gate: false });
    return {
      hits: feed
        .slice(0, limit)
        .map((f) => ({
          title: (f.title ?? "").trim(),
          url: (f.url ?? "").trim(),
          snippet: (f.snippet ?? "").trim().slice(0, 320),
          publishedAt: f.publishedAt ?? null,
        }))
        .filter((h) => h.title && h.url),
    };
  } catch (e) {
    return { hits: [], error: e instanceof Error ? e.message : "Bing News unavailable" };
  }
}

/** Fallback 2: Google News RSS. No key, no quota, always the last resort. */
async function googleNewsSearch(
  query: string,
  region: string,
  hours: number,
  limit: number,
): Promise<ProviderResult> {
  try {
    const feed = await googleNews({ query, region, withinHours: hours });
    return {
      hits: feed
        .slice(0, limit)
        .map((f) => ({
          title: (f.title ?? "").trim(),
          url: (f.url ?? "").trim(),
          snippet: (f.snippet ?? "").trim().slice(0, 320),
          publishedAt: f.publishedAt ?? null,
        }))
        .filter((h) => h.title && h.url),
    };
  } catch (e) {
    return { hits: [], error: e instanceof Error ? e.message : "Google News unavailable" };
  }
}

/** Grounded live Google Search via Gemini Interactions API. */
async function googleGroundedSearch(query: string, limit: number): Promise<ProviderResult> {
  const res = await googleWebSearch(query, limit);
  if (res.results.length) {
    return {
      hits: res.results
        .slice(0, limit)
        .map((r) => ({
          title: (r.title ?? "").trim(),
          url: (r.url ?? "").trim(),
          snippet: (r.snippet ?? "").trim().slice(0, 320),
          publishedAt: r.publishedAt ?? null,
        }))
        .filter((h) => h.title && h.url),
    };
  }
  if (res.error) {
    const fatal = /401|402|403|prepayment|api key/i.test(res.error);
    return { hits: [], error: res.error, fatal };
  }
  return { hits: [] };
}

/**
 * Runs the provider chain until one returns usable results. Providers in a
 * cooldown are skipped; a fatal error (no key, credits gone) puts a provider
 * to sleep for longer so the chain moves on immediately next time.
 */
async function webSearch(opts: {
  query: string;
  limit: number;
  region: string;
  hours: number;
  tbs?: string | undefined;
}): Promise<{ hits: SearchHit[]; provider: string; errors: string[] }> {
  const errors: string[] = [];

  const chain: Array<{ name: string; run: () => Promise<ProviderResult> }> = [
    { name: "jina", run: () => jinaSearch(opts.query, opts.limit) },
    { name: "google_search", run: () => googleGroundedSearch(opts.query, opts.limit) },
    { name: "bingnews", run: () => bingNewsSearch(opts.query, opts.limit) },
    {
      name: "googlenews",
      run: () => googleNewsSearch(opts.query, opts.region, opts.hours, opts.limit),
    },
  ];

  for (const provider of chain) {
    const key = `provider:${provider.name}`;
    if (inCooldown(key)) {
      errors.push(`${provider.name}: backing off after earlier failures`);
      continue;
    }
    const res = await provider.run();
    if (res.hits.length) {
      markSuccess(key);
      return { hits: res.hits, provider: provider.name, errors };
    }
    if (res.error) {
      errors.push(`${provider.name}: ${res.error}`);
      markFailure(key);
      if (res.fatal) markFailure(key); // deepen the backoff for config-level faults
    }
  }
  return { hits: [], provider: "none", errors };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function scanSearch(
  o: DiscoverOptions,
  domains: { domain: string; name: string }[],
  tbs: string | undefined,
  hours: number,
): Promise<{ items: Raw[]; error?: string; queried: number; failed: number; provider?: string }> {
  if (!domains.length) return { items: [], queried: 0, failed: 0 };
  // A single `site:a OR site:b OR …` filter over thousands of domains produces
  // an unusable query, which is why the old engine came back empty. Query a
  // handful of small, valid chunks in parallel instead.
  const groups = chunk(domains, 12).slice(0, 4);
  const term = o.topic?.trim() || CATEGORY_TERMS[o.category] || "news";
  const regionWord = regionCode(o.region) === "WORLD" ? "" : o.region.trim();
  const out: Raw[] = [];
  const errors: string[] = [];
  const providers = new Set<string>();
  let failed = 0;

  await Promise.all(
    groups.map(async (group, idx) => {
      const key = `search:${idx}`;
      if (inCooldown(key)) return;
      const filter = group.map((s) => `site:${s.domain}`).join(" OR ");
      const query = [term, regionWord, `(${filter})`].filter(Boolean).join(" ");
      const {
        hits,
        provider,
        errors: provErrors,
      } = await webSearch({
        query,
        limit: Math.min(o.count * 2, 20),
        region: regionCode(o.region),
        hours,
        tbs,
      });
      if (!hits.length) {
        markFailure(key);
        failed++;
        if (provErrors.length) errors.push(provErrors[0]!);
        return;
      }
      markSuccess(key);
      providers.add(provider);
      for (const hit of hits) {
        const d = domainOf(hit.url);
        const match = group.find((s) => d === s.domain || d.endsWith(`.${s.domain}`));
        if (!match) continue;
        out.push({
          headline: hit.title.slice(0, 300),
          url: hit.url,
          snippet: hit.snippet,
          source: match.name,
          domain: d,
          publishedAt: hit.publishedAt,
          lane: "search",
          tier: 2,
        });
      }
    }),
  );

  return {
    items: out,
    queried: groups.length,
    failed,
    ...(providers.size ? { provider: [...providers].join(" + ") } : {}),
    ...(errors.length && !out.length ? { error: errors[0]! } : {}),
  };
}

function extractDate(meta: Record<string, unknown> | undefined | null): string | null {
  if (!meta || typeof meta !== "object") return null;
  for (const k of [
    "publishedTime",
    "published_time",
    "article:published_time",
    "date",
    "publishedAt",
    "published_at",
    "datePublished",
  ]) {
    const v = (meta as Record<string, unknown>)[k];
    if (typeof v === "string") {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return new Date(t).toISOString();
    }
  }
  return null;
}

// ── Lane: approved social accounts ─────────────────────────────────────────

async function scanSocial(
  o: DiscoverOptions,
  roster: { platform: string; handle: string; name: string; host: string }[],
  tbs: string | undefined,
  hours: number,
): Promise<{ items: Raw[]; error?: string }> {
  if (!roster.length) return { items: [] };
  if (inCooldown("social"))
    return { items: [], error: "Social pulse is backing off after a failure" };
  const group = roster.slice(0, 12);
  const filter = group.map((s) => `site:${s.host}/${s.handle}`).join(" OR ");
  const query = [
    o.topic?.trim() || o.category,
    regionCode(o.region) === "WORLD" ? "" : o.region,
    `(${filter})`,
  ]
    .filter(Boolean)
    .join(" ");
  const { hits, errors } = await webSearch({
    query,
    limit: 10,
    region: regionCode(o.region),
    hours,
    tbs,
  });
  if (!hits.length) {
    markFailure("social");
    return { items: [], ...(errors.length ? { error: errors[0]! } : {}) };
  }
  markSuccess("social");
  const out: Raw[] = [];
  for (const hit of hits) {
    const lower = hit.url.toLowerCase();
    const account = group.find((s) => lower.includes(`${s.host}/${s.handle.toLowerCase()}`));
    if (!account) continue;
    out.push({
      headline: hit.title.slice(0, 300),
      url: hit.url,
      snippet: hit.snippet,
      source: `${account.name} (${account.platform === "x" ? "X" : account.platform})`,
      domain: account.host,
      publishedAt: hit.publishedAt,
      lane: "social",
      tier: 4,
    });
  }
  return { items: out };
}

// ── Deduplicate + cluster ──────────────────────────────────────────────────
//
// Two reports are the same story when their headlines overlap strongly, when
// one headline is contained in the other (an outlet's longer rewrite of the
// same event), or when their article slugs share most of their key words.
// Minor rewording, an added attribution or a different desk angle must never
// create a second entry on the desk.

const SAME_STORY_SIMILARITY = 0.52;

function slugTokens(url: string): Set<string> {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return new Set(path.split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^\d+$/.test(w)));
  } catch {
    return new Set();
  }
}

function containment(a: string, b: string): number {
  const A = new Set(tokenise(a));
  const B = new Set(tokenise(b));
  if (A.size < 3 || B.size < 3) return 0;
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  let hit = 0;
  for (const w of small) if (large.has(w)) hit++;
  return hit / small.size;
}

function sameStory(a: Raw, b: Raw): boolean {
  if (a.url === b.url) return true;
  if (similarity(a.headline, b.headline) >= SAME_STORY_SIMILARITY) return true;
  // A longer rewrite of the same event on another desk.
  if (containment(a.headline, b.headline) >= 0.8) return true;
  // Syndicated or wire copy republished under near-identical slugs.
  const sa = slugTokens(a.url);
  const sb = slugTokens(b.url);
  if (sa.size >= 4 && sb.size >= 4) {
    let hit = 0;
    for (const w of sa) if (sb.has(w)) hit++;
    if (hit / Math.min(sa.size, sb.size) >= 0.75) return true;
  }
  return false;
}

function clusterStories(raws: Raw[]): Cluster[] {
  const clusters: Cluster[] = [];
  const byKey = new Map<string, Cluster>();
  const seenUrls = new Set<string>();

  for (const r of raws) {
    if (seenUrls.has(r.url)) continue;
    if (!isLikelyStory(r)) continue;
    seenUrls.add(r.url);
    const key = clusterKeyFor(r.headline);
    let cluster = byKey.get(key);
    if (!cluster) {
      // Compare against every member, not just the cluster's lead headline, so
      // a variant that matches a second report still joins the same cluster.
      cluster = clusters.find((c) => c.members.some((m) => sameStory(m, r)));
    }
    if (!cluster) {
      cluster = {
        key,
        best: r,
        members: [],
        domains: new Set<string>(),
        lanes: new Set<string>(),
        newestAt: 0,
        bestTier: r.tier,
        score: 0,
      };
      clusters.push(cluster);
      byKey.set(key, cluster);
    } else if (!byKey.has(key)) {
      // Index the variant wording too, so later duplicates hit the fast path.
      byKey.set(key, cluster);
    }
    if (cluster.domains.has(r.domain) && cluster.members.some((m) => m.headline === r.headline))
      continue;
    cluster.members.push(r);
    if (r.domain) cluster.domains.add(r.domain);
    cluster.lanes.add(r.lane);
    cluster.newestAt = Math.max(cluster.newestAt, tsOf(r.publishedAt));
    cluster.bestTier = Math.min(cluster.bestTier, r.tier);
    // Prefer a direct credible publisher article over an aggregator wrapper as the primary link.
    const currentIsSubstantive = isSubstantivePublisherUrl(cluster.best.url);
    const candidateIsSubstantive = isSubstantivePublisherUrl(r.url);
    const currentIsAggregator = cluster.best.lane === "aggregator";
    const candidateBetter =
      (!currentIsSubstantive && candidateIsSubstantive) ||
      (currentIsSubstantive === candidateIsSubstantive &&
        ((isOfficialDomain(cluster.best.domain) && !isOfficialDomain(r.domain)) ||
          (currentIsAggregator && r.lane === "outlet") ||
          (cluster.best.lane === r.lane && r.tier < cluster.best.tier) ||
          (cluster.best.lane === r.lane && r.headline.length > cluster.best.headline.length + 10)));
    if (candidateBetter) cluster.best = r;
  }
  return clusters;
}

// ── Ranking ────────────────────────────────────────────────────────────────

function scoreCluster(c: Cluster, o: DiscoverOptions, windowHours: number): number {
  const now = Date.now();
  const ageH = c.newestAt ? Math.max(0, (now - c.newestAt) / 3600_000) : windowHours;
  // Recency (0-34): full marks inside the first hours, decaying over the window.
  const recency = 34 * Math.max(0, 1 - ageH / Math.max(windowHours * 1.5, 6));
  // Credibility from registry tier (0-18).
  const credibility = Math.max(0, 18 - (c.bestTier - 1) * 4);
  // Independent corroboration (0-22).
  const spread = Math.min(22, (c.domains.size - 1) * 7);
  // Trending/engagement signal: carried by an aggregator top-stories feed and
  // by the approved social roster (0-12).
  const trending = (c.lanes.has("aggregator") ? 7 : 0) + (c.lanes.has("social") ? 5 : 0);
  // Editorial significance and local priority (0-24).
  const text = `${c.best.headline} ${c.best.snippet}`;
  let significance = SIGNIFICANCE_RE.test(text) ? 10 : 0;
  if (KENYA_RE.test(text)) significance += 12;
  else if (EAST_AFRICA_RE.test(text)) significance += 6;
  if (regionCode(o.region) !== "WORLD" && KENYA_RE.test(text) && regionCode(o.region) === "KE") {
    significance += 2;
  }
  // Undated items cannot be shown to be fresh: cap their standing.
  const undatedPenalty = c.newestAt ? 0 : 14;
  // A story carried only by official/institutional sites is a document until a
  // newsroom picks it up; keep it available but below reported journalism.
  const officialOnly = [...c.domains].every((d) => isOfficialDomain(d));
  const officialPenalty = officialOnly ? 26 : 0;
  const topic = o.topic?.trim().toLowerCase();
  const topicHit = topic && text.toLowerCase().includes(topic) ? 6 : 0;
  return Math.round(
    Math.max(
      0,
      Math.min(
        100,
        recency +
          credibility +
          spread +
          trending +
          Math.min(significance, 24) +
          topicHit -
          undatedPenalty -
          officialPenalty,
      ),
    ),
  );
}

// ── Selection relevance (Region / Category / Topic must be obeyed) ─────────

/** Words and ccTLDs that prove a story belongs to the selected region. */
const REGION_MATCH: Record<string, { re: RegExp; tlds: string[] }> = {
  KE: { re: KENYA_RE, tlds: [".ke"] },
  NG: { re: /\b(nigeria|nigerian|abuja|lagos|kano|tinubu|naira|nnpc|efcc)\b/i, tlds: [".ng"] },
  ZA: {
    re: /\b(south africa|south african|johannesburg|pretoria|cape town|durban|ramaphosa|rand|eskom|anc)\b/i,
    tlds: [".za"],
  },
  GB: {
    re: /\b(uk|u\.k\.|britain|british|england|scotland|wales|northern ireland|london|westminster|downing street|starmer|nhs|pound sterling)\b/i,
    tlds: [".uk"],
  },
  US: {
    re: /\b(u\.s\.|us|usa|united states|america|american|washington|white house|congress|senate|pentagon|trump|biden|federal reserve|wall street)\b/i,
    tlds: [".us"],
  },
  IN: { re: /\b(india|indian|delhi|mumbai|bengaluru|modi|rupee|lok sabha)\b/i, tlds: [".in"] },
  "EUROPEAN UNION": {
    re: /\b(eu|european union|brussels|european commission|european parliament|eurozone|euro|europe|european)\b/i,
    tlds: [".eu"],
  },
  AFRICA: {
    re: /\b(africa|african|african union|sahel|east africa|west africa|southern africa|north africa|kenya|nigeria|south africa|ghana|ethiopia|egypt|uganda|tanzania|rwanda|somalia|sudan|senegal|morocco|zambia|zimbabwe)\b/i,
    tlds: [".ke", ".ng", ".za", ".ug", ".tz", ".gh", ".rw", ".et", ".eg", ".zm", ".zw"],
  },
  "MIDDLE EAST": {
    re: /\b(middle east|gulf|israel|palestin\w*|gaza|lebanon|iran|iraq|saudi|uae|dubai|abu dhabi|qatar|kuwait|bahrain|oman|yemen|syria|jordan|turkey)\b/i,
    tlds: [".ae", ".sa", ".qa", ".il", ".ir", ".tr"],
  },
  "ASIA-PACIFIC": {
    re: /\b(asia|asian|asia-pacific|china|chinese|japan|japanese|korea|korean|taiwan|hong kong|singapore|malaysia|indonesia|philippines|thailand|vietnam|australia|new zealand|pacific)\b/i,
    tlds: [".cn", ".jp", ".kr", ".sg", ".au", ".nz", ".in", ".ph", ".my", ".id"],
  },
  "LATIN AMERICA": {
    re: /\b(latin america|brazil|brazilian|mexico|mexican|argentina|chile|colombia|peru|venezuela|bolivia|ecuador|uruguay|caribbean|cuba|haiti)\b/i,
    tlds: [".br", ".mx", ".ar", ".cl", ".co", ".pe"],
  },
  AUSTRALIA: {
    re: /\b(australia|australian|sydney|melbourne|canberra|brisbane|perth|albanese)\b/i,
    tlds: [".au"],
  },
  CANADA: {
    re: /\b(canada|canadian|ottawa|toronto|montreal|vancouver|quebec|carney|trudeau)\b/i,
    tlds: [".ca"],
  },
};

/** Vocabulary that marks a story as belonging to the selected category. */
const CATEGORY_MATCH: Record<string, RegExp> = {
  politics:
    /\b(politic\w*|election\w*|parliament|senate|mp|mps|governor|president|cabinet|minister|ministry|government|opposition|party|bill|law|policy|impeach\w*|referendum|campaign|diplomat\w*|treaty|summit|coalition|constitution)\b/i,
  business:
    /\b(business|econom\w*|market\w*|stock\w*|shares|bourse|inflation|gdp|bank\w*|loan|debt|investor\w*|investment|startup\w*|revenue|profit|earnings|tax\w*|trade|export\w*|import\w*|shilling|dollar|currency|imf|world bank|company|firm|ceo|merger|acquisition|jobs|layoff\w*|price\w*)\b/i,
  technology:
    /\b(tech\w*|ai|artificial intelligence|software|hardware|app|apps|smartphone|internet|online|digital|data|cyber\w*|hack\w*|startup\w*|semiconductor|chip\w*|cloud|crypto\w*|blockchain|robot\w*|algorithm|platform|google|microsoft|apple|meta|openai|nvidia|telecom\w*)\b/i,
  science:
    /\b(science|scientist\w*|research\w*|study|studies|discover\w*|space|nasa|satellite|rocket|astronom\w*|physic\w*|biolog\w*|chemistr\w*|genom\w*|experiment|laborator\w*|journal|peer-reviewed)\b/i,
  health:
    /\b(health\w*|hospital\w*|doctor\w*|nurse\w*|patient\w*|disease\w*|outbreak|virus|vaccin\w*|medicine|medical|drug\w*|cancer|malaria|hiv|cholera|mental health|who|clinic\w*|surger\w*|shif|nhif|pandemic)\b/i,
  sports:
    /\b(sport\w*|football|soccer|premier league|fifa|uefa|caf|athletic\w*|marathon|rugby|cricket|basketball|nba|tennis|olympic\w*|world cup|match|fixture|goal\w*|coach|striker|league|championship|boxing|formula 1|motorsport)\b/i,
  entertainment:
    /\b(entertainment|music|musician|song|album|artiste|artist|film|movie|cinema|actor|actress|tv|television|series|streaming|netflix|celebrit\w*|award\w*|grammy|oscar\w*|concert|festival|gossip|showbiz)\b/i,
  world:
    /\b(world|global|international|foreign|un|united nations|nato|war|conflict|ceasefire|refugee\w*|diplomat\w*|border|summit|sanction\w*|embassy|treaty|cross-border)\b/i,
  climate:
    /\b(climate|environment\w*|emission\w*|carbon|global warming|greenhouse|renewable|solar|wind power|geothermal|conservation|wildlife|deforestation|drought|flood\w*|weather|el nino|la nina|cop\d*|sustainab\w*|pollution|biodiversity)\b/i,
  education:
    /\b(education|school\w*|pupil\w*|student\w*|teacher\w*|university|universities|college\w*|campus|curriculum|exam\w*|kcse|kcpe|cbc|scholarship|tuition|lectur\w*|edtech|literacy)\b/i,
};

function clusterText(c: Cluster): string {
  return [
    c.best.headline,
    c.best.snippet,
    ...c.members.slice(0, 8).map((m) => `${m.headline} ${m.snippet}`),
  ].join(" ");
}

function matchesRegion(c: Cluster, region: string): boolean {
  const code = regionCode(region);
  if (code === "WORLD") return true;
  const rule = REGION_MATCH[code] ?? REGION_MATCH[region.trim().toUpperCase()];
  if (!rule) {
    // Unknown preset: fall back to the literal region words.
    const words = region.trim().toLowerCase();
    return words ? clusterText(c).toLowerCase().includes(words) : true;
  }
  if (rule.re.test(clusterText(c))) return true;
  return [...c.domains].some((d) => rule.tlds.some((t) => d.endsWith(t)));
}

function matchesCategory(c: Cluster, category: string): boolean {
  const re = CATEGORY_MATCH[category.toLowerCase()];
  if (!re) return true; // "general" and anything unmapped accept every story
  const text = clusterText(c);
  if (re.test(text)) return true;
  // A section path on the source URL is just as strong a signal as wording.
  const cat = category.toLowerCase();
  return c.members.some((m) => new RegExp(`/${cat}(s)?(/|$|[?#-])`, "i").test(m.url));
}

function matchesTopic(c: Cluster, topic: string | undefined): boolean {
  const t = topic?.trim().toLowerCase();
  if (!t) return true;
  const text = clusterText(c).toLowerCase();
  if (text.includes(t)) return true;
  // Multi-word topics match when every meaningful word is present.
  const words = t.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  return words.length > 1 && words.every((w) => text.includes(w));
}

// ── Durable cache ──────────────────────────────────────────────────────────

function cacheKey(o: DiscoverOptions): string {
  return [
    CACHE_NAME,
    regionCode(o.region),
    o.category,
    (o.topic ?? "").trim().toLowerCase(),
    o.freshness,
  ].join("|");
}

async function readCache(o: DiscoverOptions): Promise<TopStory[] | null> {
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_ai_cache")
      .select("value, expires_at")
      .eq("cache_key", cacheKey(o))
      .maybeSingle();
    const value = (data as any)?.value;
    if (!value || !Array.isArray(value.headlines) || value.headlines.length === 0) return null;
    return value.headlines as TopStory[];
  } catch {
    return null;
  }
}

async function writeCache(o: DiscoverOptions, headlines: TopStory[]): Promise<void> {
  try {
    await firestoreAdmin.from("newsroom_ai_cache").upsert(
      {
        name: CACHE_NAME,
        cache_key: cacheKey(o),
        value: { headlines, at: new Date().toISOString() } as never,
        expires_at: new Date(Date.now() + CACHE_TTL_MIN * 60_000).toISOString(),
      } as never,
      { onConflict: "cache_key" },
    );
  } catch {
    /* cache is best effort */
  }
}

// ── Engine ─────────────────────────────────────────────────────────────────

export async function discoverTopStories(
  o: DiscoverOptions,
): Promise<{ headlines: TopStory[]; diagnostics: DiscoveryDiagnostics; cached: boolean }> {
  const startedAt = Date.now();
  const lanes: LaneReport[] = [];
  const baseWindow = windowHoursFor(o);
  // Real-time ceiling. An editor who deliberately asks for a longer window
  // (48h, week, month, custom range) gets it; automatic broadening never does.
  const ceilingHours = Math.max(HARD_MAX_AGE_H, baseWindow);

  const registry = await loadSourceRegistry().catch(() => ({ publishers: [], social: [] }));
  const outletsAll = await loadEnabledOutlets().catch(() => [] as OutletRow[]);

  // Enabled registry domains drive every lane. Curated outlets are a fallback
  // only while no source has been enabled yet.
  const enabledDomains: { domain: string; name: string }[] = [];
  const seenDomain = new Set<string>();
  for (const r of outletsAll) {
    if (seenDomain.has(r.domain)) continue;
    seenDomain.add(r.domain);
    enabledDomains.push({ domain: r.domain, name: r.name });
  }
  for (const p of registry.publishers) {
    if (seenDomain.has(p.domain)) continue;
    seenDomain.add(p.domain);
    enabledDomains.push(p);
  }
  const searchDomains = enabledDomains.length ? enabledDomains : (o.curated ?? []);

  let tbs: string | undefined;
  if (o.freshness === "custom" && o.customFrom && o.customTo) {
    const fmt = (s: string) => {
      const d = new Date(s);
      return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    };
    tbs = `cdr:1,cd_min:${fmt(o.customFrom)},cd_max:${fmt(o.customTo)}`;
  }

  const collected: Raw[] = [];
  let sourcesQueried = 0;
  let sourcesSucceeded = 0;
  let sourcesFailed = 0;
  let sourcesSkipped = 0;
  let broadened = 0;
  let windowHours = baseWindow;

  const runSweep = async (hours: number, outletBudget: number) => {
    const ordered = rankOutlets(outletsAll, o.region, o.category);
    const eligible = ordered.filter((s) => {
      if (inCooldown(`outlet:${s.domain}`)) {
        sourcesSkipped++;
        return false;
      }
      return true;
    });
    const batch = eligible.slice(0, outletBudget);
    const deadline = Date.now() + LANE_DEADLINE_MS;

    const [outletRes, aggRes, searchRes, socialRes] = await Promise.all([
      pool(batch, OUTLET_CONCURRENCY, deadline, (src) => scanOutlet(src, hours, o.region)),
      scanAggregators(o, hours),
      scanSearch(o, searchDomains, tbs, hours),
      scanSocial(o, registry.social, tbs, hours),
    ]);

    let ok = 0;
    let failed = 0;
    let outletItems = 0;
    for (const r of outletRes.results) {
      if (r.ok) ok++;
      else if (r.error) failed++;
      outletItems += r.items.length;
      collected.push(...r.items);
    }
    sourcesQueried += batch.length;
    sourcesSucceeded += ok;
    sourcesFailed += failed;
    sourcesSkipped += outletRes.skipped;
    lanes.push({
      lane: "Enabled outlets",
      status: outletItems ? "ok" : batch.length === 0 ? "skipped" : failed ? "error" : "empty",
      queried: batch.length,
      succeeded: ok,
      failed,
      items: outletItems,
      ...(failed && !outletItems ? { reason: "Every queried outlet failed or timed out" } : {}),
    });

    collected.push(...aggRes.items);
    sourcesQueried += 1;
    if (aggRes.items.length) sourcesSucceeded += 1;
    else if (aggRes.error) sourcesFailed += 1;
    lanes.push({
      lane: "Approved aggregators",
      status: aggRes.items.length ? "ok" : aggRes.error ? "error" : "empty",
      queried: 1,
      succeeded: aggRes.items.length ? 1 : 0,
      failed: aggRes.error ? 1 : 0,
      items: aggRes.items.length,
      ...(aggRes.error ? { reason: aggRes.error } : {}),
    });

    collected.push(...searchRes.items);
    sourcesQueried += searchRes.queried;
    sourcesSucceeded += Math.max(0, searchRes.queried - searchRes.failed);
    sourcesFailed += searchRes.failed;
    lanes.push({
      lane: searchRes.provider
        ? `Search across enabled outlets (${searchRes.provider})`
        : "Search across enabled outlets",
      status: searchRes.items.length
        ? "ok"
        : searchRes.error
          ? "error"
          : searchRes.queried
            ? "empty"
            : "skipped",
      queried: searchRes.queried,
      succeeded: searchRes.queried - searchRes.failed,
      failed: searchRes.failed,
      items: searchRes.items.length,
      ...(searchRes.error ? { reason: searchRes.error } : {}),
    });

    collected.push(...socialRes.items);
    lanes.push({
      lane: "Approved social accounts",
      status: socialRes.items.length
        ? "ok"
        : socialRes.error
          ? "error"
          : registry.social.length
            ? "empty"
            : "skipped",
      queried: registry.social.length ? 1 : 0,
      succeeded: socialRes.items.length ? 1 : 0,
      failed: socialRes.error ? 1 : 0,
      items: socialRes.items.length,
      ...(socialRes.error ? { reason: socialRes.error } : {}),
    });
  };

  // Resolve aggregator items to their enabled credible publisher outlet when known.
  const knownCredibleOutlets: Array<{ domain: string; name: string; tier: number }> = [];
  const seenKnown = new Set<string>();
  for (const row of outletsAll) {
    const dom = row.domain.toLowerCase().replace(/^www\./, "");
    if (!dom || seenKnown.has(dom)) continue;
    seenKnown.add(dom);
    knownCredibleOutlets.push({ domain: dom, name: row.name, tier: row.tier ?? 3 });
  }
  for (const pub of registry.publishers) {
    const dom = pub.domain.toLowerCase().replace(/^www\./, "");
    if (!dom || seenKnown.has(dom)) continue;
    seenKnown.add(dom);
    knownCredibleOutlets.push({ domain: dom, name: pub.name, tier: 2 });
  }
  const resolveCredibleOutlet = (r: Raw): { domain: string; name: string; tier: number } | null => {
    const dom = String(r.domain ?? "")
      .toLowerCase()
      .replace(/^www\./, "");
    if (dom && !isAggregatorHost(`https://${dom}`)) {
      const byDomain = knownCredibleOutlets.find(
        (o) => dom === o.domain || dom.endsWith(`.${o.domain}`),
      );
      if (byDomain) return byDomain;
    }
    const srcName = String(r.source ?? "")
      .trim()
      .toLowerCase();
    if (!srcName || isAggregatorName(srcName)) return null;
    const exact = knownCredibleOutlets.find((o) => o.name.trim().toLowerCase() === srcName);
    if (exact) return exact;
    return (
      knownCredibleOutlets.find((o) => {
        const name = o.name.trim().toLowerCase();
        return name.length >= 5 && (srcName.includes(name) || name.includes(srcName));
      }) ?? null
    );
  };
  const normalizeForCredibility = (r: Raw): Raw => {
    if (!isAggregatorHost(r.url)) return r;
    const matched = resolveCredibleOutlet(r);
    if (matched) {
      return { ...r, domain: matched.domain, source: matched.name, tier: matched.tier };
    }
    // Aggregator headline with no credible approved source stays uncredited.
    return { ...r, tier: 9 };
  };

  // Real-time only: an item must carry a timestamp inside the window and must
  // never be older than the hard ceiling, whatever broadening happens later.
  const withinWindow = (r: Raw, hours: number) => {
    const t = tsOf(r.publishedAt);
    if (!t) return false; // undated items cannot be proven fresh
    const age = Date.now() - t;
    if (age < -6 * 3600_000) return false; // implausible future dates
    return age <= Math.min(hours, ceilingHours) * 3600_000;
  };

  const preferredMinSources = FAST_TRACK_MIN_SOURCES;
  const minCredibleSources = Math.max(1, o.minCredibleSources ?? 1);
  let droppedOffSelection = 0;
  let filteredUnready = 0;
  let topicRelaxed = false;
  const credibleByKey = new Map<string, ReturnType<typeof credibleSourcesForCluster>>();

  const build = (hours: number) => {
    const fresh = collected.filter((r) => withinWindow(r, hours)).map(normalizeForCredibility);
    const all = clusterStories(fresh);
    // The selection is a filter, not a hint: region and category must hold.
    const onRegionAndCategory = all.filter(
      (c) => matchesRegion(c, o.region) && matchesCategory(c, o.category),
    );
    const onTopic = onRegionAndCategory.filter((c) => matchesTopic(c, o.topic));
    // Only the topic relaxes, and only when it would otherwise empty the desk.
    let clusters = onTopic;
    topicRelaxed = false;
    if (!onTopic.length && onRegionAndCategory.length) {
      clusters = onRegionAndCategory;
      topicRelaxed = Boolean(o.topic?.trim());
    }
    droppedOffSelection = all.length - clusters.length;
    // Publish-ready gate: accept direct publisher articles and aggregator headlines
    // backed by a credible news source. 2+ independent credible sources are preferred
    // and ranked strictly ahead of single-source stories.
    credibleByKey.clear();
    const ready: Cluster[] = [];
    for (const c of clusters) {
      if (!isSubstantiveHeadline(c.best.headline, c.best.source)) continue;
      const credible = credibleSourcesForCluster(c);
      if (credible.count < minCredibleSources) continue;
      // Ensure c.best always uses a direct publisher article when available,
      // otherwise a credible-source aggregator link.
      if (!isSubstantivePublisherUrl(c.best.url)) {
        const directMember = c.members.find(
          (m) => m.lane !== "social" && isSubstantivePublisherUrl(m.url),
        );
        if (directMember) {
          c.best = directMember;
        } else if (!isCredibleAggregatorMember(c.best)) {
          const credibleAggMember = c.members.find(
            (m) => m.lane !== "social" && isCredibleAggregatorMember(m),
          );
          if (credibleAggMember) c.best = credibleAggMember;
          else continue;
        }
      }
      credibleByKey.set(c.key, credible);
      ready.push(c);
    }
    filteredUnready = clusters.length - ready.length;
    for (const c of ready) c.score = scoreCluster(c, o, hours);
    // Corroboration first: 2+ independent credible sources are preferred and
    // always outrank single-source stories. Recency then score break the tie.
    const band = (c: Cluster) => {
      const n = credibleByKey.get(c.key)?.count ?? c.domains.size;
      return n >= 3 ? 2 : n >= preferredMinSources ? 1 : 0;
    };
    ready.sort((a, b) => band(b) - band(a) || b.newestAt - a.newestAt || b.score - a.score);
    return ready;
  };

  await runSweep(baseWindow, 90);
  let clusters = build(baseWindow);

  // Automatic broadening stays inside the real-time ceiling: widen the sweep
  // for more outlets, never to reach back into older news.
  const widen = [Math.min(baseWindow * 3, ceilingHours), ceilingHours];
  for (const hours of widen) {
    if (clusters.length >= o.count) break;
    broadened++;
    windowHours = hours;
    await runSweep(hours, 160);
    clusters = build(hours);
  }

  const storiesRetrieved = collected.length;
  const top = clusters.slice(0, o.count);

  const headlines: TopStory[] = top.map((c) => {
    const credibleCount = credibleByKey.get(c.key)?.count ?? c.domains.size;
    const isCorroborated = credibleCount >= preferredMinSources;
    return {
      headline: c.best.headline,
      url: c.best.url,
      snippet: c.best.snippet,
      source: c.best.source,
      domain: c.best.domain,
      publishedAt: c.best.publishedAt,
      source_count: credibleCount,
      score: c.score,
      lane: c.best.lane,
      corroborated: isCorroborated,
      single_source: !isCorroborated,
      via_aggregator: isAggregatorHost(c.best.url),
      // Retain other credible outlets (direct or credible aggregator-backed) for cross-checking.
      related_sources: (() => {
        const seen = new Set<string>([c.best.url]);
        return c.members
          .filter((m) => {
            if (!m.domain || m.domain === c.best.domain) return false;
            if (!isAcceptableSourceMember(m)) return false;
            if (seen.has(m.url)) return false;
            seen.add(m.url);
            return true;
          })
          .sort((a, b) => a.tier - b.tier || tsOf(b.publishedAt) - tsOf(a.publishedAt))
          .slice(0, 12)
          .map((m) => ({
            url: m.url,
            source: m.source,
            domain: m.domain,
            title: m.headline,
            publishedAt: m.publishedAt,
            snippet: m.snippet,
            lane: m.lane,
          }));
      })(),
    };
  });

  const corroboratedCount = headlines.filter((h) => h.corroborated).length;
  const singleSourceCount = headlines.length - corroboratedCount;

  // Explain an empty desk precisely instead of a blanket "nothing available".
  let reason: string;
  const selectionLabel = `${o.region} · ${o.category}${o.topic?.trim() ? ` · ${o.topic.trim()}` : ""}`;
  if (headlines.length) {
    reason =
      `${headlines.length} credible stories (${corroboratedCount} with ${preferredMinSources}+ independent sources preferred, ${singleSourceCount} single-source) for ${selectionLabel} from ` +
      `${new Set(top.flatMap((c) => [...c.domains])).size} outlets` +
      `${filteredUnready > 0 ? `, ${filteredUnready} uncredited/short stories filtered out` : ""}` +
      `${droppedOffSelection > 0 ? `, ${droppedOffSelection} off-selection stories filtered out` : ""}` +
      `${topicRelaxed ? `. No story matched the topic, so the ${o.category} feed for ${o.region} is shown` : "."}`;
  } else if (!searchDomains.length && !outletsAll.length) {
    reason = "No sources are enabled. Enable outlets in the Source Monitor to start discovery.";
  } else if (sourcesSucceeded === 0 && sourcesFailed > 0) {
    const firstError = lanes.find((l) => l.reason)?.reason;
    reason = `Every discovery lane failed${firstError ? `: ${firstError}` : "."}`;
  } else if (filteredUnready > 0) {
    reason = `Found ${filteredUnready} candidate stories for ${selectionLabel}, but none had at least ${minCredibleSources} credible news source${minCredibleSources === 1 ? "" : "s"} and a substantive headline.`;
  } else if (storiesRetrieved > 0) {
    reason = `Retrieved ${storiesRetrieved} items, but none matched ${selectionLabel} inside the selected time range.`;
  } else {
    reason = "Enabled sources were reachable but published nothing in the selected window.";
  }

  let cache: DiscoveryDiagnostics["cache"] = "none";
  let result = headlines;
  let cached = false;
  if (headlines.length) {
    await writeCache(o, headlines);
    cache = "written";
  } else {
    const fallback = await readCache(o);
    if (fallback?.length) {
      const readyFallback = fallback.filter(
        (h) =>
          (h.source_count ?? 0) >= minCredibleSources &&
          isAcceptableSourceMember({ url: h.url, domain: h.domain, source: h.source, tier: 2 }) &&
          isSubstantiveHeadline(h.headline, h.source),
      );
      if (readyFallback.length) {
        result = readyFallback;
        cached = true;
        cache = "served";
        reason = `Live discovery came back empty (${reason}) Showing the last successful credible sweep.`;
      }
    }
  }

  return {
    headlines: result,
    cached,
    diagnostics: {
      sourcesQueried,
      sourcesSucceeded,
      sourcesFailed,
      sourcesSkipped,
      storiesRetrieved,
      storiesAfterDedupe: clusters.length,
      clusters: clusters.length,
      filteredUnready,
      corroboratedCount,
      singleSourceCount,
      windowHours,
      broadened,
      lanes,
      reason,
      cache,
      tookMs: Date.now() - startedAt,
    },
  };
}
