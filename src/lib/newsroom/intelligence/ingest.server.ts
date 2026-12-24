// Mwenendo Story Intelligence — native ingestion layer (server only).
//
// Reads structured, machine-readable channels only: RSS/Atom, JSON feeds and
// news APIs. No page crawling, no HTML scraping, no Firecrawl. Every fetch is
// timed and its outcome written back to the feed's health record so the
// Source Monitor can show exactly what each channel is doing.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import { parseRss, type FeedItem } from "../ai.server";
import { SEED_SOURCES, type SeedSource } from "./registry.seed";

export type FeedRow = {
  id: string;
  source_id: string | null;
  label: string;
  url: string;
  kind: string;
  enabled: boolean;
  topics: string[];
  regions: string[];
  update_frequency_minutes: number;
  last_fetched_at: string | null;
  consecutive_failures: number;
};

export type SourceRow = {
  id: string;
  name: string;
  domain: string;
  country: string | null;
  region: string | null;
  regions: string[] | null;
  topics: string[] | null;
  category: string | null;
  reliability: number;
  priority: number;
  official: boolean;
  tier: number;
  enabled: boolean;
  language: string;
};

export type FetchOutcome = {
  feedId: string;
  sourceId: string | null;
  label: string;
  status: "ok" | "empty" | "error" | "skipped";
  httpStatus: number | null;
  responseMs: number;
  items: FeedItem[];
  error?: string;
  failureKind?: "network" | "http" | "parse" | "auth" | "timeout";
};

// Publishers throttle unfamiliar agents hard: Google News answers a bot
// user-agent with 503 and GDELT answers bursts with 429. A browser-shaped
// request, one request at a time per host and a short retry on a throttle
// keeps every channel alive without hammering anybody.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Minimum spacing between two requests to the same host. */
function hostGapMs(host: string): number {
  if (/gdeltproject\.org$/i.test(host)) return 6_000; // GDELT asks for one every 5s
  if (/google\.com$/i.test(host)) return 1_500;
  return 600;
}

const hostQueue = new Map<string, Promise<unknown>>();

/** Serialise requests per host, spaced politely. */
async function withHostLane<T>(url: string, run: () => Promise<T>): Promise<T> {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = url;
  }
  const gap = hostGapMs(host);
  const prior = hostQueue.get(host) ?? Promise.resolve();
  const next = prior
    .catch(() => undefined)
    .then(async () => {
      const result = await run();
      await new Promise((r) => setTimeout(r, gap));
      return result;
    });
  hostQueue.set(
    host,
    next.catch(() => undefined),
  );
  return next;
}

function isThrottled(status: number): boolean {
  return status === 429 || status === 503 || status === 502 || status === 504;
}

async function timedFetch(
  url: string,
  timeoutMs = 12_000,
): Promise<{ res: Response | null; ms: number; err?: string; kind?: FetchOutcome["failureKind"] }> {
  const started = Date.now();

  const attempt = async (): Promise<Response> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, {
        signal: ctrl.signal,
        headers: {
          "User-Agent": UA,
          Accept:
            "application/rss+xml,application/atom+xml,application/json,text/xml,text/html;q=0.8,*/*;q=0.5",
          "Accept-Language": "en-GB,en;q=0.9",
          "Cache-Control": "no-cache",
        },
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await withHostLane(url, async () => {
      let res = await attempt();
      for (let retry = 0; retry < 2 && isThrottled(res.status); retry += 1) {
        await new Promise((r) => setTimeout(r, 2_500 * (retry + 1)));
        res = await attempt();
      }
      return { res, ms: Date.now() - started };
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      res: null,
      ms: Date.now() - started,
      err: msg,
      kind: /abort|timeout/i.test(msg) ? "timeout" : "network",
    };
  }
}

/** GDELT 2.0 Document API — a machine-readable global news index, no key. */
async function fetchGdelt(query: string): Promise<{
  items: FeedItem[];
  httpStatus: number | null;
  ms: number;
  err?: string;
  kind?: FetchOutcome["failureKind"];
}> {
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=ArtList&format=json&maxrecords=75&sort=DateDesc&timespan=1d`;
  const { res, ms, err, kind } = await timedFetch(url);
  if (!res) return { items: [], httpStatus: null, ms, err, kind };
  if (!res.ok)
    return {
      items: [],
      httpStatus: res.status,
      ms,
      err: `HTTP ${res.status}`,
      kind: res.status === 401 || res.status === 403 ? "auth" : "http",
    };
  try {
    const json = (await res.json()) as Record<string, unknown>;
    const arts = (Array.isArray(json?.articles) ? json.articles : []) as Array<
      Record<string, unknown>
    >;
    const items = arts
      .map((a) => ({
        title: String(a["title"] ?? "").trim(),
        url: String(a["url"] ?? ""),
        source: String(a["domain"] ?? ""),
        sourceUrl: a["domain"] ? `https://${a["domain"]}` : null,
        publishedAt: gdeltDate(a["seendate"]),
        snippet: "",
      }))
      .filter((i) => i.title && i.url);
    return { items, httpStatus: res.status, ms };
  } catch (e) {
    return {
      items: [],
      httpStatus: res.status,
      ms,
      err: e instanceof Error ? e.message : "parse error",
      kind: "parse",
    };
  }
}

