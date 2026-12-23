// Structural house-style guard shared by the filing tool, the agent lint and
// the pre-publication review. Browser-safe, deterministic, no network.

import {
  highlightAdvice,
  parseKeyHighlights,
  wordCount,
  MAX_HIGHLIGHTS,
  MAX_HIGHLIGHT_WORDS,
  MIN_HIGHLIGHT_WORDS,
  LEAD_INTRO_MAX_WORDS,
} from "./key-highlights";
import { isOwnLink, linkTargets } from "./own-links";

/**
 * Remove structure an assistant typed into the body that the page already
 * renders itself: a "Kicker:" line, a Key Highlights block and a trailing
 * In Summary / Summary section (shown from the info card).
 */
export function stripStructuralArtifacts(input: string): { body: string; removed: string[] } {
  const removed: string[] = [];
  let body = String(input ?? "").replace(/\r\n?/g, "\n");

  const kicker = /^\s*(?:\*\*)?kicker(?:\*\*)?\s*:[^\n]*\n+/i;
  if (kicker.test(body)) {
    body = body.replace(kicker, "");
    removed.push("Kicker line");
  }

  // Key Highlights heading plus its following list or sentence lines.
  const highlights =
    /^#{1,6}\s*key\s+highlights?\s*\n+(?:(?:[-*•]\s+|\d+\.\s+)?[^\n#]+\n?)+?(?=\n\s*\n|\n#|$)/im;
  if (highlights.test(body)) {
    body = body.replace(highlights, "");
    removed.push("Key Highlights block");
  }

  // Trailing In Summary / Summary section, to the end of the body.
  const summary = /\n#{1,6}\s*(?:in\s+summary|summary)\s*:?\s*\n[\s\S]*$/i;
  if (summary.test(body)) {
    body = body.replace(summary, "\n");
    removed.push("In Summary section");
  }

  return { body: body.replace(/\n{3,}/g, "\n\n").trim(), removed };
}

const FOREIGN =
  /(?:US\$|\$|USD|EUR|€|GBP|£)\s?\d[\d,.]*(?:\s?(?:million|billion|trillion|[MBT]))?/g;
const KSH = /\b(?:KSh|KES|Ksh)\s?\d/;

/** Foreign money figures in a paragraph that carries no KSh figure. */
export function unconvertedForeignCurrency(text: string): string[] {
  const out: string[] = [];
  for (const para of String(text ?? "").split(/\n{2,}/)) {
    const hits = para.match(FOREIGN);
    if (hits && !KSH.test(para)) out.push(...hits.map((h) => h.trim()));
  }
  return [...new Set(out)].slice(0, 8);
}

