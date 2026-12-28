// Autonomous Newsroom — wide-net discovery engine (server only).
//
// Architecture:
//   Full approved-source pool (rotated, scanned in parallel)
//     + topical/regional sweeps
//     + cross-cycle story-cluster memory (emerging-story detection)
//   → clustering (duplicates ENRICH a story, they never shrink output)
//   → intelligence ranking
//   → wide-net editorial triage (publication qualification happens later,
//     in Research → Verify → Score)
//   → leads
//
// Everything is time-boxed and every source scan is recorded so the Source
// Monitor dashboard can show exactly what the engine did.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import {
  aiJson,
  backgroundTriageAi,
  bingNews,
  heuristicsFirst,
  clusterKeyFor,
  domainOf,
  fetchFeed,
  googleNews,
  isAggregatorUrl,
  type FeedItem,
} from "./ai.server";
import { fingerprint, isDuplicate, similarity } from "./dedupe";
import { isObviousJunk } from "./heuristics";
import {
  businessRelevance,
  BUSINESS_RELEVANCE_FLOOR,
  AUTOMATION_PRINCIPLE_PROMPT,
  BEAT_MAP_PROMPT,
  ANGLE_PROMPT,
  beatQueries,
} from "./editorial-brain";
import { buildEditorialMemory } from "./learning.server";
import { deskRelevance } from "./african-angle";
import { isBannedFeedUrl } from "./banned-sources";

import { DEFAULT_CONFIG, discoveryTuning, freshnessHours, type NewsroomConfig } from "./config";

export type SourceRow = {
  id: string;
  name: string;
  domain: string;
  url: string | null;
  kind: string;
  tier: number;
  topics: string[];
  regions: string[];
  enabled: boolean;
  last_fetched_at: string | null;
  consecutive_failures: number | null;
};

export type ScanOutcome = {
  id: string;
  domain: string;
  name: string;
  status: "ok" | "empty" | "error" | "skipped";
  items: number;
  reason?: string;
};

type Candidate = FeedItem & {
  topic: string;
  region: string;
  tier: number;
  sourceId: string | null;
  outletDomain: string;
};

type Cluster = {
  key: string;
  title: string;
  topic: string;
  region: string;
  items: Candidate[];
  domains: Set<string>;
  sourceIds: Set<string>;
  bestTier: number;
  newestAt: number;
  /** Cross-cycle memory. */
  priorCycles: number;
  priorMentions: number;
  emerging: boolean;
  score: number;
};

/** Run `fn` over `items` with bounded concurrency and a wall-clock deadline. */
async function pool<T, R>(
  items: T[],
  concurrency: number,
  deadline: number,
  fn: (item: T) => Promise<R>,
): Promise<{ results: R[]; skipped: T[] }> {
  const results: R[] = [];
  const skipped: T[] = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, () =>
    (async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        if (Date.now() > deadline) {
          skipped.push(items[i]);
          continue;
        }
        try {
          results.push(await fn(items[i]));
        } catch {
          /* individual failures are captured by the caller's fn */
        }
      }
    })(),
  );
  await Promise.all(workers);
  return { results, skipped };
}

// ── Source scanning ────────────────────────────────────────────────────────

async function loadSourcePool(): Promise<SourceRow[]> {
  const { data } = await firestoreAdmin
    .from("newsroom_sources")
    .select(
      "id, name, domain, url, kind, tier, topics, regions, enabled, last_fetched_at, consecutive_failures",
    )
    .eq("enabled", true)
    .order("last_fetched_at", { ascending: true, nullsFirst: true })
    .limit(4000);
  return ((data ?? []) as SourceRow[]).filter((s) => s.kind !== "social");
}

/** Back-off window for a source that keeps failing (never permanent). */
function cooldownMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(6 * 3600_000, 5 * 60_000 * 2 ** Math.min(failures, 6));
}

/**
 * Scan one approved source. Feed sources are read directly; every other
 * approved outlet is scanned through a site-scoped news query so the whole
 * pool contributes, not just the handful that publish RSS.
 */
async function scanSource(
  src: SourceRow,
  hours: number,
): Promise<{ outcome: ScanOutcome; items: Candidate[] }> {
  const region = (src.regions?.[0] ?? "WORLD").toUpperCase();
  const topic = src.topics?.[0] ?? "economy";
  const collect = (raw: FeedItem[]): Candidate[] =>
    raw
      .filter((it) => it.title && it.title.trim().length > 15)
      .slice(0, 14)
      .map((it) => ({
        ...it,
        topic,
        region,
        tier: src.tier,
        sourceId: src.id,
        outletDomain: src.domain,
      }));

  try {
    let rawItems: FeedItem[] = [];
    if (["rss", "atom", "json"].includes(src.kind) && src.url) {
      rawItems = await fetchFeed(src.url);
    }
    if (!rawItems.length) {
      rawItems = await googleNews({
        query: `site:${src.domain}`,
        region,
        withinHours: Math.max(hours, 12),
      });
    }
    const hasDirect = rawItems.some((it) => !isAggregatorUrl(it.url));
    if (!hasDirect) {
      const bingItems = await bingNews({ query: `site:${src.domain}`, limit: 12, gate: false });
      const matching = bingItems.filter((it) => {
        const d = domainOf(it.url);
        return Boolean(d && (d === src.domain || d.endsWith(`.${src.domain}`)));
      });
      if (matching.length) rawItems = [...matching, ...rawItems];
    }
    // Place direct publisher links ahead of aggregator wrappers so cluster leads keep real URLs.
    rawItems.sort((a, b) => Number(isAggregatorUrl(a.url)) - Number(isAggregatorUrl(b.url)));
    const items = collect(rawItems);
    return {
      outcome: {
        id: src.id,
        domain: src.domain,
        name: src.name,
        status: items.length ? "ok" : "empty",
        items: items.length,
      },
      items,
    };
  } catch (e) {
    return {
      outcome: {
        id: src.id,
        domain: src.domain,
        name: src.name,
        status: "error",
        items: 0,
        reason: e instanceof Error ? e.message : String(e),
      },
      items: [],
    };
  }
}

