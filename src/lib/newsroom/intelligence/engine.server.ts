// Mwenendo Story Discovery & News Intelligence Engine (server only).
//
//   Sources → Discovery → Normalisation → Deduplication → Clustering →
//   Ranking → (Research → Verification → Editorial decision, downstream)
//
// This engine answers one question continuously: "what is happening in
// business, money, markets, work and technology right now, how strongly is it
// confirmed, and how much does it matter to our audience?" It never publishes,
// and it never crawls. A discovered story is a LEAD, nothing more.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import { domainOf, type FeedItem } from "../ai.server";
import { isObviousJunk } from "../heuristics";
import {
  ensureRegistrySeeded,
  ensureMissingSeedSources,
  fetchOneFeed,
  isDue,
  loadFeeds,
  recordHealth,
  type FeedRow,
  type FetchOutcome,
  type SourceRow,
} from "./ingest.server";
import { eventKeyFor, jaccard, normaliseItem, type NormalisedSignal } from "./normalise";
import {
  formatFit,
  mergeThresholds,
  mergeWeights,
  recommendAngle,
  recommendFormat,
  recommendVisual,
  scoreEvent,
  type RadarThresholds,
  type RadarWeights,
} from "./scoring";
import { classifyDeterministic } from "../classify-engine";
import {
  concentrationOf,
  demandFor,
  formatSaturation,
  getCoverageModel,
} from "../coverage-model.server";

export type CycleStats = {
  feeds_due: number;
  feeds_fetched: number;
  feeds_failed: number;
  items_seen: number;
  signals_new: number;
  duplicates: number;
  events_new: number;
  events_updated: number;
  degraded: boolean;
  top: Array<{ title: string; score: number; band: string; sources: number }>;
  ms: number;
};

type EventRow = {
  id: string;
  event_key: string;
  title: string;
  summary: string | null;
  topic: string;
  region: string;
  countries: string[];
  first_detected_at: string;
  last_signal_at: string;
  signal_count: number;
  source_count: number;
  official_source_count: number;
  status: string;
  entities: any;
  key_numbers: any;
  event_type: string | null;
};

const CONCURRENCY = 8;
const FEED_BUDGET = 24;

async function pool<T, R>(items: T[], limit: number, fn: (i: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        try {
          out.push(await fn(items[i]));
        } catch {
          /* per-item failures are already captured as outcomes */
        }
      }
    }),
  );
  return out;
}

export async function loadRadarConfig(): Promise<{
  weights: RadarWeights;
  thresholds: RadarThresholds;
}> {
  const { data } = await firestoreAdmin
    .from("newsroom_settings")
    .select("config")
    .eq("id", "default")
    .maybeSingle();
  const radar = (data?.config as any)?.radar ?? {};
  return { weights: mergeWeights(radar.weights), thresholds: mergeThresholds(radar.thresholds) };
}

function signalKeyFor(url: string, fingerprint: string, domain: string): string {
  const clean = (url || "").split("?")[0].replace(/\/$/, "").toLowerCase();
  return clean ? `u:${clean}` : `f:${domain}:${fingerprint}`;
}

function hoursSince(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, (Date.now() - parsed) / 3_600_000);
}