export function linkCounts(body: string): { external: number; internal: number } {
  let external = 0;
  let internal = 0;
  for (const url of linkTargets(body)) {
    if (isOwnLink(url)) internal++;
    else if (
      /^https?:\/\//i.test(url) &&
      !/^https?:\/\/(?:www\.)?mwenendo\.(?:news|today)(?=[/?#]|$)/i.test(url)
    )
      external++;
  }
  return { external, internal };
}

/** Body sections longer than this many words without a subheading. */
export function longUnbrokenSections(body: string, maxWords = 350): number {
  let count = 0;
  for (const section of String(body ?? "").split(/^#{2,4}\s+.*$/m)) {
    if (section.trim().split(/\s+/).filter(Boolean).length > maxWords) count++;
  }
  return count;
}

export type StructureReport = {
  /** Problems that must be fixed before filing (refused). */
  blocking: string[];
  /** Problems that hold the article as a draft for the desk. */
  holding: string[];
  /** Artefacts that were or would be stripped automatically. */
  stripped: string[];
  /** Suggestions that never refuse or hold an article. */
  advice: string[];
};

const BANNED_AI_PHRASE_PATTERNS: RegExp[] = [
  /\b(?:this|that|the\s+[a-z0-9-]+)\s+matters\s+because\b/i,
  /\bfor\s+kenyans\s+and\s+businesses\b/i,
  /\bfor\s+kenyans,\s+businesses\b/i,
  /\bit\s+is\s+worth\s+noting\s+that\b/i,
  /\bonly\s+time\s+will\s+tell\b/i,
];

/** Detect canned AI transitional phrases prohibited by the Mwenendo desk style guide. */
export function bannedAiPhrases(text: string): string[] {
  const hits: string[] = [];
  for (const re of BANNED_AI_PHRASE_PATTERNS) {
    const match = String(text ?? "").match(re);
    if (match?.[0]) hits.push(match[0].trim());
  }
  return hits;
}

/** True when the opening lead paragraph attributes or cites a source instead of leading cleanly. */
export function introCitesSource(body: string): boolean {
  const firstPara =
    String(body ?? "")
      .trim()
      .split(/\n{2,}/)[0] ?? "";
  return /^(?:according\s+to\b|in\s+a\s+report\s+by\b|as\s+reported\s+by\b|reports?\s+(?:say|show)\b)/i.test(
    firstPara.trim(),
  );
}

export function checkStructure(input: {
  excerpt?: string | null;
  body?: string | null;
}): StructureReport {
  const blocking: string[] = [];
  const holding: string[] = [];
  let stripped: string[] = [];

  if (input.excerpt != null) {
    const hl = parseKeyHighlights(input.excerpt);
    const n = hl.length;
    if (n < 1)
      blocking.push(
        "Key Highlights is empty; write up to 3 teaser sentences, one per line, in the excerpt field.",
      );
    if (n > MAX_HIGHLIGHTS)
      blocking.push(
        `Key Highlights has ${n} sentences; keep at most ${MAX_HIGHLIGHTS}, each a single teaser sentence.`,
      );
    hl.forEach((h, i) => {
      const w = wordCount(h);
      if (w > MAX_HIGHLIGHT_WORDS)
        blocking.push(
          `Key Highlight ${i + 1} has ${w} words; keep each to one sentence of ${MIN_HIGHLIGHT_WORDS} to ${MAX_HIGHLIGHT_WORDS} words.`,
        );
      if (w < MIN_HIGHLIGHT_WORDS)
        blocking.push(
          `Key Highlight ${i + 1} has only ${w} words; write one sentence of ${MIN_HIGHLIGHT_WORDS} to ${MAX_HIGHLIGHT_WORDS} words.`,
        );
    });
    const lead = hl[0] ? wordCount(hl[0]) : 0;
    if (lead > LEAD_INTRO_MAX_WORDS)
      blocking.push(
        `The lead intro (first highlight) has ${lead} words; keep it to one sentence of at most ${LEAD_INTRO_MAX_WORDS} words.`,
      );
  }

  if (input.body != null) {
    const clean = stripStructuralArtifacts(input.body);
    stripped = clean.removed;
    const body = clean.body;
    const money = unconvertedForeignCurrency(`${input.excerpt ?? ""}\n\n${body}`);
    if (money.length)
      holding.push(
        `Money figures without a KSh conversion (KSh first, foreign amount in brackets): ${money.join(", ")}.`,
      );
    const aiClichés = bannedAiPhrases(`${input.excerpt ?? ""}\n\n${body}`);
    if (aiClichés.length)
      holding.push(
        `Remove canned AI phrasing (${aiClichés.join(", ")}) and write directly like a human journalist.`,
      );
    if (introCitesSource(body))
      holding.push(
        "Opening intro cites a source directly; lead with the sharp news hook and place source attribution from the second paragraph onward.",
      );
    const links = linkCounts(body);
    if (!links.external)
      holding.push(
        "No link to a primary source in the body; link the source inside the sentence it supports.",
      );
    if (!links.internal)
      holding.push("No internal link to a related Mwenendo story (https://mwenendo.news/...).");
    const long = longUnbrokenSections(body);
    if (long)
      holding.push(
        `${long} section(s) run past 350 words without a subheading; add one every 250 to 300 words.`,
      );
  }

  const advice =
    input.excerpt != null && input.body != null ? highlightAdvice(input.excerpt, input.body) : [];

  return { blocking, holding, stripped, advice };
}

export const STRUCTURE_ANTI_PATTERNS =
  "STRUCTURE ANTI-PATTERNS (never do these): never type 'Kicker:' in the body; never put a '# Key highlights' block in the body (highlights go only in `excerpt`, up to 3 single-sentence hooks of 12 to 18 words, one per line, never story summaries); never end the body with '## In Summary' or '## Summary' (In Summary is rendered from `info_card`); never use template subheadings such as 'What to watch next' or 'The road ahead'; never write AI clichés like 'This matters because', 'The figure matters because', 'the X matters because', or 'For Kenyans and businesses'; never cite a source in the opening intro paragraph (put attribution in paragraph two or later). Every money figure appears in KSh first with the foreign amount in brackets; the body links the primary source inline and at least one related Mwenendo story.";
