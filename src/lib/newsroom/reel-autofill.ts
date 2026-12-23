// Drafts a story video's script from the article itself, with no AI. Each beat
// (stored as a ReelSlide) is one of the article's own key points as `explainer`,
// with a strap line as `headline` that names the angle and never repeats it. Browser-safe, shared by
// the queue, the editor and the AI tool.

import type { ReelSlide } from "./card-canvas";
import { EXPLAINER_MAX_LINES } from "./card-canvas";
import {
  MAX_REEL_BEATS,
  MIN_REEL_BEATS,
  SLIDE_HEADLINE_MAX_WORDS,
  approxExplainerLines,
  cleanSlideText,
  explainerRepeatsHeadline,
  headlineEcho,
} from "./card-motion";
import { highlightSentences, parseKeyHighlights } from "./key-highlights";

type CountLines = (text: string) => number;

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const pointKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Words a headline must never end on: they leave the phrase hanging. */
const TRAILING = new Set([
  "a",
  "an",
  "the",
  "of",
  "to",
  "in",
  "on",
  "for",
  "and",
  "or",
  "but",
  "after",
  "as",
  "at",
  "by",
  "with",
  "from",
  "its",
  "his",
  "her",
  "their",
  "over",
  "is",
  "are",
  "was",
  "were",
  "will",
  "has",
  "have",
  "had",
  "that",
  "which",
  "who",
  "into",
  "amid",
  "than",
  "be",
  "been",
  "not",
  "no",
  "says",
  "said",
  "per",
  "about",
  "up",
  "this",
  "these",
]);
/** A sentence opening on one of these cannot be cut at its first comma without changing its meaning. */
const SUBORDINATE =
  /^(although|though|while|if|despite|after|before|when|because|as|since|unless|until|with|without|should|had)\b/i;
const MIN_CLAUSE_WORDS = 8;
const DEPENDENT =
  /^(that|this|these|those|it|they|he|she|his|her|their|its|such|but|and|however|meanwhile|still|so)\b/i;
const JOINING = new Set([
  "and",
  "but",
  "as",
  "after",
  "while",
  "amid",
  "because",
  "despite",
  "before",
  "although",
]);
/** Joining words that start a second clause wherever they fall in a headline. */
const CLAUSE_START = new Set([
  "after",
  "as",
  "while",
  "amid",
  "because",
  "despite",
  "before",
  "although",
]);

/** Stricter than the editor's check: a drafted headline may share a name with its explainer, little more. */
const echoes = (headline: string, explainer: string) =>
  headlineEcho(headline, explainer).share >= 0.5;

/**
 * Headlines that name a slide's angle. The first group whose test matches the
 * explainer is tried first, so the sentence underneath pays the headline off.
 */
const ANGLES: Array<{ test: RegExp; labels: string[] }> = [
  {
    test: /\b(port|cargo|shipping|export\w*)\b.*\b(delay\w*|wait\w*|miss\w*|storage)|\b(delay\w*|wait\w*|miss\w*|storage)\b.*\b(port|cargo|shipping|export\w*)/i,
    labels: ["A COSTLY WAIT", "MISSED SAILINGS", "THE PRICE OF DELAY"],
  },
  {
    test: /\b(electricity|power|fuel|petrol|diesel)\b.*\b(cost|charge|bill|price|ris|increas)|\b(cost|charge|bill|price|ris|increas)\w*\b.*\b(electricity|power|fuel|petrol|diesel)\b/i,
    labels: ["A COSTLIER MONTH", "THE BILL GETS BIGGER"],
  },
  {
    test: /\b(shares?|investors?|bourse|stock market)\b/i,
    labels: ["THE OWNERSHIP GAP", "A STAKE IN THE FUTURE"],
  },
  {
    test: /\b(asked|urged|criticis\w+|oppos\w+|petition\w*|challeng\w+|protest\w*|sued|rejected|demand\w*)\b/i,
    labels: ["THE PUSHBACK BEGINS", "NOT EVERYONE AGREES"],
  },
  { test: /\b(warn\w*|risks?|threat\w*|fears?)\b/i, labels: ["THE RISK AHEAD", "A WARNING SIGN"] },
  {
    test: /\b(because|due to|blam\w+|driven by|pushed up|caused|as a result|forced by)\b/i,
    labels: ["THE REASON BEHIND IT", "THE PRESSURE BEHIND IT"],
  },
  {
    test: /\b(households?|consumers?|families|customers|homes?|motorists|commuters|tenants|borrowers|taxpayers|shoppers)\b/i,
    labels: ["THE EFFECT ON YOUR POCKET", "CLOSER TO HOME"],
  },
  {
    test: /\b(business\w*|traders|firms|companies|manufacturers|farmers|investors|exporters|importers|employers|workers)\b/i,
    labels: ["THE COMMERCIAL STAKES", "THOSE WITH MOST AT STAKE"],
  },
  {
    test: /\b(will|next|plans? to|(?:is|are) expected|set to|deadline)\b/i,
    labels: ["THE NEXT STEP", "STILL TO COME"],
  },
  { test: /\d/, labels: ["THE NUMBERS THAT MATTER", "THE FIGURE TO WATCH"] },
  { test: /\b(said|says|told|announced|stated|according to)\b/i, labels: ["ON THE RECORD"] },
];
const ANY_ANGLE = [
  "THE BIGGER PICTURE",
  "THE DETAIL THAT MATTERS",
  "THE BACKSTORY",
  "ALSO WORTH KNOWING",
  "THE FINE PRINT",
  "ONE MORE THING",
];
/** Every built-in angle, so the video can show them in sentence case without touching names an editor typed. */
export const ANGLE_LABELS: ReadonlySet<string> = new Set([
  ...ANGLES.flatMap((a) => a.labels),
  ...ANY_ANGLE,
]);

