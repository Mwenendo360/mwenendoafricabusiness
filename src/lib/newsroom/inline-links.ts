// Inline source hyperlinks for autonomous newsroom articles.
//
// House rules enforced here:
// 1. Every hyperlink must resolve to the exact source of the claim it sits on.
// 2. We hyperlink the exact verified source report on its source name. We never
//    link homepages, listings, aggregators or transport URLs.
// 3. A hyperlink covers the concise source name, never the attributed sentence.
// 4. We never append a trailing "Sources" list.

import { mayHyperlink, outletName } from "./attribution";

export type LinkEvidence = { url: string; domain: string; title?: string };

const MD_LINK = /\[[^\]]+\]\((https?:\/\/[^)]+)\)/g;

export function countInlineLinks(body: string): number {
  return (body.match(MD_LINK) ?? []).length;
}

/** Strip a trailing "Sources"/"References" block (the model sometimes adds one). */
export function stripSourcesSection(body: string): string {
  return body
    .replace(
      /\n+(?:---\s*\n+)?#{0,4}\s*\**\s*(sources|references|citations|source list)\s*\**\s*:?\s*\n[\s\S]*$/i,
      "\n",
    )
    .replace(
      /\n+\*(?:this report draws on reporting by|sources?:|references?:|citations?:)[^\n]*\*\s*$/i,
      "",
    )
    .trimEnd();
}

function outletLabel(domain: string): string {
  return outletName(domain);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

// ── Linkable destinations ─────────────────────────────────────────────────
// House policy lives in attribution.ts: exact verified reports are linkable,
// while homepages, listings, aggregators and transport URLs are not.

/**
 * A URL may be hyperlinked only when house policy allows it: a primary or
 * official source, or the specific report page of a news organisation.
 */
export function isLinkableSource(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return mayHyperlink(url);
}

const MD_LINK_FULL = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

/**
 * Attribution guard. A hyperlink may point ONLY at a URL that is part of the
 * verified evidence set, must be an exact verified source page, and its text
 * must not name a different organisation than the
 * link's own domain. Anything else is unlinked: the wording is kept, the link
 * is removed.
 */
export function sanitizeAttribution(bodyMd: string, evidence: LinkEvidence[]): string {
  const allowed = new Map<string, string>(); // url -> domain
  for (const e of evidence ?? []) {
    if (e?.url) allowed.set(e.url, (e.domain || hostOf(e.url)).toLowerCase());
  }
  const allowedHosts = new Set(Array.from(allowed.values()).filter(Boolean));

  return (bodyMd ?? "").replace(
    MD_LINK_FULL,
    (match, text: string, url: string, offset: number) => {
      // Internal Mwenendo links and image embeds are ours to keep.
      if (url.startsWith("/")) return match;
      if (typeof offset === "number" && (bodyMd ?? "")[offset - 1] === "!") return match;
      const host = hostOf(url);
      // Never link a homepage, listing, aggregator or unverified source page.
      if (!isLinkableSource(url)) return text;
      // Unknown destination — never cite a source the research stage didn't verify.
      if (!allowed.has(url) && !allowedHosts.has(host)) return text;
      // Linked text names another outlet in the evidence set → wrong attribution.
      const label = text.toLowerCase();
      const mismatched = Array.from(allowedHosts).some((h) => {
        const other = h.split(".")[0];
        return (
          other &&
          other !== host.split(".")[0] &&
          new RegExp(`\\b${escapeRe(other)}\\b`).test(label)
        );
      });
      return mismatched ? text : match;
    },
  );
}

/** Maximum words allowed for a complete source name used as an inline link. */
export const MAX_ANCHOR_WORDS = 6;

const ANCHOR_STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "in",
  "on",
  "to",
  "for",
  "at",
  "by",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "it",
  "its",
  "that",
  "this",
  "after",
  "over",
  "into",
  "said",
  "says",
  "according",
  "but",
  "not",
  "has",
  "have",
  "had",
  "will",
  "would",
  "which",
]);

/**
 * Pick the precise words a hyperlink should sit on. House rule: a link never
 * swallows a sentence. It covers the concise source name or cited phrase, which must be
 * the ones that actually name what is being cited (the institution, the person,
 * the document, the figure), so the anchor matches the source on the other end.
 */
