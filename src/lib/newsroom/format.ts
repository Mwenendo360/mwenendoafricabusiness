// Mwenendo — house formatting for every article body.
//
// Deterministic (no AI, no cost). Guarantees that nothing is ever published
// as an unbroken block of text: paragraphs are separated by a blank line,
// headings / lists / quotes / media markers get their own breathing room, and
// over-long paragraphs are split at sentence boundaries.

import { normaliseMarkdownTables } from "./tables";
import { highlightSentences } from "./key-highlights";

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+\S/;
const LIST = /^\s{0,3}([-*+]\s+|\d{1,3}[.)]\s+)/;
const QUOTE = /^\s{0,3}>/;
const HR = /^\s{0,3}([-*_]\s?){3,}\s*$/;
const TABLE = /^\s{0,3}\|/;
const MEDIA =
  /^\s*(\[\[(infographic|embed|figure):[^\]]*\]\]|!\[[^\]]*\]\(\s*<[^>]*>\s*\)|!\[[^\]]*\]\([^)\s]*\))\s*$/;

/** Longest a single paragraph may be before it is split for readability. */
const MAX_PARAGRAPH_CHARS = 480;
/** Target size of each split chunk. */
const TARGET_CHARS = 320;

function isBlockLine(line: string): boolean {
  return (
    HEADING.test(line) ||
    LIST.test(line) ||
    QUOTE.test(line) ||
    HR.test(line) ||
    TABLE.test(line) ||
    MEDIA.test(line)
  );
}

/** True when a line ends a sentence (so the next plain line starts a new paragraph). */
const SENTENCE_END = /[.!?…]["'”’)\]]*\s*$/;

/**
 * House rule on emphasis: bold marks a few important words, a key phrase or a
 * figure. A whole paragraph, or most of one, set in bold is not emphasis, it
 * is shouting, so it is normalised back to regular body type. Short, selective
 * emphasis is left exactly as the editor wrote it.
 */
export function normaliseBoldEmphasis(paragraph: string): string {
  const text = paragraph;
  if (!/\*\*|__/.test(text)) return text;
  const spans: Array<{ all: string; inner: string }> = [];
  const re = /\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|(?:^|(?<=[\s(]))__(\S.*?)__(?=[\s.,;:!?)]|$)/gs;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) spans.push({ all: m[0], inner: (m[1] ?? m[2] ?? m[3] ?? "").trim() });
  if (!spans.length) return text;

  const plain = text.replace(/[*_]/g, "").trim();
  const bolded = spans.reduce((n, s) => n + s.inner.length, 0);
  const wholeParagraph = plain.length > 0 && bolded / plain.length > 0.6;

  let out = text;
  for (const span of spans) {
    // A long run of bold is prose, not emphasis.
    if (wholeParagraph || span.inner.length > 140) out = out.replace(span.all, span.inner);
  }
  return out;
}

/**
 * Split headings that the writer emitted inline, e.g. a paragraph ending
 * "... on Tuesday. ## What Next" becomes two lines so the heading always
 * gets its own block with blank lines around it.
 */
/**
 * A subheading is short. When a heading line carries the whole section glued
 * onto it ("## Why Does Unity Matter? The economic potential of ..."), the
 * page renders the entire section in heading type. Cut the line after the
 * heading itself and return the remainder as ordinary prose.
 */
/** Words that never end a subheading, so a capital after them is a proper noun. */
const FUNCTION_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "from",
  "by",
  "with",
  "and",
  "or",
  "but",
  "as",
  "into",
  "across",
  "over",
  "after",
  "before",
  "than",
  "that",
  "when",
  "while",
  "per",
  "under",
  "between",
  "through",
  "during",
  "against",
  "about",
  "amid",
  "despite",
  "versus",
  "via",
  "near",
  "since",
]);

