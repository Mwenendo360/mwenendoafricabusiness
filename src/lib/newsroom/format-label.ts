// Fact Check and Opinion labelling. Browser-safe, deterministic, no network.
//
// Two formats must be recognisable at a glance: the headline names what the
// piece is in its own words (never a bare "FACT CHECK:" or "OPINION:" prefix)
// and every picture post and video carries the format as its label.

export type LabelledFormat = "fact_check" | "opinion";

const OPINION_FORMS = new Set(["opinion", "editorial", "oped", "op-ed", "op_ed", "commentary"]);

/** The labelled format a content type, format slug or card label belongs to, if any. */
export function labelledFormat(value: string | null | undefined): LabelledFormat | null {
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!v) return null;
  if (/^fact[\s_-]?check(?:s|ing)?$/.test(v)) return "fact_check";
  return OPINION_FORMS.has(v) ? "opinion" : null;
}

/** The words printed on picture posts and videos. */
export const FORMAT_CARD_LABEL: Record<LabelledFormat, string> = {
  fact_check: "FACT CHECK",
  opinion: "OPINION",
};

/** The label for a content type, or null for every other format. */
export function formatCardLabel(value: string | null | undefined): string | null {
  const format = labelledFormat(value);
  return format ? FORMAT_CARD_LABEL[format] : null;
}

/** Question headlines are allowed only where the format is itself an inquiry or a debate. */
export function allowsQuestionHeadline(contentType: string | null | undefined): boolean {
  return labelledFormat(contentType) !== null;
}

const GENERIC_PREFIX =
  /^\s*["'“‘]?\s*(?:(?:m360(?:\s*news)?|mwenendo)\s+)?(?:fact[\s-]?check(?:ed|ing)?|opinion|editorial|commentary|op-?ed|viewpoint)\s*(?:piece|column)?\s*[:\-–|]\s*/i;

/** True for "FACT CHECK: ..." and "OPINION: ..." style standalone prefixes. */
export function hasGenericFormatPrefix(headline: string | null | undefined): boolean {
  return GENERIC_PREFIX.test(String(headline ?? ""));
}

/** The three parts every fact check is written in, in this order. */
export const FACT_CHECK_SECTIONS = ["The Claim", "The Facts", "The Verdict"] as const;

/** The only verdicts a fact check may reach, worded exactly like this. */
export const FACT_CHECK_VERDICTS = [
  "Claim is True",
  "Claim is False",
  "Claim is Partially True",
  "Claim is Partially False",
] as const;

const NAMES_FACT_CHECK = /\bfact[\s-]?check(?:s|ed|ing)?\b/i;

/** The short framing phrase a headline opens on, before its colon or question mark. */
export function framingHook(headline: string | null | undefined): string | null {
  const m = /^\s*([^:?]{3,60})[:?]\s+\S/.exec(String(headline ?? ""));
  const hook = m?.[1]?.trim() ?? "";
  const words = hook.split(/\s+/).filter(Boolean).length;
  return words >= 2 && words <= 6 ? hook : null;
}

export const FACT_CHECK_HEADLINE_EXAMPLE =
  "TRUE OR FALSE? Fact-Checking Claims About Kenya's Fuel Prices";
export const OPINION_HEADLINE_EXAMPLE =
  "THE CASE FOR CHANGE: Why Africa Must Rethink Its Economic Priorities";

/** What stops a Fact Check or Opinion headline from identifying itself properly. Empty for other formats. */
export function formatHeadlineIssues(
  headline: string | null | undefined,
  contentType: string | null | undefined,
): string[] {
  const format = labelledFormat(contentType);
  const h = String(headline ?? "").trim();
  if (!format || !h) return [];
  const example = format === "fact_check" ? FACT_CHECK_HEADLINE_EXAMPLE : OPINION_HEADLINE_EXAMPLE;
  if (hasGenericFormatPrefix(h)) {
    return [
      `Headline opens with a bare "${FORMAT_CARD_LABEL[format]}:" style label; work the designation into the headline itself, for example "${example}".`,
    ];
  }
  if (format === "fact_check" && !NAMES_FACT_CHECK.test(h)) {
    return [
      `A fact-check headline must say it is a fact-check in its own words, for example "${example}".`,
    ];
  }
  if (format === "opinion" && !framingHook(h)) {
    return [
      `An opinion headline opens on a short framing phrase that signals argument, for example "${example}".`,
    ];
  }
  return [];
}

/**
 * Social copy for a Fact Check or Opinion piece always says which it is. Copy
 * that already names the format is left alone; other formats are untouched.
 */
export function labelSocialCopy(text: string, contentType: string | null | undefined): string {
  const format = labelledFormat(contentType);
  const body = String(text ?? "");
  if (!format || !body.trim()) return body;
  const names =
    format === "fact_check" ? NAMES_FACT_CHECK : /\b(?:opinion|editorial|commentary)\b/i;
  if (names.test(body)) return body;
  return `${FORMAT_CARD_LABEL[format]} | ${body.trimStart()}`;
}
