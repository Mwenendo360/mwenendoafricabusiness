// Deterministic editorial classifier.
//
// This is the reasoning layer, not a keyword matcher. It reads a finished
// article the way a desk editor does and answers three questions:
//
//   1. What is this story primarily about?
//   2. Who is it most relevant to?
//   3. Where would a reader naturally expect to find it?
//
// It produces a full filing: primary category, genuinely relevant secondary
// categories, section, subsection, geography, article type and a confidence
// score. Everything is pure and free; the AI pass in classify.server.ts only
// runs when this layer is genuinely unsure.

import { NEWS_CATEGORIES, isGeographicCategory, normalizeCategory } from "@/lib/news-categories";
import { detectSectors } from "@/lib/news-sectors";
import { detectPlaces } from "@/lib/news-geography";
import {
  TAXONOMY,
  OPINION_TYPES,
  ANALYSIS_TYPES,
  defaultSectionFor,
  geoGateways,
  sectionsFor,
  type GeoScope,
} from "@/lib/news-taxonomy";

export type ClassifyInput = {
  headline?: string | null;
  standfirst?: string | null;
  body?: string | null;
  tags?: string[] | null;
  /** Section/content type chosen by the desk: standard, opinion, analysis... */
  contentType?: string | null;
  /** Optional hint from the lead. Never allowed to outweigh the article. */
  topicHint?: string | null;
};

export type ClassifyResult = {
  primary: string;
  secondary: string[];
  section: string;
  subsection: string | null;
  geo: GeoScope;
  /** Industry dimension. Never a category. */
  sectors: string[];
  /** Geography dimension: countries, regions, continent or world. */
  places: string[];
  topics: string[];
  /** 0-100. */
  confidence: number;
  needsReview: boolean;
  articleType: "news" | "opinion" | "analysis";
  reasons: string[];
  scores: Record<string, number>;
};

// ── Text zones ─────────────────────────────────────────────────────────────
// A subject named in the headline is what the story is about. The same word
// buried in paragraph eleven is context. Weighting the zones is what stops a
// bank story becoming a technology story because it mentions an app.

type Zones = { head: string; lead: string; body: string; all: string };

function norm(s: string | null | undefined): string {
  return ` ${String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9&\s]/g, " ")
    .replace(/\s+/g, " ")} `;
}

function zones(input: ClassifyInput): Zones {
  const head = norm(`${input.headline ?? ""} ${(input.tags ?? []).join(" ")}`);
  const lead = norm(input.standfirst ?? "");
  const raw = String(input.body ?? "");
  const body = norm(raw.slice(0, 6000));
  return { head, lead, body, all: `${head}${lead}${body}` };
}

function count(hay: string, needle: string): number {
  if (!needle) return 0;
  const n = ` ${needle.toLowerCase().trim()} `.replace(/\s+/g, " ");
  const probe = n.trimEnd();
  let hits = 0;
  let at = hay.indexOf(probe);
  while (at >= 0 && hits < 6) {
    hits++;
    at = hay.indexOf(probe, at + probe.length);
  }
  return hits;
}

/** Weighted evidence for one cue phrase. Multi-word cues count for more. */
function cueScore(z: Zones, cue: string): number {
  const words = cue.trim().split(/\s+/).length;
  const specificity = words >= 3 ? 2.2 : words === 2 ? 1.6 : 1;
  const head = Math.min(2, count(z.head, cue)) * 6;
  const lead = Math.min(2, count(z.lead, cue)) * 3;
  const body = Math.min(3, count(z.body, cue)) * 1;
  return (head + lead + body) * specificity;
}

// ── Geography ──────────────────────────────────────────────────────────────