function gdeltDate(raw: unknown): string | null {
  const s = String(raw ?? "");
  const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

/** Generic JSON feed (JSON Feed 1.1 shape). */
function parseJsonFeed(json: unknown): FeedItem[] {
  const jsonRecord = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const items = (
    Array.isArray(jsonRecord["items"]) ? jsonRecord["items"] : Array.isArray(json) ? json : []
  ) as Array<Record<string, unknown>>;
  return items
    .map((i) => ({
      title: String(i["title"] ?? i["headline"] ?? "").trim(),
      url: String(i["url"] ?? i["link"] ?? i["external_url"] ?? ""),
      source: String((i["author"] as Record<string, unknown> | undefined)?.["name"] ?? ""),
      sourceUrl: null,
      publishedAt: (i["date_published"] ?? i["published"] ?? i["pubDate"] ?? null) as string | null,
      snippet: String(i["summary"] ?? i["content_text"] ?? "").slice(0, 600),
    }))
    .filter((i) => i.title && i.url);
}

export async function fetchOneFeed(feed: FeedRow): Promise<FetchOutcome> {
  const base = { feedId: feed.id, sourceId: feed.source_id, label: feed.label || feed.url };

  if (feed.kind === "api" && feed.url.startsWith("gdelt:")) {
    const r = await fetchGdelt(feed.url.slice("gdelt:".length));
    return {
      ...base,
      status: r.err ? "error" : r.items.length ? "ok" : "empty",
      httpStatus: r.httpStatus,
      responseMs: r.ms,
      items: r.items,
      error: r.err,
      failureKind: r.kind,
    };
  }

  const { res, ms, err, kind } = await timedFetch(feed.url);
  if (!res)
    return {
      ...base,
      status: "error",
      httpStatus: null,
      responseMs: ms,
      items: [],
      error: err,
      failureKind: kind,
    };
  if (!res.ok) {
    return {
      ...base,
      status: "error",
      httpStatus: res.status,
      responseMs: ms,
      items: [],
      error: `HTTP ${res.status}`,
      failureKind: res.status === 401 || res.status === 403 ? "auth" : "http",
    };
  }
  try {
    const text = await res.text();
    const items = feed.kind === "json" ? parseJsonFeed(JSON.parse(text)) : parseRss(text);
    return {
      ...base,
      status: items.length ? "ok" : "empty",
      httpStatus: res.status,
      responseMs: ms,
      items,
    };
  } catch (e) {
    return {
      ...base,
      status: "error",
      httpStatus: res.status,
      responseMs: ms,
      items: [],
      error: e instanceof Error ? e.message : "parse error",
      failureKind: "parse",
    };
  }
}

/** Exponential back-off for a channel that keeps failing (never permanent). */
export function feedCooldownMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(6 * 3_600_000, 5 * 60_000 * 2 ** Math.min(failures, 6));
}

