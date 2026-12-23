import { z } from "zod";

export const DATA_CARD_LAYOUTS = ["figure-first", "comparison", "trend", "photo"] as const;
export const DATA_CARD_NOT_REPORTED = "Not reported";
export const DATA_CARD_GENERIC_UNIT = "As reported";

export const DataCardEvidenceSchema = z.object({
  figure: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(60),
  period: z.string().trim().min(2).max(120),
  comparison_figure: z.string().trim().max(80).nullable(),
  comparison_period: z.string().trim().max(120).nullable(),
  qualifier: z.string().trim().max(160).nullable(),
  geography: z.string().trim().min(2).max(100),
  context: z.string().trim().min(8).max(160),
});

export type DataCardEvidence = z.infer<typeof DataCardEvidenceSchema>;

export type DataCardSpec = {
  kind: "data-card";
  layout: (typeof DATA_CARD_LAYOUTS)[number];
  headline: string;
  primaryValue: string;
  unit: string | null;
  period: string;
  qualifier: string | null;
  comparisonValue: string | null;
  comparisonLabel: string | null;
  explanation: string;
  geography: string | null;
  sourceName: string;
  sourceUrl: string;
  eventAt: string;
  backgroundImageUrl: string | null;
  narrative?: {
    summary?: string | null;
    whatHappened?: string | null;
    whyItMatters?: string | null;
  } | null;
};

export function tidyDataCardText(value: string, max: number): string {
  return value
    .replace(/[—–]/g, ",")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim()
    .slice(0, max)
    .trim();
}

export function isReportedDataCardValue(value: string | null | undefined): boolean {
  return (
    Boolean(value?.trim()) && !/^(?:not reported|not available|n\/?a)$/i.test(value?.trim() ?? "")
  );
}

const TRAILING_CONNECTORS =
  /(?:,|;|:)\s*$|\b(?:and|or|but|with|including|include|includes|enable|enables|support|supports|cover|covers|for|to|of|in|on|at|by)\s*$/i;

/**
 * Turn the card's verified context into a short social explanation. The social
 * lead deliberately does not repeat the card headline, period or source line.
 */