/**
 * A headline for an explainer that does not repeat it: the angle the sentence
 * covers, never its own opening words. Empty when every angle is already used.
 */
export function angleHeadline(explainer: string, used: Set<string>, first: string[] = []): string {
  const candidates = [
    ...first,
    ...ANGLES.filter((a) => a.test.test(explainer)).flatMap((a) => a.labels),
    ...ANY_ANGLE,
  ];
  return candidates.find((label) => !used.has(pointKey(label)) && !echoes(label, explainer)) ?? "";
}
/** Words that carry a point's meaning, used to spot the same point told twice. */
const meaning = (t: string) =>
  new Set(
    pointKey(t)
      .split(" ")
      .filter((w) => w.length > 3),
  );
function samePoint(a: string, b: string): boolean {
  const x = meaning(a);
  const y = meaning(b);
  const smaller = Math.min(x.size, y.size);
  if (!smaller) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / smaller >= 0.5;
}

export function slideCount(count: number | undefined): number {
  return Math.min(MAX_REEL_BEATS, Math.max(MIN_REEL_BEATS, Math.round(count ?? MIN_REEL_BEATS)));
}

/** Plain sentences of an article body: no headings, links, images or lists. */
export function bodyPoints(body: string): string[] {
  const text = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*#{1,6}\s.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/gm, "")
    .replace(/[*_`]+/g, "");
  return (
    text
      .split(/\n+/)
      .flatMap((paragraph) => highlightSentences(paragraph))
      .map(cleanSlideText)
      // A sentence that leans on the one before it ("That was...") cannot stand alone on a slide.
      .filter((s) => words(s).length >= 6 && /[.!?]["')\]]?$/.test(s) && !DEPENDENT.test(s))
  );
}

/** A short headline that never ends on a hanging word. */
export function shortSlideHeadline(text: string, maxWords = SLIDE_HEADLINE_MAX_WORDS): string {
  const clean = cleanSlideText(text).replace(/[.!?]+$/, "");
  const colon = clean.split(/:\s+/);
  const lead = colon[0] ?? "";
  const base =
    colon.length > 1 && words(lead).length >= 2 && words(lead).length <= maxWords ? lead : clean;
  const kept = words(base).slice(0, maxWords);
  if (words(base).length > maxWords) {
    const bare = (w: string) => w.toLowerCase().replace(/[^a-z]/g, "");
    // A cut that lands just after a joining word drops the half-finished clause.
    for (let i = kept.length - 1; i >= Math.max(3, kept.length - 3); i -= 1) {
      const word = kept[i];
      if (word && JOINING.has(bare(word))) {
        kept.length = i;
        break;
      }
    }
    // "Bills rise after EPRA adds..." keeps the finished clause before the joining word.
    const clause = kept.findIndex((w, i) => i >= 3 && CLAUSE_START.has(bare(w)));
    if (clause > 0) kept.length = clause;
    while (kept.length > 2) {
      const last = kept.at(-1);
      if (!last || (!TRAILING.has(bare(last)) && !/ing$/.test(bare(last)))) break;
      kept.pop();
    }
  }
  return kept
    .join(" ")
    .replace(/[,;:]+$/, "")
    .toUpperCase();
}

/**
 * The sentence as an explainer that fits two lines. A sentence that already
 * fits is used whole; a longer one is cut only at a clause boundary, so the
 * words left still say what the article says. Null when neither is possible.
 */
export function fitSlideExplainer(
  sentence: string,
  countLines: CountLines = approxExplainerLines,
): string | null {
  const clean = cleanSlideText(sentence);
  if (!clean) return null;
  if (countLines(clean) <= EXPLAINER_MAX_LINES) return clean;
  if (SUBORDINATE.test(clean)) return null;
  const cuts = [...clean.matchAll(/[,;]\s/g)].map((m) => m.index ?? 0).reverse();
  for (const at of cuts) {
    const clause = `${clean.slice(0, at).trim()}.`;
    if (words(clause).length < MIN_CLAUSE_WORDS) break;
    // A cut inside a figure (KSh 1,200) or after a hanging word is never used.
    const last = (words(clause).pop() ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (TRAILING.has(last)) continue;
    if (countLines(clause) <= EXPLAINER_MAX_LINES) return clause;
  }
  return null;
}

/**
 * One highlight per slide, in article order. Change an echoing title, never
 * skip its highlight. Extra slides use further highlights then distinct body
 * facts. A highlight that cannot fit retains its slot for manual/AI editing.
 */
export function autoReelSlides(input: {
  headline: string;
  excerpt?: string | null;
  body?: string | null;
  count?: number;
  countLines?: CountLines;
}): ReelSlide[] {
  const count = slideCount(input.count);
  const countLines = input.countLines ?? approxExplainerLines;
  const rawHook = cleanSlideText(input.headline).toUpperCase();
  const hook = words(rawHook).length <= SLIDE_HEADLINE_MAX_WORDS ? rawHook : "";
  const highlights = parseKeyHighlights(String(input.excerpt ?? "")).map(cleanSlideText);
  const points = highlights.map((sentence) => fitSlideExplainer(sentence, countLines) ?? "");
  const seenPoints = [...highlights];
  for (const sentence of bodyPoints(String(input.body ?? ""))) {
    if (points.length >= count) break;
    const fitted = fitSlideExplainer(sentence, countLines);
    if (!fitted) continue;
    if (seenPoints.some((p) => samePoint(p, fitted))) continue;
    seenPoints.push(fitted);
    points.push(fitted);
  }

  const slides: ReelSlide[] = [];
  const used = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    const explainer = points[i] ?? "";
    const headline = explainer
      ? i === 0 && hook && !echoes(hook, explainer)
        ? hook
        : angleHeadline(explainer, used)
      : i === 0
        ? hook
        : "";
    if (headline) used.add(pointKey(headline));
    slides.push({ headline, explainer });
  }
  return slides;
}

/**
 * Lays drafts into the slides without touching anything the editor wrote: only
 * an empty headline or an empty explainer is filled. A drafted headline that
 * would repeat the explainer already on the slide is swapped for its angle.
 */
export function fillMissingSlides(
  current: ReelSlide[],
  drafts: Array<ReelSlide | null | undefined>,
): ReelSlide[] {
  const used = new Set(current.map((s) => pointKey(s.headline)).filter(Boolean));
  return current.map((slide, i) => {
    const draft = drafts[i];
    let headline = slide.headline;
    if (!headline.trim()) {
      headline = cleanSlideText(draft?.headline ?? "");
      const mine = slide.explainer.trim();
      if (mine && (!headline || used.has(pointKey(headline)) || echoes(headline, mine)))
        headline = angleHeadline(mine, used) || headline;
      if (headline) used.add(pointKey(headline));
    }
    return {
      headline,
      explainer: slide.explainer.trim() ? slide.explainer : cleanSlideText(draft?.explainer ?? ""),
    };
  });
}

/**
 * Empties a headline that is only the opening words of its own explainer, so
 * the next fill writes a real one. Everything else is left as it is.
 */
export function dropCopiedHeadlines(slides: ReelSlide[]): ReelSlide[] {
  return slides.map((slide) => {
    const head = pointKey(slide.headline);
    return head && pointKey(slide.explainer).startsWith(head) ? { ...slide, headline: "" } : slide;
  });
}

/** True when any slide still has an empty headline or explainer. */
export function slidesHaveGaps(slides: ReelSlide[]): boolean {
  return slides.some((s) => !s.headline.trim() || !s.explainer.trim());
}

/** An AI-written slide is kept only when it obeys the slide rules. */
export function acceptableSlide(
  slide: ReelSlide | null | undefined,
  countLines: CountLines = approxExplainerLines,
): ReelSlide | null {
  const headline = cleanSlideText(slide?.headline ?? "")
    .replace(/[.]+$/, "")
    .toUpperCase();
  const explainer = cleanSlideText(slide?.explainer ?? "");
  if (!headline || !explainer) return null;
  if (words(headline).length > SLIDE_HEADLINE_MAX_WORDS) return null;
  if (countLines(explainer) > EXPLAINER_MAX_LINES) return null;
  if (explainerRepeatsHeadline(headline, explainer)) return null;
  return { headline, explainer };
}
