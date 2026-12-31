// Multi-provider web extraction layer (server only).
//
// The newsroom never depends on a single scraping provider. Every page read
// goes through extractUrl(), which picks the cheapest healthy provider,
// validates the quality of what came back, and escalates to the next provider
// only when necessary:
//
//   Jina Reader (primary) -> Crawl4AI (fallback)
//
// Guarantees:
//   - a rate-limited or offline provider is skipped, not retried in a loop
//   - each attempt has a hard timeout, so nothing stalls the pipeline
//   - identical URLs are cached and in-flight requests are shared
//   - providers recover automatically once their circuit cooldown expires
//   - adding another provider means appending one entry to PROVIDERS
//
// Callers get plain text (or null) and never see any of this.

export type ProviderId = "jina" | "crawl4ai";

export type ExtractResult = {
  url: string;
  provider: ProviderId;
  title: string | null;
  text: string;
  publishedAt: string | null;
  fromCache: boolean;
  attempts: Array<{ provider: ProviderId; ok: boolean; ms: number; reason?: string }>;
};

type RawExtract = {
  title?: string | null;
  text: string;
  publishedAt?: string | null;
};

type ProviderDef = {
  id: ProviderId;
  label: string;
  /** Cost rank: lower is preferred when health is equal. */
  rank: number;
  configured: () => boolean;
  /** Max simultaneous in-flight requests for this provider. */
  concurrency: number;
  timeoutMs: number;
  maxAttempts: number;
  run: (url: string, maxChars: number, signal: AbortSignal) => Promise<RawExtract | null>;
};

// ── Tunables ───────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHE = 400;
const MIN_TEXT_CHARS = 400;
/** Response-time ceiling: consistently slower than this counts as degraded. */
const SLOW_MS = 12_000;
/** Consecutive failures before a provider's circuit opens. */
const FAIL_STRIKES = 3;

// ── Health state ───────────────────────────────────────────────────────────

type Health = {
  requests: number;
  successes: number;
  failures: number;
  rateLimits: number;
  totalMs: number;
  strikes: number;
  openUntil: number;
  inFlight: number;
  lastSuccessAt: number;
  lastFailureAt: number;
  lastError: string | null;
};

function blankHealth(): Health {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    rateLimits: 0,
    totalMs: 0,
    strikes: 0,
    openUntil: 0,
    inFlight: 0,
    lastSuccessAt: 0,
    lastFailureAt: 0,
    lastError: null,
  };
}

const health: Record<ProviderId, Health> = {
  jina: blankHealth(),
  crawl4ai: blankHealth(),
};

const failovers: Array<{
  at: number;
  url: string;
  from: ProviderId;
  to: ProviderId;
  reason: string;
}> = [];
let lastProviderUsed: ProviderId | null = null;
let totalExtractions = 0;
let cacheHits = 0;

function logFailover(url: string, from: ProviderId, to: ProviderId, reason: string) {
  failovers.push({ at: Date.now(), url, from, to, reason: reason.slice(0, 200) });
  if (failovers.length > 100) failovers.shift();
  console.warn(`[extract] failover ${from} -> ${to} (${reason.slice(0, 120)}) for ${url}`);
}

/** Exponential circuit cooldown: 30s, 60s, 2m, capped at 5m. */
function openCircuit(id: ProviderId, extraMs = 0) {
  const h = health[id];
  const step = Math.min(h.strikes, 4);
  const backoff = Math.min(30_000 * 2 ** Math.max(0, step - FAIL_STRIKES), 300_000);
  h.openUntil = Date.now() + Math.max(backoff, extraMs);
}

function circuitOpen(id: ProviderId): boolean {
  return Date.now() < health[id].openUntil;
}

function recordSuccess(id: ProviderId, ms: number) {
  const h = health[id];
  h.successes++;
  h.totalMs += ms;
  h.strikes = 0;
  h.openUntil = 0;
  h.lastSuccessAt = Date.now();
  h.lastError = null;
  lastProviderUsed = id;
}

