// Real-Time News Signals engine.
//
// Continuously monitors ONLY the enabled/approved newsroom sources, cross-checks
// them against approved aggregators (NewsNow, Feedly, BuzzSumo) for discovery,
// clusters duplicate reports of the same event into one signal, scores momentum,
// newsworthiness and a blended AI confidence, and records everything into
// newsroom_signals. Signals are never published directly: commissioning routes
// a signal into the News Source Intake/Desk workflow where fact-checking and
// verification remain mandatory.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { isBannedFeedUrl } from "./banned-sources";
import {
  aiJsonOptional,
  domainOf,
  fetchFeed,
  googleNews,
  clusterKeyFor,
  isAggregatorUrl,
  heuristicsFirst,
  type FeedItem,
  backgroundTriageAi,
} from "./ai.server";

import { fingerprint, isDuplicate } from "./dedupe";
import { loadSourceRegistry } from "./source-registry.server";
import type { NewsroomConfig } from "./config";

type Candidate = {
  title: string;
  url: string;
  domain: string;
  sourceName: string;
  publishedAt: string | null;
  region: string;
  topic: string;
  tier: number;
  /** Aggregator that surfaced this item (discovery only, never a source). */
  via: string | null;
  snippet: string;
};

type Cluster = {
  key: string;
  lead: Candidate;
  items: Candidate[];
  domains: string[];
  aggregators: string[];
  sourceCount: number;
  bestTier: number;
  newestAt: number | null;
};

/** Approved aggregators. Discovery + cross-check only, never cited as a source. */
const AGGREGATOR_FEEDS: Array<{ name: string; url: string; region: string }> = [
  {
    name: "NewsNow",
    url: "https://www.newsnow.co.uk/h/World+News/Africa/Kenya?type=rss",
    region: "KE",
  },
  { name: "NewsNow", url: "https://www.newsnow.co.uk/h/World+News?type=rss", region: "WORLD" },
  {
    name: "NewsNow",
    url: "https://www.newsnow.co.uk/h/Business+&+Finance?type=rss",
    region: "WORLD",
  },
  {
    name: "Feedly",
    url: "https://cloud.feedly.com/v3/mixes/contents?streamId=topic%2Fkenya&count=20&hours=8",
    region: "KE",
  },
  {
    name: "Feedly",
    url: "https://cloud.feedly.com/v3/mixes/contents?streamId=topic%2Fbreaking-news&count=20&hours=8",
    region: "WORLD",
  },
];

const BREAKING_HINTS = [
  "breaking",
  "announces",
  "announced",
  "statement",
  "confirmed",
  "resigns",
  "arrested",
  "killed",
  "ruling",
  "court",
  "protest",
  "suspended",
  "launches",
  "wins",
  "dies",
  "emergency",
  "crash",
  "strike",
  "budget",
  "inflation",
];

function tsOf(value: string | null): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

function hoursAgo(ts: number | null): number {
  if (!ts) return 12;
  return Math.max(0, (Date.now() - ts) / 3_600_000);
}

/** Enabled publishers only. A disabled source never reaches the pipeline. */
async function enabledPublisherFeeds() {
  const [{ publishers }, { data }] = await Promise.all([
    loadSourceRegistry(),
    firestoreAdmin
      .from("newsroom_sources")
      .select("name, domain, url, kind, tier, regions, topics, enabled")
      .eq("enabled", true)
      .order("tier", { ascending: true })
      .limit(120),
  ]);

  const rows = (data ?? []) as Array<{
    name?: string | null;
    domain?: string | null;
    url?: string | null;
    kind?: string | null;
    tier?: number | null;
    regions?: string[] | null;
    topics?: string[] | null;
  }>;

  const allowed = new Set(publishers.map((p) => p.domain));
  return {
    allowed,
    rows: rows
      .map((r) => ({
        name: (r.name || r.domain || "").trim(),
        domain: (r.domain || domainOf(r.url ?? "") || "").replace(/^www\./, "").toLowerCase(),
        url: r.url ?? null,
        kind: (r.kind ?? "").toLowerCase(),
        tier: Number(r.tier ?? 3),
        region: (r.regions?.[0] ?? "WORLD").toUpperCase(),
        topic: (r.topics?.[0] ?? "general").toLowerCase(),
      }))
      .filter((r) => r.domain),
  };
}

