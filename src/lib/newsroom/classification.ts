// Mwenendo — editorial classification (topic + section) and the reader-facing
// category label printed on every picture-post card.
//
// Core rule enforced by this module:
//   correct classification -> publish -> picture post -> social lead ->
//   "Full story in comments." -> first comment with the short article link.
//
// The label must describe what the story actually IS, not merely echo the
// database slug: a Kenyan cabinet row is POLITICS, a story about two other
// countries falling out is GEOPOLITICS, a story about a musician is
// CELEBRITY NEWS rather than the flatter ENTERTAINMENT NEWS.

import { NEWS_CATEGORIES, normalizeCategory } from "@/lib/news-categories";
import { formatCardLabel } from "./format-label";

/** Every slug the taxonomy accepts. */
const VALID = new Set(NEWS_CATEGORIES.map((c) => c.slug));

/** Section / content-type values that own the card label outright. */
const SECTION_LABEL: Record<string, string> = {
  opinion: "OPINION",
  editorial: "OPINION",
  oped: "OPINION",
  analysis: "ANALYSIS",
  explainer: "EXPLAINER",
  explainers: "EXPLAINER",
};

/** Base label per category slug (legacy fallback only; cardCategoryLabel owns the live labels). */
const TOPIC_LABEL: Record<string, string> = {
  "african-business": "AFRICA IN FOCUS",
  "african-markets": "MARKET WATCH",
  "african-economy": "ECONOMY WATCH",
  "african-entrepreneurs": "FOUNDERS WATCH",
  "african-billionaires": "BILLIONAIRES WATCH",
  "african-current-affairs": "CURRENT AFFAIRS",
  general: "AFRICA IN FOCUS",
};

const KENYA =
  /\b(kenya|kenyan|nairobi|mombasa|kisumu|nakuru|eldoret|ruto|gachagua|kindiki|parliament of kenya|senate|county|counties|iebc|epra|kra|nhif|sha|matatu)\b/i;

const GEOPOLITICS =
  /\b(sanction|sanctions|treaty|ceasefire|nato|united nations|un security council|diplomat|diplomatic|foreign ministry|border dispute|invasion|war|tariffs?|trade war|summit|bilateral|embassy|geopolitic\w*|annex\w*)\b/i;

const MARKETS =
  /\b(nse|nairobi securities exchange|share price|shares|stock|stocks|equities|bond|bonds|treasury bill|t-bill|index|commodit\w*|exchange rate|shilling|dollar|forex|yield|dividend|earnings|profit after tax|listed)\b/i;

const ECONOMY =
  /\b(gdp|inflation|central bank|cbk|monetary policy|interest rate|benchmark rate|budget|public debt|deficit|tax|taxation|levy|levies|kra|treasury|imports?|exports?|trade balance|remittance\w*|unemployment|wages|economic growth|world bank|imf)\b/i;