const KENYA_CUES = [
  "kenya",
  "kenyan",
  "nairobi",
  "mombasa",
  "kisumu",
  "nakuru",
  "eldoret",
  "ksh",
  "shilling",
  "kra",
  "cbk",
  "nse",
  "epra",
  "iebc",
  "county",
  "counties",
  "parliament",
  "treasury",
  "safaricom",
  "equity bank",
  "kcb",
  "ruto",
  "matatu",
  "sha",
  "nhif",
  "knbs",
];
const EAC_CUES = [
  "uganda",
  "tanzania",
  "rwanda",
  "burundi",
  "south sudan",
  "east african community",
  "eac",
  "kampala",
  "dar es salaam",
  "kigali",
];
const AFRICA_CUES = [
  "africa",
  "african",
  "nigeria",
  "ghana",
  "ethiopia",
  "south africa",
  "egypt",
  "african union",
  "afcfta",
  "naira",
  "cedi",
  "rand",
];

function geoOf(z: Zones): { geo: GeoScope; kenya: number } {
  const score = (cues: string[]) => cues.reduce((t, c) => t + cueScore(z, c), 0);
  const ke = score(KENYA_CUES);
  const eac = score(EAC_CUES);
  const af = score(AFRICA_CUES);
  if (ke >= 6 && ke >= eac && ke >= af * 0.6) return { geo: "kenya", kenya: ke };
  if (eac >= 6 && eac >= af) return { geo: "east-africa", kenya: ke };
  if (af >= 6) return { geo: "africa", kenya: ke };
  return { geo: "global", kenya: ke };
}

// ── Article type ───────────────────────────────────────────────────────────

const OPINION_SIGNALS = [
  "in my view",
  "i believe",
  "we should",
  "must be said",
  "argues",
  "opinion",
  "this newspaper",
  "our view",
  "let us be honest",
];
const ANALYSIS_SIGNALS = [
  "what this means",
  "the bigger picture",
  "why it matters",
  "explainer",
  "here is how",
  "breaking it down",
  "the data shows",
  "analysis",
];

function articleTypeOf(z: Zones, contentType: string): ClassifyResult["articleType"] {
  if (OPINION_TYPES.has(contentType)) return "opinion";
  if (ANALYSIS_TYPES.has(contentType)) return "analysis";
  const op = OPINION_SIGNALS.reduce((t, c) => t + cueScore(z, c), 0);
  const an = ANALYSIS_SIGNALS.reduce((t, c) => t + cueScore(z, c), 0);
  if (op >= 8 && op > an) return "opinion";
  if (an >= 10) return "analysis";
  return "news";
}

// ── Category / section scoring ─────────────────────────────────────────────

type SectionScore = { category: string; section: string; score: number; subsection: string | null };