function toCandidate(
  i: FeedItem,
  meta: {
    region: string;
    topic: string;
    tier: number;
    via: string | null;
    sourceName?: string;
    publisherDomain?: string;
  },
): Candidate | null {
  const url = String(i.url ?? "");
  if (!url || isBannedFeedUrl(url)) return null;
  const isAgg = isAggregatorUrl(url);
  const resolvedDomain = !isAgg
    ? domainOf(url)
    : i.sourceUrl && !isAggregatorUrl(i.sourceUrl)
      ? domainOf(i.sourceUrl)
      : (meta.publisherDomain ?? "").toLowerCase().replace(/^www\./, "");
  if (!resolvedDomain) return null;
  if (isAgg && isBannedFeedUrl(`https://${resolvedDomain}`)) return null;
  const title = String(i.title ?? "").trim();
  if (title.length < 24) return null;
  return {
    title: title.slice(0, 300),
    url,
    domain: resolvedDomain,
    sourceName: meta.sourceName || i.source || resolvedDomain,
    publishedAt: i.publishedAt ?? null,
    region: meta.region,
    topic: meta.topic,
    tier: meta.tier,
    via: meta.via,
    snippet: (i.snippet ?? "").slice(0, 400),
  };
}

async function harvestPublishers(): Promise<{
  candidates: Candidate[];
  allowed: Set<string>;
  monitored: number;
}> {
  const { allowed, rows } = await enabledPublisherFeeds();
  const targets = rows.slice(0, 40);

  const jobs = targets.map(async (r) => {
    const out: Candidate[] = [];
    // Direct feed when the source exposes one, otherwise a site-scoped news query.
    if (r.url && /rss|feed|xml|atom/i.test(r.url)) {
      const items = await fetchFeed(r.url).catch(() => []);
      for (const i of items.slice(0, 12)) {
        const c = toCandidate(i, {
          region: r.region,
          topic: r.topic,
          tier: r.tier,
          via: null,
          sourceName: r.name,
          publisherDomain: r.domain,
        });
        if (c) out.push(c);
      }
    }
    if (out.length < 4) {
      const items = await googleNews({
        query: `site:${r.domain}`,
        region: r.region,
        withinHours: 8,
      }).catch(() => []);
      for (const i of items.slice(0, 10)) {
        const c = toCandidate(i, {
          region: r.region,
          topic: r.topic,
          tier: r.tier,
          via: null,
          sourceName: r.name,
          publisherDomain: r.domain,
        });
        if (c) out.push(c);
      }
    }
    return out.filter((c) => allowed.has(c.domain) || c.domain.endsWith(r.domain));
  });

  const candidates = (await Promise.all(jobs)).flat();
  return { candidates, allowed, monitored: targets.length };
}

async function fetchFeedlyMix(url: string): Promise<FeedItem[]> {
  try {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) return [];
    const j = (await r.json()) as { items?: Array<Record<string, any>> };
    return (j.items ?? []).map((it) => ({
      title: String(it.title ?? ""),
      url: String(it.canonicalUrl ?? it.alternate?.[0]?.href ?? ""),
      source: String(it.origin?.title ?? ""),
      publishedAt: it.published ? new Date(Number(it.published)).toISOString() : null,
      snippet: String(it.summary?.content ?? "")
        .replace(/<[^>]+>/g, "")
        .slice(0, 400),
    }));
  } catch {
    return [];
  }
}

/** Aggregators + BuzzSumo (when a key exists). Discovery/cross-check only. */
async function harvestAggregators(): Promise<Candidate[]> {
  const jobs = AGGREGATOR_FEEDS.map(async (a) => {
    const items = a.url.includes("feedly.com")
      ? await fetchFeedlyMix(a.url)
      : await fetchFeed(a.url).catch(() => []);
    return items
      .slice(0, 25)
      .map((i) => toCandidate(i, { region: a.region, topic: "general", tier: 3, via: a.name }))
      .filter(Boolean) as Candidate[];
  });

  const buzzKey = process.env["BUZZSUMO_API_KEY"];
  if (buzzKey) {
    jobs.push(
      (async () => {
        try {
          const r = await fetch(
            `https://api.buzzsumo.com/search/articles.json?q=kenya&num_days=1&api_key=${encodeURIComponent(buzzKey)}`,
          );
          if (!r.ok) return [];
          const j = (await r.json()) as { results?: Array<Record<string, any>> };
          return (j.results ?? [])
            .slice(0, 25)
            .map((it) =>
              toCandidate(
                {
                  title: String(it.title ?? ""),
                  url: String(it.url ?? ""),
                  source: String(it.domain_name ?? ""),
                  publishedAt: it.published_date
                    ? new Date(Number(it.published_date) * 1000).toISOString()
                    : null,
                  snippet: "",
                },
                { region: "KE", topic: "general", tier: 3, via: "BuzzSumo" },
              ),
            )
            .filter(Boolean) as Candidate[];
        } catch {
          return [];
        }
      })(),
    );
  }

  return (await Promise.all(jobs)).flat();
}

