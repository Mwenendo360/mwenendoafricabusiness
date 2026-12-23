// Mwenendo — publication-level coverage model (server only).
//
// The discovery engine must not simply chase the biggest story available. It
// must find the RIGHT story for Mwenendo, and keep every destination and shelf
// of the publication genuinely populated. This module answers, continuously:
//
//   * How much have we published in each category and subcategory lately?
//   * How stale is each shelf?
//   * Which formats are represented, and which are missing?
//   * Where is the newsroom over-concentrated (one company, one industry,
//     one person, one market, one format)?
//
// Nothing here decides what to publish. It produces DEMAND, a 0-1 signal the
// radar multiplies by a story's own intrinsic quality. Demand can raise a
// strong story that fills a gap; it can never rescue a weak one.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { SUBJECT_CATEGORIES, normalizeCategory } from "@/lib/news-categories";
import { sectionsFor, sectionLabel, subsectionLabel } from "@/lib/news-taxonomy";

export type CoverageLevel = "healthy" | "undercovered" | "overcovered" | "critical_gap";
export type DiscoveryPriority = "normal" | "elevated" | "high";

export type CoverageRow = {
  category: string;
  section: string | null;
  subsection: string | null;
  label: string;
  /** Stories published in the last 30 days. */
  recent: number;
  /** Stories published in the last 7 days. */
  recent7: number;
  last_published_at: string | null;
  days_since: number | null;
  /** Share of the last 30 days of output, 0-1. */
  share: number;
  /** Share the shelf would hold with an even editorial spread, 0-1. */
  expected_share: number;
  formats_covered: string[];
  coverage: CoverageLevel;
  /** 0-1 discovery demand. */
  demand: number;
  priority: DiscoveryPriority;
};

export type ConcentrationMap = {
  companies: Record<string, number>;
  people: Record<string, number>;
  industries: Record<string, number>;
  regions: Record<string, number>;
  formats: Record<string, number>;
  total: number;
};

export type CoverageModel = {
  generated_at: string;
  total_recent: number;
  categories: CoverageRow[];
  subcategories: CoverageRow[];
  concentration: ConcentrationMap;
};

const WINDOW_DAYS = 30;
const CACHE_MS = 10 * 60 * 1000;

let cache: { at: number; model: CoverageModel } | null = null;

const daysBetween = (iso: string | null) =>
  iso ? Math.max(0, (Date.now() - Date.parse(iso)) / 86_400_000) : null;

function levelFor(input: {
  recent: number;
  share: number;
  expected: number;
  daysSince: number | null;
  staleAfterDays: number;
}): { coverage: CoverageLevel; demand: number; priority: DiscoveryPriority } {
  const { recent, share, expected, daysSince, staleAfterDays } = input;

  // Never published, or nothing inside the whole window: a real hole.
  if (recent === 0) {
    return { coverage: "critical_gap", demand: 1, priority: "high" };
  }

  const ratio = expected > 0 ? share / expected : 1;
  const stale = daysSince !== null && daysSince > staleAfterDays;

  // Deficit against the even spread, softened, plus a staleness component.
  const deficit = Math.max(0, 1 - ratio);
  const staleness = daysSince === null ? 0 : Math.min(1, daysSince / (staleAfterDays * 2));
  const demand = Math.max(0, Math.min(1, 0.65 * deficit + 0.35 * staleness));

  let coverage: CoverageLevel;
  if (ratio < 0.35 || stale) coverage = ratio < 0.2 ? "critical_gap" : "undercovered";
  else if (ratio > 1.8) coverage = "overcovered";
  else coverage = "healthy";

  const priority: DiscoveryPriority =
    coverage === "critical_gap"
      ? "high"
      : coverage === "undercovered"
        ? "high"
        : demand >= 0.35
          ? "elevated"
          : "normal";

  return { coverage, demand, priority };
}

function tally(map: Record<string, number>, values: unknown) {
  if (!Array.isArray(values)) return;
  for (const v of values) {
    const key = String(v ?? "")
      .trim()
      .toLowerCase();
    if (key.length < 3 || key.length > 60) continue;
    map[key] = (map[key] ?? 0) + 1;
  }
}

