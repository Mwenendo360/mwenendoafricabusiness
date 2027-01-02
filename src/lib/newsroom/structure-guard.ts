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
import { CONTENT_AUTHENTICITY_RULE, checkContentAuthenticity } from "./content-authenticity";
import { assessSourceLinks } from "./attribution";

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
      !/^https?:\/\/(?:www\.)?(?:mwenendoafrica\.business|mwenendo\.(?:news|today))(?=[/?#]|$)/i.test(
        url,
      )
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
  /\bit\s+is\s+(?:worth|important)\s+(?:noting|to\s+note)(?:\s+that)?\b/i,
  /\bonly\s+time\s+will\s+tell\b/i,
  /\bin\s+conclusion\b/i,
  /\bin\s+today'?s\s+(?:fast-paced|rapidly\s+changing)\s+world\b/i,
  /\bdelve(?:\s+into|\s+deeper|\s+deep)?\b/i,
  /\btapestry\b/i,
  /\btestament\s+to\b/i,
  /\bever-evolving\b/i,
  /\bmultifaceted\b/i,
  /\bnavigate\s+the\s+complexities\b/i,
  /\bgame-changer\b/i,
  /\bshed\s+light\s+on\b/i,
  /\bpave\s+the\s+way\b/i,
  /\btake\s+a\s+closer\s+look\b/i,
  /\bdeep\s+dive\b/i,
  /\bat\s+the\s+end\s+of\s+the\s+day\b/i,
  /\bthe\s+jury\s+is\s+out\b/i,
  /\bthe\s+mechanics\s+of\b/i,
  /\bunderscore[sd]?\b/i,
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

const VAGUE_ATTRIBUTION_PATTERNS: RegExp[] = [
  /\b(?:recent\s+reporting\s+via|via|from|according\s+to|reported\s+by)\s+google\s+news\b/gi,
  /\bgoogle\s+news\s+(?:reports?|reported|shows?)\b/gi,
  /\baccording\s+to\s+(?:recent|unconfirmed|unspecified|various|some|media)\s+reports?\b/gi,
  /\b(?:recent|media|news|unconfirmed)\s+reports?\s+(?:say|show|indicate|suggest)\b/gi,
  /^(?:reports?\s+(?:say|show|indicate|suggest))\b/gim,
  /\brecent\s+reporting\b(?!\s+(?:by|from)\s+\[?[A-Z])/gi,
];

/** Detect vague or aggregator-based source attributions prohibited by editorial standards. */
export function vagueSourceAttributions(text: string): string[] {
  const hits: string[] = [];
  const src = String(text ?? "");
  for (const re of VAGUE_ATTRIBUTION_PATTERNS) {
    for (const m of src.matchAll(re)) {
      if (m[0]) hits.push(m[0].trim());
    }
  }
  return [...new Set(hits)].slice(0, 8);
}

function isVisualBlock(block: string): boolean {
  const b = block.trim();
  return (
    /^\[\[(?:infographic|chart-video|embed|figure|tv)(?::[^\]]*|\])\]/i.test(b) ||
    /^!\[[^\]]*\]\([^)]+\)/.test(b) ||
    /^\|.+\|[\r\n]+\s*\|[\s:|-]+\|/m.test(b) ||
    /^(?:```|~~~)/.test(b)
  );
}

function isProseBlock(block: string): boolean {
  const b = block.trim();
  return Boolean(b && !isVisualBlock(b) && !/^(?:#{1,6}\s|>|\|)/.test(b));
}

export const MIN_ARTICLE_WORDS = 300;
export const MIN_ARTICLE_PARAGRAPHS = 3;
export const MIN_PARAGRAPHS_PER_SUBHEADING = 2;

/** Word count of substantive article text (strips visual markers, images, heading hashes, and link URLs). */
export function articleWordCount(body: string): number {
  const cleaned = String(body ?? "")
    .replace(/\[\[(?:infographic|chart-video|embed|figure|tv)(?::[^\]]*|\])\]/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^\s)]*\)/gi, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[`*_~>|]/g, " ");
  return cleaned.trim().split(/\s+/).filter(Boolean).length;
}

function splitMarkdownBlocks(body: string): string[] {
  return String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^(#{1,6}\s+[^\n]+)\n(?!\n)/gm, "$1\n\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
}

/** Count of substantive prose paragraphs (excluding headings, quotes, tables and visual markers). */
export function proseParagraphCount(body: string): number {
  return splitMarkdownBlocks(body).filter(isProseBlock).length;
}

/** First prose paragraph of the article body (ignoring headings and visual markers). */
export function firstProseParagraph(body: string): string {
  return splitMarkdownBlocks(body).find(isProseBlock) ?? "";
}

/** True when Key Highlights mention or attribute a reporting source. */
export function highlightsCiteSource(excerpt: string | null | undefined): boolean {
  const text = String(excerpt ?? "").trim();
  if (!text) return false;
  if (/\[[^\]]+\]\(https?:\/\/[^)\s]+\)/i.test(text)) return true;
  if (
    /\b(?:according\s+to|reported\s+by|as\s+reported\s+by|in\s+a\s+report\s+by|data\s+from|figures\s+from|citing|cited\s+by|via\s+google\s+news|in\s+a\s+statement\s+(?:by|from)|press\s+release\s+from)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  return /\b(?:reuters|bloomberg|associated\s+press|afp|bbc|cnbc|cnn|financial\s+times|wall\s+street\s+journal|business\s+daily|daily\s+nation|the\s+standard|the\s+eastafrican)\s+(?:reports?|reported|says?|said|shows?)\b/i.test(
    text,
  );
}