function scoreSections(z: Zones): SectionScore[] {
  const out: SectionScore[] = [];
  for (const node of TAXONOMY) {
    if (node.category === "general") continue;
    // Kenya and Africa are geographic gateways, not subject desks. They are
    // scored, so a story that really is "about Kenya" can still land there,
    // but discounted so a genuine subject desk always wins the primary slot.
    const geoDiscount = isGeographicCategory(node.category) ? 0.35 : 1;
    for (const sec of node.sections) {
      let score = sec.cues.reduce((t, c) => t + cueScore(z, c), 0);
      let bestSub: string | null = null;
      let bestSubScore = 0;
      for (const sub of sec.subsections) {
        const s = sub.cues.reduce((t, c) => t + cueScore(z, c), 0);
        // A subsection hit is also evidence for its parent section.
        score += s * 0.6;
        if (s > bestSubScore) {
          bestSubScore = s;
          bestSub = sub.slug;
        }
      }
      score *= geoDiscount;
      if (score > 0)
        out.push({
          category: node.category,
          section: sec.slug,
          score,
          subsection: bestSubScore >= 6 ? bestSub : null,
        });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

function scoreCategories(sections: SectionScore[], z: Zones): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const s of sections) {
    // The strongest desk defines the category; extra desks add less, so a
    // story does not win a category by scraping points across many shelves.
    totals[s.category] =
      (totals[s.category] ?? 0) + (totals[s.category] ? s.score * 0.35 : s.score);
  }
  // Category aliases are the weakest evidence of all: one point each, capped.
  for (const c of NEWS_CATEGORIES) {
    if (c.slug === "general") continue;
    let alias = 0;
    for (const a of c.aliases)
      alias += Math.min(3, count(z.head, a)) * 1.5 + Math.min(2, count(z.lead, a));
    if (alias > 0) totals[c.slug] = (totals[c.slug] ?? 0) + Math.min(8, alias);
  }
  return totals;
}

// ── Safeguards ─────────────────────────────────────────────────────────────
//
// Each rule corrects a specific, repeatable misfiling. They adjust scores;
// none of them force a category on their own.

const MARKET_MOVE = [
  "share price",
  "shares fell",
  "shares rose",
  "yield",
  "auction",
  "index",
  "dividend",
  "bourse",
  "counter",
  "investors bought",
];
const COMPANY_ANGLE = [
  "profit after tax",
  "revenue",
  "results",
  "chief executive",
  "board",
  "acquisition",
  "merger",
];
const CONSUMER_MONEY = [
  "borrowers",
  "customers will pay",
  "households",
  "savers",
  "depositors",
  "your money",
  "monthly repayment",
];
const WEALTH_ANGLE = [
  "billionaire",
  "millionaire",
  "net worth",
  "richest",
  "fortune",
  "tycoon",
  "rich list",
  "family fortune",
];
const FOUNDER_ANGLE = [
  "founder",
  "co-founder",
  "she started",
  "he started",
  "started the business",
  "entrepreneur",
  "built the company",
  "her journey",
  "his journey",
];

function applySafeguards(
  totals: Record<string, number>,
  z: Zones,
  reasons: string[],
): Record<string, number> {
  const t = { ...totals };
  const bump = (slug: string, factor: number, why: string) => {
    if (!t[slug]) return;
    t[slug] = t[slug]! * factor;
    reasons.push(why);
  };

  const marketMove = MARKET_MOVE.reduce((n, c) => n + cueScore(z, c), 0);
  const companyAngle = COMPANY_ANGLE.reduce((n, c) => n + cueScore(z, c), 0);
  const consumerMoney = CONSUMER_MONEY.reduce((n, c) => n + cueScore(z, c), 0);
  const wealthAngle = WEALTH_ANGLE.reduce((n, c) => n + cueScore(z, c), 0);
  const founderAngle = FOUNDER_ANGLE.reduce((n, c) => n + cueScore(z, c), 0);

  // A story about what a traded instrument did belongs in Markets, not in the
  // generic company or economy desks.
  if (marketMove >= 14)
    bump("african-markets", 1.35, "Priced-instrument angle files under Markets");

  // A company is not an industry: strong single-company evidence keeps the
  // story in Business even when the sector is discussed around it.
  if (companyAngle >= 14 && marketMove < 14)
    bump("african-business", 1.2, "Single-company performance angle");

  // Household consequence is an Economy story: a lending rate story affects
  // borrowers, even though a bank and a regulator are involved.
  if (consumerMoney >= 14) bump("african-economy", 1.25, "Direct household money consequence");

  // Policy and tax belong to Economy even when a named ministry or company
  // dominates the quotes.
  if (cueScore(z, "finance bill") + cueScore(z, "tax") + cueScore(z, "levy") >= 18) {
    bump("african-economy", 1.2, "Tax and public finance angle");
  }

  // The person who built the business is the story, not the company's numbers.
  if (founderAngle >= 16 && wealthAngle < 20) {
    bump("african-entrepreneurs", 1.3, "The business builder is the editorial angle");
  }

  // A passing mention of a rich person does not make a Billionaires story: the
  // wealthy individual has to be the reason the story exists.
  if (t["african-billionaires"]) {
    if (wealthAngle >= 20)
      bump("african-billionaires", 1.3, "The individual's wealth is the story");
    else {
      t["african-billionaires"] = t["african-billionaires"]! * 0.5;
      reasons.push("A wealthy person is mentioned but is not the editorial angle");
    }
  }

  return t;
}

// ── Main ───────────────────────────────────────────────────────────────────

export const REVIEW_THRESHOLD = 75; // below this an editor is asked to look
export const FORCE_THRESHOLD = 60; // below this nothing is filed at all

export function classifyDeterministic(input: ClassifyInput): ClassifyResult {
  const z = zones(input);
  const reasons: string[] = [];
  const contentType = String(input.contentType ?? "standard")
    .trim()
    .toLowerCase();
  const articleType = articleTypeOf(z, contentType);
  const { geo } = geoOf(z);

  const sectionScores = scoreSections(z);
  const totals = applySafeguards(scoreCategories(sectionScores, z), z, reasons);

  const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const [topSlug, topScore] = ranked[0] ?? ["general", 0];
  const runnerUp = ranked[1]?.[1] ?? 0;

  // Confidence: how much evidence there is, and how clearly the leader wins.
  const strength = Math.min(1, (topScore as number) / 45);
  const margin = topScore > 0 ? ((topScore as number) - runnerUp) / (topScore as number) : 0;
  let confidence = Math.round((strength * 0.6 + margin * 0.4) * 100);

  let primary = topScore >= 10 ? normalizeCategory(topSlug, "general") : "general";
  if (primary === "general") {
    // Never force a filing. A hint may stand in only when the article itself
    // gave us nothing at all, and it is filed at low confidence for review.
    const hint = normalizeCategory(input.topicHint, "");
    if (hint && hint !== "general") {
      primary = hint;
      confidence = Math.min(confidence, 55);
      reasons.push("No dominant subject in the article; fell back to the commissioning topic");
    } else {
      confidence = Math.min(confidence, 45);
      reasons.push("No dominant subject identified");
    }
  }

  // Section + subsection: the most specific shelf inside the chosen category.
  const inPrimary = sectionScores.filter((s) => s.category === primary);
  const bestSection = inPrimary[0];
  const section = bestSection?.section ?? defaultSectionFor(primary).slug;
  const subsection = bestSection?.subsection ?? null;
  if (!sectionsFor(primary).some((s) => s.slug === section))
    reasons.push("Section fell back to the category default");

  // Secondary categories: only genuinely relevant desks, never a keyword echo.
  const secondary: string[] = [];
  for (const [slug, score] of ranked.slice(1)) {
    if (slug === primary || slug === "general" || isGeographicCategory(slug)) continue;
    const share = topScore > 0 ? (score as number) / (topScore as number) : 0;
    if (share >= 0.55 && (score as number) >= 14) secondary.push(slug);
    if (secondary.length >= 2) break;
  }

  // Geographic gateways are attached from the geography, not from the subject
  // scoring, so a Kenyan business story is discoverable under Kenya without
  // ever losing its subject desk.
  for (const g of geoGateways(geo)) {
    if (g !== primary && !secondary.includes(g)) secondary.push(g);
  }

  // Geography is a lens, not a category: it never replaces the subject, but a
  // global story with no African relevance is filed as such and ranks lower.
  const topics = Array.from(
    new Set(
      (input.tags ?? [])
        .map((t) => String(t).trim())
        .filter(Boolean)
        .slice(0, 8),
    ),
  );

  if (articleType === "opinion") reasons.push("Filed as opinion, never presented as straight news");

  const needsReview = confidence < REVIEW_THRESHOLD;

  // Sector and geography are separate dimensions, resolved from the article
  // itself and never allowed to change the pillar.
  const detectText = `${input.headline ?? ""} ${input.standfirst ?? ""} ${(input.tags ?? []).join(" ")} ${String(input.body ?? "").slice(0, 4000)}`;
  const sectors = detectSectors(detectText, 2);
  const places = detectPlaces(detectText, 3);

  return {
    primary,
    secondary,
    section,
    subsection,
    geo,
    sectors,
    places,
    topics,
    confidence: Math.max(0, Math.min(100, confidence)),
    needsReview,
    articleType,
    reasons,
    scores: Object.fromEntries(ranked.slice(0, 6).map(([k, v]) => [k, Math.round(v as number)])),
  };
}
