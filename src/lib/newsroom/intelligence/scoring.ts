// Mwenendo Story Intelligence — transparent, configurable story scoring.
//
// Editorial value, not publication count, decides what rises. Every dimension
// is scored 0-1 and multiplied by an admin-configurable weight, and the full
// breakdown is stored with the event so an editor can always see WHY a story
// is at the top of the radar.

import { businessRelevance } from "../editorial-brain";
import type { KeyNumber, Entities } from "./normalise";

export type RadarWeights = {
  business_significance: number;
  economic_significance: number;
  consumer_impact: number;
  money_relevance: number;
  youth_relevance: number;
  kenya_relevance: number;
  africa_relevance: number;
  market_significance: number;
  trend_significance: number;
  source_credibility: number;
  confirmation: number;
  visual_potential: number;
  evergreen_potential: number;
  freshness: number;
  /** How badly the category / subcategory this story belongs to needs content. */
  category_demand: number;
  /** How cleanly the story fits the editorial format it would be written in. */
  format_fit: number;
};

export const DEFAULT_RADAR_WEIGHTS: RadarWeights = {
  business_significance: 18,
  economic_significance: 12,
  consumer_impact: 12,
  money_relevance: 10,
  youth_relevance: 9,
  kenya_relevance: 12,
  africa_relevance: 6,
  market_significance: 7,
  trend_significance: 8,
  source_credibility: 8,
  confirmation: 8,
  visual_potential: 4,
  evergreen_potential: 3,
  freshness: 8,
  category_demand: 10,
  format_fit: 5,
};

export function mergeWeights(raw: unknown): RadarWeights {
  const w = { ...DEFAULT_RADAR_WEIGHTS };
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(w) as Array<keyof RadarWeights>) {
      const v = (raw as any)[k];
      if (typeof v === "number" && Number.isFinite(v)) w[k] = Math.max(0, Math.min(40, v));
    }
  }
  return w;
}

export type RadarThresholds = {
  /** Minimum score before an event is even shown on the radar. */
  radar_floor: number;
  /** Score at which an event may be promoted to a lead automatically. */
  promote_score: number;
  /** Independent sources required before anything is treated as confirmed. */
  min_confirmations: number;
  /** Sources required before a breaking alert may fire. */
  breaking_min_sources: number;
  /** Score required before an event is treated as breaking. */
  breaking_score: number;
  /** Coverage velocity (new sources/hour) that marks a story as emerging. */
  emerging_velocity: number;
};

export const DEFAULT_RADAR_THRESHOLDS: RadarThresholds = {
  radar_floor: 22,
  promote_score: 62,
  min_confirmations: 2,
  breaking_min_sources: 2,
  breaking_score: 66,
  emerging_velocity: 1.5,
};

export function mergeThresholds(raw: unknown): RadarThresholds {
  const t = { ...DEFAULT_RADAR_THRESHOLDS };
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(t) as Array<keyof RadarThresholds>) {
      const v = (raw as any)[k];
      if (typeof v === "number" && Number.isFinite(v)) t[k] = Math.max(0, v);
    }
  }
  return t;
}

export type ScoreInput = {
  title: string;
  summary: string;
  topic: string;
  region: string;
  countries: string[];
  eventType: string | null;
  entities: Entities;
  keyNumbers: KeyNumber[];
  sourceCount: number;
  officialSourceCount: number;
  bestReliability: number; // 1 (weakest) – 5 (strongest)
  velocity: number; // new sources per hour
  ageHours: number;
  priorCycles: number;
  /** 0-1 demand for the category / subcategory this story would be filed to. */
  categoryDemand?: number;
  /** 0-1 how repetitive the story is against the last seven days of output. */
  concentration?: number;
  /** 0-1 how cleanly the story suits the format it would be written in. */
  formatFit?: number;
};

export type ScoreResult = {
  score: number;
  breakdown: Record<string, { value: number; weighted: number }>;
  confidence: number;
  visualPotential: number;
  evergreenPotential: number;
  band: "breaking" | "developing" | "emerging" | "confirmed" | "evergreen";
  /** Editorial merit alone, before category demand and repetition are applied. */
  meritScore: number;
  /** Category-aware discovery priority. */
  opportunityScore: number;
  concentrationPenalty: number;
};

const finiteOr = (n: unknown, fallback = 0): number => {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
};
const clamp01 = (n: number) => Math.max(0, Math.min(1, finiteOr(n, 0)));
const hit = (text: string, words: string[]) => words.filter((w) => text.includes(w)).length;