// Other African countries / the continent. Kenya is tested first, so it is
// safe that "kenya|kenyan" also appears here as a backstop.
const AFRICA =
  /\b(africa|african|pan-african|afrexim|afdb|ecowas|sadc|eac|nigeria|nigerian|south africa|south african|egypt|egyptian|ghana|ghanaian|tanzania|tanzanian|uganda|ugandan|ethiopia|ethiopian|senegal|senegalese|morocco|moroccan|algeria|algerian|tunisia|tunisian|angola|angolan|mozambique|cameroon|ivory coast|côte d'ivoire|zambia|zimbabwe|botswana|namibia|rwanda|rwandan|kenya|kenyan)\b/i;

// International / non-African scope.
const WORLD =
  /\b(world|worldwide|global|international|overseas|united states|u\.s\.|usa|american|china|chinese|europe|european|britain|british|u\.k\.|india|indian|japan|japanese|asia|asian|gulf|gcc|opec|imf|world bank|federal reserve|the fed|wall street|silicon valley|russia|russian|brazil|brazilian|australia|canada|germany|german|france|french|middle east)\b/i;

// Corporate power and governance signals -> CORPORATE POLITICS.
const CORPORATE =
  /\b(boardroom|board of directors|governance|shareholders?|stakeholders?|executives?|chief executive|c-suite|ceo|chief financial officer|cfo|takeover|merger|acquisition|proxy|succession|management shake-?up|controlling stake|ownership stake|audit committee|investor revolt|boardroom row|boardroom battle)\b/i;

// Workplace and labour signals -> WORKPLACE POLITICS.
const WORKPLACE =
  /\b(layoffs?|retrench\w*|redundan\w*|union\w*|trade union|strike|industrial action|go-?slow|wages?|salary|salaries|pay rise|pay cut|minimum wage|hiring|recruitment|retention|workforce|employees?|headcount|human resources|dismissal|sacked|fired|grievance|collective bargaining|labour dispute|labor dispute|working conditions)\b/i;

/** Count non-overlapping matches of a sticky regex (force global). */
function countMatches(re: RegExp, text: string): number {
  const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
  return (text.match(new RegExp(re.source, flags)) ?? []).length;
}

type GeoFocus = "KENYA" | "AFRICA" | "WORLD";

function geoFocus(text: string): GeoFocus {
  if (KENYA.test(text)) return "KENYA";
  if (AFRICA.test(text)) return "AFRICA";
  if (WORLD.test(text)) return "WORLD";
  // Mwenendo is an Africa-first publication.
  return "AFRICA";
}

function inFocusLabel(geo: GeoFocus): string {
  if (geo === "WORLD") return "WORLD IN FOCUS";
  if (geo === "KENYA") return "KENYA IN FOCUS";
  return "AFRICA IN FOCUS";
}

export type ClassificationInput = {
  category?: string | null;
  /** Section / content type: standard, opinion, analysis, explainer, breaking… */
  contentType?: string | null;
  headline?: string | null;
  standfirst?: string | null;
  bodyMd?: string | null;
  breaking?: boolean;
};

export type Classification = {
  /** Canonical taxonomy slug stored on the article. */
  category: string;
  /** Section / content type the article is filed under. */
  contentType: string;
  /** Complete, reader-friendly label printed on the picture-post card. */
  cardLabel: string;
  /** True when the article carries a real, non-fallback classification. */
  confirmed: boolean;
};

/** True when the slug is a real taxonomy category (not empty, not invented). */
export function isValidCategory(slug: string | null | undefined): boolean {
  return !!slug && VALID.has(String(slug).trim().toLowerCase());
}

/**
 * The complete, reader-friendly category label for the picture-post card.
 * Reflects the actual content, not just the database slug.
 */
export function cardCategoryLabel(input: ClassificationInput): string {
  const text = `${input.headline ?? ""} ${input.standfirst ?? ""} ${(input.bodyMd ?? "").slice(0, 1200)}`;
  const ct = String(input.contentType ?? "")
    .trim()
    .toLowerCase();

  // Fact Check and Opinion own the label outright, breaking or not: the reader
  // must always be able to tell them from straight reporting.
  const formatLabel = formatCardLabel(ct);
  if (formatLabel) return formatLabel;
  if (input.breaking || ct === "breaking" || ct === "breaking_news") return "BREAKING NEWS";
  if (SECTION_LABEL[ct]) return SECTION_LABEL[ct]!;

  const slug = normalizeCategory(input.category, "general");

  // Business pillar: corporate / workplace politics override the geography
  // "in focus" label. Whichever side has more distinctive keyword hits wins;
  // a tie resolves to CORPORATE POLITICS.
  if (slug === "african-business") {
    const corporateHits = countMatches(CORPORATE, text);
    const workplaceHits = countMatches(WORKPLACE, text);
    if (corporateHits || workplaceHits) {
      if (workplaceHits > corporateHits) return "WORKPLACE POLITICS";
      return "CORPORATE POLITICS";
    }
    return inFocusLabel(geoFocus(text));
  }

  if (slug === "african-markets") return "MARKET WATCH";
  if (slug === "african-economy") return "ECONOMY WATCH";
  if (slug === "african-entrepreneurs") return "FOUNDERS WATCH";
  if (slug === "african-billionaires") return "BILLIONAIRES WATCH";

  // general fallback: reflect the real story type when detectable.
  if (MARKETS.test(text)) return "MARKET WATCH";
  if (ECONOMY.test(text)) return "ECONOMY WATCH";
  return inFocusLabel(geoFocus(text));
}

/**
 * Resolve and confirm the classification of an article before it is published
 * and before any picture post is generated. The same result is used for the
 * website section and the card label, so the two can never disagree.
 */
export function resolveClassification(input: ClassificationInput): Classification {
  const category = normalizeCategory(input.category, "general");
  const contentType =
    String(input.contentType ?? "")
      .trim()
      .toLowerCase() || "standard";
  return {
    category,
    contentType,
    cardLabel: cardCategoryLabel({ ...input, category, contentType }),
    confirmed: isValidCategory(category),
  };
}