/** One discovery cycle: ingest → normalise → dedupe → cluster → score → store. */
export async function runIntelligenceCycle(opts?: {
  force?: boolean;
  maxFeeds?: number;
  budgetMs?: number;
}): Promise<CycleStats> {
  const started = Date.now();
  // Hard wall-clock budget: the serverless runtime cancels a request that never
  // answers, so polling stops at the deadline and the cycle finishes with what
  // it already has. The next tick picks up the feeds that were skipped.
  // Kept well under the serverless request limit: polling, clustering, scoring
  // and the database writes that follow all have to finish inside it.
  const deadline = started + Math.max(5_000, opts?.budgetMs ?? 12_000);
  const { weights, thresholds } = await loadRadarConfig();
  // Where the publication currently needs content, and what it is already
  // saturated with. Reuses the cached coverage model to avoid scanning news_posts every cycle.
  const coverage = await getCoverageModel().catch(() => null);
  // How much of the recent mix each format already holds, so the radar keeps
  // Mwenendo reporting news rather than drifting into wall-to-wall explainers.
  const mix = coverage ? formatSaturation(coverage) : {};

  if (!isFirestoreQuotaCooldownActive()) {
    const { ensureMissingSocialAccounts } = await import("../social.server");
    await Promise.all([
      ensureMissingSeedSources().catch(() => 0),
      ensureMissingSocialAccounts().catch(() => 0),
    ]);
  }
  let { feeds, sources } = await loadFeeds();
  if (!feeds.length && !isFirestoreQuotaCooldownActive()) {
    await ensureRegistrySeeded();
    ({ feeds, sources } = await loadFeeds(true));
  }

  const due = (opts?.force ? feeds : feeds.filter((f) => isDue(f))).slice(
    0,
    opts?.maxFeeds ?? FEED_BUDGET,
  );
  const outcomes: FetchOutcome[] = (
    await pool(due, CONCURRENCY, async (f: FeedRow) =>
      Date.now() > deadline ? null : await fetchOneFeed(f),
    )
  ).filter((o): o is FetchOutcome => o !== null);

  const failed = outcomes.filter((o) => o.status === "error").length;
  // Multi-provider failsafe: the engine only reports DEGRADED when the
  // majority of independent channels are down, not when one publisher blips.
  const degraded = outcomes.length > 0 && failed / outcomes.length > 0.5;

  // ── Normalise ────────────────────────────────────────────────────────────
  type Prepared = {
    n: NormalisedSignal;
    outcome: FetchOutcome;
    feed: FeedRow;
    source: SourceRow | undefined;
    key: string;
    domain: string;
  };
  const prepared: Prepared[] = [];
  const feedById = new Map(due.map((f) => [f.id, f]));

  for (const o of outcomes) {
    const feed = feedById.get(o.feedId);
    if (!feed) continue;
    const source = o.sourceId ? sources.get(o.sourceId) : undefined;
    for (const item of o.items as FeedItem[]) {
      if (!item.title || isObviousJunk(item.title)) continue;
      const publisherDomain = domainOf(item.sourceUrl || item.url) || source?.domain || "";
      const n = normaliseItem({
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        publishedAt: item.publishedAt,
        country: source?.country ?? null,
        region: feed.regions?.[0] ?? source?.region ?? null,
        language: source?.language ?? "en",
      });
      if (hoursSince(n.publishedAt) > 72) continue;
      prepared.push({
        n,
        outcome: o,
        feed,
        source,
        domain: publisherDomain,
        key: signalKeyFor(item.url, n.fingerprint, publisherDomain),
      });
    }
  }

  // ── Deduplicate against stored signals ──────────────────────────────────
  const keys = Array.from(new Set(prepared.map((p) => p.key)));
  const seen = new Set<string>();
  for (let i = 0; i < keys.length; i += 30) {
    const { data } = await firestoreAdmin
      .from("newsroom_story_signals")
      .select("signal_key")
      .in("signal_key", keys.slice(i, i + 30));
    for (const r of (data ?? []) as any[]) seen.add(r.signal_key);
  }

  const fresh: Prepared[] = [];
  const dupPerFeed = new Map<string, { dup: number; total: number }>();
  const localSeen = new Set<string>();
  for (const p of prepared) {
    const agg = dupPerFeed.get(p.feed.id) ?? { dup: 0, total: 0 };
    agg.total += 1;
    if (seen.has(p.key) || localSeen.has(p.key)) agg.dup += 1;
    else {
      localSeen.add(p.key);
      fresh.push(p);
    }
    dupPerFeed.set(p.feed.id, agg);
  }

  const duplicateRates = new Map<string, number>();
  for (const [id, a] of dupPerFeed)
    duplicateRates.set(id, a.total ? Number((a.dup / a.total).toFixed(2)) : 0);
  await recordHealth(outcomes, duplicateRates);

  // ── Cluster into story events ───────────────────────────────────────────
  const { data: openEventsRaw } = await firestoreAdmin
    .from("newsroom_story_events")
    .select(
      "id, event_key, title, summary, topic, region, countries, first_detected_at, last_signal_at, signal_count, source_count, official_source_count, status, entities, key_numbers, event_type",
    )
    .gte("last_signal_at", new Date(Date.now() - 96 * 3_600_000).toISOString())
    .limit(400);

  const events: EventRow[] = ((openEventsRaw ?? []) as any[] as EventRow[]).filter(
    (e) => e.status !== "dismissed",
  );
  const byKey = new Map(events.map((e) => [e.event_key, e]));
  const touched = new Map<
    string,
    { row: EventRow; domains: Set<string>; official: number; added: number; newest: string | null }
  >();

  let newEvents = 0;
  for (const p of fresh) {
    // Clustering writes to the database per signal, so the budget is honoured
    // here too: whatever is already stored stays, the rest waits for the next tick.
    if (Date.now() > deadline) break;
    const key = p.n.clusterKey || eventKeyFor(p.n.headline);
    let match = byKey.get(key) ?? null;
    if (!match) {
      for (const e of events) {
        if (jaccard(e.title, p.n.headline) >= 0.55) {
          match = e;
          break;
        }
      }
    }

    if (!match) {
      const { data } = await firestoreAdmin
        .from("newsroom_story_events")
        .insert({
          event_key: `${key}:${Date.now().toString(36)}`.slice(0, 220),
          title: p.n.headline,
          summary: p.n.summary || null,
          topic: p.source?.topics?.[0] ?? "business",
          event_type: p.n.eventType,
          countries: p.n.country ? [p.n.country] : [],
          region: p.n.region,
          first_detected_at: p.n.publishedAt ?? new Date().toISOString(),
          last_signal_at: new Date().toISOString(),
          entities: p.n.entities,
          key_numbers: p.n.keyNumbers,
        })
        .select(
          "id, event_key, title, summary, topic, region, countries, first_detected_at, last_signal_at, signal_count, source_count, official_source_count, status, entities, key_numbers, event_type",
        )
        .maybeSingle();
      if (!data) continue;
      match = data as any as EventRow;
      events.push(match);
      byKey.set(match.event_key, match);
      newEvents += 1;
    }

    const state = touched.get(match.id) ?? {
      row: match,
      domains: new Set<string>(),
      official: 0,
      added: 0,
      newest: null,
    };
    state.domains.add(p.domain || p.source?.domain || p.feed.id);
    if (p.source?.official) state.official += 1;
    state.added += 1;
    if (!state.newest || (p.n.publishedAt && p.n.publishedAt > state.newest))
      state.newest = p.n.publishedAt;
    touched.set(match.id, state);

    await firestoreAdmin.from("newsroom_story_signals").insert({
      signal_key: p.key,
      event_id: match.id,
      headline: p.n.headline,
      url: p.n.url,
      source_id: p.source?.id ?? null,
      feed_id: p.feed.id,
      source_name: p.source?.name ?? p.domain,
      source_domain: p.domain,
      source_tier: p.source?.tier ?? 3,
      source_reliability: p.source?.reliability ?? 3,
      official: Boolean(p.source?.official),
      channel: p.feed.kind,
      language: p.n.language,
      country: p.n.country,
      region: p.n.region,
      published_at: p.n.publishedAt,
      summary: p.n.summary || null,
      topics: p.source?.topics ?? [],
      entities: p.n.entities,
      key_numbers: p.n.keyNumbers,
      currency: p.n.currency,
      event_type: p.n.eventType,
      fingerprint: p.n.fingerprint,
    });
  }

  // ── Rank every touched event ────────────────────────────────────────────
  const touchedIds = Array.from(touched.keys());
  const signalsByEvent = new Map<string, any[]>();
  for (let i = 0; i < touchedIds.length; i += 30) {
    if (Date.now() > deadline) break;
    const { data: batchSigs } = await firestoreAdmin
      .from("newsroom_story_signals")
      .select(
        "event_id, source_domain, official, source_reliability, published_at, key_numbers, entities, summary, headline",
      )
      .in("event_id", touchedIds.slice(i, i + 30));
    for (const s of (batchSigs ?? []) as any[]) {
      const arr = signalsByEvent.get(s.event_id) ?? [];
      if (arr.length < 200) arr.push(s);
      signalsByEvent.set(s.event_id, arr);
    }
  }

  const top: CycleStats["top"] = [];
  for (const [eventId, state] of touched) {
    // Ranking is the most expensive phase; stop at the budget rather than let
    // the request hang and be cancelled with nothing to show.
    if (Date.now() > deadline) break;
    const rows = signalsByEvent.get(eventId) ?? [];
    const domains = new Set(rows.map((r) => r.source_domain).filter(Boolean));
    const officialCount = rows.filter((r) => r.official).length;
    const bestReliability = rows.reduce((m, r) => {
      const rel = Number(r.source_reliability);
      return Math.max(m, Number.isFinite(rel) && rel > 0 ? rel : 3);
    }, 1);
    const ageHours = hoursSince(state.row.first_detected_at);
    const velocity = domains.size / Math.max(1, ageHours);
    const entities = state.row.entities ?? {
      companies: [],
      people: [],
      institutions: [],
      industries: [],
      topics: [],
    };
    const keyNumbers = rows
      .flatMap((r) => (Array.isArray(r.key_numbers) ? r.key_numbers : []))
      .slice(0, 6);
    const summary = state.row.summary ?? rows.find((r) => r.summary)?.summary ?? "";

    // Where would this story actually be filed? Placement first, then the
    // format the story deserves, and only then how badly that shelf needs work.
    const placement = classifyDeterministic({
      headline: state.row.title,
      standfirst: summary,
      body: rows
        .map((r) => r.summary ?? "")
        .join(" ")
        .slice(0, 4000),
      tags: [...(entities.industries ?? []), ...(entities.topics ?? [])],
      topicHint: state.row.topic,
    });

    const baseInput = {
      title: state.row.title,
      summary,
      topic: state.row.topic,
      region: state.row.region,
      countries: state.row.countries ?? [],
      eventType: state.row.event_type,
      entities,
      keyNumbers,
      sourceCount: domains.size,
      officialSourceCount: officialCount,
      bestReliability,
      velocity,
      ageHours,
      priorCycles: Math.max(1, Math.round((state.row.signal_count ?? 0) / 2)),
    };

    // First pass establishes the band on merit alone; the band decides the
    // format, and the format decides how honestly the story fits.
    const provisional = scoreEvent(baseInput, weights, thresholds);
    const format = recommendFormat({
      eventType: state.row.event_type,
      band: provisional.band,
      keyNumbers: keyNumbers.length,
      evergreen: provisional.evergreenPotential,
      title: state.row.title,
      summary,
      category: placement.primary,
      formatSaturation: mix,
    });
    const fit = formatFit({
      format,
      band: provisional.band,
      keyNumbers: keyNumbers.length,
      sourceCount: domains.size,
      evergreen: provisional.evergreenPotential,
      officialSourceCount: officialCount,
    });

    const demand = coverage
      ? demandFor(coverage, placement.primary, placement.section, placement.subsection).demand
      : 0;
    const repetition = coverage
      ? concentrationOf(coverage, {
          companies: entities.companies ?? [],
          people: entities.people ?? [],
          industries: entities.industries ?? [],
          region: state.row.region,
          format,
        })
      : 0;

    const scored = scoreEvent(
      { ...baseInput, categoryDemand: demand, concentration: repetition, formatFit: fit },
      weights,
      thresholds,
    );

    await firestoreAdmin
      .from("newsroom_story_events")
      .update({
        summary: summary || null,
        last_signal_at: new Date().toISOString(),
        signal_count: (state.row.signal_count ?? 0) + state.added,
        source_count: domains.size,
        official_source_count: officialCount,
        velocity: Number(velocity.toFixed(2)),
        score: scored.score,
        score_breakdown: scored.breakdown,
        confidence: scored.confidence,
        band: scored.band,
        visual_potential: scored.visualPotential,
        evergreen_potential: scored.evergreenPotential,
        key_numbers: keyNumbers,
        entities,
        category: placement.primary,
        section: placement.section,
        subsection: placement.subsection,
        category_demand: Number(demand.toFixed(2)),
        opportunity_score: scored.opportunityScore,
        concentration_penalty: scored.concentrationPenalty,
        recommended_format: format,
        recommended_visual: recommendVisual({ keyNumbers, eventType: state.row.event_type }),
        recommended_angle: recommendAngle({
          title: state.row.title,
          eventType: state.row.event_type,
          entities,
        }),
      })
      .eq("id", eventId);

    top.push({
      title: state.row.title,
      score: scored.score,
      band: scored.band,
      sources: domains.size,
    });
  }

  top.sort((a, b) => b.score - a.score);

  const stats: CycleStats = {
    feeds_due: due.length,
    feeds_fetched: outcomes.length,
    feeds_failed: failed,
    items_seen: prepared.length,
    signals_new: fresh.length,
    duplicates: prepared.length - fresh.length,
    events_new: newEvents,
    events_updated: touched.size - newEvents,
    degraded,
    top: top.slice(0, 8),
    ms: Date.now() - started,
  };

  await firestoreAdmin.from("newsroom_runs").insert({
    kind: "radar",
    status: degraded ? "degraded" : "ok",
    started_at: new Date(started).toISOString(),
    finished_at: new Date().toISOString(),
    stats: stats as any,
  });

  return stats;
}