function splitHeadingTail(line: string): string[] {
  const m = /^(\s{0,3}#{1,6}\s+)(.+)$/.exec(line);
  if (!m) return [line];
  const marker = m[1];
  const rest = m[2].trim();
  if (rest.length <= 90) return [line];
  // First sentence terminator followed by more prose is the heading boundary.
  const cut = /^(.{3,90}?[?!.:])\s+(\S.*)$/.exec(rest);
  if (cut) {
    const title = cut[1].trim();
    const tail = cut[2].trim();
    if (title.split(/\s+/).length <= 14 && tail.length >= 40) {
      return [`${marker}${title.replace(/[.:]$/, "")}`, tail];
    }
  }
  // No punctuation between the subheading and the section it swallowed, e.g.
  // "## The legal wall comes down To understand why your bank ...". House
  // subheadings are written in sentence case as often as title case, so the
  // boundary is the first capitalised word that opens a running sentence.
  const words = rest.split(/\s+/);
  for (let i = 2; i < Math.min(words.length - 2, 14); i++) {
    const w = words[i];
    const prev = words[i - 1] ?? "";
    const next = words[i + 1];
    if (!/^[A-Z][A-Za-z'’-]*$/.test(w) || !/^[a-z]/.test(next)) continue;
    const title = words.slice(0, i).join(" ").trim();
    const tail = words.slice(i).join(" ").trim();
    if (title.length < 8 || tail.length < 40) continue;
    // The swallowed section is prose, so it closes at least one sentence.
    if (!/[.!?]/.test(tail)) continue;
    const titleWords = title.split(/\s+/);
    const capitals = titleWords.filter((t) => /^[A-Z0-9]/.test(t)).length;
    const titleCase = capitals >= titleWords.length - 1;
    // A capitalised word straight after a function word or a comma is a proper
    // noun inside the heading, not the start of the section.
    const midPhrase =
      /[,;:]$/.test(prev) || FUNCTION_WORDS.has(prev.toLowerCase().replace(/[^a-z]/g, ""));
    if (!titleCase && midPhrase) continue;
    return [`${marker}${title.replace(/[.:]$/, "")}`, tail];
  }
  return [line];
}

/**
 * A standalone bold line is a subheading the writer emitted with the wrong
 * markup. Promote it, so that bold type only ever appears as a subheading.
 */
function promoteBoldHeading(line: string): string {
  const m = /^\s{0,3}(?:\*\*|__)(.{3,90}?)(?:\*\*|__)\s*:?\s*$/.exec(line);
  if (!m) return line;
  return `## ${m[1].trim().replace(/[:.]$/, "")}`;
}

/** Bold is reserved for subheadings, so strip inline emphasis from prose. */
export function stripInlineBold(text: string): string {
  return text
    .replace(/\*\*\*(.+?)\*\*\*/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|[\s(])__(\S.*?)__(?=[\s.,;:!?)]|$)/g, "$1$2");
}

/**
 * Split headings that the writer emitted inline, e.g. a paragraph ending
 * "... on Tuesday. ## What Next" becomes two lines so the heading always
 * gets its own block with blank lines around it.
 */
function splitInlineHeadings(line: string): string[] {
  return line
    .replace(/([.!?…]["'”’)\]]*)\s+(#{1,6}\s+.+)$/g, "$1\n$2")
    .split("\n")
    .map((l) => promoteBoldHeading(l))
    .flatMap((l) => splitHeadingTail(l));
}

function sentences(text: string): string[] {
  // Decimal points and abbreviations are not sentence boundaries. Keep the
  // separators because splitLongParagraph assembles sentences into chunks.
  return highlightSentences(text).map((sentence) => `${sentence} `);
}

/**
 * Hide markdown links and bare URLs behind placeholders so sentence splitting
 * never cuts a paragraph in the middle of a web address.
 */
function maskLinks(text: string): { masked: string; restore: (s: string) => string } {
  const store: string[] = [];
  const masked = text.replace(/!?\[[^\]]*\]\([^)\s]*\)|(?:https?:\/\/|\/news\/)[^\s)]+/g, (m) => {
    store.push(m);
    return `\u0000L${store.length - 1}\u0000`;
  });
  return {
    masked,
    restore: (s: string) =>
      s.replace(/\u0000L(\d+)\u0000/g, (_m, i: string) => store[Number(i)] ?? ""),
  };
}

/** Break a wall-of-text paragraph into readable paragraphs at sentence ends. */
export function splitLongParagraph(paragraph: string): string[] {
  const text = paragraph.trim();
  if (text.length <= MAX_PARAGRAPH_CHARS) return [text];
  const { masked, restore } = maskLinks(text);
  const out: string[] = [];
  let cur = "";
  for (const s of sentences(masked)) {
    if (cur && (cur + s).trim().length > TARGET_CHARS) {
      out.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  // Never leave a lone dangling fragment.
  if (out.length > 1 && out[out.length - 1].length < 60) {
    const tail = out.pop() as string;
    out[out.length - 1] = `${out[out.length - 1]} ${tail}`.trim();
  }
  return out.filter(Boolean).map((p) => restore(p).trim());
}

/**
 * Apply Mwenendo house formatting to a markdown article body.
 * Idempotent: running it twice produces the same output.
 */
export function formatArticleBody(input: string): string {
  if (!input || !input.trim()) return "";

  // Data tables first: a mangled separator row would otherwise ship to the
  // reader as a wall of pipe characters.
  const src = normaliseMarkdownTables(input)
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    // Older formatting passes may already have split a currency decimal into
    // two paragraphs. Repair only unmistakable amounts, not numbered lists
    // or a sentence ending in a year followed by another numerical sentence.
    .replace(/(\b(?:KSh|KES|USD|EUR|GBP)\s*[\d,]+|[$£€][\d,]+)\.\s*\n\s*(\d+)\b/g, "$1.$2")
    .replace(/[ \t]+$/gm, "");

  const lines = src.split("\n");
  const blocks: string[] = [];
  let para: string[] = [];
  let fence: string | null = null;
  let fenced: string[] = [];

  const flushPara = () => {
    if (!para.length) return;
    const joined = normaliseBoldEmphasis(
      para
        .join(" ")
        .replace(/\s{2,}/g, " ")
        .trim(),
    );
    if (joined) for (const p of splitLongParagraph(joined)) blocks.push(p);
    para = [];
  };

  for (const raw of lines) {
    // A single newline between plain prose lines is a paragraph break when
    // the line above closed a sentence; only true mid-sentence wraps merge.
    for (const line of splitInlineHeadings(raw)) {
      if (fence !== null) {
        fenced.push(line);
        if (FENCE.test(line)) {
          blocks.push(fenced.join("\n"));
          fenced = [];
          fence = null;
        }
        continue;
      }
      if (FENCE.test(line)) {
        flushPara();
        fence = line.trim().slice(0, 3);
        fenced = [line];
        continue;
      }

      if (!line.trim()) {
        flushPara();
        continue;
      }

      if (isBlockLine(line)) {
        flushPara();
        // Keep consecutive list / quote / table lines together in one block.
        const prev = blocks[blocks.length - 1];
        const groupable = LIST.test(line) || QUOTE.test(line) || TABLE.test(line);
        if (
          groupable &&
          prev &&
          prev.split("\n").every((l) => isBlockLine(l)) &&
          ((LIST.test(line) && LIST.test(prev.split("\n")[0])) ||
            (QUOTE.test(line) && QUOTE.test(prev.split("\n")[0])) ||
            (TABLE.test(line) && TABLE.test(prev.split("\n")[0])))
        ) {
          blocks[blocks.length - 1] = `${prev}\n${stripInlineBold(line.trim())}`;
        } else {
          blocks.push(HEADING.test(line) ? line.trim() : stripInlineBold(line.trim()));
        }
        continue;
      }

      para.push(line.trim());
      // Sentence closed on this line: end the paragraph so the next plain
      // line always starts a new block with a blank line between them.
      if (SENTENCE_END.test(line)) flushPara();
    }
  }
  if (fence !== null && fenced.length) blocks.push(fenced.join("\n"));
  flushPara();

  if (!blocks.length) return "";
  const joined = blocks
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return `${ensureIntroBeforeVisuals(joined)}\n`;
}

function isBodyVisualBlock(block: string): boolean {
  const b = block.trim();
  return (
    /^\[\[(?:infographic|chart-video|embed|figure|tv)(?::[^\]]*|\])\]/i.test(b) ||
    /^!\[[^\]]*\]\([^)]+\)/.test(b) ||
    /^\|.+\|[\r\n]+\s*\|[\s:|-]+\|/m.test(b) ||
    /^(?:```|~~~)/.test(b)
  );
}

function isBodyProseBlock(block: string): boolean {
  const b = block.trim();
  return Boolean(b && !isBodyVisualBlock(b) && !/^(?:#{1,6}\s|>|\|)/.test(b));
}

/**
 * Ensures the introduction and second prose paragraph always appear before
 * any table, chart, infographic or embedded visual block.
 */
export function ensureIntroBeforeVisuals(input: string): string {
  const blocks = String(input ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  const proseTotal = blocks.filter(isBodyProseBlock).length;
  if (proseTotal === 0) return blocks.join("\n\n");
  const requiredProse = proseTotal >= 2 ? 2 : 1;

  const out: string[] = [];
  const deferredVisuals: string[] = [];
  let proseSeen = 0;

  for (const block of blocks) {
    if (proseSeen < requiredProse && isBodyVisualBlock(block)) {
      deferredVisuals.push(block);
      continue;
    }
    out.push(block);
    if (isBodyProseBlock(block)) {
      proseSeen++;
      if (proseSeen === requiredProse && deferredVisuals.length) {
        out.push(...deferredVisuals);
        deferredVisuals.length = 0;
      }
    }
  }
  if (deferredVisuals.length) out.push(...deferredVisuals);
  return out.join("\n\n");
}

/**
 * True when a body is publishable prose: has real paragraph structure and no
 * unbroken wall of text.
 */
export function isWellFormatted(body: string): boolean {
  const text = (body ?? "").trim();
  if (!text) return false;
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (text.length > 900 && paras.length < 2) return false;
  return !paras.some(
    (p) =>
      (!isBlockLine(p) && p.length > MAX_PARAGRAPH_CHARS + 200) ||
      // A heading glued inside a paragraph means spacing was lost.
      /[.!?…]["'”’)\]]*\s+#{1,6}\s+\S/.test(p) ||
      // A heading line that swallowed its whole section.
      (/^\s{0,3}#{1,6}\s+/.test(p) && p.length > 120) ||
      // Bold is reserved for subheadings.
      (!/^\s{0,3}#{1,6}\s+/.test(p) && /\*\*\S/.test(p)),
  );
}