export function isDue(feed: FeedRow, now = Date.now()): boolean {
  if (!feed.enabled) return false;
  const last = feed.last_fetched_at ? Date.parse(feed.last_fetched_at) : 0;
  const wait =
    Math.max(feed.update_frequency_minutes, 1) * 60_000 +
    feedCooldownMs(feed.consecutive_failures ?? 0);
  return now - last >= wait;
}

export function fallbackSeedFeeds(): { feeds: FeedRow[]; sources: Map<string, SourceRow> } {
  const sources = new Map<string, SourceRow>();
  const feeds: FeedRow[] = [];
  for (const s of SEED_SOURCES) {
    const sourceId = s.domain.replace(/[^a-zA-Z0-9_-]/g, "-");
    const sourceRow: SourceRow = {
      id: sourceId,
      name: s.name,
      domain: s.domain,
      country: s.country,
      region: s.region,
      regions: [s.region],
      topics: s.topics,
      category: s.category,
      reliability: s.reliability,
      priority: s.priority,
      official: Boolean(s.official),
      tier: s.tier ?? 2,
      enabled: true,
      language: "en",
    };
    sources.set(sourceId, sourceRow);
    for (let i = 0; i < s.feeds.length; i++) {
      const f = s.feeds[i];
      feeds.push({
        id: `${sourceId}-${i}`,
        source_id: sourceId,
        label: f.label,
        url: f.url,
        kind: f.kind,
        enabled: true,
        topics: f.topics ?? s.topics,
        regions: f.regions ?? [s.region],
        update_frequency_minutes: f.frequency ?? 30,
        last_fetched_at: null,
        consecutive_failures: 0,
      });
    }
  }
  return { feeds, sources };
}

const FEEDS_CACHE_TTL_MS = 30 * 60_000;
const FEED_HEALTH_WRITE_INTERVAL_MS = 30 * 60_000;
const SOURCE_HEALTH_WRITE_INTERVAL_MS = 60 * 60_000;
const MISSING_SEED_CHECK_TTL_MS = 6 * 60 * 60_000;

let cachedFeeds: {
  at: number;
  data: { feeds: FeedRow[]; sources: Map<string, SourceRow> };
} | null = null;
let inflightFeeds: Promise<{ feeds: FeedRow[]; sources: Map<string, SourceRow> }> | null = null;
let lastMissingSeedCheckAt = 0;

const lastFeedHealthWriteAt = new Map<string, number>();
const lastFeedStatus = new Map<string, FetchOutcome["status"]>();
const lastSourceHealthWriteAt = new Map<string, number>();

/** Drop cached feeds/sources so admin toggles take effect immediately. */
export function invalidateFeedsCache(): void {
  cachedFeeds = null;
}

export async function loadFeeds(
  force = false,
): Promise<{ feeds: FeedRow[]; sources: Map<string, SourceRow> }> {
  if (!force && cachedFeeds && Date.now() - cachedFeeds.at < FEEDS_CACHE_TTL_MS) {
    return cachedFeeds.data;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return cachedFeeds?.data ?? fallbackSeedFeeds();
  }
  if (!inflightFeeds) {
    inflightFeeds = (async () => {
      try {
        const [feedRes, srcRes] = await Promise.all([
          firestoreAdmin
            .from("newsroom_source_feeds")
            .select(
              "id, source_id, label, url, kind, enabled, topics, regions, update_frequency_minutes, last_fetched_at, consecutive_failures",
            )
            .eq("enabled", true)
            .order("last_fetched_at", { ascending: true, nullsFirst: true })
            .limit(500),
          firestoreAdmin
            .from("newsroom_sources")
            .select(
              "id, name, domain, country, regions, topics, category, reliability, priority, official, tier, enabled, language",
            )
            .eq("enabled", true)
            .limit(2000),
        ]);
        if (!feedRes.error && !srcRes.error && (feedRes.data?.length ?? 0) > 0) {
          const sources = new Map<string, SourceRow>();
          for (const s of (srcRes.data ?? []) as unknown as SourceRow[])
            sources.set(s.id, { ...s, region: s.regions?.[0] ?? null });
          const feeds = ((feedRes.data ?? []) as unknown as FeedRow[]).filter(
            (f) => !f.source_id || sources.has(f.source_id),
          );
          if (feeds.length > 0) {
            const snapshot = { feeds, sources };
            cachedFeeds = { at: Date.now(), data: snapshot };
            return snapshot;
          }
        }
      } catch {
        // Fall through to cached or fallback seed registry below
      }
      return cachedFeeds?.data ?? fallbackSeedFeeds();
    })().finally(() => {
      inflightFeeds = null;
    });
  }
  return inflightFeeds;
}