const CONSUMER = [
  "price",
  "cost",
  "fuel",
  "food",
  "rent",
  "fare",
  "tariff",
  "levy",
  "tax",
  "electricity",
  "data bundle",
  "school fees",
  "loan",
  "interest",
];
const MONEY_WORDS = [
  "salary",
  "saving",
  "invest",
  "loan",
  "pension",
  "budget",
  "money",
  "spend",
  "borrow",
  "debt",
  "wallet",
  "payout",
];
const YOUTH = [
  "startup",
  "creator",
  "side hustle",
  "hustle",
  "gig",
  "app",
  "tiktok",
  "graduate",
  "entry-level",
  "gen z",
  "young",
  "student",
  "freelanc",
  "remote work",
  "crypto",
  "ai",
];
const MARKET = [
  "shares",
  "index",
  "nse",
  "bond",
  "yield",
  "ipo",
  "listing",
  "shilling",
  "dollar",
  "investor",
  "stock",
];
const MACRO = [
  "gdp",
  "inflation",
  "budget",
  "debt",
  "deficit",
  "imf",
  "world bank",
  "growth",
  "unemployment",
  "exports",
  "imports",
  "policy rate",
];
const VISUAL = [
  "rose",
  "fell",
  "percent",
  "%",
  "billion",
  "million",
  "trillion",
  "compared",
  "ranking",
  "highest",
  "lowest",
  "record",
  "map",
  "chart",
];
const EVERGREEN = [
  "how to",
  "guide",
  "explain",
  "what is",
  "why",
  "cost of",
  "steps",
  "rules",
  "requirements",
  "tips",
];

export function scoreEvent(
  input: ScoreInput,
  weights: RadarWeights,
  thresholds: RadarThresholds,
): ScoreResult {
  const text = `${input.title} ${input.summary}`.toLowerCase();
  const biz = businessRelevance(`${input.title}. ${input.summary}`);

  // Intrinsic quality gate. Category demand is multiplied by this, so a shelf
  // that badly needs content can never lift a thin, unsourced or off-beat
  // story: demand amplifies merit, it never substitutes for it.
  const safeReliability = finiteOr(input.bestReliability, 3);
  const safeSourceCount = finiteOr(input.sourceCount, 0);
  const safeOfficialCount = finiteOr(input.officialSourceCount, 0);
  const safeVelocity = finiteOr(input.velocity, 0);
  const safeAgeHours = finiteOr(input.ageHours, 0);
  const safePriorCycles = finiteOr(input.priorCycles, 1);
  const sourcing = clamp01((safeReliability - 1) / 4 + (safeOfficialCount > 0 ? 0.25 : 0));
  const corroboration = clamp01(safeSourceCount / Math.max(2, thresholds.min_confirmations * 2));
  const quality = clamp01(biz.score) * clamp01(0.35 + 0.4 * sourcing + 0.25 * corroboration);
  const rawDemand = clamp01(input.categoryDemand ?? 0);

  const dims: Record<keyof RadarWeights, number> = {
    business_significance: clamp01(biz.score + (input.entities.companies.length ? 0.15 : 0)),
    economic_significance: clamp01(
      hit(text, MACRO) / 3 +
        (input.eventType &&
        ["monetary-policy", "inflation-data", "statistics", "tax-policy"].includes(input.eventType)
          ? 0.6
          : 0),
    ),
    consumer_impact: clamp01(hit(text, CONSUMER) / 3),
    money_relevance: clamp01(
      hit(text, MONEY_WORDS) / 3 + (input.keyNumbers.some((n) => n.kind === "money") ? 0.25 : 0),
    ),
    youth_relevance: clamp01(hit(text, YOUTH) / 2.5),
    kenya_relevance:
      input.countries.includes("KE") || input.region === "KE"
        ? 1
        : input.region === "EA"
          ? 0.55
          : 0.1,
    africa_relevance: ["KE", "EA", "AF"].includes(input.region)
      ? 1
      : /africa|african/.test(text)
        ? 0.6
        : 0.05,
    market_significance: clamp01(hit(text, MARKET) / 2.5),
    trend_significance: clamp01(safeVelocity / 4 + Math.min(safePriorCycles, 5) / 10),
    source_credibility: sourcing,
    confirmation: corroboration,
    visual_potential: clamp01(hit(text, VISUAL) / 3 + Math.min(input.keyNumbers.length, 3) / 4),
    evergreen_potential: clamp01(
      hit(text, EVERGREEN) / 2 + (input.eventType === "regulation" ? 0.2 : 0),
    ),
    freshness: clamp01(1 - safeAgeHours / 48),
    category_demand: biz.score < 0.25 ? 0 : Number((rawDemand * quality).toFixed(2)),
    format_fit: clamp01(input.formatFit ?? 0.6),
  };

  const breakdown: ScoreResult["breakdown"] = {};
  let merit = 0;
  let demandPoints = 0;
  for (const key of Object.keys(weights) as Array<keyof RadarWeights>) {
    const weighted = dims[key] * weights[key];
    breakdown[key] = { value: Number(dims[key].toFixed(2)), weighted: Number(weighted.toFixed(1)) };
    if (key === "category_demand") demandPoints += weighted;
    else merit += weighted;
  }

  // Off-beat guard: a story with no business substance never rides high on
  // geography or velocity alone.
  if (biz.score < 0.25) {
    merit -= 45;
    breakdown.off_beat = { value: 1, weighted: -45 };
  }

  const confidence = clamp01(
    0.25 * Math.min(safeSourceCount / Math.max(1, thresholds.min_confirmations), 1) +
      0.35 * (safeOfficialCount > 0 ? 1 : 0) +
      0.4 * ((safeReliability - 1) / 4),
  );

  const meritScore = Number(Math.max(0, finiteOr(merit, 0)).toFixed(1));

  const confirmed = safeSourceCount >= thresholds.min_confirmations || safeOfficialCount > 0;
  let band: ScoreResult["band"];
  if (
    meritScore >= thresholds.breaking_score &&
    safeAgeHours <= 6 &&
    safeSourceCount >= thresholds.breaking_min_sources
  )
    band = "breaking";
  else if (safeVelocity >= thresholds.emerging_velocity && safeAgeHours <= 24) band = "developing";
  else if (dims.evergreen_potential >= 0.6 && safeAgeHours > 24) band = "evergreen";
  else if (confirmed) band = "confirmed";
  else band = "emerging";

  // Repetition damping: a fifth bank story in a week has to be genuinely more
  // important than the fourth to hold the same place on the board. Significant
  // stories shrug most of the penalty off.
  const repetition = clamp01(input.concentration ?? 0);
  const penalty =
    band === "breaking"
      ? 0
      : Number((repetition * 18 * (1 - Math.min(0.75, meritScore / 120))).toFixed(1));

  // Breaking news is never balanced. Speed, significance and verification only.
  const opportunityScore =
    band === "breaking"
      ? meritScore
      : Number(Math.max(0, meritScore + demandPoints - penalty).toFixed(1));

  breakdown.concentration = { value: repetition, weighted: -penalty };
  breakdown.opportunity = { value: 1, weighted: opportunityScore };

  return {
    score: opportunityScore,
    breakdown,
    confidence: Number(confidence.toFixed(2)),
    visualPotential: Number(dims.visual_potential.toFixed(2)),
    evergreenPotential: Number(dims.evergreen_potential.toFixed(2)),
    band,
    meritScore,
    opportunityScore,
    concentrationPenalty: penalty,
  };
}