export function dataCardSocialLead(spec: DataCardSpec): string {
  const context = tidyDataCardText(spec.explanation, 220)
    .replace(/^this (?:figure|number|data) (?:means|shows|represents)\s*(?:that)?\s*/i, "")
    .trim();
  const completeSentence = context.match(/^.*?[.!?](?=\s|$)/)?.[0]?.trim();
  const clauses = context
    .split(/[,;]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  let meaning = completeSentence ?? clauses.slice(0, 2).join(", ") ?? context;
  meaning = meaning
    .replace(TRAILING_CONNECTORS, "")
    .replace(/[,:;\s]+$/, "")
    .trim();
  if (!meaning) meaning = context;
  meaning = `${meaning.charAt(0).toUpperCase()}${meaning.slice(1)}`;
  if (!/[.!?]$/.test(meaning)) meaning += ".";

  return meaning.length <= 275
    ? meaning
    : `${meaning
        .slice(0, 271)
        .replace(/\s+\S*$/, "")
        .replace(/[,:;\s]+$/, "")}.`;
}

export function validateDataCardSpec(spec: DataCardSpec): string[] {
  const issues: string[] = [];
  if (spec.kind !== "data-card") issues.push("This is not a Data Card.");
  if (!/\d/.test(spec.primaryValue)) issues.push("The dominant figure must contain a number.");
  if (!spec.unit?.trim()) issues.push("Add the unit used by the dominant figure.");
  if (!spec.period.trim()) issues.push("Add the period covered by the figure.");
  if (!spec.comparisonValue?.trim())
    issues.push("Add a comparison figure or mark it Not reported.");
  if (!spec.comparisonLabel?.trim())
    issues.push("Add a comparison period or mark it Not reported.");
  if (!spec.geography?.trim()) issues.push("Add the geography covered by the figure.");
  if (!spec.sourceName.trim()) issues.push("Add the source name.");
  try {
    new URL(spec.sourceUrl);
  } catch {
    issues.push("Add the exact source URL.");
  }
  if (!Number.isFinite(Date.parse(spec.eventAt))) issues.push("Add the source event time.");
  if (spec.headline.length < 8 || spec.headline.length > 100)
    issues.push("Keep the headline between 8 and 100 characters.");
  if (spec.explanation.length < 8 || spec.explanation.length > 160)
    issues.push("Keep the explanation to one short, complete sentence (160 characters maximum).");
  return issues;
}

export function dataCardCaption(spec: DataCardSpec, platform: string): string {
  const lead = dataCardSocialLead(spec);
  return platform === "whatsapp" ? `DATA FOCUS: ${lead}` : lead;
}

function sentence(value: string): string {
  const text = value
    .replace(/[—–]/g, ",")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[,:;\s]+$/, "");
  if (!text) return "";
  const first = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

function distinctParagraphs(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const paragraphs: string[] = [];
  for (const value of values) {
    const paragraph = sentence(tidyDataCardText(value ?? "", 700));
    const key = paragraph
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(paragraph);
  }
  return paragraphs;
}

/**
 * Fit an explainer into a hard character budget without ever cutting a
 * sentence in half: whole sentences are kept, in order, until the next one
 * no longer fits.
 */
/**
 * Split prose into sentences without breaking decimals (10.75%, 6.1%) or
 * common abbreviations: a sentence ends only at punctuation followed by
 * whitespace and a capital letter or opening quote.
 */
export function splitSentences(text: string): string[] {
  const parts = text.trim().split(/(?<=[.!?])\s+(?=[A-Z"“'(])/);
  const out: string[] = [];
  for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
    const prev = out[out.length - 1];
    if (prev && /\b(?:vs|e\.g|i\.e|Mr|Ms|Mrs|Dr|Prof|No|St|U\.S|U\.K)\.$/i.test(prev))
      out[out.length - 1] = `${prev} ${part}`;
    else out.push(part);
  }
  return out;
}

const CLICHE_SENTENCE =
  /\b(?:significant|crucial|pivotal|milestone|landmark|game-?changer)\b.*\b(?:development|move|moment|step)\b/i;

function fitWholeSentences(paragraphs: string[], max: number): string {
  const sentences = paragraphs
    .flatMap((paragraph) => splitSentences(paragraph))
    .map((part) => part.trim())
    .filter(Boolean);
  let out = "";
  for (const part of sentences) {
    const next = out ? `${out} ${part}` : part;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/** Leading number of a figure scaled to a comparable value, or null. */
function scaledNumber(value: string): { n: number; unit: string } | null {
  const m = value
    .replace(/,/g, "")
    .match(/(\d+(?:\.\d+)?)\s*(%|per\s?cent|trillion|billion|million|[TBM]\b|bn\b|m\b)?/i);
  if (!m) return null;
  const s = (m[2] ?? "").toLowerCase();
  const mult = /^(?:t|trillion)$/.test(s)
    ? 1e12
    : /^(?:b|bn|billion)$/.test(s)
      ? 1e9
      : /^(?:m|million)$/.test(s)
        ? 1e6
        : 1;
  return { n: Number(m[1]) * mult, unit: /%|cent/.test(s) ? "%" : "" };
}

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

/**
 * A plain-language three-paragraph explainer for a layman, written from the
 * card's verified fields rather than lifted from the article:
 *   1. what the number is, 2. how it compares, 3. why it matters day to day.
 * Deterministic and credit-free; every figure comes from the card itself.
 */
export function dataCardExplainerLead(spec: DataCardSpec, platform: string): string {
  const figure = spec.primaryValue.trim();
  const unit =
    spec.unit &&
    spec.unit !== DATA_CARD_GENERIC_UNIT &&
    !figure.toLowerCase().includes(spec.unit.toLowerCase())
      ? ` ${lowerFirst(spec.unit)}`
      : "";
  const where = spec.geography?.split(/[;,/]/)[0]?.trim();
  const strip = (t: string) =>
    t
      .replace(/\b(?:Reuters|Bloomberg|AFP|AP)\s+(?:reported|said)\s+(?:that\s+)?/gi, "")
      .replace(/\s+as reported by [^.,]+/gi, "");
  // Whole, useful sentences only: no clichés, no fragments, no repeats.
  const used = new Set<string>();
  const key = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const take = (t: string | null | undefined, maxSentences: number): string => {
    if (!t) return "";
    const picked: string[] = [];
    for (const s of splitSentences(strip(tidyDataCardText(t, 900)))) {
      if (picked.length >= maxSentences) break;
      if (s.length < 25 || CLICHE_SENTENCE.test(s) || !/[.!?]$/.test(s)) continue;
      const k = key(s);
      if (used.has(k) || [...used].some((u) => u.includes(k) || k.includes(u))) continue;
      // Do not restate the headline figure once it has been explained.
      if (figure && s.includes(figure) && [...used].some((u) => u.includes(key(figure)))) continue;
      used.add(k);
      picked.push(s);
    }
    return picked.join(" ");
  };
  const n = spec.narrative ?? null;

  // 1. What happened, in plain words.
  const p1 =
    take(n?.summary, 2) ||
    take(spec.explanation, 1) ||
    sentence(
      `${where ? `In ${where}, ` : ""}the figure stands at ${figure}${unit}${spec.period ? ` for ${spec.period}` : ""}`,
    );

  // 2. How it compares with before, then the backstory.
  let comparison = "";
  if (
    isReportedDataCardValue(spec.comparisonValue) &&
    isReportedDataCardValue(spec.comparisonLabel)
  ) {
    const a = scaledNumber(figure);
    const b = scaledNumber(spec.comparisonValue ?? "");
    const dir =
      a && b && a.unit === b.unit && b.n > 0
        ? a.n > b.n
          ? "up from"
          : a.n < b.n
            ? "down from"
            : "unchanged from"
        : "compared with";
    comparison = sentence(
      `That puts it at ${figure}, ${dir} ${spec.comparisonValue} (${lowerFirst(spec.comparisonLabel ?? "")})`,
    );
    used.add(key(comparison));
  }
  const p2 = [comparison, take(n?.whatHappened, comparison ? 1 : 2)].filter(Boolean).join(" ");

  // 3. What it means day to day.
  const whyRaw = take(n?.whyItMatters, 2).replace(
    /^this (?:figure|number|data|decision|partnership|deal) (?:means|shows|matters because)\s*(?:that)?\s*/i,
    "",
  );
  const cleanedWhy = whyRaw.replace(
    /^for (?:ordinary )?households(?: and small businesses)?,\s*/i,
    "",
  );
  const p3 = cleanedWhy
    ? sentence(cleanedWhy.charAt(0).toUpperCase() + cleanedWhy.slice(1).replace(/[.!]$/, ""))
    : "";

  const paragraphs = distinctParagraphs([p1, p2, p3].filter(Boolean));
  const body = paragraphs.join("\n\n");
  const text = platform === "whatsapp" ? `DATA FOCUS\n\n${body}` : body;
  if (platform !== "twitter" || text.length <= 275) return text;
  const fitted = fitWholeSentences(paragraphs, 275);
  if (fitted) return fitted;
  const first = paragraphs[0] ?? text;
  return `${first
    .slice(0, 271)
    .replace(/\s+\S*$/, "")
    .replace(/[,:;\s]+$/, "")}.`;
}
/** Every number stated in a piece of copy, normalised for comparison. */
export function figuresIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((n) => n.replace(/,/g, "").replace(/\.0+$/, ""))
    .filter(Boolean);
}

/**
 * Numbers in the copy that do not appear anywhere in the filed evidence.
 * Anything returned here was never verified and must not be published.
 */
export function unverifiedFigures(copy: string, evidence: string[]): string[] {
  const known = new Set(evidence.flatMap((e) => figuresIn(e ?? "")));
  // A verified figure rounded to the house two-decimal limit is still verified.
  for (const n of [...known]) known.add(roundNumberString(n));
  return [...new Set(figuresIn(copy).filter((n) => !known.has(n)))];
}

function roundNumberString(n: string): string {
  const m = n.match(/^(\d+)\.(\d{3,})$/);
  if (!m) return n;
  const rounded = (Math.round(Number(n) * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  return rounded;
}

/**
 * House rule: figures carry at most two decimal places. Rounds every number
 * with three or more decimals (451.84760 -> 451.85, 3.500 -> 3.5), keeping
 * thousands separators and surrounding text untouched.
 */
export function roundFigureDecimals(value: string | null | undefined): string {
  if (!value) return value ?? "";
  return value.replace(/(\d[\d,]*)\.(\d{3,})(?!\d)/g, (_m, whole: string, dec: string) => {
    const num = Number(`${whole.replace(/,/g, "")}.${dec}`);
    const [i, f] = (Math.round(num * 100) / 100).toFixed(2).split(".");
    const intPart = whole.includes(",") ? Number(i).toLocaleString("en-GB") : i;
    const frac = f.replace(/0+$/, "");
    return frac ? `${intPart}.${frac}` : intPart;
  });
}

/** Adapt the approved three-paragraph explainer to one platform, whole sentences only. */
export function dataCardLeadForPlatform(lead: string, platform: string): string {
  const paragraphs = lead
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const body = paragraphs.join("\n\n");
  if (platform === "whatsapp") return `DATA FOCUS\n\n${body}`;
  if (platform !== "twitter" || body.length <= 275) return body;
  return fitWholeSentences(paragraphs, 275) || body.slice(0, 271).replace(/\s+\S*$/, "") + ".";
}