/** Persist per-feed and per-source health after a sweep (throttled for healthy unchanged feeds). */
export async function recordHealth(
  outcomes: FetchOutcome[],
  duplicateRates: Map<string, number>,
): Promise<void> {
  if (isFirestoreQuotaCooldownActive() || !outcomes.length) return;
  try {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const bySource = new Map<
      string,
      { attempts: number; failures: number; ms: number; hasFailure: boolean }
    >();

    // Update cached last_fetched_at in-memory so scheduling stays accurate even when DB writes are throttled.
    const cachedFeedById = new Map((cachedFeeds?.data.feeds ?? []).map((f) => [f.id, f]));

    await Promise.all(
      outcomes.map(async (o) => {
        const failed = o.status === "error";
        const prevFeed = cachedFeedById.get(o.feedId);
        if (prevFeed) {
          prevFeed.last_fetched_at = now;
          if (!failed) prevFeed.consecutive_failures = 0;
        }

        if (o.sourceId) {
          const agg = bySource.get(o.sourceId) ?? {
            attempts: 0,
            failures: 0,
            ms: 0,
            hasFailure: false,
          };
          agg.attempts += 1;
          agg.failures += failed ? 1 : 0;
          agg.ms += o.responseMs;
          agg.hasFailure = agg.hasFailure || failed;
          bySource.set(o.sourceId, agg);
        }

        const prevStatus = lastFeedStatus.get(o.feedId);
        const lastWrite = lastFeedHealthWriteAt.get(o.feedId) ?? 0;
        const unchangedHealthy =
          !failed && prevStatus === o.status && nowMs - lastWrite < FEED_HEALTH_WRITE_INTERVAL_MS;
        if (unchangedHealthy) return;
        if (isFirestoreQuotaCooldownActive()) return;

        lastFeedStatus.set(o.feedId, o.status);
        lastFeedHealthWriteAt.set(o.feedId, nowMs);

        const { data: cur } = await firestoreAdmin
          .from("newsroom_source_feeds")
          .select("items_total, consecutive_failures, parse_errors, auth_failures")
          .eq("id", o.feedId)
          .maybeSingle();
        if (isFirestoreQuotaCooldownActive()) return;
        await firestoreAdmin
          .from("newsroom_source_feeds")
          .update({
            last_fetched_at: now,
            last_success_at: failed ? undefined : now,
            last_status: o.status,
            last_http_status: o.httpStatus,
            last_error: failed ? (o.error ?? "unknown error").slice(0, 400) : null,
            response_ms: o.responseMs,
            items_last: o.items.length,
            items_total: (cur?.items_total ?? 0) + o.items.length,
            duplicate_rate: duplicateRates.get(o.feedId) ?? 0,
            parse_errors: (cur?.parse_errors ?? 0) + (o.failureKind === "parse" ? 1 : 0),
            auth_failures: (cur?.auth_failures ?? 0) + (o.failureKind === "auth" ? 1 : 0),
            consecutive_failures: failed ? (cur?.consecutive_failures ?? 0) + 1 : 0,
          })
          .eq("id", o.feedId);
      }),
    );

    if (isFirestoreQuotaCooldownActive()) return;

    await Promise.all(
      Array.from(bySource.entries()).map(async ([sourceId, agg]) => {
        const lastWrite = lastSourceHealthWriteAt.get(sourceId) ?? 0;
        if (!agg.hasFailure && nowMs - lastWrite < SOURCE_HEALTH_WRITE_INTERVAL_MS) return;
        if (isFirestoreQuotaCooldownActive()) return;

        lastSourceHealthWriteAt.set(sourceId, nowMs);

        const { data: cur } = await firestoreAdmin
          .from("newsroom_sources")
          .select("fetch_attempts, fetch_failures, priority")
          .eq("id", sourceId)
          .maybeSingle();
        if (isFirestoreQuotaCooldownActive()) return;
        const attempts = (cur?.fetch_attempts ?? 0) + agg.attempts;
        const failures = (cur?.fetch_failures ?? 0) + agg.failures;
        const errorRate = attempts ? Number((failures / attempts).toFixed(3)) : 0;
        // A channel that keeps failing loses priority automatically; it is never
        // deleted, so it recovers on its own once the feed comes back.
        const priority =
          errorRate > 0.6 && attempts >= 5
            ? Math.max(1, (cur?.priority ?? 3) - 1)
            : (cur?.priority ?? 3);
        await firestoreAdmin
          .from("newsroom_sources")
          .update({
            last_fetched_at: now,
            fetch_attempts: attempts,
            fetch_failures: failures,
            error_rate: errorRate,
            avg_response_ms: Math.round(agg.ms / Math.max(1, agg.attempts)),
            priority,
          })
          .eq("id", sourceId);
      }),
    );
  } catch {
    // Health metric persistence should not fail the ingestion sweep
  }
}