/** True when the opening lead paragraph attributes or cites a source instead of leading cleanly. */
export function introCitesSource(body: string): boolean {
  const firstPara = firstProseParagraph(body);
  if (!firstPara) return false;
  if (
    /^(?:according\s+to\b|in\s+a\s+(?:report|statement|filing|release|briefing|note)\s+(?:by|from)\b|as\s+reported\s+by\b|reports?\s+(?:say|show)\b|citing\b|data\s+from\b|figures\s+from\b)/i.test(
      firstPara,
    )
  ) {
    return true;
  }
  if (
    /,\s*(?:according\s+to|as\s+reported\s+by|citing|data\s+from|figures\s+from)\b/i.test(firstPara)
  ) {
    return true;
  }
  if (
    /\b(?:according\s+to\s+(?:\[[^\]]+\]|the\s+[A-Z]|[A-Z][a-z]+)|reported\s+by\s+\[?[A-Z]|said\s+in\s+(?:a|an|its)\s+(?:statement|report|filing|press\s+release|notice))\b/i.test(
      firstPara,
    )
  ) {
    return true;
  }
  for (const url of linkTargets(firstPara)) {
    if (!isOwnLink(url) && /^https?:\/\//i.test(url)) return true;
  }
  return false;
}

/** True when a table, chart or infographic appears before the introduction and second paragraph. */
export function visualBeforeIntroOrPara2(body: string): boolean {
  const blocks = splitMarkdownBlocks(body);
  const totalProse = blocks.filter(isProseBlock).length;
  const requiredProse = totalProse >= 2 ? 2 : totalProse;
  let seenProse = 0;
  for (const block of blocks) {
    if (isProseBlock(block)) seenProse++;
    else if (isVisualBlock(block) && seenProse < requiredProse) return true;
  }
  return false;
}

/** Subheadings exceeding the four-word limit (stripping listicle rank numbers like "1. "). */
export function oversizedSubheadings(body: string, maxWords = 4): string[] {
  const bad: string[] = [];
  const lines = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  for (const line of lines) {
    const m = /^\s{0,3}#{2,6}\s+(.+)$/.exec(line);
    if (!m) continue;
    const raw = m[1].replace(/[*_`]/g, "").trim();
    const cleaned = raw.replace(/^\d+\.\s+(?=[^:]+:)/, "").trim();
    const words = cleaned.split(/\s+/).filter(Boolean).length;
    if (words > maxWords) bad.push(raw);
  }
  return bad;
}

/** Subheadings followed by fewer than the required number of prose paragraphs. */
export function thinSubheadingSections(
  body: string,
  minParagraphs = MIN_PARAGRAPHS_PER_SUBHEADING,
): Array<{ heading: string; paragraphs: number }> {
  const blocks = splitMarkdownBlocks(body);
  const thin: Array<{ heading: string; paragraphs: number }> = [];
  let current: { heading: string; paragraphs: number } | null = null;
  for (const block of blocks) {
    const m = /^\s{0,3}#{2,6}\s+(.+)$/.exec(block);
    if (m) {
      if (current && current.paragraphs < minParagraphs) thin.push(current);
      current = { heading: m[1].replace(/[*_`]/g, "").trim(), paragraphs: 0 };
      continue;
    }
    if (current && isProseBlock(block)) current.paragraphs++;
  }
  if (current && current.paragraphs < minParagraphs) thin.push(current);
  return thin;
}