const SCAN_WRITE_INTERVAL_MS = 60 * 60_000;
const lastScanWriteAt = new Map<string, number>();
const lastScanStatus = new Map<string, ScanOutcome["status"]>();

/** Persist per-source scan health (throttled for unchanged healthy/empty scans). */
async function recordScans(outcomes: ScanOutcome[]) {
  if (isFirestoreQuotaCooldownActive() || !outcomes.length) return;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const toWrite = outcomes.filter((o) => {
    if (o.status === "error") return true;
    const prevStatus = lastScanStatus.get(o.id);
    const lastWrite = lastScanWriteAt.get(o.id) ?? 0;
    return prevStatus !== o.status || nowMs - lastWrite >= SCAN_WRITE_INTERVAL_MS;
  });
  if (!toWrite.length) return;
  await Promise.all(
    toWrite.map((o) => {
      if (isFirestoreQuotaCooldownActive()) return Promise.resolve();
      lastScanStatus.set(o.id, o.status);
      lastScanWriteAt.set(o.id, nowMs);
      return firestoreAdmin
        .from("newsroom_sources")
        .update({
          last_fetched_at: now,
          last_status: o.status,
          last_error: o.status === "error" ? (o.reason ?? "scan failed").slice(0, 300) : null,
          items_found: o.items,
          consecutive_failures: o.status === "error" ? 1 : 0,
        } as never)
        .eq("id", o.id);
    }),
  );
}

// ── Clustering ─────────────────────────────────────────────────────────────