export type HealthBand = "green" | "yellow" | "orange" | "red";

export function healthBand(f: {
  last_status: string | null;
  consecutive_failures: number;
  error_rate?: number;
  response_ms?: number;
}): HealthBand {
  if ((f.consecutive_failures ?? 0) >= 3) return "red";
  if ((f.consecutive_failures ?? 0) >= 1) return "orange";
  if (f.last_status === "empty" || (f.response_ms ?? 0) > 8000 || (f.error_rate ?? 0) > 0.25)
    return "yellow";
  return "green";
}

// ── Registry bootstrap ─────────────────────────────────────────────────────

export const REGISTRY_SEED_VERSION = "2026-12-v3";

function sourceDocId(domain: string): string {
  return `src_${domain
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110)}`;
}

function feedDocId(sourceId: string, index: number, url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i += 1) {
    hash = (hash * 31 + url.charCodeAt(i)) >>> 0;
  }
  return `feed_${sourceId.slice(0, 80)}_${index}_${hash.toString(36)}`;
}

async function runConcurrent<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (!items.length) return;
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= items.length) return;
        await worker(items[idx]!);
      }
    }),
  );
}

/**
 * Register seed sources the registry has never seen (matched by domain, enabled
 * or not), so new primary channels go live without re-enabling ones an editor
 * switched off. One read per tick.
 */
export async function ensureMissingSeedSources(): Promise<number> {
  if (isFirestoreQuotaCooldownActive()) return 0;
  if (Date.now() - lastMissingSeedCheckAt < MISSING_SEED_CHECK_TTL_MS) return 0;
  try {
    const { data, error } = await firestoreAdmin
      .from("newsroom_sources")
      .select("domain")
      .limit(2000);
    if (error) return 0;
    lastMissingSeedCheckAt = Date.now();
    const known = new Set(((data ?? []) as Array<{ domain: string | null }>).map((r) => r.domain));
    const missing = SEED_SOURCES.filter((s) => !known.has(s.domain));
    if (!missing.length) return 0;
    return (await ensureRegistrySeeded(missing)).sources;
  } catch {
    return 0;
  }
}

function isQuotaErr(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === "429" || /429|RESOURCE_EXHAUSTED|Quota exceeded/i.test(String(err.message ?? ""))
  );
}

