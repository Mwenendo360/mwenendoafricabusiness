// Panel copy quality: everything printed inside a preview infographic must be
// a complete, punchy, polished line. Nothing lifted raw from the article body,
// no stray punctuation, no orphan clauses and no generic filler.
//
// Deterministic and client-safe so the composer, the automatic pipeline and
// the manual collage editor all judge copy by exactly the same rules.

/** Openers that signal a clause lifted out of a sentence, not a written label. */
const ORPHAN_OPENERS = new Set([
  "if",
  "when",
  "while",
  "whilst",
  "although",
  "though",
  "because",
  "since",
  "unless",
  "that",
  "which",
  "who",
  "whom",
  "whose",
  "and",
  "but",
  "or",
  "so",
  "yet",
  "as",
  "also",
  "however",
  "meanwhile",
  "therefore",
  "thus",
  "then",
  "plus",
  "besides",
  "it",
  "they",
  "he",
  "she",
  "this",
  "these",
  "those",
  "there",
  "here",
  "his",
  "her",
  "their",
  "its",
  "such",
  "said",
  "says",
  "according",
]);

/** Words a compact label must never end on. */
const DANGLING_ENDINGS =
  /\b(and|or|but|with|to|of|for|from|as|at|in|on|by|because|while|that|than|the|a|an|its|their|this|these)$/i;

/** Marketing and filler wording that says nothing about the figure. */
const FILLER_PHRASES = [
  /these verified figures/i,
  /show the scale of the development/i,
  /the defining figures?/i,
  /the figure defining/i,
  /key (?:figure|statistic|data)s? (?:at a glance|from the story)/i,
  /by the numbers/i,
  /at a glance/i,
  /data (?:point|snapshot)s?$/i,
  /^(?:figures?|numbers?|statistics?|data|details?|information)$/i,
  /\b(staggering|whopping|massive|game[- ]chang\w+|unprecedented|skyrocket\w*|plummet\w*)\b/i,
];

/** Close a bracket or quote pair, or drop the stray opener entirely. */
function balanceMarks(value: string): string {
  let text = value;
  const pairs: Array<[string, string]> = [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ];
  for (const [open, close] of pairs) {
    const opens = text.split(open).length - 1;
    const closes = text.split(close).length - 1;
    if (opens === closes) continue;
    // An unbalanced bracket reads as broken copy, so remove both characters
    // and keep the words they held.
    text = text.split(open).join(" ").split(close).join(" ");
  }
  // A lone quotation mark reads as broken copy. An apostrophe inside a word
  // (Kenya's, shareholders') is punctuation, not a quote, so it is kept.
  for (const mark of ['"', "“", "”"]) {
    if ((text.split(mark).length - 1) % 2 === 1) text = text.split(mark).join("");
  }
  for (const mark of ["'", "‘", "’"]) {
    const quotes = text.match(new RegExp(`(^|\\s)${mark}|${mark}(\\s|$)`, "g")) ?? [];
    if (quotes.length % 2 === 1) {
      text = text.replace(
        new RegExp(`(^|\\s)${mark}|${mark}(\\s|$)`, "g"),
        (_m, a = "", b = "") => `${a}${b}`,
      );
    }
  }
  return text;
}

/**
 * Clean one line of panel copy: strip markdown, links, stray punctuation and
 * leading joining words, then capitalise. Never truncates a thought.
 */
export function tidyPanelText(value: string | null | undefined): string {
  let text = (value ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`>#|]/g, " ")
    .replace(/—/g, ", ")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = balanceMarks(text).replace(/\s+/g, " ").trim();
  // Stray punctuation at either end: leading joiners, trailing commas,
  // semicolons, colons, dashes, ellipses and doubled full stops.
  text = text
    .replace(/^[\s,;:.\-–—…)\]}]+/, "")
    .replace(/[\s,;:\-–—]+$/, "")
    .replace(/\.{2,}$/, "")
    .replace(/\s+([,;:.%])/g, "$1")
    .replace(/,(?=\S)/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A panel label is a printed phrase, not a sentence: it carries no full stop
 * or other terminal punctuation.
 */
export function tidyPanelLabel(value: string | null | undefined): string {
  return tidyPanelText(value)
    .replace(/[.!?]+$/, "")
    .trim();
}

/** A figure prints as the number itself, never with trailing punctuation. */
export function tidyPanelFigure(display: string | null | undefined): string {
  return (display ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.,;:\-–—]+/, "")
    .replace(/[.,;:\-–—]+$/, "")
    .trim();
}

export function isGenericPanelCopy(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  return FILLER_PHRASES.some((pattern) => pattern.test(text));
}

/**
 * A label is publishable when it is a short, self-contained noun phrase that a
 * reader understands on its own, beside the figure.
 */
export function isPunchyPanelLabel(value: string): boolean {
  const text = tidyPanelText(value).replace(/[.!?]+$/, "");
  const words = text.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 7) return false;
  if (text.length < 8 || text.length > 64) return false;
  if (isGenericPanelCopy(text)) return false;
  if (DANGLING_ENDINGS.test(text)) return false;
  if (ORPHAN_OPENERS.has(words[0]!.toLowerCase().replace(/[^a-z]/g, ""))) return false;
  // A clause split out of prose still carries its internal punctuation.
  if (/[,;:]/.test(text)) return false;
  if (/[([{]|[)\]}]/.test(text)) return false;
  return true;
}

/** A panel title states what the figures show, in a few plain words. */
export function isPunchyPanelTitle(value: string): boolean {
  const text = tidyPanelText(value).replace(/[.!?]+$/, "");
  const words = text.split(" ").filter(Boolean);
  if (words.length < 3 || words.length > 10) return false;
  if (text.length < 12 || text.length > 80) return false;
  if (isGenericPanelCopy(text)) return false;
  if (DANGLING_ENDINGS.test(text)) return false;
  if (/^(why|how|what|when|where|who|which)\b/i.test(text)) return false;
  if (ORPHAN_OPENERS.has(words[0]!.toLowerCase().replace(/[^a-z]/g, ""))) return false;
  return true;
}