function tsOf(item: Candidate): number {
  const t = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

/**
 * Group candidates into stories. Near-duplicate headlines from different
 * outlets are merged into the SAME cluster — extra coverage strengthens a
 * lead instead of removing it.
 */
function buildClusters(candidates: Candidate[]): Cluster[] {
  const clusters: Cluster[] = [];
  const byKey = new Map<string, Cluster>();

  for (const item of candidates) {
    const key = clusterKeyFor(item.title);
    let cluster = byKey.get(key);
    if (!cluster) {
      cluster = clusters.find((c) => similarity(c.title, item.title) >= 0.6) ?? undefined;
    }
    if (!cluster) {
      cluster = {
        key,
        title: item.title,
        topic: item.topic,
        region: item.region,
        items: [],
        domains: new Set<string>(),
        sourceIds: new Set<string>(),
        bestTier: item.tier,
        newestAt: 0,
        priorCycles: 0,
        priorMentions: 0,
        emerging: false,
        score: 0,
      };
      clusters.push(cluster);
      byKey.set(key, cluster);
    }
    if (cluster.items.some((i) => i.url === item.url)) continue;
    cluster.items.push(item);
    cluster.domains.add(item.outletDomain);
    if (item.sourceId) cluster.sourceIds.add(item.sourceId);
    cluster.bestTier = Math.min(cluster.bestTier, item.tier);
    cluster.newestAt = Math.max(cluster.newestAt, tsOf(item));
    // Prefer the most descriptive headline as the cluster title.
    if (item.title.length > cluster.title.length && item.tier <= cluster.bestTier) {
      cluster.title = item.title;
    }
    byKey.set(clusterKeyFor(item.title), cluster);
  }
  return clusters;
}

const LOCAL_REGIONS = new Set(["KE", "KEN", "KENYA", "EA", "EAC"]);

/** Words that mark a fast-moving development worth jumping the queue for. */
const BREAKING_PATTERNS =
  /\b(breaking|just in|urgent|dies|killed|resigns?|sacked|arrested|charged|explosion|crash|fire outbreak|protest|shutdown|state of emergency|court orders?|ruling|verdict|announces?|unveils?|launches?|suspends?|bans?|recalls?|strike|curfew|evacuat|emergency|death toll|manhunt|impeach)\b/i;

/** Kenyan government / state-agency signals — always high public interest. */
const OFFICIAL_PATTERNS =
  /\b(state house|ruto|cabinet secretary|principal secretary|parliament|senate|national assembly|treasury|central bank of kenya|cbk|kra|iebc|ipoa|dci|nps|ministry of|county government|governor|judiciary|high court|supreme court|kenya power|knec|tsc|nhif|sha|epra)\b/i;

export function isBreakingCluster(c: {
  title: string;
  region: string;
  items: Array<{ snippet?: string | null }>;
}): boolean {
  const text = `${c.title} ${c.items?.[0]?.snippet ?? ""}`;
  return BREAKING_PATTERNS.test(text) || OFFICIAL_PATTERNS.test(text);
}

/**
 * Intelligence ranking, Mwenendo edition: business relevance first, then
 * freshness, credibility, corroboration, developing-story momentum and
 * geography.
 *
 * Kenya is the home desk: local stories carry a decisive weight so national
 * developments are never crowded out by higher-volume international wires.
 * A cluster with no business, money or economy signal is pushed to the floor
 * however loud it is, because it is not a Mwenendo story.
 */
function scoreCluster(c: Cluster, hours: number): number {
  const ageHours = Math.max(0, (Date.now() - c.newestAt) / 3600_000);
  const freshness = Math.max(0, 20 - (ageHours / Math.max(hours, 1)) * 20);
  const credibility = (5 - Math.min(c.bestTier, 4)) * 9;
  const corroboration = Math.min(c.domains.size, 6) * 11;
  const momentum = Math.min(c.priorCycles, 4) * 7 + Math.min(c.priorMentions, 8) * 2;
  const local = LOCAL_REGIONS.has(String(c.region).toUpperCase());
  const geo = local ? 30 : 0;
  const text = `${c.title} ${c.items[0]?.snippet ?? ""}`;
  const relevance = businessRelevance(
    `${text} ${c.items
      .slice(1, 5)
      .map((i) => i.snippet ?? "")
      .join(" ")}`,
  );
  // Business relevance is the gate, not a tiebreak.
  const business = Math.round(relevance.score * 60);
  const offBeat = relevance.score < BUSINESS_RELEVANCE_FLOOR ? -70 : 0;
  // Global copy with no African reader angle is not worth Mwenendo's capacity.
  const noAfricanAngle = deskRelevance({
    title: c.title,
    summary: c.items[0]?.snippet ?? "",
    region: c.region,
  }).keep
    ? 0
    : -60;

  const breaking = BREAKING_PATTERNS.test(text) ? (local ? 22 : 10) : 0;

  const official = local && OFFICIAL_PATTERNS.test(text) ? 14 : 0;
  const depth = Math.min(c.items.length, 8) * 2;
  const hasDirectArticle = c.items.some((it) => {
    if (!it.url || isAggregatorUrl(it.url)) return false;
    try {
      return new URL(it.url).pathname.replace(/\/+$/, "").length > 1;
    } catch {
      return false;
    }
  });
  const bestSnippetLen = Math.max(
    0,
    ...c.items.map((it) => String(it.snippet ?? "").trim().length),
  );
  const readability =
    hasDirectArticle && bestSnippetLen >= 60
      ? 15
      : !hasDirectArticle && bestSnippetLen < 40
        ? -18
        : 0;
  return (
    freshness +
    credibility +
    corroboration +
    momentum +
    geo +
    breaking +
    official +
    depth +
    business +
    offBeat +
    noAfricanAngle +
    readability
  );
}

export type TriageItem = {
  index: number;
  newsworthy: boolean;
  reason: string;
  topic: string;
  format: string;
  content_type: string;
  angle: string;
  summary: string;
  priority: number;
  risk_flags: string[];
};

/**
 * Free, deterministic discovery triage. Used when the connected Mwenendo Media
 * agent owns triage: the rules keep obvious junk and off-beat material out, and
 * the agent makes the editorial judgement afterwards through the triage tools.
 * No AI call, so no AI credits are spent in the background.
 */
const AFRICAN_BUSINESS_OUTLETS =
  /(businessdailyafrica|kenyanwallstreet|nairametrics|techcabal|theeastafrican|capitalfm\.co\.ke|nation\.africa|businessday\.ng|disrupt-africa|moneyweb|businesslive|techpoint)/i;

function ruleTriage(ranked: Cluster[]): TriageItem[] {
  return ranked.map((c, index) => {
    const text = `${c.title} ${c.items[0]?.snippet ?? ""}`;
    const relevance = businessRelevance(
      `${text} ${c.items
        .slice(1, 5)
        .map((i) => i.snippet ?? "")
        .join(" ")}`,
    );
    const local = LOCAL_REGIONS.has(String(c.region).toUpperCase());
    const breaking = BREAKING_PATTERNS.test(text);
    const angled = deskRelevance({
      title: c.title,
      summary: c.items[0]?.snippet ?? "",
      region: c.region,
    });
    // Dedicated African business outlets are on the beat by definition: their
    // stories are never thrown out just for lacking money keywords.
    const trustedBeat = [...c.domains].some((d) => AFRICAN_BUSINESS_OUTLETS.test(String(d)));
    const newsworthy =
      (relevance.score >= BUSINESS_RELEVANCE_FLOOR || trustedBeat) &&
      !isObviousJunk(c.title) &&
      angled.keep;

    const priority = Math.max(
      1,
      Math.min(
        5,
        1 +
          (local ? 1 : 0) +
          (breaking ? 1 : 0) +
          (c.domains.size >= 3 ? 1 : 0) +
          (relevance.score >= 0.6 ? 1 : 0),
      ),
    );
    return {
      index,
      newsworthy,
      reason: newsworthy
        ? `Passes the business relevance rules (${relevance.reason}). Awaiting the agent's editorial judgement.`
        : !angled.keep
          ? `Outside Mwenendo's remit: ${angled.reason}.`
          : `Outside the business remit on the rules (${relevance.reason}).`,

      topic: c.topic,
      format: breaking ? "news-story" : "news-story",
      content_type: breaking ? "breaking" : c.emerging ? "developing" : "standard",
      angle: c.title,
      summary: (c.items[0]?.snippet ?? c.title).slice(0, 400),
      priority,
      risk_flags: [] as string[],
    };
  });
}

/**
 * Cross-cycle memory: several small signals about the same story across
 * different cycles/sources indicate something bigger is developing.
 */
async function applyClusterMemory(clusters: Cluster[]) {
  const keys = clusters.map((c) => c.key);
  if (!keys.length) return;
  const { data } = await firestoreAdmin
    .from("newsroom_story_clusters")
    .select("cluster_key, mentions, cycles, domains")
    .in("cluster_key", keys);
  const prior = new Map(
    (
      (data ?? []) as Array<{ cluster_key: string; mentions: number; cycles: number; domains: any }>
    ).map((r) => [r.cluster_key, r]),
  );
  const nowIso = new Date().toISOString();
  const rows = clusters.map((c) => {
    const p = prior.get(c.key);
    const priorDomains: string[] = Array.isArray(p?.domains) ? (p!.domains as string[]) : [];
    c.priorCycles = p?.cycles ?? 0;
    c.priorMentions = p?.mentions ?? 0;
    const domains = Array.from(new Set([...priorDomains, ...c.domains]));
    c.emerging = c.priorCycles >= 1 && domains.length > (priorDomains.length || 0);
    return {
      cluster_key: c.key,
      title: c.title.slice(0, 300),
      topic: c.topic,
      region: c.region,
      mentions: (p?.mentions ?? 0) + c.items.length,
      cycles: (p?.cycles ?? 0) + 1,
      domains: domains as never,
      momentum: 0,
      last_seen_at: nowIso,
    };
  });
  await firestoreAdmin
    .from("newsroom_story_clusters")
    .upsert(rows as never, { onConflict: "cluster_key" });
}

/** Least-covered topics first, based on recently published stories. */
async function orderTopicsByCoverage(topics: string[]): Promise<string[]> {
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_leads")
      .select("topic")
      .in("status", ["published", "monitoring", "correction"])
      .order("published_at", { ascending: false })
      .limit(60);
    const counts: Record<string, number> = {};
    for (const r of (data ?? []) as { topic?: string | null }[]) {
      const t = String(r.topic ?? "").toLowerCase();
      if (t) counts[t] = (counts[t] ?? 0) + 1;
    }
    return topics
      .map((t, i) => ({ t, i, c: counts[t.toLowerCase()] ?? 0 }))
      .sort((a, b) => (a.c === b.c ? a.i - b.i : a.c - b.c))
      .map((x) => x.t);
  } catch {
    return topics;
  }
}