function recordFailure(
  id: ProviderId,
  ms: number,
  reason: string,
  rateLimited = false,
  retryAfterMs = 0,
) {
  const h = health[id];
  h.failures++;
  h.totalMs += ms;
  h.strikes++;
  h.lastFailureAt = Date.now();
  h.lastError = reason.slice(0, 200);
  if (rateLimited) {
    h.rateLimits++;
    // Never hammer a rate-limited provider: park it and route elsewhere.
    openCircuit(id, Math.max(retryAfterMs, 60_000));
  } else if (h.strikes >= FAIL_STRIKES) {
    openCircuit(id);
  }
}

// ── Cache + in-flight dedupe ───────────────────────────────────────────────

type CacheEntry = { at: number; value: ExtractResult };
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<ExtractResult | null>>();

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|igshid|ref_?src)/i.test(p)) u.searchParams.delete(p);
    }
    u.hostname = u.hostname.replace(/^www\./, "").toLowerCase();
    return u.toString().replace(/\/$/, "");
  } catch {
    return raw.trim();
  }
}

function cacheGet(key: string): ExtractResult | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return { ...hit.value, fromCache: true };
}

function cacheSet(key: string, value: ExtractResult) {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

// ── Quality control ────────────────────────────────────────────────────────

const BLOCKED_MARKERS = [
  "enable javascript",
  "access denied",
  "are you a robot",
  "verify you are human",
  "captcha",
  "403 forbidden",
  "404 not found",
  "page not found",
  "subscribe to continue reading",
  "cloudflare",
];

/** A 200 response is not an extraction: judge the body itself. */
export function isUsableExtract(raw: RawExtract | null): { ok: boolean; reason?: string } {
  if (!raw) return { ok: false, reason: "empty response" };
  const text = (raw.text ?? "").replace(/\s+/g, " ").trim();
  if (text.length < MIN_TEXT_CHARS)
    return { ok: false, reason: `content too short (${text.length} chars)` };
  const head = text.slice(0, 600).toLowerCase();
  if (text.length < 1200 && BLOCKED_MARKERS.some((m) => head.includes(m))) {
    return { ok: false, reason: "blocked or error page" };
  }
  const words = text.split(/\s+/).length;
  if (words < 60) return { ok: false, reason: "not enough article text" };
  return { ok: true };
}

// ── Shared helpers ─────────────────────────────────────────────────────────

function extractJsonLdArticleBody(html: string): string | null {
  const blocks = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  let best = "";
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj.articleBody === "string" && obj.articleBody.length > best.length) {
      best = obj.articleBody;
    }
    if (obj["@graph"]) visit(obj["@graph"]);
    if (obj.mainEntity) visit(obj.mainEntity);
  };
  for (const m of blocks) {
    try {
      visit(JSON.parse(m[1]));
    } catch {
      const fallback = m[1].match(/"articleBody"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (fallback?.[1] && fallback[1].length > best.length) {
        best = fallback[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
    }
  }
  const clean = decodeEntities(best).replace(/\s+/g, " ").trim();
  return clean.length >= MIN_TEXT_CHARS ? clean : null;
}

function stripTagsToText(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractHtmlArticleText(html: string): { title: string | null; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : null;

  const jsonLdBody = extractJsonLdArticleBody(html);
  if (jsonLdBody) {
    return { title, text: title ? `${title}\n\n${jsonLdBody}` : jsonLdBody };
  }

  const cleanHtml = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<template[\s\S]*?<\/template>/gi, " ")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, " ");

  const withoutChrome = cleanHtml
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<form[\s\S]*?<\/form>/gi, " ");

  // Prefer the longest <article> or <main> container's paragraph prose.
  const articleBlocks = [
    ...[...withoutChrome.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map((m) => m[1]),
    ...[...withoutChrome.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main>/gi)].map((m) => m[1]),
  ];
  let bestScoped = "";
  for (const block of articleBlocks) {
    const paras = [...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => stripTagsToText(m[1]))
      .filter((p) => p.length >= 35);
    const candidate = paras.length >= 3 ? paras.join("\n\n") : stripTagsToText(block);
    if (candidate.length > bestScoped.length) bestScoped = candidate;
  }
  if (bestScoped.length >= MIN_TEXT_CHARS) {
    return { title, text: title ? `${title}\n\n${bestScoped}` : bestScoped };
  }

  // Fallback for CMS pages without <article>/<main> semantic wrappers: join long <p> paragraphs.
  const allParas = [...withoutChrome.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => stripTagsToText(m[1]))
    .filter((p) => p.length >= 45);
  const paraJoined = allParas.join("\n\n");
  if (paraJoined.length >= MIN_TEXT_CHARS && paraJoined.split(/\s+/).length >= 60) {
    return { title, text: title ? `${title}\n\n${paraJoined}` : paraJoined };
  }

  const deheadered = stripTagsToText(
    withoutChrome.replace(/<header[\s\S]*?<\/header>/gi, " "),
  );
  if (deheadered.length >= MIN_TEXT_CHARS) {
    return { title, text: deheadered };
  }

  return { title, text: stripTagsToText(cleanHtml) };
}