/** Build the coverage model from published output. Cached for ten minutes. */
export async function getCoverageModel(opts?: { force?: boolean }): Promise<CoverageModel> {
  if (!opts?.force && cache && Date.now() - cache.at < CACHE_MS) return cache.model;

  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select(
      "category, extra_categories, section, subsection, content_type, geo_scope, tags, published_at",
    )
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(1200);

  const posts = (data ?? []) as Array<Record<string, any>>;
  const cutoff7 = Date.now() - 7 * 86_400_000;

  type Bucket = { recent: number; recent7: number; last: string | null; formats: Set<string> };
  const catBuckets = new Map<string, Bucket>();
  const subBuckets = new Map<string, Bucket>();

  const bucket = (m: Map<string, Bucket>, key: string): Bucket => {
    let b = m.get(key);
    if (!b) {
      b = { recent: 0, recent7: 0, last: null, formats: new Set<string>() };
      m.set(key, b);
    }
    return b;
  };

  const concentration: ConcentrationMap = {
    companies: {},
    people: {},
    industries: {},
    regions: {},
    formats: {},
    total: 0,
  };

  for (const p of posts) {
    const category = normalizeCategory(p.category, "general");
    const section = String(p.section ?? "").trim() || null;
    const subsection = String(p.subsection ?? "").trim() || null;
    const format =
      String(p.content_type ?? "standard")
        .trim()
        .toLowerCase() || "standard";
    const published = typeof p.published_at === "string" ? p.published_at : null;
    const fresh = published ? Date.parse(published) >= cutoff7 : false;

    const cb = bucket(catBuckets, category);
    cb.recent += 1;
    if (fresh) cb.recent7 += 1;
    cb.formats.add(format);
    if (published && (!cb.last || published > cb.last)) cb.last = published;

    if (section) {
      const key = `${category}::${section}::${subsection ?? ""}`;
      const sb = bucket(subBuckets, key);
      sb.recent += 1;
      if (fresh) sb.recent7 += 1;
      sb.formats.add(format);
      if (published && (!sb.last || published > sb.last)) sb.last = published;
    }

    if (fresh) {
      concentration.total += 1;
      concentration.formats[format] = (concentration.formats[format] ?? 0) + 1;
      const geo = String(p.geo_scope ?? "")
        .trim()
        .toLowerCase();
      if (geo) concentration.regions[geo] = (concentration.regions[geo] ?? 0) + 1;
      tally(concentration.industries, p.extra_categories);
      tally(concentration.companies, p.tags);
    }
  }

  const subjects = SUBJECT_CATEGORIES.map((c) => c.slug);
  const totalRecent = subjects.reduce((n, s) => n + (catBuckets.get(s)?.recent ?? 0), 0);
  const expectedCat = subjects.length ? 1 / subjects.length : 1;

  const categories: CoverageRow[] = subjects.map((slug) => {
    const b = catBuckets.get(slug) ?? {
      recent: 0,
      recent7: 0,
      last: null,
      formats: new Set<string>(),
    };
    const share = totalRecent > 0 ? b.recent / totalRecent : 0;
    const daysSince = daysBetween(b.last);
    const state = levelFor({
      recent: b.recent,
      share,
      expected: expectedCat,
      daysSince,
      staleAfterDays: 5,
    });
    return {
      category: slug,
      section: null,
      subsection: null,
      label: SUBJECT_CATEGORIES.find((c) => c.slug === slug)?.label ?? slug,
      recent: b.recent,
      recent7: b.recent7,
      last_published_at: b.last,
      days_since: daysSince === null ? null : Number(daysSince.toFixed(1)),
      share: Number(share.toFixed(3)),
      expected_share: Number(expectedCat.toFixed(3)),
      formats_covered: Array.from(b.formats),
      ...state,
      demand: Number(state.demand.toFixed(2)),
    };
  });

  // Subcategories are judged INSIDE their category: a well covered parent can
  // still hold a shelf nobody has filed to in three weeks.
  const subcategories: CoverageRow[] = [];
  for (const slug of subjects) {
    const catRecent = catBuckets.get(slug)?.recent ?? 0;
    const sections = sectionsFor(slug);
    const shelves: Array<{ section: string; subsection: string | null }> = [];
    for (const s of sections) {
      if (s.subsections.length)
        for (const ss of s.subsections) shelves.push({ section: s.slug, subsection: ss.slug });
      else shelves.push({ section: s.slug, subsection: null });
    }
    const expected = shelves.length ? 1 / shelves.length : 1;

    for (const shelf of shelves) {
      const key = `${slug}::${shelf.section}::${shelf.subsection ?? ""}`;
      const b = subBuckets.get(key) ?? {
        recent: 0,
        recent7: 0,
        last: null,
        formats: new Set<string>(),
      };
      const share = catRecent > 0 ? b.recent / catRecent : 0;
      const daysSince = daysBetween(b.last);
      const state = levelFor({ recent: b.recent, share, expected, daysSince, staleAfterDays: 14 });
      subcategories.push({
        category: slug,
        section: shelf.section,
        subsection: shelf.subsection,
        label: shelf.subsection
          ? `${sectionLabel(slug, shelf.section)} · ${subsectionLabel(slug, shelf.section, shelf.subsection)}`
          : sectionLabel(slug, shelf.section),
        recent: b.recent,
        recent7: b.recent7,
        last_published_at: b.last,
        days_since: daysSince === null ? null : Number(daysSince.toFixed(1)),
        share: Number(share.toFixed(3)),
        expected_share: Number(expected.toFixed(3)),
        formats_covered: Array.from(b.formats),
        ...state,
        demand: Number(state.demand.toFixed(2)),
      });
    }
  }

  const model: CoverageModel = {
    generated_at: new Date().toISOString(),
    total_recent: totalRecent,
    categories,
    subcategories,
    concentration,
  };

  cache = { at: Date.now(), model };
  return model;
}