// ── Editorial recommendations (deterministic; the AI desk refines later) ───

// The format is decided by what the story IS, before anything is said about
// which category needs content. A gap in the publication never turns an
// opinion into breaking news, or an analysis into a straight report.
const PROFILE_CUE =
  /\b(net worth|fortune|richest|built (his|her|their)|from nothing|rags to riches|how (he|she|they) made)\b/i;
const INTERVIEW_CUE = /\b(interview|speaks to|tells|in conversation with|q&a|sat down with)\b/i;
const INVESTIGATION_CUE =
  /\b(leaked|documents show|investigation|probe|audit reveals|whistleblow\w*|scandal|misappropriat\w*|unaccounted)\b/i;
const FACTCHECK_CUE =
  /\b(claim|claims|false|misleading|fact check|debunk\w*|viral post|disinformation)\b/i;
const FEATURE_CUE = /\b(inside|the story of|how a|life of|a year after|on the ground)\b/i;

export function recommendFormat(input: {
  eventType: string | null;
  band: string;
  keyNumbers: number;
  evergreen: number;
  title?: string;
  summary?: string;
  category?: string | null;
  /**
   * Share of recent output already running in each format, 0-1. Mwenendo is a
   * news publication first: when explainers are already saturating the mix, a
   * story that could go either way is reported as news instead.
   */
  formatSaturation?: Record<string, number>;
}): string {
  const text = `${input.title ?? ""} ${input.summary ?? ""}`;
  const saturation = input.formatSaturation ?? {};
  // Anything at or above this share of recent output is over-represented.
  const EXPLAINER_CAP = 0.25;
  const explainerSaturated = (saturation["explainer"] ?? 0) >= EXPLAINER_CAP;
  // A development that is actually moving is news, never a standing explainer.
  const developing = input.band === "breaking" || input.band === "high" || input.band === "strong";

  if (input.band === "breaking") return "breaking-news";
  if (FACTCHECK_CUE.test(text)) return "fact-check";
  if (INVESTIGATION_CUE.test(text)) return "investigative";
  if (INTERVIEW_CUE.test(text)) return "interview";
  if (PROFILE_CUE.test(text) || input.category === "african-billionaires") return "profile";

  // Explainer is now the exception, not the default: it needs genuinely
  // evergreen material, no live development, and room left in the mix.
  const explainerAllowed = !developing && !explainerSaturated;
  if (input.evergreen >= 0.8 && explainerAllowed) return "explainer";
  if (FEATURE_CUE.test(text)) return "feature-story";

  switch (input.eventType) {
    case "inflation-data":
    case "statistics":
    case "monetary-policy":
      // New official numbers are a news development. Report the figures, then
      // explain inside the piece; only file a standing explainer when nothing
      // has actually moved and the shelf is not already full of them.
      return input.keyNumbers >= 2
        ? "news-story"
        : explainerAllowed && input.evergreen >= 0.65
          ? "explainer"
          : "news-story";
    case "earnings":
    case "market-move":
      return input.keyNumbers >= 2 ? "analysis" : "news-story";
    case "funding":
    case "layoffs":
      return "news-story";
    case "tax-policy":
    case "regulation":
      return "news-story";
    default:
      if (input.keyNumbers >= 3 && (saturation["analysis"] ?? 0) < 0.25) return "analysis";
      return "news-story";
  }
}