function buildClusters(
  publisherItems: Candidate[],
  aggregatorItems: Candidate[],
  allowed: Set<string>,
): Cluster[] {
  const map = new Map<string, Cluster>();

  const add = (c: Candidate) => {
    const key = clusterKeyFor(c.title);
    if (!key) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        lead: c,
        items: [c],
        domains: c.via ? [] : [c.domain],
        aggregators: c.via ? [c.via] : [],
        sourceCount: c.via ? 0 : 1,
        bestTier: c.via ? 9 : c.tier,
        newestAt: tsOf(c.publishedAt),
      });
      return;
    }
    if (!existing.items.some((x) => x.url === c.url)) existing.items.push(c);
    if (c.via) {
      if (!existing.aggregators.includes(c.via)) existing.aggregators.push(c.via);
    } else {
      if (!existing.domains.includes(c.domain)) existing.domains.push(c.domain);
      existing.sourceCount = existing.domains.length;
      existing.bestTier = Math.min(existing.bestTier, c.tier);
      // Always keep an approved publisher as the canonical lead/link.
      if (existing.lead.via) existing.lead = c;
    }
    const ts = tsOf(c.publishedAt);
    if (ts && (!existing.newestAt || ts > existing.newestAt)) existing.newestAt = ts;
  };

  for (const c of publisherItems) add(c);
  // Aggregator hits only strengthen or trace back to approved sources.
  for (const c of aggregatorItems) {
    if (map.has(clusterKeyFor(c.title)) || allowed.has(c.domain)) add(c);
  }

  return [...map.values()].filter((c) => c.sourceCount >= 1);
}

