/** Teaser rules: at most three highlights, one sentence each, 12-18 words. */
export const MAX_HIGHLIGHTS = 3;
export const MAX_HIGHLIGHT_WORDS = 18;
export const MIN_HIGHLIGHT_WORDS = 12;
/** The copy under the lead headline: one sentence, ≤80 words. */
export const LEAD_INTRO_MAX_WORDS = 80;

/** Sentence segmentation preserves decimal figures and common abbreviations. */
export function highlightSentences(text: string): string[] {
  const segmenter = new Intl.Segmenter("en-GB", { granularity: "sentence" });
  return Array.from(segmenter.segment(text), ({ segment }) => segment.trim()).filter(Boolean);
}

export function parseKeyHighlights(excerpt: string): string[] {
  const clean = excerpt.replace(/\*+/g, "").trim();
  const lines = clean
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-•·]\s*|\d+[.)]\s+)/, "").trim())
    .filter(Boolean);
  return lines.flatMap(highlightSentences);
}

export function highlightCount(_body?: string): number {
  return MAX_HIGHLIGHTS;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** First sentence of the excerpt only, never more than 80 words, ending cleanly. */
export function leadIntro(
  excerpt: string | null | undefined,
  maxWords = LEAD_INTRO_MAX_WORDS,
): string {
  const first = parseKeyHighlights(String(excerpt ?? ""))[0] ?? "";
  const words = first.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return first;
  return `${words
    .slice(0, maxWords)
    .join(" ")
    .replace(/[,;:]+$/, "")}…`;
}

const HOOK_STOP = new Set([
  "with",
  "from",
  "that",
  "this",
  "have",
  "been",
  "were",
  "will",
  "their",
  "which",
  "while",
  "than",
  "into",
  "about",
  "after",
  "also",
  "more",
  "over",
  "said",
  "says",
]);

function hookWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !HOOK_STOP.has(w))
      .map((w) => w.replace(/s$/, "")),
  );
}

/** The paragraph a reader meets straight after the highlights. */
function openingParagraph(body: string): string {
  return (
    body
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .find((b) => b && !/^(#|!\[|>|\||\[\[)/.test(b)) ?? ""
  );
}

/** Share of a highlight's own words that the opening paragraph already uses. */
export const HIGHLIGHT_ECHO_SHARE = 0.7;
/** Money and percentage figures the highlights may carry between them. */
export const MAX_HIGHLIGHT_FIGURES = 2;

const FIGURE =
  /(?:KSh|US\$|\$|€|£)\s?\d[\d,.]*\s?[KMBT]?\b|\d[\d,.]*\s?(?:%|per cent|percent|million|billion|trillion)/gi;

/**
 * Advice, never a refusal: highlights that give the story away. A highlight
 * that says what the first paragraph says, or a stack of figures, answers the
 * reader before the story starts, and they leave.
 */
export function highlightAdvice(
  excerpt: string | null | undefined,
  body: string | null | undefined,
): string[] {
  const highlights = parseKeyHighlights(String(excerpt ?? ""));
  const out: string[] = [];
  const opening = hookWords(openingParagraph(String(body ?? "")));
  if (opening.size) {
    highlights.forEach((h, i) => {
      const own = hookWords(h);
      if (own.size < 5) return;
      const shared = [...own].filter((w) => opening.has(w)).length;
      if (shared / own.size >= HIGHLIGHT_ECHO_SHARE) {
        out.push(
          `Key Highlight ${i + 1} repeats the opening paragraph; readers meet the same sentence twice. Reword it as a hook, or use it for the tension or the open question the story goes on to answer.`,
        );
      }
    });
  }
  const figures = highlights.join(" ").match(FIGURE)?.length ?? 0;
  if (figures > MAX_HIGHLIGHT_FIGURES) {
    out.push(
      `Key Highlights carry ${figures} figures; keep the one that makes the story and leave the rest for the body, so there is a reason to read on.`,
    );
  }
  return out;
}