export function pickAnchorPhrase(text: string, hint?: string): string {
  const words = String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  if (words.length <= MAX_ANCHOR_WORDS) return words.join(" ");

  const bare = (w: string) => w.replace(/[^\p{L}\p{N}%'’.-]/gu, "");

  // 1. A hinted name (usually the institution or the subject of the cited item).
  const hintWords = String(hint ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_ANCHOR_WORDS)
    .map(bare)
    .filter(Boolean);
  if (hintWords.length) {
    for (let i = 0; i + hintWords.length <= words.length; i++) {
      const window = words.slice(i, i + hintWords.length).map(bare);
      if (window.join(" ").toLowerCase() === hintWords.join(" ").toLowerCase()) {
        return words.slice(i, i + hintWords.length).join(" ");
      }
    }
  }

  // 2. The longest run of proper nouns, capped at three words.
  let best: string[] = [];
  let run: string[] = [];
  words.forEach((w, i) => {
    const b = bare(w);
    const proper = /^[\p{Lu}][\p{L}'’.-]*$/u.test(b) && (i > 0 || words.length > 1);
    if (proper) {
      run.push(w);
      if (run.length > best.length) best = run.slice(-MAX_ANCHOR_WORDS);
    } else {
      run = [];
    }
  });
  if (best.length) return best.slice(0, MAX_ANCHOR_WORDS).join(" ");

  // 3. A figure with its unit, e.g. "KSh 4.2 billion".
  const figure = words.findIndex((w) => /\d/.test(w));
  if (figure >= 0) {
    const start = Math.max(0, figure - 1);
    return words.slice(start, start + MAX_ANCHOR_WORDS).join(" ");
  }

  // 4. Otherwise the first meaningful words of the phrase.
  const meaningful = words.filter((w) => !ANCHOR_STOP.has(bare(w).toLowerCase()));
  return (meaningful.length ? meaningful : words).slice(0, MAX_ANCHOR_WORDS).join(" ");
}

/**
 * Post-process a body so no hyperlink runs longer than three words. The wording
 * is never changed: the surplus words are simply moved outside the link.
 */
export function tightenAnchors(bodyMd: string): string {
  const source = String(bodyMd ?? "");
  return source.replace(MD_LINK_FULL, (match, text: string, url: string, offset: number) => {
    const raw = String(text);
    // Image embeds and already-short anchors are left exactly as they are.
    if (source[offset - 1] === "!") return match;
    if (raw.trim().split(/\s+/).length <= MAX_ANCHOR_WORDS) return match;
    const anchor = pickAnchorPhrase(raw, outletLabel(hostOf(url)));
    if (!anchor) return match;
    // House rule: a link always covers whole words, never part of a word.
    const at = wholeWordIndex(raw, anchor);
    if (at < 0) return `[${anchor}](${url})`;
    return `${raw.slice(0, at)}[${anchor}](${url})${raw.slice(at + anchor.length)}`;
  });
}

/**
 * Index of a phrase on whole-word boundaries, or -1 when it only occurs as
 * part of a longer word (e.g. "publication" inside "republication").
 */
function wholeWordIndex(text: string, phrase: string): number {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase)}(?![\\p{L}\\p{N}])`, "u");
  const m = re.exec(text);
  return m ? m.index : -1;
}

// ── Claim-accurate anchor placement ───────────────────────────────────────

type Span = { start: number; end: number; text: string };

/** Sentence spans outside headings, code fences, link targets and images. */
function sentenceSpans(body: string): Span[] {
  const spans: Span[] = [];
  const lines = body.split("\n");
  let offset = 0;
  let fenced = false;
  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (/^\s{0,3}(#{1,6}\s|>|\||!\[)/.test(line)) continue;
    if (!line.trim()) continue;
    // Split on sentence ends only: a full stop followed by whitespace and a new
    // sentence. Decimals like "KSh 4.2 billion" stay in one span.
    let cursor = 0;
    const boundary = /[.!?]["')\]]?\s+(?=[\p{Lu}"'(\[])/gu;
    let b: RegExpExecArray | null;
    while ((b = boundary.exec(line))) {
      const end = b.index + b[0].length;
      const text = line.slice(cursor, end);
      if (text.trim()) spans.push({ start: lineStart + cursor, end: lineStart + end, text });
      cursor = end;
    }
    const tail = line.slice(cursor);
    if (tail.trim())
      spans.push({ start: lineStart + cursor, end: lineStart + line.length, text: tail });
  }
  return spans;
}

function contentWords(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s%'’.-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !ANCHOR_STOP.has(w));
}

function hasLinkAt(body: string, index: number): boolean {
  // Inside an existing markdown link if a "](" follows before the next "[".
  const close = body.indexOf("](", index);
  const open = body.indexOf("[", index);
  const prevOpen = body.lastIndexOf("[", index);
  if (
    prevOpen >= 0 &&
    close >= 0 &&
    (open === -1 || close < open) &&
    body.slice(prevOpen, close).indexOf("]") === -1
  ) {
    return true;
  }
  return false;
}

/**
 * Find the sentence that actually carries `claim` and hyperlink at most three
 * words inside it, choosing the words that name what is being cited.
 */
function linkClaimSentence(body: string, claim: string, url: string, hint: string): string | null {
  const claimWords = new Set(contentWords(claim));
  if (!claimWords.size) return null;

  let best: { span: Span; score: number } | null = null;
  for (const span of sentenceSpans(body)) {
    if (span.text.includes("](")) continue; // already carries a link
    const words = contentWords(span.text);
    if (!words.length) continue;
    let hits = 0;
    for (const w of words) if (claimWords.has(w)) hits++;
    const score = hits / Math.max(4, claimWords.size);
    if (hits >= 2 && (!best || score > best.score)) best = { span, score };
  }
  if (!best || best.score < 0.3) return null;

  // The source name itself is the citation anchor. If the source is not named
  // in this sentence, do not hide the citation on an unrelated claim phrase.
  const sourceAt = wholeWordIndex(best.span.text, hint);
  if (sourceAt >= 0) {
    const start = best.span.start + sourceAt;
    const end = start + hint.length;
    if (hasLinkAt(body, start)) return null;
    const text = body.slice(start, end);
    return `${body.slice(0, start)}[${text}](${url})${body.slice(end)}`;
  }

  // Some source names exceed the link limit. Try a distinctive short masthead
  // form only when it appears as a whole phrase in the attributed sentence.
  const shortHint = hint
    .replace(/^the\s+/i, "")
    .split(/\s+/)
    .slice(0, MAX_ANCHOR_WORDS)
    .join(" ");
  const shortAt = wholeWordIndex(best.span.text, shortHint);
  if (shortAt >= 0) {
    const start = best.span.start + shortAt;
    const end = start + shortHint.length;
    if (hasLinkAt(body, start)) return null;
    const text = body.slice(start, end);
    return `${body.slice(0, start)}[${text}](${url})${body.slice(end)}`;
  }

  return null;
}

/**
 * Guarantees the body carries inline hyperlinks to exact verified sources
 * used.
 * 1. Removes any trailing Sources section and any unverified link.
 * 2. For each verified citation, links the source name inside the sentence
 *    carrying that source's information.
 * 3. Falls back to the first unlinked mention of the institution's name.
 */
export function ensureInlineSourceLinks(
  bodyMd: string,
  evidence: LinkEvidence[],
  citations: Array<{ claim?: string; url?: string }> = [],
): string {
  // Strip any hyperlink the model invented, pointed at another outlet, or
  // attached to the wrong organisation before we add our own verified ones.
  let body = sanitizeAttribution(stripSourcesSection(bodyMd ?? ""), evidence ?? []);

  const seen = new Set<string>();
  const list = (evidence ?? []).filter((e) => {
    if (!e?.url || !isLinkableSource(e.url)) return false;
    const domain = (e.domain || hostOf(e.url)).toLowerCase();
    if (seen.has(domain)) return false;
    seen.add(domain);
    return true;
  });
  const linkableUrls = new Set(list.map((e) => e.url));

  const alreadyLinked = new Set(Array.from(body.matchAll(MD_LINK)).map((m) => m[1]));

  // 1. Claim-accurate links: the anchor sits inside the sentence it sources.
  for (const c of citations ?? []) {
    const url = String(c?.url ?? "");
    const claim = String(c?.claim ?? "");
    if (!url || !claim || alreadyLinked.has(url)) continue;
    if (!linkableUrls.has(url) && !isLinkableSource(url)) continue;
    const hint = outletLabel(hostOf(url));
    const next = linkClaimSentence(body, claim, url, hint);
    if (next) {
      body = next;
      alreadyLinked.add(url);
    }
  }

  // 2. Otherwise link the first unlinked mention of the source's own name
  //    from the second prose paragraph onward (intro must never attribute sources).
  const firstBreak = body.search(/\n{2,}/);
  const hasLaterParagraphs = firstBreak >= 0 && body.slice(firstBreak).trim().length > 0;
  const searchOffset = hasLaterParagraphs ? firstBreak : 0;
  for (const e of list) {
    if (alreadyLinked.has(e.url)) continue;
    const label = outletLabel(e.domain || hostOf(e.url));
    const shortLabel = label.replace(/^the\s+/i, "").trim();
    const candidates = shortLabel && shortLabel !== label ? [label, shortLabel] : [label];
    const tail = body.slice(searchOffset);
    for (const candidate of candidates) {
      const re = new RegExp(`(?<!\\[)\\b${escapeRe(candidate)}\\b(?!\\]\\()`, "i");
      const m = tail.match(re);
      if (m && m.index !== undefined) {
        const at = searchOffset + m.index;
        body = `${body.slice(0, at)}[${m[0]}](${e.url})${body.slice(at + m[0].length)}`;
        alreadyLinked.add(e.url);
        break;
      }
    }
  }

  // Never bolt a detached citation onto the end of the article.
  return tightenAnchors(body);
}