/**
 * How cleanly the story suits the format it would be written in. High when the
 * evidence a format needs is actually present, low when it would have to be
 * stretched. Never used to change the format, only to rank honestly.
 */
export function formatFit(input: {
  format: string;
  band: string;
  keyNumbers: number;
  sourceCount: number;
  evergreen: number;
  officialSourceCount: number;
}): number {
  const { format } = input;
  let fit = 0.6;
  if (format === "breaking-news") fit = input.band === "breaking" ? 1 : 0.15;
  else if (format === "analysis") fit = clamp01(0.4 + input.keyNumbers / 4);
  else if (format === "explainer") fit = clamp01(0.45 + input.evergreen * 0.6);
  else if (format === "investigative") fit = clamp01(0.3 + input.sourceCount / 6);
  else if (format === "fact-check")
    fit = clamp01(0.4 + (input.officialSourceCount > 0 ? 0.5 : 0.1));
  else if (format === "profile" || format === "interview" || format === "feature-story") fit = 0.7;
  else fit = clamp01(0.5 + input.sourceCount / 8);
  return Number(fit.toFixed(2));
}

export function recommendVisual(input: {
  keyNumbers: KeyNumber[];
  eventType: string | null;
}): string {
  const money = input.keyNumbers.filter((n) => n.kind === "money").length;
  const pct = input.keyNumbers.filter((n) => n.kind === "percent").length;
  if (input.eventType === "market-move" || input.eventType === "price-change") return "price-chart";
  if (input.eventType === "monetary-policy" || input.eventType === "inflation-data")
    return "trend-chart";
  if (money >= 2) return "comparison-chart";
  if (pct >= 1) return "data-card";
  if (input.eventType === "merger" || input.eventType === "funding") return "company-breakdown";
  if (input.eventType === "regulation" || input.eventType === "tax-policy") return "timeline";
  return "quote-card";
}

export function recommendAngle(input: {
  title: string;
  eventType: string | null;
  entities: Entities;
}): string {
  const who = input.entities.companies[0] ?? input.entities.institutions[0] ?? "the market";
  switch (input.eventType) {
    case "inflation-data":
      return `What the new numbers actually change in a young Kenyan's monthly budget.`;
    case "monetary-policy":
      return `What the rate decision means for loan repayments, savings and business borrowing.`;
    case "earnings":
      return `What ${who}'s results reveal about where the money in this sector is really going.`;
    case "funding":
      return `What ${who} raising this money says about which African business models investors now believe in.`;
    case "layoffs":
      return `What the job cuts at ${who} signal for anyone building a career in this industry.`;
    case "tax-policy":
    case "regulation":
      return `Who pays, who benefits and what changes in practice once this takes effect.`;
    case "price-change":
      return `The new price, what it costs you per month, and what is driving it.`;
    case "market-move":
      return `What the move tells ordinary investors, stripped of the market jargon.`;
    default:
      return `Why this matters to people spending, earning and building in Kenya.`;
  }
}
