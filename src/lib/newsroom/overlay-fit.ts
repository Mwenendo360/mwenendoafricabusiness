// Mwenendo — picture-post overlay text fitting (mobile first).
//
// Text burned onto a social image must ALWAYS be complete and readable: never
// chopped mid-word, never cut mid-thought, never running past the safe area.
// The budget below is sized for a phone feed, where the card is roughly
// 360–430 CSS px wide: at that size a line longer than ~20 characters either
// shrinks below comfortable reading size or runs into the side safe margins.
// These are pure functions (safe on client and server) so the editor preview
// validates exactly what the renderer will burn in.
import { capitaliseFirst, fixInstitutionNames, isOfficialInstitution } from "./institution-names";

/**
 * Safe-area budget for the headline block of the 1200 x 1380 (1:1.15) Mwenendo
 * picture-post card. The headline zone is 270 px tall with 64 px side margins,
 * so a medium-weight geometric sans at 56 px fits about 26 characters per line
 * over at most three lines. That is the 10-15 word target in the template spec.
 */
export const OVERLAY_MAX_LINES = 3;
export const OVERLAY_LINE_CHARS = 26;
export const OVERLAY_MAX_CHARS = OVERLAY_MAX_LINES * OVERLAY_LINE_CHARS; // 78
/** Below this the strap looks empty on the canvas. */
export const OVERLAY_MIN_CHARS = 14;

/** Words a complete overlay phrase must never end on. */
const DANGLING = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "after",
  "before",
  "but",
  "by",
  "for",
  "from",
  "if",
  "in",
  "into",
  "is",
  "are",
  "was",
  "were",
  "of",
  "on",
  "or",
  "over",
  "so",
  "than",
  "that",
  "the",
  "their",
  "there",
  "this",
  "to",
  "under",
  "until",
  "up",
  "when",
  "while",
  "with",
  "who",
  "whose",
  "why",
  "how",
  "its",
  "his",
  "her",
  "our",
  "your",
  "has",
  "have",
  "had",
  "will",
  "can",
  "could",
  "should",
  "would",
  "be",
  "been",
  "not",
  "no",
  "amid",
  "about",
]);

/** Low-value words dropped first when a strap is a little too long. */
const FILLER = [
  /\bcurrently\b/gi,
  /\breally\b/gi,
  /\bvery\b/gi,
  /\bactually\b/gi,
  /\bmeanwhile\b/gi,
  /\bin a bid\b/gi,
  /\bin order\b/gi,
  /\bas well\b/gi,
  /\bthat\b/gi,
  /\bnow\b/gi,
];

/** Attribution lead-ins that add no meaning on a picture post. */
const LEAD_INS = [
  /^according to [^,]{1,40},\s*/i,
  /^(?:new )?(?:report|study|survey|data|poll)s? (?:say|says|shows?|finds?|reveals?)[:,]?\s*/i,
  /^(?:breaking|exclusive|update|just in)[:\-—]\s*/i,
];

function deshout(text: string): string {
  const words = text.split(" ").map((w) => {
    const letters = w.replace(/[^A-Za-z-]/g, "");
    // Official institution names (EPRA, KNBS, KETRACO) keep their form.
    if (isOfficialInstitution(letters)) return w;
    if (letters.length >= 4 && letters === letters.toUpperCase()) {
      return w.charAt(0) + w.slice(1).toLowerCase();
    }
    return w;
  });
  return capitaliseFirst(fixInstitutionNames(words.join(" ")));
}