/** Idempotently install the seed registry. Existing rows are enriched, never overwritten on enabled state. */
export async function ensureRegistrySeeded(
  list: SeedSource[] = SEED_SOURCES,
): Promise<{ sources: number; feeds: number }> {
  try {
    const [{ data: existingSources, error: srcErr }, { data: existingFeeds, error: feedErr }] =
      await Promise.all([
        firestoreAdmin.from("newsroom_sources").select("id, domain").limit(2000),
        firestoreAdmin.from("newsroom_source_feeds").select("id, url").limit(2000),
      ]);

    // Never treat a failed read (e.g. 429 quota exhaustion) as an empty registry.
    if (srcErr || feedErr) {
      const msg = srcErr?.message ?? feedErr?.message ?? "unknown read error";
      console.warn("[intel] ensureRegistrySeeded skipped due to read error:", msg);
      return { sources: 0, feeds: 0 };
    }

    const sourceIdByDomain = new Map<string, string>();
    for (const row of (existingSources ?? []) as Array<{ id?: string; domain?: string | null }>) {
      if (row.domain && row.id) sourceIdByDomain.set(row.domain, row.id);
    }
    const knownFeedUrls = new Set(
      ((existingFeeds ?? []) as Array<{ url?: string | null }>).map((f) => f.url).filter(Boolean),
    );

    let sources = 0;
    let feeds = 0;
    let loggedError = false;
    let quotaHit = false;

    await runConcurrent(list, 8, async (seed) => {
      if (quotaHit) return;
      const existingId = sourceIdByDomain.get(seed.domain);
      const docId = existingId ?? sourceDocId(seed.domain);
      const payload = {
        name: seed.name,
        domain: seed.domain,
        url: seed.url,
        kind: "rss",
        tier: seed.tier ?? 2,
        topics: seed.topics,
        regions: [seed.region],
        country: seed.country,
        category: seed.category,
        reliability: seed.reliability,
        priority: seed.priority,
        official: Boolean(seed.official),
        ...(existingId ? {} : { enabled: true }),
      };

      if (existingId) {
        const { error } = await firestoreAdmin
          .from("newsroom_sources")
          .update(payload)
          .eq("id", existingId);
        if (error) {
          if (isQuotaErr(error)) quotaHit = true;
          if (!loggedError) {
            loggedError = true;
            console.error("[intel] source update failed:", seed.domain, error.message);
          }
          if (quotaHit) return;
        }
      } else {
        const { error } = await firestoreAdmin
          .from("newsroom_sources")
          .upsert({ id: docId, ...payload }, { onConflict: "id" });
        if (!error) {
          sources += 1;
          sourceIdByDomain.set(seed.domain, docId);
        } else {
          if (isQuotaErr(error)) quotaHit = true;
          if (!loggedError) {
            loggedError = true;
            console.error("[intel] source upsert failed:", seed.domain, error.message);
          }
          if (quotaHit) return;
        }
      }

      for (let i = 0; i < seed.feeds.length; i += 1) {
        if (quotaHit) return;
        const f = seed.feeds[i]!;
        if (knownFeedUrls.has(f.url)) continue;
        knownFeedUrls.add(f.url);
        const { error: fErr } = await firestoreAdmin.from("newsroom_source_feeds").upsert(
          {
            id: feedDocId(docId, i, f.url),
            source_id: docId,
            label: f.label,
            url: f.url,
            kind: f.kind,
            enabled: true,
            topics: f.topics ?? seed.topics,
            regions: f.regions ?? [seed.region],
            update_frequency_minutes: f.frequency ?? 60,
          },
          { onConflict: "id" },
        );
        if (!fErr) {
          feeds += 1;
        } else {
          if (isQuotaErr(fErr)) quotaHit = true;
          if (!loggedError) {
            loggedError = true;
            console.error("[intel] feed upsert failed:", f.url, fErr.message);
          }
          if (quotaHit) return;
        }
      }
    });

    if (sources > 0 || feeds > 0) invalidateFeedsCache();
    return { sources, feeds };
  } catch (e) {
    console.error("[intel] ensureRegistrySeeded failed:", e instanceof Error ? e.message : e);
    return { sources: 0, feeds: 0 };
  }
}
