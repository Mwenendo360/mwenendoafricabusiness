// Duplicate / near-duplicate detection for newsroom leads.
// Pure functions — safe on client and server.

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "at",
  "by",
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
  "this",
  "that",
  "after",
  "over",
  "into",
  "amid",
  "says",
  "said",
  "new",
  "up",
  "down",
  "his",
  "her",
  "their",
  "but",
]);

export function tokenise(title: string): string[] {
  return String(title)
    .toLowerCase()
    .replace(/([a-z])['’]s\b/g, "$1")
    .replace(/["'’“”]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((w) => (/^[a-z]{5,}s$/.test(w) && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .filter((w) => (/\d/.test(w) || w.length > 2) && !STOP.has(w));
}

/** Order-independent fingerprint: the 8 most distinctive tokens, sorted. */
export function fingerprint(title: string): string {
  const t = Array.from(new Set(tokenise(title)));
  t.sort((a, b) => b.length - a.length);
  return t.slice(0, 8).sort().join("-");
}

/** Jaccard similarity of two headlines, 0..1. */
export function similarity(a: string, b: string): number {
  const A = new Set(tokenise(a));
  const B = new Set(tokenise(b));
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export const DUPLICATE_THRESHOLD = 0.55;

/** True when `title` is substantially the same story as anything in `known`. */
export function isDuplicate(
  title: string,
  known: string[],
  threshold = DUPLICATE_THRESHOLD,
): boolean {
  return known.some((k) => similarity(title, k) >= threshold);
}

/**
 * Stable subject keys for recurring official-data stories. A rewritten headline
 * or a tiny daily movement is not a fresh story when the desk has just covered
 * the same indicator.
 */
export function coverageTopicKey(text: string): string | null {
  const words = new Set(tokenise(text));
  const has = (...choices: string[]) => choices.some((word) => words.has(word));
  const kenya = has("kenya", "kenyan", "nairobi", "cbk", "kesonia", "epra", "knbs") ? "kenya:" : "";

  if (has("inflation") && kenya) return `${kenya}inflation`;
  if (has("kesonia") || (kenya && has("interbank") && has("rate", "benchmark", "overnight")))
    return `${kenya}overnight-rate`;
  if (kenya && has("shilling") && has("dollar", "usd", "exchange")) return `${kenya}exchange-rate`;
  if (
    kenya &&
    has("fuel", "petrol", "diesel", "kerosene", "pump") &&
    has("price", "ceiling", "rate")
  )
    return `${kenya}fuel-price`;
  if (kenya && has("treasury") && has("bill", "auction")) return `${kenya}treasury-bills`;
  return null;
}

/** Stronger coverage comparison than headline-only Jaccard matching. */
export function sameCoveredStory(candidate: string, covered: string): boolean {
  const candidateTopic = coverageTopicKey(candidate);
  if (candidateTopic && candidateTopic === coverageTopicKey(covered)) return true;

  const a = new Set(tokenise(candidate));
  const b = new Set(tokenise(covered));
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  const containment = shared / Math.min(a.size, b.size);
  return similarity(candidate, covered) >= 0.5 || (shared >= 4 && containment >= 0.66);
}
