// Browser-safe rules for the small red label above a video's headline. A label
// names the story's own angle in two to four words; a section or format name
// says nothing about the story and is never accepted as one.

export const LABEL_MIN_WORDS = 2;
export const LABEL_MAX_WORDS = 4;
export const LABEL_MAX_CHARS = 32;

/** Words that only name a section, a format or the publication. */
const GENERIC = new Set([
  "news",
  "breaking",
  "analysis",
  "explainer",
  "explainers",
  "explained",
  "opinion",
  "feature",
  "features",
  "update",
  "updates",
  "report",
  "reports",
  "business",
  "economy",
  "economic",
  "markets",
  "market",
  "finance",
  "africa",
  "african",
  "kenya",
  "kenyan",
  "world",
  "global",
  "in",
  "focus",
  "watch",
  "current",
  "affairs",
  "entrepreneurs",
  "billionaires",
  "mwenendo",
  "top",
  "big",
  "story",
  "stories",
  "the",
  "a",
  "latest",
  "trending",
  "spotlight",
  "special",
  "daily",
  "brief",
  "today",
  "tv",
  "video",
  "of",
  "and",
  "on",
  "general",
]);
/** Words a headline's opening phrase stops at. */
const CONNECTOR = new Set([
  "as",
  "after",
  "amid",
  "while",
  "to",
  "in",
  "on",
  "for",
  "with",
  "by",
  "from",
  "at",
  "over",
  "despite",
  "but",
  "and",
  "before",
  "into",
  "against",
  "ahead",
  "following",
  "that",
  "which",
  "who",
  "when",
  "because",
  "since",
  "until",
  "under",
  "than",
]);
/** Words a label never ends on. */
const WEAK_END = new Set([
  "is",
  "are",
  "was",
  "were",
  "be",
  "the",
  "a",
  "an",
  "of",
  "its",
  "their",
  "his",
  "her",
  "has",
  "have",
  "will",
  "may",
  "could",
  "new",
  "says",
  "say",
  ...CONNECTOR,
]);
const QUESTION_WORD = /^(why|how|what|when|where|who|which)\b/i;

const wordsOf = (t: string) =>
  String(t ?? "")
    .replace(/[“”"*]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
const bare = (word: string) =>
  word
    .toLowerCase()
    .replace(/[’']s$/, "")
    .replace(/[^a-z0-9]+/g, "");

/** True when every word of a label names a section, a format or the publication, such as ANALYSIS or AFRICA IN FOCUS. */
export function genericLabel(label: string): boolean {
  const words = wordsOf(label).map(bare).filter(Boolean);
  return !words.length || words.every((word) => GENERIC.has(word));
}

/** A label as it is stored: capitals, no closing punctuation. */
export function tidyLabel(label: string): string {
  return wordsOf(String(label ?? "").replace(/\s*[—]\s*/g, ", "))
    .join(" ")
    .replace(/[.,;:!]+$/, "")
    .toUpperCase();
}

/** Why a writer's label cannot be offered, or null when it can. An editor's own label is never checked. */
export function labelIssue(label: string, headline = ""): string | null {
  const clean = tidyLabel(label);
  const count = wordsOf(clean).length;
  if (!clean) return "The label above the headline is missing.";
  if (genericLabel(clean))
    return `The label "${clean}" is a section name, not a label about this story.`;
  if (count < LABEL_MIN_WORDS || count > LABEL_MAX_WORDS || clean.length > LABEL_MAX_CHARS)
    return `The label "${clean}" must be ${LABEL_MIN_WORDS} to ${LABEL_MAX_WORDS} short words.`;
  if (QUESTION_WORD.test(clean) || clean.includes("?"))
    return "The label is a question; it must state the story's angle.";
  if (headline && tidyLabel(headline).startsWith(clean))
    return "The label repeats the opening words of the video headline.";
  return null;
}

const fits = (phrase: string) => {
  const count = wordsOf(phrase).length;
  return (
    count >= LABEL_MIN_WORDS &&
    count <= LABEL_MAX_WORDS &&
    phrase.length <= LABEL_MAX_CHARS &&
    !genericLabel(phrase) &&
    !QUESTION_WORD.test(phrase)
  );
};

/** A headline written as "Hook: main idea", split in two when the hook can serve as a label. */
export function headlineHook(headline: string): { hook: string; rest: string } | null {
  const at = String(headline ?? "").indexOf(": ");
  if (at < 0) return null;
  const hook = tidyLabel(headline.slice(0, at));
  const rest = headline.slice(at + 2).trim();
  return fits(hook) && wordsOf(rest).length >= 3 ? { hook, rest } : null;
}

/** A label taken from the story's own headline: its hook, else its opening phrase; empty when neither will do. */
export function storyLabel(headline: string): string {
  const hook = headlineHook(headline);
  if (hook) return hook.hook;
  const words = wordsOf(String(headline ?? "").replace(/[?]/g, ""));
  const picked: string[] = [];
  for (const word of words) {
    if (picked.length >= LABEL_MIN_WORDS && CONNECTOR.has(bare(word))) break;
    picked.push(word.replace(/[,;:]+$/, ""));
    if (picked.length >= LABEL_MAX_WORDS || /[,;:]$/.test(word)) break;
  }
  while (
    picked.length > LABEL_MIN_WORDS &&
    (WEAK_END.has(bare(picked.at(-1) ?? "")) || picked.join(" ").length > LABEL_MAX_CHARS)
  )
    picked.pop();
  const label = tidyLabel(picked.join(" "));
  return fits(label) && !WEAK_END.has(bare(picked.at(-1) ?? "")) ? label : "";
}