function normalise(input: string): string {
  return (
    String(input ?? "")
      .replace(/[—–]/g, ",")
      .replace(/[*_`#>]/g, "")
      .replace(/[“”"]/g, "")
      // Keep possessives and contractions intact ("Kenya's", not "Kenyas"):
      // only the curly apostrophe is normalised to a straight one.
      .replace(/[’‘]/g, "'")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/#\S+/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*(?:\.{2,}|…)\s*$/, "")
      .replace(/[\s.,;:!?-]+$/, "")
      .trim()
  );
}

/**
 * Split a strap into sentences. Decimals, times and abbreviations ("11.59pm",
 * "KSh 1.6bn", "No. 4") never count as sentence ends: a break is only taken on
 * a full stop, question or exclamation mark that follows a letter and is
 * followed by a space and a capital letter.
 */
function splitStrapSentences(text: string): string[] {
  return text
    .split(/(?<=[\p{L}][.!?])\s+(?=\p{Lu})/gu)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A strap must read as one finished thought. When the text runs on past a full
 * stop, only the complete sentences that fit are kept, and a trailing fragment
 * ("... 30 September. From Thursday") is always dropped.
 */
function keepWholeSentences(text: string, maxChars: number): string {
  const parts = splitStrapSentences(text);
  if (parts.length < 2) return text;
  // A strap that opens on a question and then states its point ("True or
  // False? Fact-Checking Claims ...") is one headline, not a sentence plus a
  // fragment: when the whole of it fits, it is kept whole.
  if (text.length <= maxChars && /\?$/.test(parts[0]!)) return text;
  const complete = parts.filter((p) => /[.!?]$/.test(p));
  if (!complete.length) return parts[0]!;
  let out = "";
  for (const sentence of complete) {
    const next = out ? `${out} ${sentence}` : sentence;
    if (next.length > maxChars) break;
    out = next;
  }
  return out || complete[0]!;
}

function dropDangling(text: string): string {
  const words = text.split(" ").filter(Boolean);
  while (words.length > 3) {
    const last = words[words.length - 1]!.replace(/[^A-Za-z']/g, "").toLowerCase();
    if (!DANGLING.has(last)) break;
    words.pop();
  }
  return words.join(" ").replace(/[\s.,;:-]+$/, "");
}

/** Greedy word wrap into fixed-width lines; never breaks inside a word. */
function greedyWrap(text: string, lineChars: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ").filter(Boolean)) {
    if (!current) {
      current = word;
      continue;
    }
    if (`${current} ${word}`.length <= lineChars) current = `${current} ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Word wrap tuned for a phone-sized card, with a deliberate descending shape:
 * the first line is always the longest and each following line is shorter or
 * equal. That gives every card the same strong visual hierarchy without ever
 * changing, cutting or reordering a word. Never breaks inside a word.
 */
export function wrapOverlay(text: string, lineChars = OVERLAY_LINE_CHARS): string[] {
  const base = greedyWrap(text, lineChars);
  if (base.length <= 1) return base;

  const descending = (arr: string[]) =>
    arr.every((l, i) => i === 0 || l.length <= arr[i - 1]!.length);
  const spread = (arr: string[]) =>
    Math.max(...arr.map((l) => l.length)) - Math.min(...arr.map((l) => l.length));

  // Try every measure that keeps the same line count and pick the most
  // balanced candidate whose lines step down from the first line.
  let best = base;
  let bestDescending = descending(base) ? base : null;
  for (let measure = lineChars - 1; measure >= Math.ceil(text.length / base.length); measure--) {
    const candidate = greedyWrap(text, measure);
    if (candidate.length !== base.length) break;
    if (spread(candidate) < spread(best)) best = candidate;
    if (descending(candidate)) {
      if (!bestDescending || spread(candidate) < spread(bestDescending)) bestDescending = candidate;
    }
  }
  if (bestDescending) return bestDescending;

  // No greedy measure gives a descending shape: rebalance by hand, moving the
  // first word of a line up whenever the line above is not already longer.
  const out = best.map((l) => l.split(" "));
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let i = 1; i < out.length; i++) {
      const prev = out[i - 1]!;
      const cur = out[i]!;
      const prevLen = prev.join(" ").length;
      const curLen = cur.join(" ").length;
      if (curLen <= prevLen || cur.length <= 1) continue;
      const moved = prevLen + 1 + cur[0]!.length;
      if (moved > lineChars + 4) continue;
      prev.push(cur.shift()!);
      changed = true;
    }
    if (!changed) break;
  }
  return out.map((w) => w.join(" ")).filter(Boolean);
}

/**
 * Renderer type scale for the strap, expressed as a share of the image height.
 * Short straps get a bigger, bolder cap-height so they punch in a fast scroll;
 * longer ones step down automatically so nothing clips on a small phone.
 */
export function overlayTypeScale(lines: string[]): {
  /** Cap height of one line as a percentage of image height. */
  linePct: number;
  label: "large" | "medium" | "small";
} {
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  if (lines.length <= 1 && longest <= 16) return { linePct: 7.5, label: "large" };
  if (lines.length <= 2 && longest <= 20) return { linePct: 6.2, label: "medium" };
  if (lines.length <= 3) return { linePct: 5.4, label: "small" };
  return { linePct: 4.7, label: "small" };
}

/**
 * The single Mwenendo headline size, in pixels on the 1200 x 1380 reference
 * canvas. Consistency is the whole point: every picture post uses the SAME
 * typeface, the same medium weight, the same spacing and this same size, so
 * the feed reads as one masthead rather than a different design each day. The
 * fitting rules above guarantee three lines at 26 characters clear the
 * headline zone at this size, so nothing ever needs to shrink.
 */
export const HEADLINE_PX = 64;

/** Retained for callers that still read the ladder; every step is the house size. */
export const HEADLINE_STEPS = [HEADLINE_PX] as const;

/** Line spacing multiplier, fixed for every card. */
export const HEADLINE_LINE_HEIGHT = 1.2;

/** The single Mwenendo headline face and weight, used on every picture post. */
export const HEADLINE_TYPEFACE = "Montserrat ExtraBold";

/** Fixed house headline size: identical on every post, never scaled per story. */
export function headlineTypePx(_lines: string[]): number {
  return HEADLINE_PX;
}

export type OverlayFit = {
  /** The text safe to burn onto the image, complete and unclipped. */
  text: string;
  /** How the renderer should break it (max OVERLAY_MAX_LINES lines). */
  lines: string[];
  /** True when the text fits the safe area without further shortening. */
  fits: boolean;
  /** True when the input had to be shortened to fit. */
  adjusted: boolean;
};

/**
 * Make an overlay phrase safe to burn onto an image: complete thought, no
 * dangling connector, no ellipsis, and short enough that the renderer never
 * has to clip it. Shortening happens intelligently — attribution lead-ins,
 * trailing subordinate clauses and filler words go before whole words are
 * dropped, and words are never cut mid-word.
 */
export function fitOverlayText(input: string, maxChars = OVERLAY_MAX_CHARS): OverlayFit {
  const original = normalise(input);
  if (!original) return { text: "", lines: [], fits: false, adjusted: false };

  let s = original;

  // 0. Never carry a sentence fragment onto the card.
  s = keepWholeSentences(s, maxChars);

  // 1. Attribution lead-ins carry no meaning on a picture post.
  if (s.length > maxChars) {
    for (const re of LEAD_INS) {
      const next = s.replace(re, "").trim();
      if (next && next.length < s.length) s = next;
      if (s.length <= maxChars) break;
    }
  }

  // 2. Keep the clause that carries the story rather than cutting the tail.
  if (s.length > maxChars && /,/.test(s)) {
    const clauses = s
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    const candidate =
      clauses.find((c) => c.length <= maxChars && c.length >= Math.min(28, maxChars)) ??
      clauses
        .slice()
        .sort((a, b) => b.length - a.length)
        .find((c) => c.length <= maxChars);
    if (candidate) s = candidate;
    else s = clauses[0]!;
  }

  // 3. Drop filler words.
  if (s.length > maxChars) {
    for (const re of FILLER) {
      if (s.length <= maxChars) break;
      const next = s.replace(re, " ").replace(/\s+/g, " ").trim();
      if (next.split(" ").length >= 5) s = next;
    }
  }

  // 3b. Cut at a subordinating conjunction so the main clause survives whole
  //     instead of the tail being sliced off mid-thought.
  if (s.length > maxChars) {
    const m = s.match(
      /^(.{20,}?)\s+(?:because|which|so that|while|when|after|before|although|though|unless|despite|as)\b/i,
    );
    if (m?.[1] && m[1].length >= 20) s = m[1].trim();
  }

  // 4. Last resort: drop whole words from the end (never mid-word).
  //    House rule: a chopped strap is never publishable, so this is flagged
  //    as a misfit and the post is held for a rewrite.
  let chopped = false;
  if (s.length > maxChars) {
    const words = s.split(" ");
    let out = "";
    for (const w of words) {
      if (!out) {
        out = w;
        continue;
      }
      if (`${out} ${w}`.length > maxChars) break;
      out = `${out} ${w}`;
    }
    s = out;
    chopped = true;
  }

  s = dropDangling(normalise(s));
  s = deshout(s);

  // The card wraps by pixel width, so a line may run a few characters past the
  // nominal measure. Retry with that tolerance before calling it a misfit.
  let lines = wrapOverlay(s);
  if (lines.length > OVERLAY_MAX_LINES) {
    const loose = wrapOverlay(s, OVERLAY_LINE_CHARS + 4);
    if (loose.length <= OVERLAY_MAX_LINES) lines = loose;
  }
  const fits =
    !chopped &&
    s.length >= OVERLAY_MIN_CHARS &&
    s.length <= maxChars &&
    lines.length <= OVERLAY_MAX_LINES &&
    lines.every((l) => l.length <= OVERLAY_LINE_CHARS + 4);

  return { text: s, lines, fits, adjusted: s !== original };
}

/** Convenience wrapper: the fitted string only. */
export function fitOverlay(input: string, maxChars = OVERLAY_MAX_CHARS): string {
  return fitOverlayText(input, maxChars).text;
}

/** True when the given strap can be rendered complete inside the safe area. */
export function overlayFitsSafely(input: string): boolean {
  return fitOverlayText(input).fits;
}

/**
 * Clean a card headline without ever truncating, dropping words or adding ellipses.
 * Used by the dynamic canvas renderer when full headlines scale down to fit.
 */
export function normaliseHeadlineKeepWords(input: string): string {
  const cleaned = normalise(input);
  if (!cleaned) return "";
  return deshout(cleaned);
}