function htmlToText(html: string): { title: string | null; text: string } {
  return extractHtmlArticleText(html);
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

class ProviderError extends Error {
  constructor(
    message: string,
    readonly rateLimited = false,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

function retryAfterMs(res: Response): number {
  const h = res.headers.get("retry-after");
  const secs = h ? Number(h) : NaN;
  return Number.isFinite(secs) ? secs * 1000 : 0;
}

// ── Providers ──────────────────────────────────────────────────────────────

const PROVIDERS: ProviderDef[] = [
  {
    id: "jina",
    label: "Jina Reader",
    rank: 0,
    concurrency: 4,
    timeoutMs: process.env["JINA_API_KEY"] ? 8_000 : 4_500,
    maxAttempts: process.env["JINA_API_KEY"] ? 2 : 1,
    // Jina Reader works keyless; an API key just raises the rate limit.
    configured: () => true,
    run: async (url, maxChars, signal) => {
      const key = process.env["JINA_API_KEY"];
      const headers: Record<string, string> = {
        Accept: "text/plain",
        "X-Return-Format": "markdown",
      };
      if (key) headers["Authorization"] = `Bearer ${key}`;
      const res = await fetch(`https://r.jina.ai/${url}`, { signal, headers });
      if (res.status === 429)
        throw new ProviderError("rate limited (429)", true, retryAfterMs(res));
      if (res.status === 401 || res.status === 402 || res.status === 403)
        throw new ProviderError(
          `auth/access blocked (${res.status})`,
          true,
          key ? 300_000 : 900_000,
        );
      if (!res.ok) throw new ProviderError(`HTTP ${res.status}`);
      const body = await res.text();
      const titleLine = body.match(/^Title:\s*(.+)$/m);
      const published = body.match(/^Published Time:\s*(.+)$/m);
      const text = body
        .replace(/^Title:.*$/m, "")
        .replace(/^URL Source:.*$/m, "")
        .replace(/^Published Time:.*$/m, "")
        .replace(/^Markdown Content:\s*$/m, "")
        .trim()
        .slice(0, maxChars);
      return {
        text,
        title: titleLine ? titleLine[1].trim() : null,
        publishedAt: published ? published[1].trim() : null,
      };
    },
  },
  {
    id: "crawl4ai",
    label: "Crawl4AI",
    rank: 2,
    concurrency: 4,
    timeoutMs: 8_000,
    // One outer attempt: the provider itself retries blocked reads with a
    // browser profile before giving up.
    maxAttempts: 1,
    // With a hosted Crawl4AI endpoint we use it; without one this degrades to
    // a direct fetch + readability strip, which still keeps the newsroom running.
    configured: () => true,
    run: async (url, maxChars, signal) => {
      const base = process.env["CRAWL4AI_BASE_URL"];
      if (base) {
        const key = process.env["CRAWL4AI_API_KEY"];
        const res = await fetch(`${base.replace(/\/$/, "")}/crawl`, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
          },
          body: JSON.stringify({ urls: [url], crawler_config: { cache_mode: "bypass" } }),
        });
        if (res.status === 429)
          throw new ProviderError("rate limited (429)", true, retryAfterMs(res));
        if (!res.ok) throw new ProviderError(`HTTP ${res.status}`);
        const json = (await res.json()) as any;
        const first = Array.isArray(json?.results) ? json.results[0] : (json?.result ?? json);
        const md =
          first?.markdown?.raw_markdown ??
          first?.markdown?.fit_markdown ??
          first?.markdown ??
          first?.cleaned_html ??
          "";
        const asText = typeof md === "string" ? md : "";
        const stripped = /<[a-z][\s\S]*>/i.test(asText) ? htmlToText(asText).text : asText;
        return {
          text: stripped.slice(0, maxChars),
          title: first?.metadata?.title ?? null,
          publishedAt: first?.metadata?.published_time ?? null,
        };
      }

      // Many publishers (monitor.co.ug, kenyans.co.ke) answer 403 to an
      // obvious bot but serve the page to a normal browser profile, so a
      // blocked read is retried once with browser-like headers before the
      // whole chain is declared exhausted.
      const profiles: Array<Record<string, string>> = [
        {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "Cache-Control": "no-cache",
          "Upgrade-Insecure-Requests": "1",
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
          "Sec-Fetch-User": "?1",
          Referer: "https://www.google.com/",
        },
        {
          "User-Agent": "Mozilla/5.0 (compatible; MwenendoBot/1.0; +https://mwenendoafrica.business)",
          Accept: "text/html,application/xhtml+xml",
        },
      ];

      let lastStatus = 0;
      for (const headers of profiles) {
        const res = await fetch(url, { signal, redirect: "follow", headers });
        if (res.status === 429)
          throw new ProviderError("rate limited (429)", true, retryAfterMs(res));
        if (res.ok) {
          const { title, text } = htmlToText(await res.text());
          return { text: text.slice(0, maxChars), title, publishedAt: null };
        }
        lastStatus = res.status;
        // Only a bot-block is worth re-trying with a browser profile.
        if (res.status !== 403 && res.status !== 401 && res.status !== 451) break;
      }
      throw new ProviderError(`HTTP ${lastStatus}`);
    },
  },
];

const byId = new Map(PROVIDERS.map((p) => [p.id, p]));

// ── Concurrency control ────────────────────────────────────────────────────

const waiters: Record<ProviderId, Array<() => void>> = { jina: [], crawl4ai: [] };

async function acquire(p: ProviderDef): Promise<() => void> {
  const h = health[p.id];
  if (h.inFlight >= p.concurrency) {
    await new Promise<void>((resolve) => {
      waiters[p.id].push(resolve);
      // Never queue forever: a stuck slot must not stall the newsroom.
      setTimeout(resolve, p.timeoutMs);
    });
  }
  h.inFlight++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    h.inFlight = Math.max(0, h.inFlight - 1);
    const next = waiters[p.id].shift();
    if (next) next();
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tryProvider(
  p: ProviderDef,
  url: string,
  maxChars: number,
): Promise<{ raw: RawExtract | null; ms: number; reason?: string; rateLimited?: boolean }> {
  let lastReason = "unknown error";
  let rateLimited = false;
  const started = Date.now();

  for (let attempt = 1; attempt <= p.maxAttempts; attempt++) {
    const release = await acquire(p);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), p.timeoutMs);
    const t0 = Date.now();
    try {
      health[p.id].requests++;
      const raw = await p.run(url, maxChars, ac.signal);
      const quality = isUsableExtract(raw);
      if (quality.ok) {
        recordSuccess(p.id, Date.now() - t0);
        return { raw, ms: Date.now() - t0 };
      }
      lastReason = quality.reason ?? "unusable content";
      // Bad content is not a transport failure: escalate, do not retry here.
      recordFailure(p.id, Date.now() - t0, lastReason);
      break;
    } catch (e) {
      const err = e as Error & { rateLimited?: boolean; retryAfterMs?: number };
      const aborted = err.name === "AbortError";
      lastReason = aborted ? `timeout after ${p.timeoutMs}ms` : err.message || String(e);
      const rl = e instanceof ProviderError && e.rateLimited;
      rateLimited = rateLimited || Boolean(rl);
      recordFailure(
        p.id,
        Date.now() - t0,
        lastReason,
        Boolean(rl),
        e instanceof ProviderError ? e.retryAfterMs : 0,
      );
      // Rate limits and auth problems never improve on retry: move on now.
      if (rl) break;
      if (attempt < p.maxAttempts) await sleep(400 * 2 ** (attempt - 1));
    } finally {
      clearTimeout(timer);
      release();
    }
  }

  return { raw: null, ms: Date.now() - started, reason: lastReason, rateLimited };
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Extract readable article text for a URL using the cheapest healthy
 * provider, escalating through the chain until one returns usable content.
 * Returns null only when every provider failed.
 */
export async function extractUrl(
  rawUrl: string,
  opts: { maxChars?: number; force?: boolean } = {},
): Promise<ExtractResult | null> {
  const maxChars = opts.maxChars ?? 8000;
  const trimmedRaw = rawUrl.trim();
  const key = normalizeUrl(trimmedRaw);
  const fetchUrl = /^https?:\/\//i.test(trimmedRaw) ? trimmedRaw : key;
  if (!key) return null;

  if (!opts.force) {
    const cached = cacheGet(key);
    if (cached) {
      cacheHits++;
      return cached;
    }
    // Never send the same URL to two providers at once.
    const pending = inFlight.get(key);
    if (pending) return pending;
  }

  const job = (async (): Promise<ExtractResult | null> => {
    const attempts: ExtractResult["attempts"] = [];
    // Healthy providers first (in cost order), then any parked ones as a last
    // resort, so a fully-degraded chain still gets one honest try each.
    const ordered = [...PROVIDERS].sort((a, b) => a.rank - b.rank);
    const healthy = ordered.filter((p) => p.configured() && !circuitOpen(p.id));
    const parked = ordered.filter((p) => p.configured() && circuitOpen(p.id));
    const chain = [...healthy, ...parked];

    for (let i = 0; i < chain.length; i++) {
      const p = chain[i];
      const { raw, ms, reason } = await tryProvider(p, fetchUrl, maxChars);
      attempts.push({ provider: p.id, ok: Boolean(raw), ms, ...(reason ? { reason } : {}) });
      if (raw) {
        totalExtractions++;
        const result: ExtractResult = {
          url: fetchUrl,
          provider: p.id,
          title: raw.title ?? null,
          text: raw.text,
          publishedAt: raw.publishedAt ?? null,
          fromCache: false,
          attempts,
        };
        cacheSet(key, result);
        return result;
      }
      const next = chain[i + 1];
      if (next) logFailover(fetchUrl, p.id, next.id, reason ?? "failed");
    }
    return null;
  })();

  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}

/** Convenience wrapper for callers that only want the text. */
export async function extractText(url: string, maxChars = 8000): Promise<string | null> {
  const r = await extractUrl(url, { maxChars });
  return r?.text ?? null;
}

/** Batch extraction with URL deduplication and bounded parallelism. */
export async function extractMany(
  urls: string[],
  opts: { maxChars?: number; parallel?: number } = {},
): Promise<Map<string, ExtractResult>> {
  const parallel = opts.parallel ?? 4;
  const unique = [...new Set(urls.map(normalizeUrl).filter(Boolean))];
  const out = new Map<string, ExtractResult>();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(parallel, unique.length) }, async () => {
      while (cursor < unique.length) {
        const u = unique[cursor++];
        const r = await extractUrl(u, { maxChars: opts.maxChars ?? 8000 });
        if (r) out.set(u, r);
      }
    }),
  );
  return out;
}

