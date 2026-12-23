// Browser-safe rules for the title shown on a podcast episode. An episode title
// is not the story's headline: it is a short, punchy line a viewer reads in a
// glance at the foot of the picture. An editor's own title is never refused;
// these rules shape the default and check what the title writer offers.

export const PODCAST_TITLE_MIN_WORDS = 2;
export const PODCAST_TITLE_MAX_WORDS = 7;
export const PODCAST_TITLE_MAX_CHARS = 48;

/** Words a headline's opening idea stops at. */
const CONNECTOR = new Set([
  "as",
  "after",
  "amid",
  "while",
  "despite",
  "but",
  "before",
  "following",
  "because",
  "since",
  "until",
  "ahead",
  "when",
  "which",
  "that",
  "who",
]);
/** Words a title never ends on. */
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
  "to",
  "in",
  "on",
  "for",
  "with",
  "by",
  "from",
  "at",
  "over",
  "and",
  "into",
  "against",
  "than",
  "under",
  ...CONNECTOR,
]);
const QUESTION_WORD = /^(why|how|what|when|where|who|which)\b/i;

const wordsOf = (t: string) =>
  String(t ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
const bare = (word: string) =>
  word
    .toLowerCase()
    .replace(/[’']s$/, "")
    .replace(/[^a-z0-9]+/g, "");
const numbersIn = (text: string) =>
  (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((n) => String(Number(n.replace(/,/g, ""))))
    .filter((n) => n !== "NaN");

/** A title as it is kept: single spaces, no quotation marks round it, no em dash, no closing full stop. */
export function tidyPodcastTitle(title: string): string {
  return wordsOf(
    String(title ?? "")
      .replace(/\s*\u2014\s*/g, ", ")
      .replace(/^["“”']+|["“”']+$/g, ""),
  )
    .join(" ")
    .replace(/[.,;:]+$/, "");
}

/** True when a title is short enough to read at a glance. */
export function punchyLength(title: string): boolean {
  const count = wordsOf(title).length;
  return (
    count >= PODCAST_TITLE_MIN_WORDS &&
    count <= PODCAST_TITLE_MAX_WORDS &&
    title.length <= PODCAST_TITLE_MAX_CHARS
  );
}

/** Why a written title cannot be offered, or null when it can. `source` is the story or notes the episode is made from. */
export function podcastTitleIssue(title: string, headline = "", source = ""): string | null {
  const clean = tidyPodcastTitle(title);
  if (!clean) return "The title is empty.";
  if (!punchyLength(clean))
    return `"${clean}" is too long: ${PODCAST_TITLE_MIN_WORDS} to ${PODCAST_TITLE_MAX_WORDS} words and ${PODCAST_TITLE_MAX_CHARS} characters at most.`;
  if (QUESTION_WORD.test(clean))
    return `"${clean}" opens on a question word, which house style does not allow.`;
  if (clean.includes(":")) return `"${clean}" uses a colon; write one clean line.`;
  if (WEAK_END.has(bare(wordsOf(clean).at(-1) ?? "")))
    return `"${clean}" trails off on a weak word.`;
  const mine = wordsOf(clean).map(bare);
  const theirs = wordsOf(headline).map(bare).join(" ");
  // The headline cut short is not a new title.
  for (let at = 0; at + 5 <= mine.length; at += 1) {
    if (theirs && ` ${theirs} `.includes(` ${mine.slice(at, at + 5).join(" ")} `))
      return `"${clean}" copies the story's headline; write a fresh line.`;
  }
  const known = new Set(numbersIn(`${headline} ${source}`));
  const invented = numbersIn(clean).find((n) => !known.has(n));
  if (invented) return `"${clean}" gives the figure ${invented}, which the story does not.`;
  return null;
}

/**
 * A short title taken from a headline without any writing help: the headline's
 * main idea, stopped at its first linking word and kept to a few words. It is
 * what the title box shows until an editor types one or asks for a rewrite.
 */
export function quickPodcastTitle(headline: string): string {
  const whole = tidyPodcastTitle(headline);
  if (punchyLength(whole)) return whole;
  const colon = whole.indexOf(": ");
  const hook = colon > 0 ? whole.slice(0, colon).trim() : "";
  const rest = colon > 0 ? whole.slice(colon + 2).trim() : whole;
  const picked: string[] = [];
  // Whether the line stopped where the headline's own idea ends, rather than where the room ran out.
  let wholeIdea = true;
  for (const word of wordsOf(rest)) {
    if (picked.length >= 3 && CONNECTOR.has(bare(word))) break;
    const next = [...picked, word.replace(/[,;]+$/, "")];
    if (next.length > PODCAST_TITLE_MAX_WORDS || next.join(" ").length > PODCAST_TITLE_MAX_CHARS) {
      wholeIdea = false;
      break;
    }
    picked.push(word.replace(/[,;]+$/, ""));
    if (/[,;]$/.test(word) && picked.length >= 3) break;
  }
  while (picked.length > PODCAST_TITLE_MIN_WORDS && WEAK_END.has(bare(picked.at(-1) ?? "")))
    picked.pop();
  const cut = tidyPodcastTitle(picked.join(" "));
  const sound = punchyLength(cut) && !WEAK_END.has(bare(picked.at(-1) ?? ""));
  if (sound && wholeIdea) return cut;
  // A headline written "Hook: main idea" has a ready short line in its hook, better than an idea cut off half way.
  if (hook && punchyLength(hook)) return hook;
  if (sound) return cut;
  return cut || whole;
}
