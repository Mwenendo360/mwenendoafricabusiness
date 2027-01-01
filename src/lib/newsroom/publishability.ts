// Mwenendo — Publishability Score.
//
// Every published story must give the reader a reason to choose Mwenendo over
// the source material. This module measures that reason before publication.
//
// Deterministic, offline, zero AI credits: pure lexical and structural
// analysis, safe on the client (live editor meter) and on the server
// (autonomous publishing gate).

export type PublishabilityBand = "publish" | "review" | "reject";

export type PublishabilityDimension = {
  id: string;
  label: string;
  max: number;
  score: number;
  note: string;
};

export type PublishabilityReport = {
  score: number;
  band: PublishabilityBand;
  verdict: string;
  dimensions: PublishabilityDimension[];
  improvements: string[];
};

export type PublishabilityInput = {
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
  imageUrl?: string | null;
  category?: string | null;
  section?: string | null;
  subsection?: string | null;
  sectors?: string[] | null;
  /** Number of Questions / Info Card entries filed with the article. */
  infoCardCount?: number | null;
  /** Number of infographics or Data Focus assets attached. */
  visualCount?: number | null;
  /** Configured pass mark (Settings → Publishability Score). Defaults to 70. */
  passMark?: number | null;
};

/** Autonomous publishing threshold. */
export const PUBLISHABILITY_PASS = 70;
/** Below this a story is not worth the desk's time. */
export const PUBLISHABILITY_FLOOR = 50;

/** Clamp a configured pass mark to a sane range; falls back to the default. */
export function resolvePassMark(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return PUBLISHABILITY_PASS;
  return Math.round(Math.min(100, Math.max(PUBLISHABILITY_FLOOR, n)));
}

const FIVE_PILLARS = new Set([
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
  "business",
  "markets",
  "economy",
  "entrepreneurs",
  "billionaires",
]);

const CONSEQUENCE = [
  "means",
  "impact",
  "affect",
  "affects",
  "cost",
  "costs",
  "pay",
  "pays",
  "consequence",
  "result in",
  "knock-on",
  "burden",
  "benefit",
  "save",
  "cheaper",
  "dearer",
  "more expensive",
  "squeeze",
  "relief",
];

const CONTEXT = [
  "compared with",
  "compared to",
  "up from",
  "down from",
  "last year",
  "a year earlier",
  "previously",
  "since",
  "historically",
  "over the past",
  "the first time",
  "record",
  "against",
  "in the same period",
];

const FORWARD = [
  "expected",
  "forecast",
  "set to",
  "will",
  "plans to",
  "next year",
  "in the coming",
  "projected",
  "due to take effect",
  "from january",
  "watch for",
  "what happens next",
];

const TOUCHPOINTS = [
  "loan",
  "loans",
  "borrowing",
  "interest rate",
  "rent",
  "fuel",
  "petrol",
  "diesel",
  "tax",
  "taxes",
  "levy",
  "jobs",
  "wages",
  "salaries",
  "pay",
  "prices",
  "shilling",
  "revenue",
  "profit",
  "electricity",
  "power bill",
  "food",
  "mortgage",
  "inflation",
  "imports",
  "exports",
  "school fees",
  "transport",
  "savings",
  "pension",
  "dividend",
  "customers",
  "small business",
];

const HYPE = [
  "game changer",
  "game-changer",
  "massive",
  "unprecedented",
  "revolutionary",
  "skyrocket",
  "plummet",
  "shocking",
  "insane",
  "mind-blowing",
  "delve",
  "in today's fast-paced",
  "landscape of",
];

const HEDGE = [
  "reportedly",
  "allegedly",
  "rumoured",
  "it is believed",
  "sources say",
  "could be worth",
];

const PRIMARY_DOMAIN = [
  ".go.ke",
  ".gov",
  "gazette",
  "treasury",
  "centralbank",
  "centralbank.go.ke",
  "knbs",
  "cma.or.ke",
  "nse.co.ke",
  "kra.go.ke",
  "judiciary",
  "kenyalaw",
  "parliament",
  "afdb.org",
  "worldbank.org",
  "imf.org",
  "un.org",
  "investor",
  "annualreport",
  "annual-report",
  "sec.gov",
  "companieshouse",
];

function lc(v: string | null | undefined): string {
  return (v ?? "").toLowerCase();
}

function hits(haystack: string, needles: string[]): number {
  let n = 0;
  for (const needle of needles) if (haystack.includes(needle)) n += 1;
  return n;
}