/** Deterministic confidence before AI: independence, tier, recency, cross-checks. */
function heuristicConfidence(c: Cluster): number {
  let score = 32;
  score += Math.min(30, (c.sourceCount - 1) * 12);
  if (c.bestTier <= 1) score += 14;
  else if (c.bestTier === 2) score += 8;
  const age = hoursAgo(c.newestAt);
  if (age <= 2) score += 14;
  else if (age <= 6) score += 9;
  else if (age <= 12) score += 4;
  score += Math.min(8, c.aggregators.length * 4);
  const t = c.lead.title.toLowerCase();
  if (BREAKING_HINTS.some((h) => t.includes(h))) score += 6;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function heuristicMomentum(c: Cluster): number {
  const age = hoursAgo(c.newestAt);
  const recency = age <= 1 ? 30 : age <= 3 ? 24 : age <= 6 ? 16 : age <= 12 ? 8 : 2;
  return Math.max(0, Math.min(100, 25 + c.sourceCount * 11 + recency + c.aggregators.length * 3));
}

/**
 * One real-time pass: harvest enabled sources + aggregators, cluster, score,
 * upsert signals, and inject only the strongest as leads.
 */
export async function runIntelligenceScan(cfg: NewsroomConfig) {
  const icfg = cfg.intelligence;
  if (!icfg?.enabled) return { skipped: "disabled" as const };

  const [{ candidates: pubItems, allowed, monitored }, aggItems] = await Promise.all([
    harvestPublishers(),
    harvestAggregators().catch(() => [] as Candidate[]),
  ]);

  if (!pubItems.length) return { monitored, candidates: 0, clusters: 0, signals: 0, injected: 0 };

  const clusters = buildClusters(pubItems, aggItems, allowed)
    .sort((a, b) => {
      const d = heuristicConfidence(b) - heuristicConfidence(a);
      return d !== 0 ? d : (b.newestAt ?? 0) - (a.newestAt ?? 0);
    })
    .slice(0, 26);

  // Existing Mwenendo coverage, so we can flag genuine gaps and avoid duplicates.
  const since = new Date(Date.now() - 10 * 864e5).toISOString();
  const [{ data: leadRows }, { data: postRows }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_leads")
      .select("title, url, title_fingerprint")
      .gte("discovered_at", since)
      .limit(600),
    firestoreAdmin.from("news_posts").select("title").gte("created_at", since).limit(400),
  ]);
  const knownUrls = new Set(
    ((leadRows ?? []) as any[]).map((r) => String(r.url ?? "")).filter(Boolean),
  );
  const knownPrints = new Set(
    ((leadRows ?? []) as any[]).map((r) => r.title_fingerprint).filter(Boolean) as string[],
  );
  const coverage = [
    ...((leadRows ?? []) as any[]).map((r) => String(r.title ?? "")),
    ...((postRows ?? []) as any[]).map((r) => String(r.title ?? "")),
  ].filter(Boolean);

  // Confidence-based escalation: the rules already settle the obvious cases at
  // both ends (weak clusters stay signals, strongly corroborated breaking
  // clusters score themselves). Only the genuinely ambiguous middle band, and
  // at most a dozen of them, is worth paying an editor model for.
  const AMBIGUOUS_LOW = 45;
  const AMBIGUOUS_HIGH = 88;
  const aiTargets = !backgroundTriageAi()
    ? []
    : clusters
        .map((c, i) => ({ c, i, heur: heuristicConfidence(c) }))
        .filter((t) => !heuristicsFirst() || (t.heur >= AMBIGUOUS_LOW && t.heur < AMBIGUOUS_HIGH))
        .slice(0, 12);

  const scored = !aiTargets.length
    ? { items: [] as any[] }
    : await aiJsonOptional<{
        items: Array<{
          index: number;
          title: string;
          summary: string;
          topic: string;
          region: string;
          kind: string;
          momentum: number;
          newsworthiness: number;
          coverage_gap: boolean;
          breaking: boolean;
          rationale: string;
          angle: string;
        }>;
      }>({
        name: "score_realtime_signals",
        tier: "lite",
        maxTokens: 3000,
        system: `You are the Mwenendo real-time signals desk. You are shown clusters of very recent reports from APPROVED news sources and must judge which represent genuinely important developing stories.

Score each on:
- momentum 0-100: speed of development, number of independent outlets, breaking-news character.
- newsworthiness 0-100: business and economic significance, how many consumers, workers, businesses or investors it affects, money at stake, youth relevance, source credibility, geographic relevance (Kenya first, then Africa, then world), uniqueness. A quiet development with major economic consequences outranks a loud corporate announcement, and a story with no business or money angle scores below 30 however dramatic it is.
- coverage_gap: true only when Mwenendo's existing coverage list clearly does NOT already contain this story.

Hard rules:
- Aggregators are discovery aids, never sources. Judge the original publisher.
- Reject celebrity noise, gossip, promotion, recycled explainers and anything outside business, money, markets, companies, work, technology and the economy.
- Do not treat every announcement as news: ask what is genuinely new, who it affects and what it costs or earns them.
- Single-source, unverified or rumour-level claims keep momentum below 70.
- kind: breaking | official | trend | developing | gap.
- angle: the reader-value angle Mwenendo should pursue, written as an angle not a topic, naming what it means for people's money, jobs or businesses.
- Never use an em dash.`,
        user: `Mwenendo EXISTING COVERAGE (do not duplicate):\n${
          coverage
            .slice(0, 40)
            .map((t) => `- ${t.slice(0, 110)}`)
            .join("\n") || "- (none)"
        }\n\nSIGNAL CLUSTERS:\n${aiTargets
          .map(
            ({ c: s, i }) =>
              `[${i}] ${s.lead.title}\nSources (${s.sourceCount}): ${s.domains.slice(0, 6).join(", ")}${s.aggregators.length ? `\nSurfaced via: ${s.aggregators.join(", ")}` : ""}\nRegion hint: ${s.lead.region} · Topic hint: ${s.lead.topic}\nPublished: ${s.lead.publishedAt ?? "recent"}\nURL: ${s.lead.url}\n${s.lead.snippet ? `Snippet: ${s.lead.snippet.slice(0, 220)}` : ""}`,
          )
          .join("\n\n")}`,

        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  index: { type: "number" },
                  title: { type: "string" },
                  summary: { type: "string" },
                  topic: { type: "string" },
                  region: { type: "string" },
                  kind: { type: "string" },
                  momentum: { type: "number" },
                  newsworthiness: { type: "number" },
                  coverage_gap: { type: "boolean" },
                  breaking: { type: "boolean" },
                  rationale: { type: "string" },
                  angle: { type: "string" },
                },
                required: [
                  "index",
                  "title",
                  "summary",
                  "topic",
                  "region",
                  "kind",
                  "momentum",
                  "newsworthiness",
                  "coverage_gap",
                  "breaking",
                  "rationale",
                  "angle",
                ],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
      }).catch(() => ({ items: [] as any[] }));

  type ScoredItem = NonNullable<typeof scored>["items"][number];
  const byIndex = new Map<number, ScoredItem>();
  for (const it of scored?.items ?? []) byIndex.set(it.index, it);

  // Rate guard on auto-injection only. Signals themselves are never throttled.
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { count: recentInjected } = await firestoreAdmin
    .from("newsroom_signals")
    .select("id", { count: "exact", head: true })
    .eq("status", "converted")
    .gte("detected_at", hourAgo);
  let budget = Math.max(0, (icfg.max_realtime_leads_per_hour ?? 4) - (recentInjected ?? 0));

  const holdSeconds = cfg.review_hold_seconds ?? 0;
  const seen = new Set<string>();
  let signals = 0;
  const upsertErrors: string[] = [];
  let injected = 0;

  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const ai = byIndex.get(i);
    const title = (ai?.title || c.lead.title).slice(0, 300);
    const print = fingerprint(title);
    if (seen.has(print)) continue;
    seen.add(print);

    const duplicate =
      knownUrls.has(c.lead.url) || knownPrints.has(print) || isDuplicate(title, coverage);
    const heur = heuristicConfidence(c);
    const confidence = ai
      ? Math.round(0.45 * heur + 0.55 * Math.max(0, Math.min(100, ai.newsworthiness)))
      : heur;
    const momentum = ai
      ? Math.round(Math.max(0, Math.min(100, ai.momentum)))
      : heuristicMomentum(c);
    const newsworthiness = ai ? Math.round(Math.max(0, Math.min(100, ai.newsworthiness))) : heur;
    const coverageGap = !duplicate && (ai ? Boolean(ai.coverage_gap) : true);

    const row = {
      signal_key: c.key,
      kind:
        ai?.kind ||
        (BREAKING_HINTS.some((h) => title.toLowerCase().includes(h)) ? "breaking" : "developing"),
      label: (ai?.topic || c.lead.topic || "general").slice(0, 80),
      title,
      summary: (ai?.summary || c.lead.snippet || "").slice(0, 1200),
      url: c.lead.url,
      domain: c.lead.domain,
      topic: (ai?.topic || c.lead.topic || "general").slice(0, 60),
      region: (ai?.region || c.lead.region || "WORLD").toUpperCase().slice(0, 20),
      momentum,
      newsworthiness,
      confidence,
      source_count: Math.max(1, c.sourceCount),
      published_at: c.newestAt ? new Date(c.newestAt).toISOString() : null,
      last_seen_at: new Date().toISOString(),
      coverage_gap: coverageGap,
      aggregators: c.aggregators as never,
      sources: c.items
        .filter((it) => !it.via)
        .slice(0, 10)
        .map((it) => ({
          domain: it.domain,
          name: it.sourceName,
          url: it.url,
          title: it.title,
          published_at: it.publishedAt,
        })) as never,
      rationale: (
        ai?.rationale ||
        `${c.sourceCount} approved source${c.sourceCount === 1 ? "" : "s"} reporting${c.aggregators.length ? `, cross-checked via ${c.aggregators.join(", ")}` : ""}.`
      ).slice(0, 600),
      status: duplicate ? "covered" : "detected",
    };

    const { data: upserted, error: upsertError } = await firestoreAdmin
      .from("newsroom_signals")
      .upsert(row as never, { onConflict: "signal_key" })
      .select("id, lead_id")
      .maybeSingle();
    if (upsertError) {
      // A silently swallowed write here froze the signals board for days.
      console.error("[intelligence] signal upsert failed", upsertError.message);
      upsertErrors.push(upsertError.message);
      continue;
    }
    signals++;

    const signalId = (upserted?.id as string | undefined) ?? null;
    const alreadyLead = Boolean(upserted?.lead_id);

    const strong =
      !duplicate &&
      !alreadyLead &&
      coverageGap &&
      budget > 0 &&
      momentum >= (icfg.min_momentum_to_inject ?? 70) &&
      confidence >= 70 &&
      c.sourceCount >= 2;

    if (strong && signalId) {
      const { data: inserted } = await firestoreAdmin
        .from("newsroom_leads")
        .insert({
          cluster_key: c.key,
          title_fingerprint: print,
          title,
          url: c.lead.url,
          domain: c.lead.domain,
          source_tier: c.bestTier <= 2 ? 2 : 3,
          topic: row.topic,
          region: row.region,
          format_slug: ai?.breaking ? "news-story" : cfg.default_format,
          content_type: ai?.breaking ? "breaking" : "developing",
          summary: row.summary,
          angle: ai?.angle ?? null,
          priority: ai?.breaking ? 5 : 4,
          risk_flags: c.sourceCount >= 2 ? [] : ["single_source"],
          status: "discovered",
          origin: "intelligence",
          needs_review: holdSeconds !== 0,
          review_hold_until:
            holdSeconds > 0 ? new Date(Date.now() + holdSeconds * 1000).toISOString() : null,
          review_reason:
            holdSeconds === 0
              ? null
              : `Real-time signal (confidence ${confidence}) ${row.rationale}`.slice(0, 300),
          signals: c.items
            .filter((it) => !it.via)
            .map((it) => ({ source: it.domain, url: it.url, title: it.title })) as never,
        } as never)
        .select("id")
        .maybeSingle();

      const leadId = (inserted?.id as string | undefined) ?? null;
      if (leadId) {
        injected++;
        budget--;
        await firestoreAdmin
          .from("newsroom_signals")
          .update({ status: "converted", lead_id: leadId } as never)
          .eq("id", signalId);
        await firestoreAdmin.from("newsroom_events").insert({
          lead_id: leadId,
          stage: "discover",
          level: "info",
          message:
            `Injected by real-time signals, confidence ${confidence}, ${c.sourceCount} approved sources. ${row.rationale}`.slice(
              0,
              400,
            ),
          payload: {
            confidence,
            momentum,
            newsworthiness,
            sources: c.domains,
            aggregators: c.aggregators,
          } as never,
        } as never);
      }
    }
  }

  return {
    monitored,
    candidates: pubItems.length,
    clusters: clusters.length,
    signals,
    injected,
    ...(upsertErrors.length ? { write_errors: upsertErrors.slice(0, 3) } : {}),
  };
}