/** Demand for a specific placement. Subcategory demand dominates when known. */
export function demandFor(
  model: CoverageModel,
  category: string,
  section: string | null,
  subsection: string | null,
): { demand: number; coverage: CoverageLevel; priority: DiscoveryPriority } {
  const cat = model.categories.find((c) => c.category === category);
  const sub = section
    ? model.subcategories.find(
        (s) =>
          s.category === category &&
          s.section === section &&
          (s.subsection ?? null) === (subsection ?? null),
      )
    : undefined;

  if (!cat && !sub) return { demand: 0.3, coverage: "healthy", priority: "normal" };
  if (!sub) return { demand: cat!.demand, coverage: cat!.coverage, priority: cat!.priority };
  if (!cat) return { demand: sub.demand, coverage: sub.coverage, priority: sub.priority };

  const demand = Number(Math.max(0, Math.min(1, 0.6 * sub.demand + 0.4 * cat.demand)).toFixed(2));
  const coverage =
    sub.coverage === "critical_gap" || cat.coverage === "critical_gap"
      ? "critical_gap"
      : sub.coverage;
  const priority = sub.priority === "high" || cat.priority === "high" ? "high" : sub.priority;
  return { demand, coverage, priority };
}

/**
 * How repetitive a story would be right now. 0 means fresh ground, 1 means the
 * newsroom has already been circling that company, industry, market or format
 * all week.
 */
export function concentrationOf(
  model: CoverageModel,
  input: {
    companies: string[];
    people: string[];
    industries: string[];
    region: string | null;
    format: string | null;
  },
): number {
  const total = Math.max(4, model.concentration.total);
  const rate = (map: Record<string, number>, keys: Array<string | null | undefined>) => {
    let worst = 0;
    for (const k of keys) {
      const key = String(k ?? "")
        .trim()
        .toLowerCase();
      if (!key) continue;
      worst = Math.max(worst, (map[key] ?? 0) / total);
    }
    return worst;
  };

  const value =
    0.35 * rate(model.concentration.companies, input.companies) +
    0.2 * rate(model.concentration.people, input.people) +
    0.2 * rate(model.concentration.industries, input.industries) +
    0.1 * rate(model.concentration.regions, [input.region]) +
    0.15 * rate(model.concentration.formats, [input.format]);

  return Number(Math.max(0, Math.min(1, value * 2)).toFixed(2));
}

/**
 * Categories and shelves discovery should actively hunt for this cycle.
 * Spread across categories: one empty destination must not swallow every
 * search slot while five other destinations stay unexamined.
 */
export function discoveryTargets(model: CoverageModel, limit = 8, perCategory = 2): CoverageRow[] {
  const ranked = [...model.subcategories]
    .filter((s) => s.priority !== "normal")
    .sort((a, b) => b.demand - a.demand);

  const used: Record<string, number> = {};
  const picked: CoverageRow[] = [];
  for (const row of ranked) {
    if (picked.length >= limit) break;
    if ((used[row.category] ?? 0) >= perCategory) continue;
    used[row.category] = (used[row.category] ?? 0) + 1;
    picked.push(row);
  }
  // If diversity left slots open, backfill with the strongest remaining demand.
  for (const row of ranked) {
    if (picked.length >= limit) break;
    if (!picked.includes(row)) picked.push(row);
  }
  return picked;
}

/**
 * Share of recent output already running in each format, 0-1. Mwenendo is a
 * news publication first: the radar uses this to stop explainers (or any one
 * format) from taking over the mix.
 */
export function formatSaturation(model: CoverageModel): Record<string, number> {
  const total = Math.max(4, model.concentration.total);
  const out: Record<string, number> = {};
  for (const [format, count] of Object.entries(model.concentration.formats)) {
    out[format] = Number((count / total).toFixed(3));
  }
  // The stored content_type for a straight report is "standard"; explainers and
  // analysis carry their own type. Expose both spellings so callers can ask for
  // "explainer" or "news-story" without knowing the storage detail.
  out["news-story"] = out["standard"] ?? 0;
  return out;
}