export type ProviderHealth = {
  id: ProviderId;
  label: string;
  role: "primary" | "fallback";
  status: "healthy" | "degraded" | "rate_limited" | "offline" | "unconfigured";
  detail: string;
  requests: number;
  successes: number;
  failures: number;
  rate_limits: number;
  success_rate: number;
  avg_response_ms: number;
  in_flight: number;
  cooldown_seconds_remaining: number;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string | null;
};

export type ExtractionHealthReport = {
  providers: ProviderHealth[];
  current_provider: ProviderId | null;
  total_extractions: number;
  cache_hits: number;
  cached_urls: number;
  in_flight_urls: number;
  fallback_count: number;
  recent_failovers: Array<{
    at: string;
    url: string;
    from: ProviderId;
    to: ProviderId;
    reason: string;
  }>;
  server_now: string;
};

export function extractionHealth(): ExtractionHealthReport {
  const providers = PROVIDERS.map((p): ProviderHealth => {
    const h = health[p.id];
    const calls = h.successes + h.failures;
    const avg = calls ? Math.round(h.totalMs / calls) : 0;
    const cooldown = circuitOpen(p.id) ? Math.ceil((h.openUntil - Date.now()) / 1000) : 0;
    const rate = calls ? h.successes / calls : 1;

    let status: ProviderHealth["status"];
    let detail: string;
    if (!p.configured()) {
      status = "unconfigured";
      detail = "No credentials configured, so this provider is skipped.";
    } else if (cooldown > 0 && h.rateLimits > 0 && Date.now() - h.lastFailureAt < 10 * 60_000) {
      status = "rate_limited";
      detail = `Rate limited. Traffic is routed to the next provider; retries resume in about ${cooldown}s.`;
    } else if (cooldown > 0) {
      status = "offline";
      detail = `Repeated failures (${h.strikes}). Paused for about ${cooldown}s, then it retries automatically.`;
    } else if (calls >= 4 && (rate < 0.7 || avg > SLOW_MS)) {
      status = "degraded";
      detail =
        avg > SLOW_MS
          ? `Responding slowly (${avg}ms average).`
          : `Only ${Math.round(rate * 100)}% of requests are usable.`;
    } else {
      status = "healthy";
      detail = calls ? "Responding normally." : "Ready, no requests yet.";
    }

    return {
      id: p.id,
      label: p.label,
      role: p.rank === 0 ? "primary" : "fallback",
      status,
      detail,
      requests: h.requests,
      successes: h.successes,
      failures: h.failures,
      rate_limits: h.rateLimits,
      success_rate: Math.round(rate * 100),
      avg_response_ms: avg,
      in_flight: h.inFlight,
      cooldown_seconds_remaining: cooldown,
      last_success_at: h.lastSuccessAt ? new Date(h.lastSuccessAt).toISOString() : null,
      last_failure_at: h.lastFailureAt ? new Date(h.lastFailureAt).toISOString() : null,
      last_error: h.lastError,
    };
  });

  return {
    providers,
    current_provider: lastProviderUsed,
    total_extractions: totalExtractions,
    cache_hits: cacheHits,
    cached_urls: cache.size,
    in_flight_urls: inFlight.size,
    fallback_count: failovers.length,
    recent_failovers: failovers
      .slice(-12)
      .reverse()
      .map((f) => ({ ...f, at: new Date(f.at).toISOString() })),
    server_now: new Date().toISOString(),
  };
}

