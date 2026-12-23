// Mwenendo editorial franchises - recurring, recognisable story products.
//
// A franchise is not a category and not a format. It is the brand of the
// story: readers should come looking for "HOW MUCH?" the same way they come
// looking for Money or Markets. Stored natively on news_posts.franchise so
// editors pick one at publish time and the site can build franchise hubs.

export type Franchise = {
  slug: string;
  label: string; // display label, set in caps by the UI
  promise: string; // one line the reader can hold on to
  home: string; // the destination it most often belongs to
};

export const FRANCHISES: Franchise[] = [
  {
    slug: "how-much",
    label: "How Much?",
    promise: "The real economics behind everyday things.",
    home: "african-economy",
  },
  {
    slug: "money-moves",
    label: "Money Moves",
    promise: "Practical financial intelligence you can act on.",
    home: "african-economy",
  },
  {
    slug: "hustle-files",
    label: "Hustle Files",
    promise: "How people actually build income and businesses.",
    home: "african-business",
  },
  {
    slug: "built-from-zero",
    label: "Built From Zero",
    promise: "Businesses built out of almost nothing.",
    home: "african-business",
  },
  {
    slug: "first-million",
    label: "The First KSh 1M",
    promise: "Reaching the milestone, in the founder's own numbers.",
    home: "african-business",
  },
  {
    slug: "ai-changed-this",
    label: "Disrupters",
    promise: "Jobs, businesses and industries AI has already moved.",
    home: "african-business",
  },
  {
    slug: "explain-it",
    label: "Explainer",
    promise: "Complicated business, explained without the jargon.",
    home: "african-economy",
  },
  {
    slug: "whos-winning",
    label: "Who's Winning?",
    promise: "The companies, founders and brands gaining ground.",
    home: "african-business",
  },
  {
    slug: "whos-losing",
    label: "Who's Losing?",
    promise: "The business models under real pressure.",
    home: "african-business",
  },
  {
    slug: "inside-business",
    label: "Inside Business",
    promise: "How a company or an industry actually works.",
    home: "african-business",
  },
  {
    slug: "so-what",
    label: "So What?",
    promise: "Why a big story matters, in the essential questions.",
    home: "african-economy",
  },
];

const BY_SLUG = new Map(FRANCHISES.map((f) => [f.slug, f]));

export function franchiseFor(slug: string | null | undefined): Franchise | null {
  if (!slug) return null;
  return BY_SLUG.get(String(slug).trim().toLowerCase()) ?? null;
}

export function franchiseLabel(slug: string | null | undefined): string | null {
  return franchiseFor(slug)?.label ?? null;
}

/**
 * The essentials module - Mwenendo's signature context block. The 5Ws + H are
 * an editorial thinking tool, not a fixed template: each story carries its own
 * questions, written for that story, in its own tense, in the order that helps
 * the reader. Three questions are enough for a simple story; a complex one may
 * need six. Answers stay intriguing: enough to orient, never enough to spoil.
 */
export type SoWhatDimension = "who" | "what" | "when" | "where" | "why" | "how";

export const SO_WHAT_DIMENSIONS: SoWhatDimension[] = ["what", "who", "when", "where", "why", "how"];

export type SoWhatItem = {
  /** Which of the 5Ws + H concepts the question draws on. */
  dimension: SoWhatDimension;
  /** The story-specific question, phrased for this article. */
  question: string;
  /** Short, factual answer that orients without spoiling. */
  answer: string;
};

/** Legacy keyed shape, still stored on older articles. */
export type SoWhat = Partial<Record<SoWhatDimension, string | null>>;

/** Fallback wording used only when an older article has no stored question. */
const FALLBACK_QUESTION: Record<SoWhatDimension, string> = {
  who: "Who is involved?",
  what: "What happened?",
  when: "When did it happen?",
  where: "Where is this happening?",
  why: "Why does it matter?",
  how: "How does it work?",
};

/** Editor hints, one per concept, for the publish screen. */
export const SO_WHAT_FIELDS: Array<{ key: SoWhatDimension; label: string; hint: string }> = [
  { key: "what", label: "What", hint: "What happened, is happening or has changed." },
  { key: "who", label: "Who", hint: "Who is involved, affected or could be affected." },
  { key: "when", label: "When", hint: "When it happened, or when it takes effect." },
  { key: "where", label: "Where", hint: "Where it happened or where the impact lands." },
  { key: "why", label: "Why", hint: "Why it happened or why it matters." },
  { key: "how", label: "How", hint: "How it happened, works or could affect people." },
];

/** Legacy four-answer keys map onto the 5Ws + H concepts. */
const LEGACY_KEY_MAP: Record<string, SoWhatDimension> = {
  what_happened: "what",
  who_is_affected: "who",
  why_it_matters: "why",
  what_next: "how",
};

function isDimension(v: unknown): v is SoWhatDimension {
  return typeof v === "string" && (SO_WHAT_DIMENSIONS as string[]).includes(v.trim().toLowerCase());
}

function cleanQuestion(raw: unknown, dimension: SoWhatDimension): string {
  const q = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!q) return FALLBACK_QUESTION[dimension];
  return /[?]$/.test(q) ? q : `${q}?`;
}

/**
 * Read the essentials off an article, whichever shape it was stored in:
 * the new per-story question list, or the older keyed answers.
 */
export function parseSoWhatItems(value: unknown): SoWhatItem[] {
  if (!value || typeof value !== "object") return [];
  const raw = value as Record<string, unknown>;

  // New shape: an ordered list of story-specific questions.
  const list = Array.isArray(value) ? value : Array.isArray(raw.questions) ? raw.questions : null;
  if (list) {
    const items: SoWhatItem[] = [];
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const dimension = isDimension(e.dimension)
        ? (String(e.dimension).trim().toLowerCase() as SoWhatDimension)
        : null;
      const answer = typeof e.answer === "string" ? e.answer.trim() : "";
      if (!dimension || !answer) continue;
      items.push({ dimension, question: cleanQuestion(e.question, dimension), answer });
    }
    if (items.length) return items.slice(0, 6);
  }

  // Legacy shape: keyed answers, optionally with a parallel questions map.
  const questions = (
    raw.questions && typeof raw.questions === "object" && !Array.isArray(raw.questions)
      ? (raw.questions as Record<string, unknown>)
      : {}
  ) as Record<string, unknown>;
  const seen = new Set<SoWhatDimension>();
  const items: SoWhatItem[] = [];
  const push = (dimension: SoWhatDimension, answer: unknown) => {
    if (seen.has(dimension)) return;
    if (typeof answer !== "string" || !answer.trim()) return;
    seen.add(dimension);
    items.push({
      dimension,
      question: cleanQuestion(questions[dimension], dimension),
      answer: answer.trim(),
    });
  };
  for (const dimension of SO_WHAT_DIMENSIONS) push(dimension, raw[dimension]);
  for (const [legacy, mapped] of Object.entries(LEGACY_KEY_MAP)) push(mapped, raw[legacy]);
  return items;
}

/** Legacy accessor: the keyed answers only. */
export function parseSoWhat(value: unknown): SoWhat | null {
  const items = parseSoWhatItems(value);
  if (!items.length) return null;
  const out: SoWhat = {};
  for (const item of items) out[item.dimension] ??= item.answer;
  return out;
}