/**
 * Commission a signal: it goes into the News Source Intake/Desk workflow with
 * its original source links preserved. Never publishes directly.
 */
export async function promoteSignalToLead(signalId: string, _cfg: NewsroomConfig) {
  const { data: sig } = await firestoreAdmin
    .from("newsroom_signals")
    .select("*")
    .eq("id", signalId)
    .maybeSingle();
  if (!sig) throw new Error("Signal not found");
  const s = sig as Record<string, any>;
  if (s.lead_id) return { lead_id: s.lead_id as string, already: true };

  const sources: Array<Record<string, any>> = Array.isArray(s.sources) ? s.sources : [];
  const urls = Array.from(
    new Set(
      [s.url, ...sources.map((x) => x?.url)].filter(
        (u): u is string => typeof u === "string" && !!u,
      ),
    ),
  ).slice(0, 8);

  const notes = [
    `Real-time signal: ${s.title}`,
    s.summary ? `\n${s.summary}` : "",
    s.rationale ? `\nWhy it matters: ${s.rationale}` : "",
    `\nConfidence ${s.confidence ?? 0}% · momentum ${s.momentum} · ${s.source_count ?? (sources.length || 1)} approved source(s).`,
    sources.length
      ? `\nSources:\n${sources.map((x) => `- ${x.name ?? x.domain}: ${x.url ?? ""}`).join("\n")}`
      : "",
    "\nVerification is mandatory before publication.",
  ].join("");

  const { submitManualIntake } = await import("./intake.server");
  const { results } = await submitManualIntake({
    urls,
    notes,
    note: s.rationale ? String(s.rationale).slice(0, 400) : undefined,
    breaking: String(s.kind ?? "") === "breaking",
    mode: "single_story",
    meta: { source_name: String(s.domain ?? "real-time signal") } as never,
    process: true,
  });

  const leadId = results[0]?.lead_id ?? null;
  await firestoreAdmin
    .from("newsroom_signals")
    .update({ status: leadId ? "converted" : "detected", lead_id: leadId } as never)
    .eq("id", signalId);

  return { lead_id: leadId, already: false };
}
