// Fact-first duplicate assessment for the intelligence board.
// Pure functions, safe on client and server, covered by coverage-match.test.ts.
//
// Hard refusal only for: identical source URL, identical data release
// (country + indicator + period), or near-identical wording on the same
// geography. Borderline overlap is accepted and flagged for the desk.

import { tokenise } from "./dedupe";

export type CoverageRecord = {
  id: string;
  kind: "post" | "lead" | "board";
  title: string;
  text: string;
  url?: string | null;
  sourceUrl?: string | null;
  geography?: string | null;
  format?: string | null;
  /** Authoritative release period, e.g. data_card_evidence.period. */
  period?: string | null;
  /** Dominant figure, e.g. data_card_evidence.figure. */
  figure?: string | null;
};

export type CoverageVerdict =
  | { verdict: "new" }
  | {
      verdict: "duplicate" | "possible";
      match: CoverageRecord;
      score: number;
      fields: string[];
      reason: string;
    };

export const HARD_SIMILARITY = 0.75;
export const SOFT_SIMILARITY = 0.45;

/** Generic words that say nothing about which story it is. */
const GENERIC = new Set([
  "kenya",
  "kenyan",
  "nigeria",
  "nigerian",
  "south",
  "africa",
  "african",
  "ghana",
  "egypt",
  "ethiopia",
  "uganda",
  "tanzania",
  "rwanda",
  "nairobi",
  "lagos",
  "ksh",
  "kes",
  "usd",
  "naira",
  "shilling",
  "dollar",
  "percent",
  "pct",
  "bps",
  "per",
  "cent",
  "rate",
  "rates",
  "board",
  "year",
  "month",
  "week",
  "quarter",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "rise",
  "rises",
  "rose",
  "fall",
  "falls",
  "fell",
  "slip",
  "slips",
  "hold",
  "holds",
  "hit",
  "hits",
  "climb",
  "climbs",
  "drop",
  "drops",
  "edge",
  "edges",
  "million",
  "billion",
  "trillion",
  "government",
  "official",
  "data",
  "report",
  "show",
  "shows",
  "latest",
  "market",
  "price",
]);

const NON_NEWS_FORMATS = /opinion|editorial|explainer|column|analysis-opinion|commentary/i;

const COUNTRIES: Array<[string, RegExp]> = [
  ["ke", /\b(kenya|kenyan|nairobi|mombasa|cbk|knbs|epra|kesonia)\b/i],
  ["ng", /\b(nigeria|nigerian|lagos|abuja|cbn|naira)\b/i],
  ["za", /\b(south africa|south african|johannesburg|sarb|rand)\b/i],
  ["gh", /\b(ghana|ghanaian|accra|cedi)\b/i],
  ["eg", /\b(egypt|egyptian|cairo)\b/i],
  ["et", /\b(ethiopia|ethiopian|addis ababa|birr)\b/i],
  ["ug", /\b(uganda|ugandan|kampala)\b/i],
  ["tz", /\b(tanzania|tanzanian|dar es salaam)\b/i],
  ["rw", /\b(rwanda|rwandan|kigali)\b/i],
  ["ma", /\b(morocco|moroccan)\b/i],
  ["zm", /\b(zambia|zambian|kwacha)\b/i],
];

const PAN =
  /\b(pan[- ]african|africa-wide|continent|sub-saharan|east africa|west africa|global|world)\b/i;

/** Primary country code from the structured geography field, else the headline. */
export function primaryCountry(
  geography: string | null | undefined,
  headline: string,
): string | null {
  for (const src of [geography ?? "", headline]) {
    if (!src) continue;
    if (src === geography && PAN.test(src)) return "pan";
    let best: { code: string; at: number } | null = null;
    for (const [code, re] of COUNTRIES) {
      const m = re.exec(src);
      if (m && (!best || m.index < best.at)) best = { code, at: m.index };
    }
    if (best) return best.code;
  }
  return null;
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** Drop comparison phrases ("from 15.39% in August", "against August") so they never set the period. */
function stripComparisons(text: string): string {
  return text.replace(
    /\b(from|compared (with|to)|against|versus|vs\.?|up from|down from|previous(ly)?|last)\b[^.;,]{0,40}?\b(january|february|march|april|may|june|july|august|september|october|november|december|q[1-4])\b/gi,
    " ",
  );
}

function periodOf(text: string): string | null {
  const t = stripComparisons(text).toLowerCase();
  const year = /\b(20\d{2})\b/.exec(t)?.[1] ?? "";
  const q = /\b(q[1-4])\b/.exec(t)?.[1];
  if (q) return `${year}${q}`;
  const idx = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(t));
  if (idx >= 0) return `${year}-${String(idx + 1).padStart(2, "0")}`;
  return null;
}

