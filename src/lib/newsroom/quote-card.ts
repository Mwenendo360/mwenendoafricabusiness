// Quote Cards: manually entered, verified quotes from business figures.
// Shared, browser-safe rules. No AI ever writes or edits a quote.

export const QUOTE_MIN_WORDS = 10;
export const QUOTE_MAX_WORDS = 35;

export function quoteWordCount(quote: string): number {
  return quote.trim().split(/\s+/).filter(Boolean).length;
}

export type QuoteCardInput = {
  quote: string;
  speaker_name: string;
  organisation: string;
  source_name?: string | null;
  source_url?: string | null;
};

export const CAPTION_MIN_CHARS = 30;
export const CAPTION_MAX_CHARS = 1000;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Caption problems: required, distinct from the quote, house style. */
export function quoteCaptionIssues(quote: string, caption: string | null | undefined): string[] {
  const c = (caption ?? "").trim();
  if (!c) return ["Write a social caption. It must be different from the quote."];
  const issues: string[] = [];
  if (c.length < CAPTION_MIN_CHARS)
    issues.push(`The social caption must be at least ${CAPTION_MIN_CHARS} characters.`);
  if (c.length > CAPTION_MAX_CHARS)
    issues.push(`The social caption must be under ${CAPTION_MAX_CHARS} characters.`);
  const q = norm(quote ?? ""),
    n = norm(c);
  if (q && (n === q || n.includes(q)))
    issues.push("The social caption must not repeat the quote. Frame it with context instead.");
  if (/\u2014/.test(c)) issues.push("Remove the em dash from the social caption.");
  return issues;
}

/** Quality checks that must all pass before a quote can be cleared. */
export function quoteCardIssues(
  card: QuoteCardInput & {
    verified?: boolean;
    image_url?: string | null;
    social_lead?: string | null;
  },
  opts: { forClearance?: boolean } = {},
): string[] {
  const issues: string[] = [];
  const words = quoteWordCount(card.quote ?? "");
  if (words < QUOTE_MIN_WORDS || words > QUOTE_MAX_WORDS)
    issues.push(`The quote must be ${QUOTE_MIN_WORDS} to ${QUOTE_MAX_WORDS} words (now ${words}).`);
  if (/\u2014/.test(card.quote ?? "")) issues.push("Remove the em dash from the quote display.");
  if ((card.speaker_name ?? "").trim().split(/\s+/).length < 2)
    issues.push("Give the speaker's full name.");
  if (!(card.organisation ?? "").trim()) issues.push("Add the speaker's company or organisation.");
  if (card.source_url && !/^https?:\/\//i.test(card.source_url))
    issues.push("The source link must start with http.");
  issues.push(...quoteCaptionIssues(card.quote ?? "", card.social_lead));
  if (opts.forClearance) {
    if (!card.image_url)
      issues.push("The card artwork has not been drawn yet. Open and save the card.");
  }
  return issues;
}

/** Draft caption that frames the speaker without repeating the quote. Editor must refine it. */
export function draftQuoteCaption(card: QuoteCardInput): string {
  const source = (card.source_name ?? "").trim();
  return `${card.speaker_name.trim()} of ${card.organisation.trim()} shares a view on what this means for business in Kenya and across Africa.${source ? ` Source: ${source}` : ""}`;
}

/** Legacy caption builder (quote + attribution). Kept for old rows only. */
export function quoteCardCaption(card: QuoteCardInput): string {
  const q = card.quote.trim().replace(/^["“]|["”]$/g, "");
  const source = (card.source_name ?? "").trim();
  const sourceLine = source ? `\n\nSource: ${source}` : "";
  return `“${q}”\n\n${card.speaker_name.trim()}, ${card.organisation.trim()}${sourceLine}`;
}