/** Health of the discovery layer as a whole — powers the DEGRADED banner. */
export async function discoveryHealth(): Promise<{
  degraded: boolean;
  reason: string | null;
  feeds_total: number;
  feeds_failing: number;
  last_cycle_at: string | null;
}> {
  const [{ data: feeds }, { data: runs }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_source_feeds")
      .select("consecutive_failures, enabled")
      .eq("enabled", true)
      .limit(500),
    firestoreAdmin
      .from("newsroom_runs")
      .select("finished_at, status")
      .eq("kind", "radar")
      .order("started_at", { ascending: false })
      .limit(1),
  ]);
  const rows = (feeds ?? []) as any[];
  const failing = rows.filter((f) => (f.consecutive_failures ?? 0) >= 3).length;
  const lastAt = (runs ?? [])[0]?.finished_at ?? null;
  const stale = lastAt ? hoursSince(lastAt) > 3 : true;
  const majorityDown = rows.length > 0 && failing / rows.length > 0.5;
  return {
    degraded: majorityDown || stale,
    reason: majorityDown
      ? `${failing} of ${rows.length} discovery channels are failing`
      : stale
        ? "No discovery cycle has completed recently"
        : null,
    feeds_total: rows.length,
    feeds_failing: failing,
    last_cycle_at: lastAt,
  };
}