export function checkStructure(input: {
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
}): StructureReport {
  const blocking: string[] = [];
  const holding: string[] = [];
  const advice: string[] = [];
  let stripped: string[] = [];

  if (input.title != null || input.excerpt != null || input.body != null) {
    const auth = checkContentAuthenticity({
      ...(input.title !== undefined ? { title: input.title } : {}),
      excerpt: input.excerpt ?? null,
      body: input.body ?? null,
      requireHeadline: input.title !== undefined,
    });
    if (!auth.ok) {
      blocking.push(...auth.reasons);
    }
  }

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
    if (highlightsCiteSource(input.excerpt)) {
      blocking.push(
        "Key Highlights must not mention or attribute sources; keep attribution inside the article body from the second paragraph onward.",
      );
    }
  }

  if (input.body != null) {
    const clean = stripStructuralArtifacts(input.body);
    stripped = clean.removed;
    const body = clean.body;
    const bodyWords = articleWordCount(body);
    if (bodyWords < MIN_ARTICLE_WORDS)
      blocking.push(
        `Article is too short (${bodyWords} words); write at least ${MIN_ARTICLE_WORDS} words with verified background and context.`,
      );
    const proseParas = proseParagraphCount(body);
    if (proseParas < MIN_ARTICLE_PARAGRAPHS)
      blocking.push(
        `Add background and context: only ${proseParas} prose paragraph${proseParas === 1 ? "" : "s"} found (minimum ${MIN_ARTICLE_PARAGRAPHS} covering the lead, supporting evidence and context).`,
      );
    const money = unconvertedForeignCurrency(`${input.excerpt ?? ""}\n\n${body}`);
    if (money.length)
      holding.push(
        `Money figures without a KSh conversion (KSh first, foreign amount in brackets): ${money.join(", ")}.`,
      );
    const vague = vagueSourceAttributions(`${input.excerpt ?? ""}\n\n${body}`);
    if (vague.length)
      blocking.push(
        `Replace vague source attribution (${vague.join(", ")}) with the exact original publication, institution or official record.`,
      );
    if (visualBeforeIntroOrPara2(body))
      blocking.push(
        "Move tables, charts and infographics below the introduction and second paragraph.",
      );
    const longSubs = oversizedSubheadings(body, 4);
    if (longSubs.length)
      blocking.push(
        `Keep every subheading to four words or fewer (${longSubs.slice(0, 3).join("; ")}).`,
      );
    const thinSubs = thinSubheadingSections(body, MIN_PARAGRAPHS_PER_SUBHEADING);
    if (thinSubs.length) {
      const list = thinSubs
        .slice(0, 3)
        .map((s) => `"${s.heading}" (${s.paragraphs})`)
        .join(", ");
      blocking.push(
        `Write at least ${MIN_PARAGRAPHS_PER_SUBHEADING} prose paragraphs after every subheading (${list}).`,
      );
    }
    const aiClichés = bannedAiPhrases(`${input.excerpt ?? ""}\n\n${body}`);
    if (aiClichés.length)
      holding.push(
        `Remove canned AI phrasing (${aiClichés.join(", ")}) and write directly like a human journalist.`,
      );
    if (introCitesSource(body))
      holding.push(
        "Opening intro cites a source directly; lead with the sharp news hook and place source attribution from the second paragraph onward.",
      );
    const sourceAudit = assessSourceLinks(body);
    if (sourceAudit.aggregatorLinks.length) {
      blocking.push(
        `Remove news aggregator or redirect link(s) (${sourceAudit.aggregatorLinks.slice(0, 2).join(", ")}) and link directly to the original primary source or report.`,
      );
    }
    if (sourceAudit.nonSpecificLinks.length) {
      holding.push(
        `Replace generic homepage or section link(s) (${sourceAudit.nonSpecificLinks.slice(0, 2).join(", ")}) with a direct link to the exact statement, document or report.`,
      );
    }
    const links = linkCounts(body);
    if (!links.external)
      holding.push(
        "No link to a primary source in the body; link the source inside the sentence it supports.",
      );
    if (!links.internal)
      advice.push(
        "No internal link to a related Mwenendo story yet (optional while no related articles are published; add when relevant coverage exists).",
      );
    const long = longUnbrokenSections(body);
    if (long)
      holding.push(
        `${long} section(s) run past 350 words without a subheading; add one every 250 to 300 words.`,
      );
  }

  if (input.excerpt != null && input.body != null) {
    advice.push(...highlightAdvice(input.excerpt, input.body));
  }
  if (input.body != null) {
    const sourceAudit = assessSourceLinks(input.body);
    if (sourceAudit.secondaryOnly) {
      advice.push(
        "Only secondary media links were found; check for a primary source first (official statement, press release, report or verified account) and cite it directly instead.",
      );
    }
  }

  return { blocking, holding, stripped, advice };
}

export const STRUCTURE_ANTI_PATTERNS = `STRUCTURE ANTI-PATTERNS (never do these): ${CONTENT_AUTHENTICITY_RULE} Never file thin briefs under 300 words or fewer than 3 prose paragraphs lacking background and context; never type 'Kicker:' in the body; never put a '# Key highlights' block in the body (highlights go only in \`excerpt\`, up to 3 single-sentence hooks of 12 to 18 words, one per line, never story summaries); never end the body with '## In Summary' or '## Summary' (In Summary is rendered from \`info_card\`); never use template subheadings such as 'What to watch next' or 'The road ahead'; keep every subheading to four words or fewer and write at least 2 prose paragraphs after every subheading; never place a table, chart or infographic before the introduction and second paragraph; never write AI clichés like 'This matters because', 'The figure matters because', 'the X matters because', or 'For Kenyans and businesses'; never use vague attributions such as 'Recent reporting via Google News'; never cite or attribute a source in Key Highlights or the opening intro paragraph (begin source attribution from the second paragraph onward). Every money figure appears in KSh first with the foreign amount in brackets; the body links the primary source inline. Internal links to related Mwenendo stories are optional for now when no related articles are published—do not insert category index URLs just to satisfy a link count.`;