function figuresOf(text: string): string[] {
  return [...text.matchAll(/\d+(?:\.\d+)?(?=\s*(?:%|percent|per cent))/gi)].map((m) =>
    String(Number(m[0])),
  );
}

function indicatorOf(text: string): string | null {
  const t = text.toLowerCase();
  if (/\b(inflation|cpi|consumer price)/.test(t)) return "cpi";
  const tb = /\b(91|182|364)[- ]day\b/.exec(t);
  if (tb && /(t-?bill|treasury bill)/.test(t)) return `tbill-${tb[1]}d`;
  if (/\b(pmi|purchasing managers)/.test(t)) return "pmi";
  if (/\bgdp\b/.test(t)) return "gdp";
  if (/\b(policy rate|central bank rate|\bcbr\b|mpc)/.test(t)) return "policy-rate";
  if (/\b(fuel|pump) prices?\b/.test(t)) return "fuel-price";
  return null;
}

/** Structured key for recurring data releases: country:indicator:period. */
export function dataReleaseKey(
  headline: string,
  geography?: string | null,
  explicitPeriod?: string | null,
): string | null {
  const indicator = indicatorOf(headline);
  const period = explicitPeriod?.trim() ? periodOf(explicitPeriod) : periodOf(headline);
  const country = primaryCountry(geography, headline);
  if (!indicator || !period || !country) return null;
  return `${country}:${indicator}:${period}`;
}

export function normaliseUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()])
      if (/^utm_|^fbclid$|^gclid$/i.test(k)) u.searchParams.delete(k);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}${u.search}`.toLowerCase();
  } catch {
    return null;
  }
}

function distinctive(text: string): Set<string> {
  return new Set(tokenise(text).filter((w) => !GENERIC.has(w) && !/^20\d{2}$/.test(w)));
}

/** Similarity on distinctive words only (entities, specific nouns, numbers). */
export function distinctiveSimilarity(a: string, b: string): number {
  const A = distinctive(a);
  const B = distinctive(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export function assessCoverage(
  candidate: CoverageRecord,
  known: CoverageRecord[],
): CoverageVerdict {
  const url = normaliseUrl(candidate.sourceUrl);
  const key = dataReleaseKey(candidate.title, candidate.geography, candidate.period);
  const cFig = candidate.figure
    ? (figuresOf(candidate.figure)[0] ?? null)
    : (figuresOf(stripComparisons(candidate.title))[0] ?? null);
  const country = primaryCountry(candidate.geography, candidate.title);
  let best: Extract<CoverageVerdict, { verdict: "possible" | "duplicate" }> | null = null;

  for (const k of known) {
    // Opinion, editorial and explainer pieces never block a news development.
    if (k.kind === "post" && k.format && NON_NEWS_FORMATS.test(k.format)) continue;

    if (url && url === normaliseUrl(k.sourceUrl)) {
      return {
        verdict: "duplicate",
        match: k,
        score: 1,
        fields: ["source_url"],
        reason: "Same source URL",
      };
    }
    const kKey = dataReleaseKey(k.title, k.geography, k.period);
    if (key && kKey) {
      const kFig = k.figure
        ? (figuresOf(k.figure)[0] ?? null)
        : (figuresOf(stripComparisons(k.title))[0] ?? null);
      // Different headline figures can never be the same release.
      if (key === kKey && cFig && kFig && cFig !== kFig) continue;
      if (key === kKey)
        return {
          verdict: "duplicate",
          match: k,
          score: 1,
          fields: ["country", "indicator", "period"],
          reason: "Same data release",
        };
      continue; // different country or period of a data release is a new story
    }
    const kCountry = primaryCountry(k.geography, k.title);
    if (country && kCountry && country !== "pan" && kCountry !== "pan" && country !== kCountry)
      continue;

    const score = Math.max(
      distinctiveSimilarity(candidate.title, k.title),
      distinctiveSimilarity(candidate.text, k.text) * 0.9,
    );
    if (score < SOFT_SIMILARITY) continue;
    const verdict = score >= HARD_SIMILARITY ? "duplicate" : "possible";
    if (!best || score > best.score) {
      best = {
        verdict,
        match: k,
        score: Math.round(score * 100) / 100,
        fields: ["headline"],
        reason: verdict === "duplicate" ? "Near-identical story" : "Possible overlap",
      };
    }
  }
  return best ?? { verdict: "new" };
}

/** Fingerprint that only collides on the same headline from the same source on the same day. */
export function intelFingerprint(
  headline: string,
  sourceUrl: string | null | undefined,
  eventAt: string | null | undefined,
): string {
  const slug = tokenise(headline).join("-").slice(0, 120);
  const host = normaliseUrl(sourceUrl)?.split("/")[0] ?? "nosource";
  const day = (eventAt && !Number.isNaN(Date.parse(eventAt)) ? new Date(eventAt) : new Date())
    .toISOString()
    .slice(0, 10);
  return `${slug}|${host}|${day}`;
}