// ── Discovery ──────────────────────────────────────────────────────────────

export type DiscoveryStats = Record<string, unknown>;

export async function runWideNetDiscovery(
  cfg: NewsroomConfig,
  opts: { deadlineMs?: number; minLeads?: number } = {},
): Promise<DiscoveryStats> {
  const tuning = discoveryTuning(cfg);
  const deadline = Date.now() + (opts.deadlineMs ?? tuning.scan_budget_ms);
  const hours = freshnessHours(cfg.freshness);
  const allTopics = cfg.topics.length ? cfg.topics : DEFAULT_CONFIG.topics;
  // Rotate under-covered desks (entertainment, sport, climate…) to the front so
  // the sweep slice never keeps starving the same categories.
  const topics = (
    cfg.topic_coverage_enabled === false ? allTopics : await orderTopicsByCoverage(allTopics)
  ).slice(0, 8);
  const regions = (cfg.regions.length ? cfg.regions : ["WORLD"]).slice(0, 4);

  const allSources = await loadSourcePool();
  const now = Date.now();
  const cooling: SourceRow[] = [];
  const eligible = allSources.filter((s) => {
    const wait = cooldownMs(s.consecutive_failures ?? 0);
    const last = s.last_fetched_at ? Date.parse(s.last_fetched_at) : 0;
    if (wait && last && now - last < wait) {
      cooling.push(s);
      return false;
    }
    return Boolean(s.domain);
  });
  const batch = eligible.slice(0, tuning.sources_per_cycle);

  // 1. Scan the rotating slice of the approved pool in parallel …
  const scan = await pool(batch, tuning.max_parallel_scans, deadline, (s) => scanSource(s, hours));
  const outcomes = scan.results.map((r) => r.outcome);
  const candidates: Candidate[] = scan.results.flatMap((r) => r.items);

  // 2. … alongside broad topical/regional sweeps (catches stories from
  //    approved outlets that were not in this cycle's rotation).
  //
  //    Kenya runs FIRST and always: a fixed home-desk sweep across the
  //    Mwenendo beats, business, the economy, markets, companies, money and
  //    policy with a fiscal or regulatory consequence, on top of the rotating
  //    topic grid. Missing a major Kenyan business story is the one failure
  //    mode we cannot accept.
  const KENYA_QUERIES = [
    "Kenya business news",
    "Kenya economy",
    "Kenya inflation CPI",
    "Central Bank of Kenya interest rate",
    "Nairobi Securities Exchange",
    "Kenya company results earnings",
    "Kenya shilling exchange rate",
    "Kenya taxes KRA revenue",
    "Kenya public debt Treasury budget",
    "Kenya banking fintech",
    "Kenya startups funding",
    "Kenya manufacturing agriculture exports",
    "Kenya energy fuel prices EPRA",
    "Kenya real estate infrastructure investment",
  ];
  const sweeps: Array<{ topic: string; region: string; query: string }> = [];
  for (const q of KENYA_QUERIES) sweeps.push({ topic: "african-economy", region: "KE", query: q });

  // 1b. Taxonomy-driven sweeps. Queries are built from the shelves that are
  //     actually thin right now, using the live subcategory cues rather than a
  //     hard-coded keyword list. This looks harder in neglected corners of the
  //     publication; whether anything is worth writing is still decided later,
  //     on the story's own merit.
  try {
    const { getCoverageModel, discoveryTargets } = await import("./coverage-model.server");
    const { subsectionsFor, sectionFor } = await import("@/lib/news-taxonomy");
    const model = await getCoverageModel();
    for (const target of discoveryTargets(model, 12, 3)) {
      const node = target.subsection
        ? subsectionsFor(target.category, target.section).find((s) => s.slug === target.subsection)
        : sectionFor(target.category, target.section);
      const cues = (node?.cues ?? []).slice(0, 3);
      const terms = cues.length ? cues : [target.label.toLowerCase()];
      for (const term of terms.slice(0, 2)) {
        sweeps.push({ topic: target.category, region: "KE", query: `Kenya ${term}` });
      }
      sweeps.push({ topic: target.category, region: "AF", query: `Africa ${terms[0]}` });
    }
  } catch {
    // Coverage is an optimisation, never a dependency: the sweep runs anyway.
  }

  for (const topic of topics) {
    // The bare beat slug ("money", "hustle") is a useless search term. The
    // editorial brain carries real ideation queries for every beat.
    const queries = beatQueries([topic]);
    const beat = topic.replace(/-/g, " ");
    const homeQueries = queries.length ? queries.slice(0, 3) : [`Kenya ${beat} business`];
    for (const q of homeQueries) sweeps.push({ topic, region: "KE", query: q });
    for (const region of regions) {
      const q = queries[0] ?? `${beat} business`;
      sweeps.push({
        topic,
        region,
        query:
          region === "AF" ? `Africa ${q.replace(/^Kenya\s+/i, "")}` : q.replace(/^Kenya\s+/i, ""),
      });
    }
  }

  const sweepRes = await pool(sweeps, tuning.max_parallel_scans, deadline, async (s) => {
    const items = await googleNews({ query: s.query, region: s.region, withinHours: hours });
    return items.slice(0, 14).map((it) => ({
      ...it,
      topic: s.topic === "kenya" ? "african-economy" : s.topic,
      region: s.region,
      tier: 3,
      sourceId: null,
      outletDomain: domainOf(it.url),
    }));
  });

  const approved = new Map(allSources.map((s) => [s.domain.toLowerCase(), s]));
  const matchSource = (d: string) => {
    const dom = d.toLowerCase().replace(/^www\./, "");
    if (!dom) return null;
    if (approved.has(dom)) return approved.get(dom)!;
    for (const [key, src] of approved) if (dom.endsWith(`.${key}`)) return src;
    return null;
  };
  const matchSourceByName = (name: string | null | undefined) => {
    const clean = String(name ?? "")
      .trim()
      .toLowerCase();
    if (!clean || clean.length < 3) return null;
    return (
      allSources.find((s) => s.name.trim().toLowerCase() === clean) ??
      allSources.find((s) => {
        const sName = s.name.trim().toLowerCase();
        return sName.length >= 5 && (clean.includes(sName) || sName.includes(clean));
      }) ??
      null
    );
  };
  for (const item of sweepRes.results.flat()) {
    if (!item.url || isBannedFeedUrl(item.url)) continue;
    const isAgg = isAggregatorUrl(item.url);
    const resolvedDomain = !isAgg
      ? item.outletDomain
      : item.sourceUrl && !isAggregatorUrl(item.sourceUrl)
        ? domainOf(item.sourceUrl)
        : "";
    const src = matchSource(resolvedDomain) ?? (isAgg ? matchSourceByName(item.source) : null);
    if (!src) continue; // unapproved/uncredited outlet never enters the pipeline
    candidates.push({ ...item, tier: src.tier, sourceId: src.id, outletDomain: src.domain });
  }

  await recordScans(outcomes).catch(() => undefined);

  const scanStats = {
    sources_total: allSources.length,
    sources_scanned: outcomes.length,
    sources_ok: outcomes.filter((o) => o.status === "ok").length,
    sources_empty: outcomes.filter((o) => o.status === "empty").length,
    sources_failed: outcomes.filter((o) => o.status === "error").length,
    sources_skipped: scan.skipped.length + cooling.length,
    skip_reasons: {
      cooling_down: cooling.length,
      out_of_budget: scan.skipped.length,
      not_in_rotation: Math.max(0, eligible.length - batch.length),
    },
    sweeps: sweeps.length,
    items: candidates.length,
    scanned_at: new Date().toISOString(),
  };

  if (!candidates.length) {
    return { ...scanStats, clusters: 0, duplicates: 0, shortlisted: 0, rejected: 0 };
  }

  // 3. Cluster (duplicates enrich) + cross-cycle momentum.
  const clusters = buildClusters(candidates);
  await applyClusterMemory(clusters).catch(() => undefined);

  // 4. Compare against existing coverage: known stories enrich existing leads,
  //    genuinely new ones continue to triage.
  const seenSince = new Date(Date.now() - 14 * 864e5).toISOString();
  const [{ data: leadRows }, { data: postRows }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_leads")
      .select("id, cluster_key, title, title_fingerprint, status, signals, priority")
      .gte("discovered_at", seenSince)
      .limit(800),
    firestoreAdmin.from("news_posts").select("title").gte("created_at", seenSince).limit(400),
  ]);
  const leads = (leadRows ?? []) as Array<{
    id: string;
    cluster_key: string;
    title: string;
    title_fingerprint: string | null;
    status: string;
    signals: any;
    priority: number | null;
  }>;
  const leadByKey = new Map(leads.map((l) => [l.cluster_key, l]));
  const leadPrints = new Map(
    leads.filter((l) => l.title_fingerprint).map((l) => [l.title_fingerprint as string, l]),
  );
  const publishedTitles = ((postRows ?? []) as any[])
    .map((r) => String(r.title ?? ""))
    .filter(Boolean);

  const fresh: Cluster[] = [];
  const enrich: Array<{ lead: (typeof leads)[number]; cluster: Cluster }> = [];
  let duplicates = 0;
  let junked = 0;
  for (const c of clusters) {
    // Free junk filter — horoscopes, listicles, promos and betting never reach
    // the paid intake editor.
    if (heuristicsFirst() && isObviousJunk(c.title, c.items[0]?.snippet ?? "")) {
      junked++;
      continue;
    }
    const existing =
      leadByKey.get(c.key) ??
      leadPrints.get(fingerprint(c.title)) ??
      leads.find((l) => similarity(l.title, c.title) >= 0.62);
    if (existing) {
      duplicates++;
      enrich.push({ lead: existing, cluster: c });
      continue;
    }
    if (isDuplicate(c.title, publishedTitles)) {
      duplicates++;
      continue;
    }
    fresh.push(c);
  }

  // Enrichment: extra outlets covering a story we already hold strengthen it.
  // Runs in parallel and stands down when the clock is nearly out: intake
  // (creating new leads) always matters more than strengthening old ones.
  let enriched = 0;
  if (Date.now() < deadline) {
    const updates = enrich
      .slice(0, 20)
      .filter(({ lead }) => ["discovered", "shortlisted", "researching"].includes(lead.status))
      .map(({ lead, cluster }) => {
        const existingSignals = Array.isArray(lead.signals) ? lead.signals : [];
        const known = new Set(existingSignals.map((s: any) => String(s?.url ?? "")));
        const additions = cluster.items
          .filter((i) => i.url && !known.has(i.url))
          .slice(0, 6)
          .map((i) => ({
            title: i.title,
            url: i.url,
            source: i.source ?? i.outletDomain,
            published_at: i.publishedAt,
            ...(i.snippet ? { snippet: i.snippet.slice(0, 600) } : {}),
            corroboration: true,
          }));
        return { lead, cluster, existingSignals, additions };
      })
      .filter((u) => u.additions.length > 0);
    enriched = updates.length;
    await Promise.all(
      updates.map((u) =>
        firestoreAdmin
          .from("newsroom_leads")
          .update({
            signals: [...u.existingSignals, ...u.additions].slice(0, 24) as never,
            priority: Math.min(5, (u.lead.priority ?? 3) + (u.cluster.domains.size >= 3 ? 1 : 0)),
          } as never)
          .eq("id", u.lead.id),
      ),
    ).catch(() => undefined);
  }

  if (!fresh.length) {
    return {
      ...scanStats,
      clusters: clusters.length,
      duplicates: duplicates + junked,
      enriched,
      shortlisted: 0,
      rejected: 0,
    };
  }

  for (const c of fresh) c.score = scoreCluster(c, hours) + (c.emerging ? 12 : 0);
  // The per-cycle target never drops below what the daily article cap still
  // needs (passed in as minLeads), so supply can always meet the day's plan.
  const target = Math.max(cfg.min_leads_per_cycle ?? 5, opts.minLeads ?? 5, 5);
  const hardMax = Math.max(cfg.max_leads_per_discovery ?? 12, target);
  // Only the strongest candidates are worth an AI opinion: the rest would be
  // rejected anyway and each one costs prompt tokens.
  const triageCap = Math.min(tuning.triage_batch, Math.max(hardMax * 2, 12));
  const ranked = fresh.sort((a, b) => b.score - a.score).slice(0, triageCap);

  const memory = await buildEditorialMemory(
    cfg.learning_enabled !== false,
    cfg.intelligence?.analytics_learning_enabled !== false,
  );

  // 5. Wide-net triage — DISCOVERY qualification only. Strict verification and
  //    publication scoring happen later (Research → Verify → Score).
  //    When the connected agent owns triage, this stage runs on free rules and
  //    the agent makes the editorial judgement through the triage tools.
  const triage: { items: TriageItem[] } = !backgroundTriageAi()
    ? { items: ruleTriage(ranked) }
    : await aiJson<{
        items: TriageItem[];
      }>({
        name: "emit_triage",
        // Mechanical, templated judgement: always runs on the cheapest model.
        routine: true,
        tier: "lite",
        maxTokens: 3000,
        system: `You are the intake editor of Mwenendo, a modern African business publication. ${AUTOMATION_PRINCIPLE_PROMPT}

Your ONLY job at this stage is to decide whether a candidate is worth INVESTIGATING as a BUSINESS story. Verification, fact-checking and publication scoring happen later, so cast a wide net inside the business remit, and a hard line outside it.

${BEAT_MAP_PROMPT}

Mark newsworthy = true when a story genuinely touches money, business, the economy, markets, companies, work, entrepreneurship, technology and AI in business, consumer costs, regulation with commercial consequences, or African business and investment. Include quiet developments with real economic implications, not just loud ones.

Mark newsworthy = false for anything outside that remit (sport, celebrity, crime, human interest, lifestyle) unless it carries a genuine and material business or economic angle, and for clear junk: horoscopes, listicles and quizzes, advertising and promotions, betting promos, adult content, spam, duplicated aggregation with nothing new, and content with no factual claim${cfg.allow_opinion ? "" : ". Also reject pure opinion columns"}.

Do NOT reject a story for being unverified, single-sourced, small, early or complex; flag it instead. Do NOT treat every corporate or government announcement as publishable: ask whether it is actually important, who it affects, what its business or economic significance is, and what is genuinely new.

${ANGLE_PROMPT}

For each item return:
- topic: one of ${cfg.topics.join(", ")}.
- format: news-story | explainer | analysis | brief | live-update.
- content_type: breaking | developing | standard | feature.
- angle: the strongest reader-value angle in one sentence, written as an angle and not a topic. Prefer "CBK cuts rates: what it means for your loan and your savings" over "CBK changes interest rates".
- summary: two factual sentences. Never invent details.
- priority: 1 (low) to 5 (urgent) weighing audience impact, money at stake, how many people it touches, youth relevance, originality and economic significance. Breaking alone does not make a 5; a quiet development with major economic implications can be one.
- risk_flags: any of ${cfg.high_risk_categories.join(", ")} that apply, else empty.${memory.briefing ? `\n\n${memory.briefing}` : ""}`,

        user: ranked
          .map(
            (c, i) =>
              `#${i}\nHeadline: ${c.title}\nOutlets (${c.domains.size}): ${Array.from(c.domains).join(", ")}\nBest source tier: ${c.bestTier}\nRegion: ${c.region}\nSuggested topic: ${c.topic}\nMomentum: seen in ${c.priorCycles + 1} scan cycles, ${c.items.length} reports${c.emerging ? " (EMERGING — spreading across sources)" : ""}\nSnippet: ${c.items[0]?.snippet?.slice(0, 300) ?? ""}`,
          )
          .join("\n\n"),
        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  index: { type: "number" },
                  newsworthy: { type: "boolean" },
                  reason: { type: "string" },
                  topic: { type: "string" },
                  format: { type: "string" },
                  content_type: { type: "string" },
                  angle: { type: "string" },
                  summary: { type: "string" },
                  priority: { type: "number" },
                  risk_flags: { type: "array", items: { type: "string" } },
                },
                required: [
                  "index",
                  "newsworthy",
                  "reason",
                  "topic",
                  "format",
                  "content_type",
                  "angle",
                  "summary",
                  "priority",
                  "risk_flags",
                ],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
      }).catch(() => ({ items: [] as TriageItem[] }));

  const byIndex = new Map(triage.items.map((t) => [t.index, t]));
  const holdSeconds = cfg.review_hold_seconds ?? 0;
  const keptTitles: string[] = [];
  const contributions = new Map<string, number>();
  let shortlisted = 0;
  let rejected = 0;

  // Pass 1 — decide, with no database round trips. The keep/reject decisions
  // depend on each other (dedupe against this cycle, hard cap), so they stay
  // sequential; they are pure computation and cost no wall clock.
  type PlannedLead = {
    c: Cluster;
    keep: boolean;
    repeats: boolean;
    reason: string;
    row: Record<string, unknown>;
  };
  const planned: PlannedLead[] = [];
  for (let i = 0; i < ranked.length; i++) {
    const c = ranked[i];
    const t = byIndex.get(i);
    if (!t) continue;
    // Never repeat ourselves just to hit the target.
    const repeats = isDuplicate(c.title, keptTitles);
    const keep = t.newsworthy && !repeats && shortlisted < hardMax;
    if (!keep && rejected >= 12) continue; // keep the rejection log meaningful

    const flags = new Set<string>(t.risk_flags ?? []);
    if (c.domains.size < (cfg.require_min_independent_sources ?? 2)) flags.add("single_source");
    if (c.emerging) flags.add("developing_story");

    // ── Breaking fast-path ────────────────────────────────────────────────
    // A significant Kenyan development enters the pipeline immediately instead
    // of sitting out the manual review hold. This skips the WAIT only — every
    // downstream stage (Research → Verify → Fact-check → Score) still runs in
    // full, so nothing unverified can reach publication.
    const isLocal = LOCAL_REGIONS.has(String(c.region).toUpperCase());
    const fastTrack =
      keep &&
      isLocal &&
      (t.content_type === "breaking" || Math.round(t.priority || 3) >= 5 || isBreakingCluster(c));
    if (fastTrack) flags.add("fast_tracked");

    const holdUntil =
      keep && holdSeconds > 0 && !fastTrack
        ? new Date(Date.now() + holdSeconds * 1000).toISOString()
        : null;
    const primary =
      c.items.find((i) => !isAggregatorUrl(i.url) && String(i.snippet ?? "").trim().length >= 60) ??
      c.items.find((i) => !isAggregatorUrl(i.url)) ??
      c.items[0];

    if (keep) {
      shortlisted++;
      keptTitles.push(c.title);
      for (const id of c.sourceIds) contributions.set(id, (contributions.get(id) ?? 0) + 1);
    } else {
      rejected++;
    }

    planned.push({
      c,
      keep,
      repeats,
      reason: t.reason,
      row: {
        cluster_key: c.key,
        title_fingerprint: fingerprint(c.title),
        title: c.title.slice(0, 300),
        url: primary?.url ?? null,
        domain: primary?.outletDomain ?? domainOf(primary?.url ?? ""),
        source_tier: c.bestTier,
        topic: t.topic || c.topic,
        region: c.region,
        format_slug: t.format || cfg.default_format,
        content_type: fastTrack
          ? t.content_type === "developing"
            ? "developing"
            : "breaking"
          : t.content_type || "standard",
        summary: t.summary,
        angle: t.angle,
        priority: fastTrack
          ? 5
          : Math.max(1, Math.min(5, Math.round(t.priority || 3) + (c.emerging ? 1 : 0))),
        risk_flags: Array.from(flags),
        status: keep ? "discovered" : "rejected",
        needs_review: keep && holdSeconds !== 0 && !fastTrack,
        review_hold_until: holdUntil,

        review_reason: keep
          ? fastTrack
            ? "Breaking Kenyan development — fast-tracked into research (verification unchanged)"
            : holdSeconds < 0
              ? "Awaiting editor decision"
              : holdSeconds > 0
                ? `New lead — auto-advances in ${holdSeconds}s unless an editor acts`
                : null
          : (repeats ? "Repeat of another lead in this cycle" : t.reason)?.slice(0, 300),
        signals: c.items.slice(0, 10).map((it) => ({
          title: it.title,
          url: it.url,
          source: it.source ?? it.outletDomain,
          published_at: it.publishedAt,
          ...(it.snippet ? { snippet: it.snippet.slice(0, 600) } : {}),
        })),
      },
    });
  }

  // Pass 2 — write. These leads are independent of one another, so the inserts
  // and their bookkeeping run in parallel instead of one round trip at a time.
  // That is what used to push discovery past its slice of the cycle.
  await Promise.all(
    planned.map(async ({ c, keep, repeats, reason, row }) => {
      const { data: inserted } = await firestoreAdmin
        .from("newsroom_leads")
        .insert(row as never)
        .select("id")
        .maybeSingle();
      if (!inserted?.id) return;
      const leadId = inserted.id as string;
      await Promise.all([
        keep
          ? firestoreAdmin
              .from("newsroom_story_clusters")
              .update({ status: "lead", lead_id: leadId } as never)
              .eq("cluster_key", c.key)
          : Promise.resolve(),
        firestoreAdmin.from("newsroom_events").insert({
          lead_id: leadId,
          stage: "discover",
          level: keep ? "info" : "warn",
          message: keep
            ? `${c.domains.size} source${c.domains.size === 1 ? "" : "s"} · tier ${c.bestTier}${c.emerging ? " · emerging story" : ""} — ${holdSeconds === 0 ? "shortlisted" : `queued for review${holdSeconds < 0 ? "" : ` (${holdSeconds}s)`}`}`
            : `Rejected at intake: ${repeats ? "repeat of another lead" : reason}`,
          payload: {
            outlets: Array.from(c.domains),
            best_tier: c.bestTier,
            score: Math.round(c.score),
            emerging: c.emerging,
            reports: c.items.length,
          } as never,
        } as never),
      ]);
    }),
  ).catch(() => undefined);

  // Credit the sources that actually produced leads (learning signal + dashboard).
  if (!isFirestoreQuotaCooldownActive()) {
    await Promise.all(
      Array.from(contributions.entries())
        .filter(([, n]) => n > 0)
        .map(async ([id, n]) => {
          if (isFirestoreQuotaCooldownActive()) return;
          const src = allSources.find((s) => s.id === id);
          await firestoreAdmin
            .from("newsroom_sources")
            .update({ leads_contributed: n } as never)
            .eq("id", id)
            .then(() => src);
        }),
    ).catch(() => undefined);
  }

  const topContributors = Array.from(
    candidates.reduce(
      (m, c) => m.set(c.outletDomain, (m.get(c.outletDomain) ?? 0) + 1),
      new Map<string, number>(),
    ),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([domain, items]) => ({ domain, items }));

  return {
    ...scanStats,
    clusters: clusters.length,
    emerging: fresh.filter((c) => c.emerging).length,
    duplicates: duplicates + junked,
    enriched,
    triaged: ranked.length,
    shortlisted,
    rejected,
    discovered: shortlisted + rejected,
    target,
    top_contributors: topContributors,
  };
}