function clamp(n: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(n)));
}

function linksIn(body: string): string[] {
  return Array.from(body.matchAll(/\[[^\]]+\]\((https?:[^)\s]+)\)/g), (m) => m[1] ?? "");
}

function figureCount(body: string): number {
  const matches =
    body.match(
      /(?<![\w-])(?:ksh|kes|usd|\$|£|€)?\s?\d[\d,.]*\s?(?:%|per cent|percent|m\b|b\b|bn\b|t\b|million|billion|trillion)?/gi,
    ) ?? [];
  return matches.filter((m) => /\d/.test(m)).length;
}

/**
 * Score a story out of 100 across the six Mwenendo publishability dimensions.
 * Pure function: no network, no AI, identical result on client and server.
 */
export function scorePublishability(input: PublishabilityInput): PublishabilityReport {
  const title = (input.title ?? "").trim();
  const excerpt = (input.excerpt ?? "").trim();
  const body = (input.body ?? "").trim();
  const all = lc(`${title}\n${excerpt}\n${body}`);
  const bodyL = lc(body);
  const links = linksIn(body);
  const figures = figureCount(body);
  const infoCards = Math.max(0, Number(input.infoCardCount ?? 0));
  const visuals = Math.max(0, Number(input.visualCount ?? 0));
  const subheads = (body.match(/^##\s+\S/gm) ?? []).length;
  const wordCount = body.split(/\s+/).filter(Boolean).length;

  const dimensions: PublishabilityDimension[] = [];
  const improvements: string[] = [];

  // ── 1. Added value and angle (20) ───────────────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    const consequence = hits(lc(excerpt) + " " + bodyL.slice(0, 900), CONSEQUENCE);
    const context = hits(bodyL, CONTEXT);
    const forward = hits(bodyL, FORWARD);
    const whyItMatters =
      /(why it matters|what it means|what this means|so what)/i.test(body) || infoCards >= 2;
    s += Math.min(6, consequence * 2);
    if (!consequence) gaps.push("say what the news costs or saves the reader");
    s += Math.min(5, context * 2);
    if (!context) gaps.push("compare the figure with an earlier period");
    s += Math.min(4, forward * 2);
    if (!forward) gaps.push("add what happens next");
    if (whyItMatters) s += 5;
    else gaps.push("add a Why it matters section or Info Card");
    dimensions.push({
      id: "value",
      label: "Added value and angle",
      max: 20,
      score: clamp(s, 20),
      note: gaps.length ? gaps.join("; ") : "Goes beyond the source announcement.",
    });
    if (gaps.length) improvements.push(`Added value: ${gaps[0]}.`);
  }

  // ── 2. Factual confidence (20) ──────────────────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    s += figures >= 4 ? 8 : figures >= 2 ? 5 : figures >= 1 ? 3 : 0;
    if (figures < 2) gaps.push("carry at least two verified figures");
    const dated =
      /\b(20\d{2}|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(
        body,
      );
    if (dated) s += 4;
    else gaps.push("date the events");
    const named = (body.match(/\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)+/g) ?? []).length;
    s += named >= 3 ? 4 : named >= 1 ? 2 : 0;
    if (named < 3) gaps.push("name the people and institutions involved");
    if (figures > 0 && links.length > 0) s += 4;
    else if (figures > 0) gaps.push("link the source that carries the figures");
    const hype = hits(all, HYPE);
    const hedge = hits(bodyL, HEDGE);
    s -= Math.min(4, hype * 2 + hedge);
    if (hype) gaps.push("remove hype wording");
    if (hedge) gaps.push("replace unsourced hedging with attributed facts");
    dimensions.push({
      id: "facts",
      label: "Factual confidence",
      max: 20,
      score: clamp(s, 20),
      note: gaps.length ? gaps.join("; ") : "Figures, dates and names are specific and sourced.",
    });
    if (gaps.length) improvements.push(`Facts: ${gaps[0]}.`);
  }

  // ── 3. Source quality and hierarchy (15) ────────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    const primary = links.filter((u) => PRIMARY_DOMAIN.some((d) => u.toLowerCase().includes(d)));
    const attributed =
      /\b(according to|said|told|reported|noted|citing|cited|show|shows|showed|revealed|announced|confirmed|data from|figures from|in a statement|filing|ruling|gazette)\b/i.test(
        body,
      );
    if (primary.length) s += 15;
    else if (links.length >= 2) s += 10;
    else if (links.length === 1) s += 8;
    else if (attributed) s += 4;
    if (!primary.length)
      gaps.push("link the primary document: filing, ruling, regulator data or gazette notice");
    if (!links.length) gaps.push("add at least one linked source");
    dimensions.push({
      id: "sources",
      label: "Source quality",
      max: 15,
      score: clamp(s, 15),
      note: primary.length ? "Primary source linked." : gaps.join("; "),
    });
    if (gaps.length) improvements.push(`Sources: ${gaps[0]}.`);
  }

  // ── 4. Usefulness, the clarity contract (15) ────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    const touch = hits(all, TOUCHPOINTS);
    s += Math.min(9, touch * 3);
    if (touch < 2)
      gaps.push("connect the story to everyday money: bills, loans, prices, wages or jobs");
    if (infoCards >= 2) s += 3;
    else gaps.push("fill the Questions / Info Card");
    if (excerpt && excerpt.split(/\s+/).length <= 160) s += 3;
    else gaps.push("write concise Key Highlights that answer what happened and why it matters");
    dimensions.push({
      id: "useful",
      label: "Usefulness to the reader",
      max: 15,
      score: clamp(s, 15),
      note: gaps.length ? gaps.join("; ") : "Explains the practical consequence.",
    });
    if (gaps.length) improvements.push(`Usefulness: ${gaps[0]}.`);
  }

  // ── 5. Relevance and focus (15) ─────────────────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    const cat = lc(input.category);
    if (cat && FIVE_PILLARS.has(cat)) s += 8;
    else gaps.push("file the story under one of the five Mwenendo pillars");
    if (/\bkenya|nairobi|kenyan\b/i.test(all)) s += 4;
    else if (
      /\bafrica|african|nigeria|ghana|tanzania|uganda|rwanda|egypt|south africa\b/i.test(all)
    )
      s += 3;
    else gaps.push("make the Kenyan or African stake explicit");
    if (
      (input.sectors ?? []).filter(Boolean).length &&
      ((input.subsection ?? "").trim() ||
        ((input as { section?: string | null }).section ?? "").trim())
    )
      s += 3;
    else gaps.push("set the subcategory and sector");
    dimensions.push({
      id: "relevance",
      label: "Relevance and focus",
      max: 15,
      score: clamp(s, 15),
      note: gaps.length ? gaps.join("; ") : "Squarely in Mwenendo territory.",
    });
    if (gaps.length) improvements.push(`Relevance: ${gaps[0]}.`);
  }

  // ── 6. Originality and packaging (15) ───────────────────────────────────
  {
    let s = 0;
    const gaps: string[] = [];
    if ((input.imageUrl ?? "").trim()) s += 4;
    else gaps.push("add the article picture");
    if (infoCards >= 1) s += 3;
    else gaps.push("add an Info Card breakdown");
    if (visuals >= 1) s += 3;
    else gaps.push("attach a Data Focus card or infographic");
    if (subheads >= 1 || wordCount < 400) s += 3;
    else gaps.push("break the article with subheadings");
    if (wordCount >= 350) s += 2;
    else if (wordCount < 300)
      gaps.push("write at least 300 words with verified background and context");
    else gaps.push("develop the reporting past 350 words with background and context");
    dimensions.push({
      id: "packaging",
      label: "Originality and packaging",
      max: 15,
      score: clamp(s, 15),
      note: gaps.length ? gaps.join("; ") : "Packaged as a Mwenendo original.",
    });
    if (gaps.length) improvements.push(`Packaging: ${gaps[0]}.`);
  }

  const score = clamp(
    dimensions.reduce((t, d) => t + d.score, 0),
    100,
  );
  const band: PublishabilityBand =
    score >= resolvePassMark(input.passMark)
      ? "publish"
      : score >= PUBLISHABILITY_FLOOR
        ? "review"
        : "reject";
  const verdict =
    band === "publish"
      ? "Clear reason to read this on Mwenendo."
      : band === "review"
        ? "Needs an editor: the reader gain is not strong enough yet."
        : "Too close to the source material to publish.";

  return { score, band, verdict, dimensions, improvements };
}

/** Short diagnostic badge for the Manual Desk and the pipeline log. */
export function publishabilityBadge(report: PublishabilityReport): string {
  const weakest = [...report.dimensions].sort((a, b) => a.score / a.max - b.score / b.max)[0];
  return weakest ? `${report.score}/100 · weakest: ${weakest.label}` : `${report.score}/100`;
}