/** Clears circuits so an admin can re-probe every provider immediately. */
export function resetExtractionCircuits() {
  for (const id of Object.keys(health) as ProviderId[]) {
    health[id].strikes = 0;
    health[id].openUntil = 0;
    health[id].lastError = null;
  }
}

/** Live probe used by the admin monitor's "Test providers" action. */
export async function probeProviders(
  testUrl = "https://example.com",
): Promise<Array<{ provider: ProviderId; ok: boolean; ms: number; reason?: string }>> {
  const results: Array<{ provider: ProviderId; ok: boolean; ms: number; reason?: string }> = [];
  for (const p of PROVIDERS) {
    if (!p.configured()) {
      results.push({ provider: p.id, ok: false, ms: 0, reason: "not configured" });
      continue;
    }
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), p.timeoutMs);
    try {
      const raw = await p.run(testUrl, 2000, ac.signal);
      const ok = Boolean(raw && raw.text.trim().length > 20);
      results.push({
        provider: p.id,
        ok,
        ms: Date.now() - t0,
        ...(ok ? {} : { reason: "no content" }),
      });
      if (ok) {
        health[p.id].strikes = 0;
        health[p.id].openUntil = 0;
        health[p.id].lastError = null;
      }
    } catch (e) {
      results.push({
        provider: p.id,
        ok: false,
        ms: Date.now() - t0,
        reason: (e as Error).message || "failed",
      });
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}

export function extractionProviderIds(): ProviderId[] {
  return PROVIDERS.map((p) => p.id);
}

export function hasProvider(id: ProviderId): boolean {
  return byId.has(id);
}
