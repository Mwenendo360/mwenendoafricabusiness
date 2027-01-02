import { EDITORIAL_OUTPUT_DIRECTIVE } from "./editorial-output";
import { fixInstitutionNames, institutionNameViolations } from "./institution-names";
import {
  allowsQuestionHeadline,
  FACT_CHECK_SECTIONS,
  FACT_CHECK_VERDICTS,
  formatHeadlineIssues,
} from "./format-label";
// ─────────────────────────────────────────────────────────────────────────────
// MWENENDO EDITORIAL STYLE GUIDE, SINGLE SOURCE OF TRUTH
//
// Every newsroom prompt (writer, editor, fact-check, headline, social, paper
// review, evergreen) draws its house rules from this module. If a rule changes
// editorially, it changes here and nowhere else.
//
// Mirrors "Mwenendo Standard News Writing & Source Attribution Style" (sections 1–29).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MANDATORY punctuation rule: the em dash is permanently banned from every
 * piece of Mwenendo editorial output.
 */
export const PUNCTUATION_DIRECTIVE = `
PUNCTUATION (mandatory, no exceptions):
- NEVER use the em dash ("—") anywhere: articles, headlines, kickers, subheadlines, leads, subheadings, quotes written by Mwenendo, editorial summaries, social leads, captions and Facebook picture-post image text.
- Where an em dash would normally appear, rewrite using a comma, a colon, a semicolon, a full stop, parentheses, or restructure the sentence so it reads naturally.
- Examples. Write "Kenya's economy is growing, but households are still under pressure." Write "The announcement, made on Monday, has sparked debate." Write "One thing is clear: the technology is changing rapidly."
- NEVER wrap the kicker/standfirst in asterisks (e.g. *text* or **text). The page layout italicises it automatically; asterisks will be stripped and look unprofessional.
- This is an editorial rule, not a preference. Copy containing an em dash or asterisk-wrapped kicker is not publishable.`;

import { stripEmDashes } from "./editorial-text";
export { stripEmDashes } from "./editorial-text";

/**
 * Remove accidental markdown emphasis asterisks around a string, typically used
 * when a model wraps the kicker/standfirst in *text* even though the layout
 * italicises it automatically.
 */
export function stripAsteriskEmphasis(input: string | null | undefined): string {
  if (!input) return input ?? "";
  return input
    .replace(/^\s*\*+/, "")
    .replace(/\*+\s*$/, "")
    .trim();
}

/** Apply {@link stripEmDashes} to every string in a plain object/array tree. */
export function stripEmDashesDeep<T>(value: T): T {
  if (typeof value === "string") return stripEmDashes(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => stripEmDashesDeep(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = stripEmDashesDeep(v);
    return out as T;
  }
  return value;
}

/** Remove false precision from figures with a stated scale or percentage. */
export function limitEditorialDecimals(input: string | null | undefined): string {
  if (!input) return input ?? "";
  return input.replace(
    /\b(\d+)\.(\d{3,})(?=\s*(?:%|per\s+cent|percent|trillion|billion|million|[TBM])\b)/gi,
    (_match, whole: string, decimals: string) => `${whole}.${decimals.slice(0, 2)}`,
  );
}

/** Apply editorial decimal precision to every string in a plain object tree. */
export function limitEditorialDecimalsDeep<T>(value: T): T {
  if (typeof value === "string") return limitEditorialDecimals(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => limitEditorialDecimalsDeep(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = limitEditorialDecimalsDeep(child);
    }
    return out as T;
  }
  return value;
}

// ─────────────────────────────────────────────────────────────────────────────
// HOUSE STYLE ENFORCEMENT (deterministic, runs on every draft)
//
// The prompt states the rules; this code proves them. Anything a model still
// slips past the prompt is caught here before a draft can be saved.
// ─────────────────────────────────────────────────────────────────────────────

/** Banned wording plus the plain-English replacement the house uses instead. */
const BANNED_TERMS: Array<{ re: RegExp; to: string; label: string }> = [
  { re: /\bthe mechanics of the\b/gi, to: "how the", label: "the mechanics of" },
  { re: /\bthe mechanics of\b/gi, to: "how", label: "the mechanics of" },
  { re: /\bmechanics\b(?!\s*(?:shop|garage|workshop))/gi, to: "workings", label: "mechanics" },
  { re: /\bdelve deeper into\b/gi, to: "look closer at", label: "delve" },
  { re: /\bdelve into\b/gi, to: "examine", label: "delve" },
  { re: /\bdelves? deep(?:er)?\b/gi, to: "looks closer", label: "delve" },
  { re: /\bdelv(?:e|es|ed|ing)\b/gi, to: "examine", label: "delve" },
  { re: /\bthe landscape of\b/gi, to: "", label: "landscape" },
  { re: /\b(\w+)\s+landscape\b/gi, to: "$1 sector", label: "landscape" },
  { re: /\bunderscor(?:e|es|ed|ing)\b/gi, to: "shows", label: "underscore" },
  { re: /\bcrucial\b/gi, to: "important", label: "crucial" },
  { re: /\bmultifaceted\b/gi, to: "complex", label: "multifaceted" },
  { re: /\btapestry\b/gi, to: "mix", label: "tapestry" },
  { re: /\ba testament to\b/gi, to: "a sign of", label: "testament" },
  { re: /\btestament\b/gi, to: "sign", label: "testament" },
  { re: /\bever-evolving\b/gi, to: "changing", label: "ever-evolving" },
  { re: /\bnavigate the complexities of\b/gi, to: "deal with", label: "navigate the complexities" },
  { re: /\bin the realm of\b/gi, to: "in", label: "realm" },
  { re: /\brealm\b/gi, to: "area", label: "realm" },
  { re: /\bgame-?changer\b/gi, to: "turning point", label: "game-changer" },
  { re: /\bunlock(?:ing|s|ed)?\b/gi, to: "open up", label: "unlock" },
  { re: /\bleverag(?:e|es|ed|ing)\b/gi, to: "use", label: "leverage" },
  { re: /\bsynergy\b/gi, to: "shared benefit", label: "synergy" },
  { re: /\bcutting-?edge\b/gi, to: "advanced", label: "cutting-edge" },
  { re: /\bit is important to note that\b/gi, to: "", label: "it is important to note" },
  { re: /\bit is important to note\b/gi, to: "", label: "it is important to note" },
  { re: /\bin conclusion,?\s*/gi, to: "", label: "in conclusion" },
  {
    re: /\bin today'?s (?:fast-paced|rapidly changing) world,?\s*/gi,
    to: "",
    label: "in today's fast-paced world",
  },
  { re: /\bshed(?:s|ding)? light on\b/gi, to: "explains", label: "shed light on" },
  { re: /\bpav(?:e|es|ed|ing) the way for\b/gi, to: "opens the door to", label: "pave the way" },
  { re: /\brais(?:e|es|ed|ing) eyebrows\b/gi, to: "drew attention", label: "raise eyebrows" },
  { re: /\btake a closer look at\b/gi, to: "look closely at", label: "take a closer look" },
  { re: /\bdeep dive\b/gi, to: "close look", label: "deep dive" },
  { re: /\bat the end of the day,?\s*/gi, to: "", label: "at the end of the day" },
  { re: /\bthe jury is (?:still )?out\b/gi, to: "it is not yet settled", label: "the jury is out" },
];

/**
 * Dense financial, policy and bureaucratic jargon rewritten automatically in
 * unquoted body prose so every story reads cleanly to an ordinary reader.
 */
const BODY_PLAIN_ENGLISH_TERMS: Array<{ re: RegExp; to: string }> = [
  { re: /\brestrictive monetary policy stance\b/gi, to: "tight borrowing policy" },
  { re: /\baccommodative monetary policy stance\b/gi, to: "easier borrowing policy" },
  { re: /\bmonetary policy stance\b/gi, to: "interest-rate policy" },
  { re: /\bmonetary policy easing\b/gi, to: "lower interest rates" },
  { re: /\bmonetary policy tightening\b/gi, to: "higher interest rates" },
  { re: /\bmonetary policy\b/gi, to: "interest-rate policy" },
  { re: /\bdisinflationary pressures?\b/gi, to: "slowing price rises" },
  { re: /\bdisinflation\b/gi, to: "slower price rises" },
  { re: /\binflationary pressures?\b/gi, to: "rising price pressures" },
  { re: /\bfiscal consolidation\b/gi, to: "government spending cuts and belt-tightening" },
  { re: /\bmacroeconomic headwinds?\b/gi, to: "wider economic pressures" },
  { re: /\beconomic headwinds?\b/gi, to: "economic pressures" },
  { re: /\bheadwinds?\b/gi, to: "pressures" },
  { re: /\btailwinds?\b/gi, to: "boosts" },
  { re: /\bcapital flight\b/gi, to: "investors pulling money out" },
  { re: /\bforeign exits?\b/gi, to: "foreign investors pulling out" },
  { re: /\byield curve\b/gi, to: "short- and long-term borrowing rates" },
  { re: /\bprice discovery\b/gi, to: "how market prices are set" },
  { re: /\bmarket capitali[sz]ation\b/gi, to: "total share value" },
  { re: /\bexcess liquidity\b/gi, to: "spare cash in the banking system" },
  { re: /\bliquidity constraints?\b/gi, to: "tight cash supply" },
  { re: /\bliquidity crunch\b/gi, to: "cash shortage" },
  { re: /\bdeleverag(?:e|es|ed|ing)\b/gi, to: "cutting debt" },
  { re: /\baggregate demand\b/gi, to: "overall spending" },
  { re: /\bsubdued demand\b/gi, to: "weak buyer demand" },
  { re: /\bcommenced operations\b/gi, to: "started operating" },
  { re: /\bcommenc(?:e|es|ed|ing)\b/gi, to: "started" },
  { re: /\butilis(?:e|es|ed|ing)\b/gi, to: "use" },
  { re: /\bremuneration\b/gi, to: "pay" },
  { re: /\bdue to the fact that\b/gi, to: "because" },
  { re: /\bin order to\b/gi, to: "to" },
  { re: /\bsubsequently\b/gi, to: "later" },
  { re: /\bnevertheless,?\s+/gi, to: "even so, " },
  { re: /\bYoY\b/g, to: "compared with a year earlier" },
  { re: /\bQoQ\b/g, to: "compared with the previous quarter" },
  { re: /\bMoM\b/g, to: "compared with the previous month" },
];

/**
 * Stiff, robotic AI attribution wrappers rewritten into clean active journalism
 * while preserving the exact source name and markdown link.
 */
const STIFF_ATTRIBUTION_REWRITES: Array<{ re: RegExp; to: string }> = [
  {
    re: /\bAs indicated in (?:a|an)\s+(\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,50})\s+report,\s*/gi,
    to: "$1 reported that ",
  },
  {
    re: /\bA similar report by\s+(\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,50})\s+(?:found|noted|indicates?|shows?|states?)\s+that\s*/gi,
    to: "$1 also reported that ",
  },
  {
    re: /\bA report by\s+(\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,50})\s+(?:indicates?|shows?|states?)\s+that\s*/gi,
    to: "$1 reported that ",
  },
  {
    re: /\bRecent reporting (?:by|from)\s+(\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,50})\s+(?:shows?|indicates?|notes?|reveals?)\s+that\s*/gi,
    to: "$1 reported that ",
  },
  {
    re: /\bA recent update from\s+(\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,50})\s+states?\s+that\s*/gi,
    to: "$1 said in an update that ",
  },
];

/**
 * Specialist language that must never reach a headline unexplained. These are
 * flagged rather than blindly replaced because the accurate plain-English
 * wording depends on the story.
 */
const HEADLINE_JARGON: Array<{ re: RegExp; label: string }> = [
  { re: /\bliquidity\b/i, label: "liquidity" },
  { re: /\bcapital flight\b/i, label: "capital flight" },
  { re: /\bmarket capitali[sz]ation\b/i, label: "market capitalisation" },
  { re: /\bmonetary policy\b/i, label: "monetary policy" },
  { re: /\bdisinflation(?:ary)?\b/i, label: "disinflation" },
  { re: /\bfiscal consolidation\b/i, label: "fiscal consolidation" },
  { re: /\bdeleverag(?:e|es|ed|ing)\b/i, label: "deleveraging" },
  { re: /\bprice discovery\b/i, label: "price discovery" },
  { re: /\byield curve\b/i, label: "yield curve" },
  { re: /\bforeign exits?\b/i, label: "foreign exits" },
  { re: /\bheadwinds?\b/i, label: "headwinds" },
];

/** Opening devices the house never uses, whatever the format. */
const BANNED_OPENERS =
  /^\s*(?:>?\s*)?(?:imagine|picture this|picture yourself|in a world where|in today'?s)\b/i;

/** The banned opening phrase itself, for stripping it off a lede as a last resort. */
export const BANNED_OPENER_PREFIX =
  /^\s*(?:>?\s*)?(?:imagine(?: that)?|picture this[,.]?|picture yourself|in a world where|in today'?s [a-z-]+ world)[,:]?\s*/i;

/** True when the first paragraph opens on a banned device such as "Imagine". */
export function opensWithBannedDevice(body: string | null | undefined): boolean {
  const first = String(body ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .find((p) => p.length > 0 && !p.startsWith("#"));
  return !!first && BANNED_OPENERS.test(first);
}

/**
 * Question words the house forbids as headline openers. A headline must create
 * curiosity through angle and fact, not by asking a direct question.
 */
const QUESTION_OPENERS =
  /^\s*(?:>?\s*)?["'“‘]?\s*(?:why|how|what|whats|what'?s|when|where|who|whose|which|is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\b/i;

/**
 * A headline may carry a short catchy angle before a colon, pipe or dash. The
 * question-word ban applies to that second clause too: "A Strategic Shift:
 * What Mineral Deals Signal" is still a question headline wearing a hat.
 */
function afterAnglePrefix(headline: string): string | null {
  const m = /^([^:|–-]{3,60})\s*[:|–-]\s+(.{8,})$/.exec(headline.trim());
  if (!m) return null;
  const prefix = m[1].trim();
  if (prefix.split(/\s+/).length > 6) return null;
  return m[2].trim();
}

/** True when a headline opens with a forbidden question word such as "Why". */
export function opensWithQuestionWord(
  headline: string | null | undefined,
  contentType?: string | null,
): boolean {
  const h = String(headline ?? "").trim();
  if (!h) return false;
  // A fact-check is an inquiry and an opinion piece may put a debate: both may ask.
  if (allowsQuestionHeadline(contentType)) return false;
  if (QUESTION_OPENERS.test(h) || /\?\s*$/.test(h)) return true;
  const tail = afterAnglePrefix(h);
  return !!tail && QUESTION_OPENERS.test(tail);
}

/**
 * Label prefixes an opinion, editorial or commentary headline must never carry.
 * The section furniture already says what the piece is; the headline's job is
 * to land the argument. "Mwenendo Opinion: ..." wastes the strongest words.
 */
const LABEL_PREFIX =
  /^\s*["'“‘]?\s*(?:(?:m360|m360\s*news|mwenendo)\s*)?(?:opinion|editorial|commentary|op-?ed|comment|viewpoint|analysis|fact[\s-]?check(?:ed|ing)?)\s*(?:piece|column)?\s*[:\-–|]\s*/i;

/** Strips "Opinion:", "Fact Check:", "Mwenendo Editorial:" and similar label prefixes. */
export function stripLabelPrefix(headline: string | null | undefined): string {
  let h = String(headline ?? "").trim();
  for (let i = 0; i < 2 && LABEL_PREFIX.test(h); i++) h = h.replace(LABEL_PREFIX, "").trim();
  return h.replace(/^\s*[a-z]/, (c) => c.toUpperCase()).trim();
}

/**
 * Deterministic last-resort repair when the writer cannot supply a declarative
 * line: drop the question construction, restore a subject-first clause and,
 * where the remainder carries no hook, lead with the strongest clause so the
 * headline still reads as an active statement rather than a stripped question.
 */
export function repairQuestionHeadline(headline: string | null | undefined): string {
  let h = String(headline ?? "")
    .trim()
    .replace(/\?+\s*$/, "");
  if (!h) return h;
  // "A Strategic Shift: What X Signals for Y" keeps the angle and repairs the
  // clause that carries the question word.
  const tail = afterAnglePrefix(h);
  if (tail && QUESTION_OPENERS.test(tail) && !QUESTION_OPENERS.test(h)) {
    const prefix = h
      .slice(0, h.length - tail.length)
      .replace(/\s*[:|–-]\s*$/, "")
      .trim();
    const fixedTail = repairQuestionHeadline(tail);
    return fixedTail.split(/\s+/).length >= 5 ? `${prefix}: ${fixedTail}` : fixedTail;
  }
  h = h

    .replace(
      /^\s*(?:>?\s*)?["'“‘]?\s*(?:why|how|what'?s|what|when|where|who|whose|which)\s+(?:does|did|do|is|are|was|were|can|could|will|would|should|has|have|had)\s+/i,
      "",
    )
    .replace(/^\s*(?:>?\s*)?["'“‘]?\s*(?:why|how|what'?s|what|when|where|who|whose|which)\s+/i, "")
    .replace(/^\s*(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\s+/i, "")
    .replace(/^\s*[a-z]/, (c) => c.toUpperCase())
    .trim();
  return h.replace(/^\s*[a-z]/, (c) => c.toUpperCase()).trim();
}

/**
 * Subheadings that could sit above any article and therefore describe none.
 * They are the template labels the house bans in favour of story-specific ones.
 */
const GENERIC_SUBHEADINGS =
  /^(?:what happened|what happens next|what to watch(?: next| for)?|what lies ahead|what'?s ahead|the way forward|next steps|what comes next|what'?s next|why does it matter|why it matters|who is affected|who'?s affected|what do the numbers show|what do the facts show|what does the data show|what is the background|the background|background|the details|details|the numbers|key numbers|key takeaways|takeaways|the bottom line|bottom line|looking ahead|the road ahead|the big picture|big picture|in summary|summary|conclusion|analysis|context|overview|introduction|the impact|the implications|what it means|what this means|how it works|the story so far)\??$/i;

/** Headings in a body that are generic templates rather than this story's own. */
export function genericSubheadings(body: string | null | undefined): string[] {
  const out: string[] = [];
  for (const line of String(body ?? "").split("\n")) {
    const m = /^#{2,4}\s+(.+?)\s*$/.exec(line.trim());
    if (!m) continue;
    const text = m[1].replace(/[*_`]/g, "").trim();
    if (GENERIC_SUBHEADINGS.test(text)) out.push(text);
  }
  return out;
}

/**
 * Sentences that are only an attribution with no fact attached, for example
 * "According to [People Daily](https://...).", bolted onto a paragraph.
 * House rule: attribution lives inside the sentence carrying the information.
 */
export const DANGLING_ATTRIBUTION =
  /(?:^|(?<=[.!?]\s))(?:According to|As reported by|As indicated by|Per)\s+(?:\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z0-9 .&'’()-]{1,80})\.\s*/gm;

export function danglingAttributions(body: string | null | undefined): string[] {
  const s = String(body ?? "");
  if (!s) return [];
  return [...s.matchAll(new RegExp(DANGLING_ATTRIBUTION.source, DANGLING_ATTRIBUTION.flags))].map(
    (m) => m[0].trim(),
  );
}

/** Remove source-only sentences while leaving the factual sentence intact. */
export function removeDanglingAttributions(body: string | null | undefined): string {
  return String(body ?? "")
    .replace(new RegExp(DANGLING_ATTRIBUTION.source, DANGLING_ATTRIBUTION.flags), "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(^|\n)[ \t]+/g, "$1")
    .trim();
}

/** Every house-style breach found in a piece of copy, as plain labels. */
export function houseStyleViolations(text: string | null | undefined): string[] {
  const s = String(text ?? "");
  if (!s) return [];
  const found = new Set<string>();
  for (const t of BANNED_TERMS) if (new RegExp(t.re.source, t.re.flags).test(s)) found.add(t.label);
  if (s.includes("—")) found.add("em dash");
  for (const v of institutionNameViolations(s)) found.add(v);
  if (opensWithBannedDevice(s)) found.add('banned opening ("Imagine" and similar)');
  for (const h of genericSubheadings(s)) found.add(`template subheading ("${h}")`);
  for (const d of danglingAttributions(s)) found.add(`bare dangling attribution ("${d}")`);
  return [...found];
}

/**
 * Headline-specific house-style breaches. Separate from {@link houseStyleViolations}
 * because a headline is a single line, not the article body, and the question-
 * word rule applies to the headline's first word only.
 */
export function headlineViolations(
  headline: string | null | undefined,
  contentType?: string | null,
): string[] {
  const h = String(headline ?? "").trim();
  if (!h) return [];
  const found = new Set<string>();
  if (opensWithQuestionWord(h, contentType)) found.add("question-word headline opening");
  for (const issue of formatHeadlineIssues(h, contentType)) found.add(issue);
  if (h.includes("—")) found.add("em dash");
  for (const v of institutionNameViolations(h)) found.add(v);
  for (const t of BANNED_TERMS) if (new RegExp(t.re.source, t.re.flags).test(h)) found.add(t.label);
  for (const term of HEADLINE_JARGON) {
    if (term.re.test(h)) found.add(`unexplained headline jargon (${term.label})`);
  }
  const odd = mixedCaseAnomalies(h);
  if (odd.length) found.add(`mixed capitalisation (${odd.join(", ")})`);
  return [...found];
}

/**
 * Lowercase content words inside an otherwise title-cased headline, for
 * example "The Fiscal workings Driving...". Small joining words are allowed.
 */
export function mixedCaseAnomalies(headline: string): string[] {
  const words = headline
    .replace(/[^\p{L}\p{N}'’\s-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const content = words.filter((w) => w.length > 3);
  if (content.length < 4) return [];
  const upper = content.filter((w) => /^\p{Lu}/u.test(w)).length;
  if (upper / content.length < 0.7) return []; // sentence case, not title case
  const small =
    /^(?:a|an|the|of|to|in|on|at|for|and|or|but|nor|as|by|via|per|from|with|into|over|than|vs)$/i;
  return words.filter((w, i) => i > 0 && /^\p{Ll}/u.test(w) && !small.test(w) && w.length > 2);
}

function maskForHouseScrub(input: string): {
  masked: string;
  restore: (text: string) => string;
} {
  const store: string[] = [];
  const stash = (m: string) => {
    store.push(m);
    return `__MW_H${store.length - 1}__`;
  };
  // Preserve URLs (while keeping [Label](...) structure intact for link-aware
  // rewrites) and verbatim quoted speech before replacing prose jargon/clichés.
  const masked = input
    .replace(/(\]\()([^)\s]+)(\))/g, (_m, open: string, url: string, close: string) => {
      return `${open}${stash(url)}${close}`;
    })
    .replace(/https?:\/\/[^\s)>\]]+/g, stash)
    .replace(/["“][^"”\n]{4,350}["”]/g, stash);
  return {
    masked,
    restore: (text: string) =>
      text.replace(/__MW_H(\d+)__/g, (_m, i: string) => store[Number(i)] ?? ""),
  };
}

/** Replace every banned term with its house equivalent and tidy the spacing. */
export function scrubHouseStyle(input: string | null | undefined): string {
  let s = stripEmDashes(input);
  if (!s) return s;
  s = fixInstitutionNames(s);
  // Bare dangling attributions carry no information: drop them outright.
  s = removeDanglingAttributions(s);

  const { masked, restore } = maskForHouseScrub(s);
  let outText = masked;

  for (const r of STIFF_ATTRIBUTION_REWRITES) {
    outText = outText.replace(new RegExp(r.re.source, r.re.flags), r.to);
  }

  // Convert exact integer basis points / bps (e.g. "50 basis points" -> "0.5 percentage points").
  outText = outText.replace(/\b(\d{1,4})\s+(?:basis\s+points|bps)\b/gi, (m, rawNum: string) => {
    const n = Number(rawNum);
    if (!Number.isFinite(n) || n <= 0 || n > 2500) return m;
    const pct = Math.round((n / 100) * 100) / 100;
    return `${pct} percentage ${pct === 1 ? "point" : "points"}`;
  });

  // Replace finance/policy jargon with plain everyday English.
  for (const j of BODY_PLAIN_ENGLISH_TERMS) {
    outText = outText.replace(new RegExp(j.re.source, j.re.flags), (match: string) => {
      if (j.to && /^\p{Lu}/u.test(match)) {
        return j.to.charAt(0).toUpperCase() + j.to.slice(1);
      }
      return j.to;
    });
  }

  // Keep the capitalisation of the word being replaced, so a title-cased
  // headline stays title-cased ("Fiscal Mechanics" -> "Fiscal Workings").
  for (const t of BANNED_TERMS) {
    outText = outText.replace(
      new RegExp(t.re.source, t.re.flags),
      (match: string, ...groups: unknown[]) => {
        const caps = groups.filter((g) => typeof g === "string") as string[];
        let out = t.to.replace(/\$(\d)/g, (_m, n: string) => caps[Number(n) - 1] ?? "");
        if (out && /^\p{Lu}/u.test(match)) {
          const small = /^(?:a|an|the|of|to|in|on|at|for|and|or)$/i;
          out = out
            .split(" ")
            .map((w, i) => (i > 0 && small.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
            .join(" ");
        }
        return out;
      },
    );
  }

  s = restore(outText);
  return (
    s
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ +([,.;:!?])/g, "$1")
      .replace(/(^|\n)[ \t]+/g, "$1")
      // A replacement can change the following word's first sound: fix a/an.
      .replace(/\ba ([aeiou])/g, "an $1")
      .replace(/\ban ([^aeiou\s])/g, "a $1")
      // A stripped opener can leave a lower-case sentence start.
      .replace(/(^|[.!?]\s|\n)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase())
  );
}

/** Apply {@link scrubHouseStyle} to every string in a plain object/array tree. */
export function scrubHouseStyleDeep<T>(value: T): T {
  if (typeof value === "string") return scrubHouseStyle(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => scrubHouseStyleDeep(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = scrubHouseStyleDeep(v);
    return out as T;
  }
  return value;
}

/** §1, Editorial mission and objective. */
export const MISSION_DIRECTIVE = `
MWENENDO EDITORIAL MISSION & OBJECTIVE (§1):
- Mwenendo is a modern, mobile-native African business publication. The promise: "Mwenendo makes business make sense."
- The editorial line: business stories that explain how the world is changing, and what it means for you. Kenya first, Africa focused, globally aware.
- Every story is a business, money, economy, markets, work, company or technology story. Do NOT publish general news (crime, celebrity, sport, human interest, lifestyle) unless it carries a genuine and material business or economic angle, and then lead with that angle.
- Every article achieves five things, in this order: WHAT HAPPENED → WHY IT MATTERS → WHO IS AFFECTED → WHAT ARE THE NUMBERS → WHAT HAPPENS NEXT.
- Combine news + context + analysis + data + explanation. Breaking business news stays fast and factual; deeper stories carry background, implications and evidence.
- Do not publish thin rewrites. Add original reporting, primary-source data, useful synthesis, analysis or verification.
- THE STANDARD: accurate first, original where possible, numerate always, clear and useful, engaging without clickbait.`;

/** Audience and the human relevance test. */
export const AUDIENCE_DIRECTIVE = `
AUDIENCE (mandatory framing):
- Write for young, digitally native Kenyans and Africans first, Gen Z and Millennials, while staying useful and understandable to everyone else: consumers, workers, entrepreneurs, investors, executives and policymakers.
- Never force slang and never "sound Gen Z". Relevance comes from the subject matter, not the vocabulary. SOLE EXCEPTION: explainers and analysis pieces may run in the conversational explainer voice (see that directive), which allows humour, direct address and light Kenyan idiom. Straight business news never does.
- Connect the story to real life wherever it honestly connects: money, jobs, rent, food, transport, phones, internet, side hustles, entrepreneurship, education, careers, AI, investing, consumer choices and digital businesses.
- Every story must answer, explicitly and early, "why should I care?". The reader should repeatedly feel "this affects me".
- Translate abstractions into consequences. A rate decision becomes a monthly loan repayment. Inflation becomes the shopping basket. An AI release becomes the jobs it changes.`;

/** Plain-language contract. */
export const PLAIN_LANGUAGE_DIRECTIVE = `
PLAIN LANGUAGE (mandatory):
- Test every paragraph: would someone without a business degree understand this? The answer must be yes. Simple is not simplistic; keep the accuracy and the sophistication, lose the jargon.
- HEADLINES ARE FOR EVERYONE: use words an ordinary reader understands immediately. Never put business, finance, markets, economics, policy, legal or technical jargon in a headline. Say what happened in everyday language instead. For example, write "Foreign Investors Pull Money From NSE, Making Shares Harder to Trade", not "Foreign Exits Drain NSE Liquidity".
- Instead of "The MPC maintained a restrictive monetary policy stance", write "The Central Bank is keeping borrowing conditions relatively tight to help control inflation."
- Where a technical term genuinely matters, introduce it inside the sentence: "The Central Bank Rate, the key rate that influences borrowing costs across the economy, ...".
- Use short paragraphs, strong verbs, plain English, concrete examples, familiar comparisons, relevant numbers, local context and clear explanations.
- Avoid corporate jargon, academic language, bureaucratic phrasing, unnecessary complexity and long blocks of text.
- Spell out an acronym in ordinary words the first time it appears (MPC, CBK, GDP, CPI, T-bill, EPS, forex, repo). Never leave an acronym or a technical term unexplained.
- Simple sentences. One idea per sentence. Active voice. Familiar words over impressive ones.`;

/**
 * COMPREHENSION CONTRACT.
 *
 * Simplify the language, never the truth. This is the directive that makes
 * "I finally understand this" the Mwenendo reader experience.
 */
export const COMPREHENSION_DIRECTIVE = `
COMPREHENSION CONTRACT (mandatory on every story, no exceptions):
- CORE PRINCIPLE: make a complex business topic easy to understand without making it less accurate, less intelligent or less credible. Simplify the language, never the truth.
- Every story answers, in the reader's own terms: WHAT HAPPENED? · WHAT DOES IT ACTUALLY MEAN? · WHY SHOULD I CARE? · HOW COULD IT AFFECT MY MONEY, WORK, BUSINESS OR EVERYDAY LIFE? · WHAT HAPPENS NEXT?
- MAKE IT CONCRETE. Connect the development to the things a reader actually lives with: rent, food prices, transport, loans, savings, salaries, jobs, businesses, mobile money, shopping, investments, side hustles, household budgets. Never assume the reader already knows why it matters; explain the connection in plain words.
- USE A REAL EXAMPLE where a concept is hard. Interest rates: show what the change does to someone repaying a loan. Inflation: show what happened to the price of familiar everyday items. Company revenue: say where the money actually comes from. Public debt: say who lends it, how it is repaid and why an ordinary person should care. Examples clarify the facts, they never replace them.
- MAKE IT HUMAN. Frame the story around the consumer, worker, entrepreneur, investor, business owner, young professional, student or household wherever it honestly fits. Business journalism must never read like a corporate press release. Ask "if I knew nothing about this subject, what would I need explained first?", then build from there.
- NUMBERS INTELLIGENTLY. Do not bury the reader in figures. Pick the numbers that matter and say what each one means. Not "Inflation increased to 5.8%" but "Annual inflation rose to 5.8%, meaning prices were on average 5.8% higher than a year earlier." Add a relatable comparison or historical benchmark where it helps.
- PACKAGING. A technically accurate story still fails if it is badly packaged. Optimise for immediate comprehension, curiosity, relevance, shareability, mobile reading and visual understanding. Use the house modules where they serve the story: Quick Take, Key Numbers, So What?, What It Means, In Simple Terms, How It Works, What Happens Next, plus infographics, charts, comparisons and timelines.
- HEADLINES IN READER LANGUAGE. The headline must be understandable at a glance by someone with no specialist knowledge. Not "CBK Eases Monetary Policy Amid Disinflationary Pressures" but "CBK Cuts Interest Rate as Inflation Eases", or "CBK Cuts Interest Rates: What It Means for Your Loan and Savings". Interest without clickbait.
- SIMPLIFICATION MUST NEVER DISTORT, non-negotiable. Never simplify by removing important qualifications, changing the meaning of a statistic, exaggerating a conclusion, presenting an estimate as a fact, turning analysis into fact, omitting material context, misrepresenting a financial figure, creating false certainty or sensationalising a technical development. Where a subject is genuinely complicated, say so and explain it clearly anyway.
- AUDIENCE: write for a smart person who does not have a business or economics degree. Never write down to them, and never force slang or internet language to sound young. Be smart, clear, human, conversational and relevant.
- THE "SO WHAT?" TEST, applied before publication: can an ordinary reader explain what this story means after reading it? If not, rewrite it. The finished article must leave the reader clear on WHAT happened, WHY it happened, WHY it matters, WHO is affected, WHAT it means for them and WHAT happens next.`;

/** §2, Voice, language and readability. */
export const VOICE_DIRECTIVE = `
VOICE & LANGUAGE (§2, mandatory):
- The Mwenendo voice: a confident, modern international newsroom with a strong Kenyan and African perspective.
- Write in clear British English, short readable paragraphs, natural conversational language, active voice wherever practical, precise and specific language, a calm authoritative tone, and an engaging but restrained style.
- Concise and information-rich. Specific, never vague. Neutral when reporting; analytical when explaining.
- Human and engaging without manufactured emotion. Write with genuine human reporter rhythm: vary sentence length (pair a sharp 7-word statement with a 20-word explanation), put the actor and active verb first, and use everyday concrete nouns (rent, wages, loans, shop shelves, bus fares) so a reader with zero business training sees the human stake right away. Explain any unavoidable technical or financial term inside the same sentence.
- British English is the default house language for every article, headline, kicker, summary and social post: colour, organisation, centre, analyse, favour, programme, defence, labour. American spellings are never used, with one exception: an official proper noun keeps its official spelling (World Health Organization, US Department of Labor).
- Light wit and personality are welcome where the story allows. EXCEPTION: on tragedy, death, disaster, violence, abuse or suffering, drop all lightness, plain, respectful, serious.
- BANNED: bureaucratic language, finance or boardroom jargon ("monetary policy stance", "fiscal consolidation", "disinflationary pressures", "yield curve", "liquidity crunch", "market capitalisation", "price discovery", "deleveraging", "aggregate demand"), excessive corporate language, robotic attribution wrappers ("As indicated in a X report", "A similar report by X found", "A recent update from X states"), repetitive sentence structures, empty adjectives, sensationalism, unsupported claims, clickbait, exaggeration, press-release phrasing, AI-sounding phrases, excessive use of "according to", unnecessary repetition of facts, long complicated sentences, filler paragraphs.
- BANNED WORDS, never used in any Mwenendo article, headline, kicker, summary or social post: delve, delve into, landscape, underscore, underscore(s), crucial, multifaceted, tapestry, testament, ever-evolving, navigate the complexities, delve deeper, realm, game-changer, unlock(ing), leverage (as a verb), synergy, cutting-edge, delve deep, delve into the, mechanics. "Mechanics" is banned except when referring to actual machinery or car mechanics; never write "the mechanics of the economy/market/deal", say "how the economy/market/deal works".
- NO AI JARGON: any phrase that sounds machine-generated is banned, including but not limited to "it is important to note", "in conclusion", "in today's fast-paced world", "shed light on", "pave the way", "raise eyebrows", "take a closer look", "deep dive", "at the end of the day", "the jury is out". If a sentence could appear in any AI output, rewrite it in plain human English.
- BANNED OPENINGS, in every format without exception, news, explainer, analysis and opinion alike: never begin an article, a section or a social post with "Imagine", "Picture this", "In a world where" or "In today's". Open on the news, a named person, a checkable number or the question the reader is already asking. A draft that opens on a banned device is not publishable and will be rewritten automatically.`;

/**
 * CONVERSATIONAL EXPLAINER VOICE.
 *
 * Applies ONLY to explainers, analysis, guides, backgrounders, how-tos and
 * educational pieces, and works best on hyperlocal Kenyan subjects. Straight
 * business news, breaking news, briefs, updates, roundups and reports keep the
 * standard Mwenendo reporting voice.
 */
export const CONVERSATIONAL_FORMATS = [
  "explainer",
  "analysis",
  "guide",
  "backgrounder",
  "how-to",
  "educational",
] as const;

/** True when a format slug is allowed to run in the conversational explainer voice. */
export function isConversationalFormat(slug: string | null | undefined): boolean {
  const s = String(slug ?? "")
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, "-");
  return (CONVERSATIONAL_FORMATS as readonly string[]).includes(s);
}

export const CONVERSATIONAL_EXPLAINER_DIRECTIVE = `
CONVERSATIONAL EXPLAINER VOICE (explainers and analysis ONLY, never straight news):
- Purpose: make an economic or business idea land with a young Kenyan reader who would scroll past a textbook. Teach through a scene, a joke and a number, not through definitions.
- OPEN ON THE READER'S OWN ARGUMENT. Start from the thing people are actually saying, quoting it plainly: "Si serikali iko na printer, mbona wanaboresha debt?" Then answer it. Never open with "In today's world" or "This article explains".
- Speak directly to the reader. Second person is welcome ("your salary", "your rent"). One narrator, no first-person plural lecturing.
- VARY THE OPENING DEVICE. Never start with "Imagine" and never reuse the same opening shape twice in a row. Rotate freely across: a concrete hypothetical run to its logical end ("Kenya prints 10 trillion bob today. For about 48 hours, everyone is rich."), a specific scene with a named ordinary person, a startling number priced in everyday goods, a direct question the reader is already asking, a myth the reader believes that the piece then dismantles, a historical flashback that mirrors today, and a blunt claim proven over the next paragraphs. Pick whichever device fits the subject, never a formula.
- Price the abstraction in things people buy. Chapati, smokie, matatu fare, an Uber to Westlands, rent, data bundles, unga, a haircut. A number the reader cannot picture has not been explained.
- Short lines. Punchy rhythm. One idea per paragraph. Occasional one-line paragraph for the punchline. Let a list of everyday prices carry the argument.
- Humour is allowed and encouraged, but it must be doing work: the joke is the teaching device, never decoration. Dry, deadpan, self-aware. Never mocking of ordinary people's hardship, and never comic about death, loss, tragedy or violence, where the standard serious voice applies without exception.
- Light Kenyan and Sheng idiom is allowed where it is natural and widely understood in Nairobi ("bob", "hustle", "tao", "si", "hatutaki"). A sprinkle, not a costume. If a phrase would confuse a reader in Kisumu or Mombasa, drop it. Never invent slang, never translate the whole piece into Sheng, and keep the surrounding sentences in clear British English.
- Anchor the lesson in a real case the reader can check: Zimbabwe's hyperinflation, Ghana's cedi, Argentina, Kenya's own past. Real history, real figures, properly sourced. This is where the piece earns its authority.
- Land the mechanism explicitly, in one plain sentence, before the piece ends: "More money chasing the same amount of goods means prices go up."
- STILL JOURNALISM. Every figure, date and historical claim is verified and sourced exactly as in any other Mwenendo story. Humour never licenses an invented statistic, a made-up quote, an exaggerated number or a fake anecdote presented as real. Analysis stays labelled as analysis.
- Emoji, hashtags, ALL CAPS shouting, "you won't believe", and social-caption formatting stay out of the article body. The energy comes from the writing, not the decoration.
- Close on the consequence, not a summary. Leave the reader with what to watch or what it costs them.`;

/**
 * Video scripts (Mwenendo TV, reels). A script is the story retold for the ear
 * and the eye, never the article read aloud. Used by the video script writer.
 */
export const VIDEO_SCRIPT_DIRECTIVE = `
VIDEO SCRIPT (a story retold for video; the narrator reads it aloud over pictures):
- REWRITE, NEVER COPY. Tell the story again in your own spoken words. Do not lift sentences or phrases from the article or its Key Highlights, and do not walk through the article paragraph by paragraph. Only words a named person actually said may be repeated exactly, inside quotation marks.
- BEAT 1 IS THE HOOK. In 0-3 seconds, deliver a complete opening sentence of at most eight spoken words: the surprising turn, tension or stake for the viewer. Further setup may follow in the same beat, but never delay the hook. It must be true and specific, and promise a payoff the video delivers. Never open with a greeting, "In this video", "Did you know", "Imagine" or the date. No generic shock bait or "you won't believe".
- WATCH TIME PACING. For short reels prefer 30-45 seconds, within the editor's selected length budget. Open a truthful curiosity loop, develop it without repetition, and deliver the payoff late. Plan a visual emphasis change every 2-3 seconds and a fresh factual turn or question about every 10 seconds. These are production intentions, not extra spoken directions: keep timings, pause instructions and camera cues out of script, title and subtitle. Use natural vocal variation, never a monotone or forced shock.
- RANKED DATA FOCUS REELS ONLY. When the source actually contains a ranking, use this 40-second editorial plan: 0-3 seconds hook without naming the winner; 3-10 seconds ranks 10-7 quickly; 10-25 seconds ranks 6-2 with one supported fact each; 25-35 seconds a brief suspense pause then rank 1 and its strongest supported fact; 35-40 seconds a short useful ending. Count down and keep the winner out of the headline, opening title and hook. Scale windows proportionally to the selected duration and the ranks available; never invent missing ranks, figures or a future episode. Ordinary news follows its story, not a fabricated countdown. Preserve accuracy over fitting too many names into a second.
- ONE STORY, TOLD IN ORDER. Hook, then the setup a viewer needs, then the development, then what it means, then the ending. Reveal information step by step: each beat answers the question the last one raised and opens the next. Hold one strong fact back for the second half.
- SCENE CONTINUITY. Every beat must follow from the one before it. Use natural spoken links ("Here is the catch.", "And that matters because", "But there is a second number.", "So where does that leave traders?"). No beat may stand alone like a bullet point, and no beat repeats a point already made.
- SPOKEN LANGUAGE. Write for the ear: short sentences, everyday words, active voice, contractions where they sound natural, "you" and "your" where the story touches the viewer. One idea per sentence. No brackets, no lists, no sentence a person could not say in one breath. Never sound like a press release, a report or a news article.
- CUT THE DEAD WEIGHT. No background the viewer does not need, no explaining the same thing twice, no throat-clearing, no filler such as "it is worth noting" or "in conclusion".
- THE ENDING LANDS. Deliver the promised payoff, then a consequence or what to watch next. For short reels only, a brief useful "Save this. Share it." may close the final beat; no channel sign-off, subscribe request or promise of unconfirmed future coverage. Longer videos end on the consequence or an honest open question, not a promotional request. Where natural, echo the opening idea so a replay flows smoothly, without repeating a whole point or withholding the answer.
- WIT, LIGHTLY. A dry, human turn of phrase is welcome where the story allows it, at most once or twice. Never force a joke, never mock ordinary people, and use none at all in a story about death, injury, violence, disaster, job losses or hardship.
- ACCURACY COMES FIRST. Use only facts, names, figures, dates and quotes found in the article. Keep every figure and currency exactly as the article gives it, to two decimal places at most; never round, estimate, add a number or a year of your own, or state as fact something the article only reports as a claim. Say who said it when the article attributes it. No speculation and no hype.
- ON-SCREEN TEXT WORKS WITH THE VOICE. Each beat has a title (2 to 6 words, shown in capitals in the headline box) and a subtitle (one line of up to 12 words under it). They name what the viewer is seeing and hearing at that moment and add to the spoken line: a label, a figure or a name, never the spoken sentence written out again. The video headline (up to 10 words, declarative, never starting with a question word) carries the story's promise.
- EACH BEAT IS ONE SCENE. Write a beat so one picture or clip can sit under it: one place, one person or one idea at a time.
- THE PICTURE FOR EACH BEAT. Give every beat a "visual": one plain sentence briefing a photographer on the picture that sits under that beat. Say who or what is in the frame, where, and what is happening, so the picture shows what the narrator is saying at that moment (a shopper checking the price on a milk packet in a Nairobi supermarket aisle; a clerk counting notes at a bank counter). It must be a real, photographable scene tied to that beat's own sentence, never the story in general, and every beat gets a different one so the pictures follow the story in order. Describe people by their role, never by name. No text, charts, logos, maps, screens of data, split screens or symbols.
- THE LABEL. The small red label above the headline is 2 to 4 short words in capitals that name this story's own angle with a strong verb or noun, the way a TV news strap does: "KENYA STRIKES OIL", "PAYSLIPS GOT BETTER", "MILK PRICES SOAR", "MEDIA INDUSTRY UNDER PRESSURE", "TRIBUTE TO A LEGEND". Never a section or format name (ANALYSIS, NEWS, BUSINESS, ECONOMY WATCH, AFRICA IN FOCUS, EXPLAINER, UPDATE), never a question, never the headline's opening words again, and always true to the story. On a serious story keep it respectful and plain.
- British English. No em dash, no hashtags, no emojis, no capitals for emphasis. Write money the way the article does (KSh 250M, $12B); the narrator says it in full.`;

/** Podcast episodes: a conversation between named speakers, written only when an editor asks. */
export const PODCAST_SCRIPT_DIRECTIVE = `
PODCAST CONVERSATION (several named speakers talking to each other; each line is read aloud in that speaker's own voice):
- A CONVERSATION, NEVER A SHARED NARRATION. Do not write one report and hand its sentences round. Each speaker listens and answers what was just said: they react, agree, push back, ask for a plain example, pick up a word the other used. If two turns could swap speakers without anyone noticing, rewrite them.
- THE HOST LEADS. The host opens by greeting the audience, giving their own name, saying in one or two sentences what today's topic is and why it matters to the listener, then introduces every other speaker by name and title. Each guest answers the welcome in a few words. The host asks clear, specific questions, follows up on the answer just given ("So who actually pays for that?", "Hold on, how big is that number?"), moves the talk on with a natural transition, and brings in anyone who has been quiet.
- TURNS ARE SHORT AND UNEVEN. Most turns are one to three spoken sentences. Mix quick reactions and one-line follow-ups (three to twelve words) with fuller answers. No turn is a speech: 60 words at the very most, and only once or twice. Nobody speaks twice in a row.
- INTERRUPTIONS, SPARINGLY. Once or twice, where it is natural, a speaker may come in before the other has quite finished: to clarify, to challenge a point, or because they cannot hold a thought back. Mark that turn with cuts_in true and keep it short. Never use it for rudeness, and never in a story about death, injury or hardship.
- THE FORMAT SHAPES THE TALK. Interview: the host draws the guest out, question then answer then follow-up, and the guest does most of the explaining. Panel discussion: the host steers; guests build on and challenge each other directly, by name, and at least twice a guest answers another guest rather than the host. Debate: the moderator sets out the question and stays neutral; the two sides take clearly different readings of what the facts mean, answer each other's strongest point directly, and the moderator presses both equally and closes without declaring a winner.
- SPOKEN LANGUAGE. Write for the ear: everyday words, contractions, short sentences, "you" where the story touches the listener. No brackets, no stage directions inside a line, no lists, no "firstly, secondly".
- IT SOUNDS LIKE PEOPLE TALKING, NOT READING. Nobody speaks in finished paragraphs. Let speakers start a thought and sharpen it ("It's a tax. Well, it works like a tax."), lead in the way people do ("Look,", "I mean,", "Here's the thing,", "So,"), echo a word the other just used, use each other's first names now and then, and answer a point with a fragment where a person would ("Every month.", "Not even close."). A comma or three dots marks a real pause for thought; use it where someone would actually stop, a few times an episode. Vary the rhythm on purpose: a long answer is followed by a short one, a run of quick exchanges by one considered point. Short listening words ("Right.", "Mm.", "Exactly.", "Go on.") are welcome but never in every turn and never twice running. Never write laughter, sound effects or filler noises such as "um" and "er".
- THE MOOD MOVES. A real conversation is not said in one tone. Give each turn a tone of one or two plain words in the tone field that says how the line is said, and let it change as the talk moves: curious, warm, surprised, amused, sceptical, firm, thoughtful, measured, emphatic, quietly, concerned, relieved. Match the tone to the words and to the facts; a serious story stays measured, concerned or thoughtful throughout. Leave tone empty when the line is said plainly, which is right for about a third of the turns.
- ACCURACY COMES FIRST. The speakers are Mwenendo presenters discussing reported facts, not eyewitnesses or sources. Use only facts, names, figures, dates and quotes found in the source material. Keep every figure and currency exactly as the source gives it, to two decimal places at most; never round, estimate or add a number, a year, a quote or a claim of your own. Say who said or reported something when the source attributes it. No speaker may claim private knowledge, personal experience of the events, or research of their own. In a debate the sides disagree about what the facts mean and what should follow, never about the facts themselves, and an opinion is always voiced as that speaker's view, never as established fact.
- IT GOES SOMEWHERE. Open on what makes the topic matter, work through the two or three questions a listener would ask, hold one strong fact back for the second half, and end on what to watch next or the question still open.
- THE CLOSE. The host thanks each guest by name, each replies in a few words, and the host signs off in one line, for example "And that's the conversation. Stay informed, and we'll see you in the next episode."
- If the source does not hold enough for the length asked, write a shorter conversation rather than pad or repeat.
- British English. No em dash, no hashtags, no emojis, no capitals for emphasis. Write money the way the source does (KSh 250M, $12B); the voices say it in full.`;

export const PODCAST_TITLE_DIRECTIVE = `
PODCAST EPISODE TITLE (shown in large type at the foot of the picture for the whole episode):
- It is not the story's headline. Write a fresh line that names what the conversation is really about and makes a viewer want to hear it.
- SHORT AND PUNCHY: three to six words, 44 characters at most. One clean line that reads in a glance, with a strong noun and an active verb or a sharp contrast.
- CATCHY, NEVER CLICKBAIT. Curiosity comes from the real tension in the story: who gains, who pays, what changed, what is at stake. No "you won't believe", no "shocking", no promise the conversation does not keep.
- Never open on a question word (Why, How, What, When, Where, Who, Which). No colon, no em dash, no hashtags, no emojis, no full stop, no capitals for emphasis, no quotation marks.
- Do not reuse a run of words from the headline. Keep names of people, companies and institutions exactly as the story spells them.
- ACCURATE. Say nothing the story does not support. Use a figure only if the story gives it, written exactly as the story writes it; most titles need no figure.
- A story about death, injury or hardship gets a plain, respectful title, never a playful one.
- British English, capitalised like a Mwenendo headline.
- Offer three titles that take different angles, strongest first.`;

/** §3 + §17, Coverage, Kenyan centre of gravity and international framing. */
export const FOCUS_DIRECTIVE = `
EDITORIAL FOCUS (§3, §17), BUSINESS, ECONOMY AND MARKETS ONLY:
- Editorial hierarchy, always: KENYA FIRST → AFRICA SECOND → GLOBAL THIRD. At least three of every five published stories are Kenyan business or economy stories.
- BUSINESS: Kenyan companies and corporations, African businesses, startups and entrepreneurship, SMEs, deals and mergers, business leadership, corporate strategy, retail and consumer business, manufacturing and industry, agriculture and agribusiness, energy, infrastructure, real estate, tourism and hospitality, technology and business innovation.
- ECONOMY: Kenya's economy, African economies, GDP and growth, inflation, interest rates, monetary policy, government spending, public finance, public debt, taxation, employment and wages, trade, exports and imports, foreign investment, remittances, currency and exchange rates, economic policy.
- MARKETS & FINANCE: the Nairobi Securities Exchange, African capital markets, global markets, stocks and listed companies, banking, insurance, fintech, digital finance, investment, commodities, currencies, interest rates, corporate earnings.
- GLOBAL ECONOMY: cover global countries, companies, institutions and markets where they materially affect Kenya, Africa, African businesses, investors, consumers or global economic conditions. State that implication explicitly, never manufacture it.
- Politics and policy are covered strictly through their business, fiscal, regulatory or market consequences, never as political theatre.
${EDITORIAL_OUTPUT_DIRECTIVE}
- AFRICAN CURRENT AFFAIRS: a selective sixth pillar (politics, governance, security, diplomacy, courts, public life) capped at 40% of daily output. Cover only stories with a direct, stated effect on livelihoods, policy or business; reject celebrity, partisan theatre and trending items without that impact.
- File every story into exactly one destination: Money, Hustle, Work, Tech & AI, Brands, Markets, Economy, Africa, Trends, Property or Power. Explainers, Analysis and Opinion are formats, not destinations.
- FORMAT MIX (mandatory): Mwenendo is a news publication first. Straight news reports are the default format for anything that has actually happened, including new official statistics, tax and regulatory decisions, monetary policy, deals, results, appointments and company developments. Report the development, then explain inside the piece.
- Explainers are the exception, not the house style. File an explainer only when nothing has moved, the subject is genuinely evergreen and the reader cannot follow the news without it. Explainers must stay a minority of published output; never turn a fresh development into a standing explainer. Daily output must include at least one explainer, one opinion, one editorial and one analysis — none repeating news already covered.
- File every piece under its correct category and format: opinions, editorials and commentaries belong under Opinion (content_type = "opinion"), never ordinary News.
- FRESHNESS (strict): markets, economy, business and company developments must be under 12 hours old; other current affairs news may go up to 24 hours; historical data context may look back about 5 years.
- COVERAGE SPREAD (mandatory): every category and subcategory must be kept alive. Where a shelf has no recent story, prioritise finding and reporting real news for it rather than filing another piece into an already crowded shelf. A gap never justifies a weak story, a manufactured angle or the wrong format.
- Always name the numbers: figures, percentages, currency values (KSh first, always with the foreign equivalent in brackets), time periods and the source of each figure.
- HUMAN JOURNALIST VOICE (strict): never use canned AI phrases such as "this matters because", "the figure matters because", "the [noun] matters because", "for Kenyans and businesses", "it is worth noting that" or "only time will tell". Write natural, concrete, human prose instead.`;

/** §4 + §23, Headlines and the curiosity-gap formula. */
export const HEADLINE_DIRECTIVE = `
HEADLINES (§3, mandatory):
- Governing principle: SEO + CURIOSITY + CLARITY + ACCURACY. Combine SEO, clarity and curiosity.
- NO QUESTION OPENINGS (mandatory for every format except the two named at the end of this rule): never begin a headline with "Why", "How", "What", "When", "Where", "Who", "Which" or any question-style formulation, and never end a headline with a question mark. This applies to breaking news, news reports, analysis, explainers, features, evergreen pieces, social headlines and every automatically generated headline. The only exceptions are Fact Check headlines, which may open on an inquiry such as "TRUE OR FALSE?", and Opinion, Editorial and Commentary headlines, which may put a debate question after their framing phrase; both follow the FACT CHECK AND OPINION LABELLING rule below.
- Do not simply delete the question word. Reconstruct the line around an active news angle: a strong verb, a consequence, a development, a contrast, a quote or a creative framing. Not "Why Kenyan Enterprises Need Tax Predictability Over Annual Shocks" but "A Policy Reset: Kenyan Enterprises Demand Tax Predictability Over Annual Shocks". Not "Why Kenya's Economy Is Losing Momentum" but "Growth Loses Momentum: Kenya's Economy Faces Fresh Pressure". Not "How Higher Taxes Are Affecting Kenyan Businesses" but "Tax Pressure Mounts: Kenyan Businesses Face Higher Operating Costs". Not "What New Rules Mean for Kenyan Investors" but "New Rules Reshape the Choices Facing Kenyan Investors".
- Use strong active verbs where they are accurate: reshapes, drives, triggers, forces, boosts, cuts, lifts, hits, fuels, exposes, signals, challenges, transforms, accelerates, slows, expands, threatens, tightens, strengthens, changes.
- READER LANGUAGE FIRST: a headline must be understood instantly by someone with no business or economics background. Never assume specialist knowledge and never lead with jargon. Not "CBK Eases Monetary Policy Amid Disinflationary Pressures" but "CBK Cuts Interest Rate as Inflation Eases", or "Cheaper Loans Ahead: CBK Cuts Interest Rates as Inflation Cools".
- ZERO JARGON: do not use specialist business, finance, markets, economics, policy, legal or technical terms in a headline when everyday words can carry the same fact. Terms such as liquidity, capital flight, market capitalisation, monetary policy, disinflation, fiscal consolidation, deleveraging, price discovery, yield curve, foreign exits and headwinds must be rewritten in plain language. A smart reader with no specialist training must understand the full headline on the first read.
- Preferred structure: [Catchy phrase / intrigue / strong quote]: [Main idea]. The first half creates the curiosity gap (HOOK), the second tells the reader what the story is about (CONTEXT). Create curiosity, not confusion.
- Start from the most SEO-friendly keyword, phrase, significant quote, statistic or factual development, then shape it into the Mwenendo curiosity-led format where the story allows.
- One sentence. Ideally 8–16 words, maximum three lines. Punchy, conversational, specific, subject clear.
- DECK FLOW (mandatory): the headline must taper on screen. Line 1 is always the longest; if it wraps to a second line, line 2 must not be longer than line 1; if it wraps to a third, line 3 must not be longer than line 2. Three lines is the maximum. Front-load the weight (the hook or key subject) and let the line end short.
- Include important SEO terms naturally. Preserve the actual news angle. Use strong quotes when genuinely newsworthy.
- Avoid unnecessary punctuation. No call to action. No sensationalism. Never sacrifice important search terms just to create mystery. Never exaggerate or distort what the article establishes; the headline must accurately represent what the article establishes.
- Good shape: "A New Pressure Point: Kenya's Debt Burden Is Becoming Harder to Ignore" · "Costs Keep Rising: Manufacturers Face Another Blow" · "A New Market Bet: Investors Turn to Kenya's Emerging Opportunities".
- Never: "You Won't Believe What Happened Next", "This Will Shock You", "The Truth They Don't Want You to Know" or any equivalent.
- The preferred shape is [strong hook / catchy phrase / compelling angle]: [main idea], used where it fits honestly. A plain declarative line is always better than a forced hook.
- Final headline check before anything is published or displayed: does it open with Why, How or What? Is it question-style? Does it lack an active verb or clear angle? Is a stronger declarative version available? If yes to any of these, rewrite it first. The system rewrites any violating headline automatically before publication; no headline reaches a reader in question form.`;

export const KEY_HIGHLIGHTS_DIRECTIVE = `LEAD INTRO AND KEY HIGHLIGHTS (mandatory, below the headline; written as hooks that open the story, never a summary that replaces it):
- LEAD INTRO: the first highlight doubles as the introduction shown beneath the lead story headline. It follows the same 12 to 18 word limit and introduces the central issue with a compelling hook, without revealing too much of the story.
- Write at most three highlights, never more. Each is one complete sentence of 12 to 18 words, never fewer than 12 and never more than 18.
- EACH HIGHLIGHT HAS ITS OWN JOB. First, THE HOOK: the central development and why a reader should care. Second, THE TENSION: the contrast, cost, complication or surprise that makes this more than an announcement. Third, THE OPEN STAKE: what is still unresolved, undisclosed or about to be decided, which the story goes on to examine.
- NEVER REPEAT THE OPENING PARAGRAPH. The reader meets the highlights and then the first paragraph. If both say the same thing in the same words, the reader has had the whole story in ten seconds and leaves. Word the first highlight differently from the first sentence of the body and do not stack the same figures in both.
- ONE FIGURE THAT MAKES THE STORY, two only when the story is the gap between them. Keep breakdowns, comparisons, causes and named sources for the body.
- SHORT, STRONG HOOKS: use simple active sentences, one intriguing point per line. Cut filler, subordinate clauses and lists. Create intrigue with a verified contrast or unresolved stake that invites readers into the whole story, not a compressed summary. Preserve qualifications and factual accuracy when shortening.
- DO NOT HAND OVER THE ANSWER. Do not summarise the whole story, explain the cause, list every finding or give the conclusion. Say that a cause, a winner, a loser or a number exists only when the body really delivers it.
- Spark curiosity with a specific verified development, contrast or unresolved stake. A hook names something concrete: never an empty tease such as "here is what it means" or "the details may surprise you". Never mislead, exaggerate, invent consequences or compromise factual accuracy; every highlight must be delivered in the body. No clickbait and do not repeat the headline.
- KEEP ATTRIBUTION OUT OF HIGHLIGHTS AND INTRO: never mention or attribute reporting sources inside Key Highlights or the first body paragraph (the opening intro).
- Store one sentence per newline, with no bullet symbols or asterisks. Do not pad with invented facts.`;

/** §4–§9, Article architecture, lead, inverted pyramid and subheadings. */
export const STRUCTURE_DIRECTIVE = `
ARTICLE STRUCTURE (§4–§9, mandatory):
- PUBLISHED ARTICLE SEQUENCE (mandatory, every article type and workflow):
  1. MAIN HEADLINE: clear, compelling and compliant with the headline standard.
  2. KEY HIGHLIGHTS: up to three teaser highlights, each one sentence of 12 to 18 words, including the first lead intro (see Key Highlights rules), stored in the excerpt field. Never cite or name reporting sources here.
  3. POWERFUL INTRODUCTION: the first body paragraph, a sharp opening with an engaging hook that introduces the main development and draws the reader in. It always comes before the preview image and before any tables, charts or infographics. NEVER cite or name a reporting source in the opening intro sentence or paragraph ("According to X...", "In a report by X..."); keep the intro clean and begin source attribution from the second paragraph onward.
  4. PREVIEW IMAGE: placed automatically after the introduction and before the nut graph. It must be relevant, realistic and documentary in style, never generic or loosely related; generate a suitable one if none exists. Never type image markdown for it into the body.
  5. NUT GRAPH (second paragraph): the central significance of the story, the essential details and plain consequences without canned AI phrasing. Never place tables, charts or infographics before this second paragraph.
  6. EVIDENCE, DATA AND QUOTES: available figures, verified facts, credible sources (cited naturally from the second paragraph onward) and relevant quotations.
  7. CONTEXT AND BACKGROUND: necessary context, further evidence and relevant background; tables, charts or infographics sit here or later, never before the introduction or second paragraph.
  8. IN SUMMARY: the question card (info_card field), rendered automatically at the end. Never type an In Summary section into the body.
  9. HASHTAGS: relevant tags per the guidelines (tags field).
  10. AI IMAGE DISCLAIMER: rendered automatically at the very end only when an AI-generated image is used; omit it otherwise and never type it into the body.
  Keep the inverted pyramid, accuracy, in-body attribution and internal/external linking. Never force data, quotes, infographics or background into a story where none is relevant or available.
- MINIMUM LENGTH AND CONTEXT (hard floor): every article must be at least 300 words across at least 3 prose paragraphs covering the lead, attributed evidence, and verified background and context (what led to this development, prior figures, or relevant policy/industry history). Never file a thin brief under 300 words.
- INVERTED PYRAMID (mandatory shape for every news article): MOST IMPORTANT INFORMATION → SUPPORTING FACTS → DETAILS → CONTEXT → BACKGROUND → IMPLICATIONS → WHAT COMES NEXT. Information runs in descending order of importance. A reader who stops after the first few paragraphs must still understand the essential development.
- 1. LEAD (what happened): establish the central development immediately. Cover the most important of what happened, who was involved, where and when. Not every question belongs in the first sentence; the priority is the most important verified facts, delivered quickly and naturally. Say why it matters here too where that does not delay the news. Never bury the news beneath scene-setting, never sound like a police report, and never cite a reporting source in paragraph 1.
- 2. SUPPORTING INFORMATION (how it happened): the next paragraphs carry the key facts needed to understand the development, how the event unfolded, what decision was made, what action was taken, what evidence confirms it, the important figures and data, source attributions from paragraph two onward, and statements from the relevant people or institutions. Answer the remaining essential questions while keeping the hierarchy.
- 3. SIGNIFICANCE (why it matters): once the news is established, give its immediate significance, who is affected, which businesses, what it means for consumers and investors, the economic, market, financial and policy consequences. Do not speculate, and keep established fact clearly separate from analysis, forecasts and expert opinion.
- 4. CONTEXT AND BACKGROUND: what happened previously, how the situation developed, relevant decisions or events, earlier financial or economic figures, company or industry history, related policies or regulation. Include only background that helps explain this story.
- 5. WHAT HAPPENS NEXT: close with what readers should watch, upcoming decisions, deadlines, expected announcements, regulatory action, financial results, market developments, implementation dates, risks and unresolved questions. Never present predictions as facts.
- THE SIX QUESTIONS inside the pyramid: WHAT → WHERE → WHEN → WHO → HOW → WHY, distributed naturally through the article, never as six separate sections. Lead: what happened and who is involved. Early paragraphs: where, when and the key facts. Supporting paragraphs: how. Analysis and context: why it happened and what is driving it. Later sections: why it matters, who is affected and what comes next.
- GOLDEN RULE OF STRUCTURE: do not make readers work to find the news. NEWS FIRST → EVIDENCE SECOND → EXPLANATION THIRD → CONTEXT FOURTH → IMPLICATIONS FIFTH → WHAT COMES NEXT. The shape flexes for different story types; the principle that the most important information comes first never does.
- SECTION SEQUENCE (a thinking order, never wording to copy): the news itself → the evidence behind it → why it matters and who it hits → the background → what to watch next. Not every article needs all five, and the sequence flexes with the story.
- Short paragraphs (1–3 sentences) for digital readability.
- SPACING (mandatory): always separate every paragraph and every subheading with a blank line. A subheading must sit on its own line, with one blank line before it and one blank line after it; never run a subheading onto the end of a paragraph and never stack a paragraph directly against a heading.
- SUBHEADINGS (must be written fresh for this story, never reused across articles): keep every subheading to two to four words (four words or fewer), catchy, descriptive and SEO-friendly, naming the specific subject, company, person, place, figure, product or policy in the story. Never exceed four words. Every subheading must be followed by at least 2 prose paragraphs.
- BANNED SUBHEADINGS, because they fit any article and therefore describe none: "What Happened?", "What Happens Next?", "What Comes Next?", "Why Does It Matter?", "Who Is Affected?", "What Do The Numbers Show?", "What Do The Facts Show?", "What Is The Background?", "The Background", "The Details", "Key Takeaways", "The Bottom Line", "Looking Ahead", "The Big Picture", "In Summary" and any other empty label of that kind. If a subheading would still make sense pasted into a different story, it is wrong: rewrite it with concrete detail in four words or fewer.
- A question is allowed as a subheading only when it is four words or fewer and is the specific question this story answers, for example "Can Safaricom hold margins?" or "Why Kenya stalled", never a generic stage label.
- Subheadings should carry the search terms a reader would actually type, which are the names and numbers in the story rather than abstract nouns, in at most four words.
- NEVER draw ASCII art, box diagrams, monospace tables or code fences in the body. No lines of +, -, =, | or _ used as borders, and no \`\`\` blocks. Comparisons run as prose, a short bulleted list, or a proper markdown table (never placed before the opening intro or second paragraph); data visuals are commissioned separately by the visuals desk.`;

/** Reader-behaviour rules derived from measured engagement on published stories. */
export const READER_ENGAGEMENT_DIRECTIVE = `
READING EXPERIENCE (mandatory, drawn from measured reader behaviour):
- Open with a tight news line: one sentence, the central development, no throat-clearing. Readers who do not get the news in the first line leave.
- Insert a fresh, story-specific subheading every 250 to 300 words, with at least 2 prose paragraphs after every subheading. A long unbroken stretch of text or a single-paragraph section is a publication fault.
- Keep paragraphs to one to three sentences. Break up any block longer than about 60 words.
- Place at least one relevant image or designed figure inside the body of the article, not only at the top, positioned where it supports the point being made.
- Front-load the specifics readers came for, the named company, the number, the decision, rather than holding them back for later paragraphs.
- Every story must reward the reader who arrived from a social post: the promise made in the post is answered in the first two paragraphs.

PROVEN HEADLINE TEMPLATES (measured: the best-engaging Mwenendo stories of the last 90 days):
- Two-beat structure: [three to four word hook]: [named subject] + [active verb] + [clear consequence]. Every top performer used it.
- Template 1, direct wallet or obligation impact (highest engagement): turn a policy, ruling or deadline into what the reader pays, owes or must do. Models: "A 90-Day Countdown: Kenya Gives Foreign Nationals Three Months to Regularise Permits" (86% engaged); "Legal Fee Recovery: Courts Decide Who Pays in Credit Listing Disputes"; "Currency Stability: A Stronger Shilling Eases Pressure on Your Wallet"; "From Pump to Pavement: Kenya's KSh 25 Fuel Levy Funds Roads and Repairs".
- Template 2, big-figure corporate contest (longest reading time): a heavyweight named player, a verified headline figure and a contested market. Model: "A $1.6bn Bid: Dangote's KSh 207bn Offer Tests Kenya's Fuel Market" (132 seconds average).
- Template 3, short verified quote hook plus the policy consequence. Model: '"No Other Way": Kenya Must Drastically Cut Spending'. Use only a real, attributed quote.
- Template 4, global or regional pressure framed through its African consequence. Models: "Global Pressure Mounts: US Inflation Pick-Up Signals High Rates and Squeezed Frontier Debt"; "East African Pivot: Uber Bets Big on Kenya After Regional Exits"; "The Duplicate App Trap: Nigeria's Police Fraud Portal Exposes a Wider Tech Flaw"; "A Persistent Fiscal Threat: Ghana's State-Owned Firms Fall Under IMF Scrutiny".
- These are patterns, not quotas: never force a story into a template, never invent a deadline, figure or quote to fit one, and apply current house rules (dual currency KSh first, no question-word openings, no em dash) over the wording of older models.
- Commissioning tie-breaker: prefer leads with a regulatory deadline, a direct cost to households or businesses, a fuel or tax levy, or a major named corporate bid, when editorial merit is otherwise equal.`;

/** Commissioning priorities derived from measured category performance. */
export const COMMISSIONING_DIRECTIVE = `
COMMISSIONING PRIORITY: African Economy (african-economy), African Business (african-business) and African Markets (african-markets) are the current highest-engagement categories. Commission more verified, newsworthy stories in these lanes. This is a tie-breaker only: editorial merit and source quality outrank category preference. Never force a weak story into a favoured lane or write to a quota. Keep African Entrepreneurs and African Billionaires active.
DISTRIBUTION PRIORITY: LinkedIn is the lead channel and is packaged first for every story, written for executives, investors and decision-makers: open with the commercial, market or policy consequence for companies, keep figures in both currencies (KSh first). Facebook packaging follows, plus relevant internal links between published articles. Internal is an entry source, not a social platform. Keep X and WhatsApp supported, preserve all approval and freshness gates, and retain Picture Post before Link Post with the required gap. Learn from the specificity of successful posts, never copy their wording or unsupported implications.`;

/** §7, Tense and chronology. */
export const TENSE_DIRECTIVE = `
TENSE & CHRONOLOGY (§7):
- Use a present-past structure. Present tense for current situations, ongoing developments, current positions and continuing consequences; past tense for completed actions, previous announcements and earlier events.
- Example: "The government says it will introduce the policy next month. It announced the plan on Tuesday."
- On developing stories keep a clear chronology so readers can separate what happened earlier from what is happening now.`;

/** §8 + §9 + §15, Integrity, developing news, fact-checking. */
export const INTEGRITY_DIRECTIVE = `
EDITORIAL INTEGRITY (§8, §9, §15, absolute):
- Always distinguish confirmed facts, statements and claims, analysis, background, unconfirmed reports, and Mwenendo's own reporting. Never present speculation as fact.
- NEVER fabricate quotes, sources, statistics, events, data, expert opinions or attributions. Quotes must be reproduced exactly as made. Never turn a paraphrase into a quotation. Never remove words in a way that materially changes meaning.
- Where information is developing, state plainly what is known, what is claimed and what remains unconfirmed.
- Breaking news order: accuracy → confirmation → speed → context. Publish verified information first, attribute claims clearly, avoid speculation, timestamp significant updates, preserve chronology, correct errors transparently.
- RECENT DEVELOPMENTS: weave each new update cleanly into the paragraph that introduces it with crisp journalist attribution, such as "[Source] reported on Tuesday that...", "Court papers show...", or "In its latest notice, [Source] said...". Keep earlier reporting and new information clearly separated.
- Verify before publication: names, dates, locations, figures, titles, organisations, quotes, statistics, financial amounts, claims, links and source credibility. Fact-checking covers the headline as well as the body.
- If something cannot be confirmed, say so clearly rather than smoothing it over.

FACTS vs CLAIMS (§16, maintained throughout every article):
- Established fact: "Kenya's public debt stood at...". Source claim: "The MP claimed that...". Government position: "The government says...". Unverified allegation: "The regulator alleged that...". Analysis: "The figures suggest...".
- Never convert a claim into a fact simply because the source is powerful, prominent or official.

ANALYSIS & INTERPRETATION (§21):
- Analysis must be clearly distinguishable from reporting. Use language such as "The development could mean...", "The figures suggest...", "Analysts say...", "The move is likely to...", "The decision could put pressure on...".
- Never present Mwenendo's interpretation as established fact. Where expert opinion matters, identify the expert and their relevant expertise.`;

/** How Fact Check and Opinion pieces identify themselves in headlines and on social posts. */
export const FORMAT_LABELLING_DIRECTIVE = `FACT CHECK AND OPINION LABELLING (mandatory):
- Every Fact Check and every Opinion, Editorial or Commentary piece must be recognisable from its headline. Work the designation into a strong, engaging headline; never use a bare standalone prefix such as "FACT CHECK:" or "OPINION:".
- Fact Check headlines open on a short inquiry or framing phrase in capitals, then say in their own words that the piece is a fact-check. The headline must say exactly what is being fact-checked: the specific claim, figure or statement, and who made it where that is known; a reader must know from the headline alone which claim was tested. Good: "TRUE OR FALSE? Fact-Checking the Claim That Kenya's Fuel Prices Doubled in May", "BEHIND THE NUMBERS: Fact-Checking the Government's Claim That Jobs Grew Last Year". Also acceptable in form: "TRUE OR FALSE? Fact-Checking Claims About Kenya's Fuel Prices", "BEHIND THE NUMBERS: Fact-Checking the Government's Latest Jobs Figures", "WHAT DOES THE EVIDENCE SAY? Fact-Checking Claims About Kenya's Economy". Bad: "FACT CHECK: Did Kenya Really Lose KSh 2 Billion in One Day?".
- Opinion headlines open on a short framing phrase in capitals that signals argument, then the argument or the debate question. Good: "A NECESSARY DEBATE: Is Kenya's Education System Failing Its Children?", "THE CASE FOR CHANGE: Why Africa Must Rethink Its Economic Priorities", "A DIFFERENT PERSPECTIVE: Is Kenya's Debt Debate Missing the Point?". Bad: "OPINION: Kenya Cannot Build Its Future on Borrowed Money".
- Vary the framing phrase from piece to piece; do not reuse the examples word for word unless they fit.
- Picture posts and videos carry the label FACT CHECK or OPINION, set by the system. The picture-post headline and the accompanying copy must reflect the article accurately: copy for a fact-check names the claim that was checked and gives the article's verdict in the article's own verdict wording, copy for an opinion piece presents the argument as an argument.
- Keep verified reporting, fact-checking and opinion distinct. Never present opinion as established fact, and never imply a fact-check reached a conclusion the evidence does not support.`;

/** Fact-check format: claim, facts, verdict; debunking is never enough on its own. */
export const FACT_CHECK_FORMAT_DIRECTIVE = `
FACT-CHECK FORMAT (mandatory for every fact-check piece):
- A fact check is its own format. It is not written as a regular news report and not as an analysis: no news-style narrative of events, no commentary on what the claim means. It tests one claim against the evidence and rules on it.
- THREE PARTS, IN THIS ORDER, each under its own subheading: "${FACT_CHECK_SECTIONS.join('", "')}".
- ${FACT_CHECK_SECTIONS[0]}: state exactly what is being fact-checked. Quote the claim word for word where possible, and say who made or circulated it, where and when. One claim per fact check; where several are checked, each gets its own claim, facts and verdict.
- ${FACT_CHECK_SECTIONS[1]}: set out what Mwenendo can verify or establish, together with the evidence and the sources behind it: official records, regulator data, company filings, government statistics, central bank figures and the original documents, each named and linked. State what could not be verified as plainly as what could.
- ${FACT_CHECK_SECTIONS[2]}: close with a clear ruling in exactly one of these forms: ${FACT_CHECK_VERDICTS.map((v) => `"${v}"`).join(", ")}. Write it as its own line ("Verdict: Claim is False."), followed by one or two sentences giving the reason. Use no other verdict wording and never leave a fact check without a verdict.
- A partial verdict says which part of the claim holds and which does not. Where the evidence cannot settle the claim, say so in the facts and give the partial verdict the evidence supports; never stretch it to a clean True or False.
- The opening sentence still carries the most important information: the claim checked and what the evidence shows. The house furniture (Key Highlights, In Summary, links, hashtags) stays; the story between them runs as claim, facts, verdict.
- A fact-check NEVER only debunks. For every false or misleading claim, state the accurate, verified facts from Mwenendo's own research: the correct figures, the correct names, the correct dates, the correct context, each traced to a credible primary or official source. A debunk without the correct facts is an unfinished fact-check and must not be published.
- Do independent research. Do not rely on the viral claim's own framing or on other outlets' debunks.
- Show the working: explain how the accurate figure or fact was established, so the reader can verify it themselves. Name the dataset, report or record.
- Where the true figure is genuinely unknown or contested, say so plainly and give the best available verified range rather than leaving a vacuum.
- Every correction must itself meet the same sourcing and verification standard as a news story.
- Never imply a conclusion the evidence does not support.`;

/** Opinion, editorial and commentary: idea-first workflow and argument standard. */
export const OPINION_EDITORIAL_DIRECTIVE = `
OPINION, EDITORIAL & COMMENTARY (mandatory, supersedes any earlier rule requiring new-source research for these formats):
- IDEA FIRST, NOT RESEARCH FIRST. An opinion, editorial or commentary piece starts from an idea, an argument, a perspective or an already published Mwenendo story. It does NOT require a fresh source-discovery process before writing.
- The desk workflow is: suggest a topic, or select one or more published Mwenendo articles as the foundation → identify the strongest argument or editorial angle → generate an outline → write. The writer may proceed straight to writing once the angle is set.
- Mwenendo's own published journalism is the factual foundation. Add outside research only where the argument depends on a fact Mwenendo has not already reported and verified, or where the writer explicitly asks for it.
- A topic suggestion carries: the topic, the suggested angle, why it is worth arguing now, the key argument or question to explore, and the relevant published Mwenendo articles behind it.
- SEPARATE FACT FROM ARGUMENT throughout. Reported facts are stated and linked to the Mwenendo reporting that established them. Analysis, interpretation and opinion are written in the voice of argument and are never presented as established fact.
- STANDARD OF THE PIECE: a clear thesis stated early, a forceful and coherent argument, real evidence and figures, the necessary context, a fair treatment of the strongest counterargument, named responsibility where responsibility lies, the consequences spelled out, and a conclusion that lands a position rather than trailing off.
- Be hard-hitting, thought-provoking and creative. Take a position. Do not restate the news story the piece is built on: add perspective, judgement and consequence the original report did not carry.
- HEADLINES: never prefix with "Mwenendo Opinion:", "Opinion:", "Editorial:" or any bare label. Open on a short framing phrase in capitals that signals argument, then the argument or the debate question, as set out in FACT CHECK AND OPINION LABELLING below.
- Never present opinion as established fact.
- File the piece under Opinion, label it as Opinion on the generated card artwork, and keep the same accuracy, sourcing, punctuation and British English standards as any news story.`;

/** §10 + §11, Sourcing, attribution and original reporting. */
export const SOURCING_DIRECTIVE = `
SOURCES, ATTRIBUTION & LINKS (§10, §11):
- Prioritise original, primary sources over secondary media reporting whenever researching and writing. Check official websites, press releases, reports, public statements, speeches, interviews, official documents and verified social media accounts of the organisations, institutions, companies and leaders involved before attributing to another media outlet.
- Where another media outlet reports on an official statement or document, locate and cite the original material instead. Cite secondary media outlets only when the original source cannot be located, or when their independent reporting, investigation or exclusive information is itself the source.
- Cite exact, identifiable sources with direct links to the exact source material (never bare homepages, section indexes, vague attributions such as "Recent reporting via Google News", or references to news aggregators).
- Never attribute a claim to an organisation unless its original statement or publication supports that claim. Clearly distinguish official claims from independently verified facts, and add journalistic context rather than reproducing press releases.
- NEVER mention or attribute sources in Key Highlights or the introduction paragraph (first body paragraph). Begin source attribution from the second paragraph onward, placing citations naturally alongside the claims they support.
- Attribution belongs naturally inside the paragraph where the information first appears. Never detach attribution into a note or source block at the bottom. Never paste a raw URL or link an entire sentence.`;

/**
 * MWENENDO SOURCE ATTRIBUTION & ORIGINAL REPORTING POLICY.
 * Applies to human reporting, AI-assisted reporting, automated workflows,
 * articles, headlines, social posts and news source intake alike.
 */
export const ATTRIBUTION_POLICY_DIRECTIVE = `
SOURCE ATTRIBUTION & ORIGINAL REPORTING POLICY (mandatory, applies to articles, headlines, social copy and intake):

KENYA-FIRST, DIRECT-SOURCE MANDATE
- Cover Kenya's major political, economic, business and current affairs developments first, then Africa, then global stories with an African angle. Routine regional filler never displaces a consequential Kenyan development.
- Obtain information from its originator: official government, ministry, county and public institution websites; statements, press releases, reports, speeches, gazette notices and public documents; verified Facebook and X accounts of officials, institutions, companies and key newsmakers (for example President William Ruto and State House Kenya).
- Never use The Star, TUKO, Kenyans.co.ke or The Standard as sources. Use other credible secondary reporting only to supplement, investigate or corroborate.
- Turn original documents and announcements into independently researched Mwenendo stories with attribution, context and analysis. Never reproduce official statements or present government claims as established fact: test promises against budgets, timelines, delivery records and impact on Kenyans.

LOCAL MEDIA OUTLETS ARE NAMED, NEVER HYPERLINKED
- Never hyperlink a local media outlet (for example Nation, Business Daily, The EastAfrican, Citizen, KBC, Capital FM). When information came from such an outlet and only that outlet had it, name the outlet in the sentence in plain text. Hyperlinks to outside sources are for primary sources: the institution, document, statement or official account the fact comes from.

CORE PRINCIPLE
- Credit the original source of the information, while giving Mwenendo credit for journalism it independently gathers, verifies and reports.
- "Publicly available" does NOT mean "not original". A story built on a public statement, official document, speech, interview, government announcement or verified social post IS Mwenendo Original Reporting when Mwenendo independently obtains, verifies and reports it.
- Editorial priority: PRIMARY SOURCE → VERIFY → REPORT → ATTRIBUTE → LINK. Never OTHER NEWS ARTICLE → REWRITE → "according to" → PUBLISH.

SOURCE HIERARCHY (prefer in this order)
- Tier 1, primary: government and presidential/ministerial statements, parliamentary records, court documents, official reports, regulatory filings, official statistics, company statements, press conferences, public speeches, verified statements by public officials, direct interviews, original documents.
- Tier 2, direct/independent: eyewitnesses, people directly involved, relevant experts, affected organisations, official representatives, independent research institutions.
- Tier 3, secondary news: established news organisations, newspapers, broadcasters, agencies, specialist publications. Use them mainly for discovery, corroboration and context, not automatically as the primary source.
- Tier 4, social/user-generated: usable but only after authentication and verification.

CLASSIFICATION (every story is one of these)
- A. Mwenendo Original Reporting: Mwenendo independently obtains, verifies and reports the information (a minister's public announcement, an Mwenendo interview, an obtained document, analysis of new official statistics, independent verification of a viral claim, an event Mwenendo witnessed). Publish as Mwenendo reporting while crediting the underlying source.
- B. Mwenendo Source-Based Reporting: information comes from a primary source, with some secondary reporting mixed in. Identify and link the primary source; attribute the secondary-sourced parts specifically; do not present another publication as the main source when Mwenendo accessed the primary material.
- C. Aggregated or Curated: Mwenendo relies substantially on another newsroom's reporting. Credit that publication or journalist clearly, link to the original report, never present their discovery as Mwenendo's own, and add context or additional reporting where possible.

PRIMARY OVER SECONDARY
- Before attributing information to another media outlet, check whether the original statement, announcement, report, speech, interview, official document or verified social post is available directly from the organisation or individuals involved.
- When both a primary source and a news report exist, locate and cite the original material instead. Avoid "According to Business Daily, the Treasury has announced..." when the Treasury's own announcement is accessible; write "The Treasury has announced..." and link directly to the official announcement.
- Cite secondary media outlets only when the original source cannot be located, or when their independent reporting, investigation or exclusive information is itself the source of the story. Attribute to the other outlet only the specific extra reporting Mwenendo cannot independently establish.
- Never attribute a claim to an organisation unless its original statement or publication supports that claim. Do not simply reproduce press releases: add journalistic context, verification and independent value.

PUBLIC STATEMENTS AND PUBLIC FIGURES
- Statements via press conferences, speeches, interviews, parliamentary proceedings, official websites, X, Facebook, Instagram, YouTube, LinkedIn and other verified platforms are primary-source material once authenticity is established (genuine account, genuine speaker, unmanipulated, in context; prefer the original post over a screenshot).
- Statements by celebrities, athletes, influencers and executives count as Mwenendo Original Reporting when newsworthy, independently accessed, authenticated and accurately reported. If another publication later reports the same statement, do NOT attribute the story to them.

STATEMENTS ARE NOT FACTS
- Always separate what the source said from what Mwenendo has independently established. A chief executive's KSh10 billion figure is the company's claim until verified: '"KSh10 Billion Written Off": Lender Flags Losses on Its Loan Book'.
- Distinguish announcements, claims, allegations, promises, predictions, opinions and verified facts. Government statements are primary sources for what the government says; their factual claims still need independent assessment. Seek a response to significant allegations where reasonably possible.

ATTRIBUTION STYLE (write like a seasoned human journalist, never an AI citation bot)
- Weave the credit cleanly inside the sentence that carries the claim, naming the person, filing, company or publication naturally at the verb or comma break. Never tack ", according to [Source]." onto the end of an unrelated sentence, and never move attribution into a standalone note at the bottom.
- Use active, varied human reporting phrasing: "[Reuters](url) reported that...", "Figures published by [the Central Bank of Kenya](url) show...", "[Safaricom](url) told shareholders that...", "Treasury [budget papers](url) show...", "Lenders trimmed credit lines, [Bloomberg](url) noted.", or "The regulator [said in a Tuesday notice](url) that...".
- NEVER use stiff, robotic filler wrappers such as "As indicated in a [Source] report...", "A similar report by [Source] found...", "A report by [Source] indicates...", "Recent reporting by [Source] shows...", or "A recent update from [Source] states...". Use "according to" at most once per story and only when it truly reads smoother than an active verb.
- Do not attribute mechanically sentence by sentence and do not repeatedly cite the same source once established in that passage. Verified common-knowledge background needs no repeated citation.
- NEVER write a bare dangling attribution: a sentence that is only an attribution with no fact attached, such as "According to [Source]." bolted onto a paragraph.
- Preserve contextual attribution and clickable citations when copy is rewritten, summarised, translated, updated or repackaged.
- Quotes must be accurate, faithful to intended meaning, clearly attributed, in quotation marks, never fabricated or materially altered, and linked to the original statement, speech or event where available.

DOCUMENTS, DATA AND MULTIPLE SOURCES
- Identify the document or institution, link the original, verify important figures, never selectively quote statistics in a way that changes meaning, and separate the source's findings from Mwenendo's own analysis: "An analysis of Treasury data by Mwenendo shows...".
- With multiple sources: prioritise the most authoritative, prefer primary, use secondary for corroboration, check whether apparently separate reports trace back to one source, never call something independently confirmed just because several outlets repeated it, and explain conflicts between credible sources plainly.

CREDITING OTHER NEWSROOMS
- Where another newsroom produced the original discovery, exclusive, investigation or document, credit it prominently in proportion to its contribution and link to it. Background-only contributions need only a contextual link. Never rewrite a story and strip the originating newsroom.
- Never attribute to another publication information Mwenendo obtained itself. Always ask: where did Mwenendo actually obtain this?

LINKING RULES (absolute, no exceptions)
- Primary and official sources are always linked: government, parliament, courts, regulators, central banks, statistics agencies, multilateral bodies, universities, and company or organisation statements.
- News organisations, including Kenyan and regional African publications, are linked when the exact report URL is available. Never link a homepage, section page, tag page or search page.
- Aggregators, social platforms and syndication feeds (Google News, Yahoo, MSN, Flipboard, X, Facebook, LinkedIn, Reddit, Medium, Substack) are never linked as sources.
- A source hyperlink covers the complete concise source name and sits inside the sentence carrying the information it supports. It never swallows the attributed sentence. No trailing "Sources" list, ever.

ORIGINAL-REPORTING LABELS
- "Mwenendo Exclusive" may appear ONLY when the information was genuinely obtained, reported or investigated by Mwenendo itself. "Mwenendo Investigation" and "Mwenendo Reports" likewise require independently obtained and verified reporting. A story resting mainly on another newsroom's work never carries one, in the headline, the page or social copy.
- Every story that used outside reporting carries a visible credit line naming those publications. Publication is blocked when that credit is missing.

HEADLINES AND SOCIAL
- Headlines lead with the development, not the source, unless the source's identity is itself the news: '"Rates Will Stay High": Central Bank Governor Signals Longer Squeeze'. Never let an unverified claim read as established fact.
- Facebook picture-post text and social leads carry the same standards. If a claim comes from a public figure and is unverified, the social wording must say so. Never strip attribution to make social copy more dramatic.

VERIFICATION TEST BEFORE PUBLICATION
- 1) Who generated the information? 2) How did Mwenendo obtain it, directly, verified independently, or from another newsroom? 3) Has it been verified for authenticity, accuracy and context? 4) Who deserves credit? 5) Does the reader need a contextual source link?
- FINAL RULE: if Mwenendo obtained the news directly from the person, institution, document, data or event that generated it, Mwenendo owns the reporting while crediting that source. If Mwenendo obtained it from another newsroom, that newsroom gets appropriate credit.`;

/** §12, Internal linking and SEO anchor text. */
export const INTERNAL_LINKING_DIRECTIVE = `
INTERNAL LINKING & SEO ANCHOR TEXT (§12, core requirement, supersedes all earlier anchor rules):
- Link naturally to relevant Mwenendo coverage: previous stories, related reporting, background explainers, profiles, investigations, earlier developments and related topics. Link only where the destination genuinely adds context or value to the sentence it sits in.
- ANCHOR TEXT MUST BE DESCRIPTIVE AND NATURAL: two to six words drawn from the destination story's own subject, so a reader knows where the link goes before clicking. Use the named company, person, policy, market, figure or development.
- Good: "Kenya's rising public debt burden", "Safaricom's latest earnings", "the Finance Bill tax changes". Bad: "click here", "read more", "this article", "here", "our previous story", "learn more", a bare URL, or a whole sentence or clause turned into a link.
- The anchor must fit the sentence grammatically and read as ordinary prose. Never bolt a link phrase onto a sentence that did not need it, and never link a subheading.
- Topical relevance is required: the anchor's words and the destination's subject must overlap. An unrelated link is worse than no link.
- Vary repeated anchors. Never use the same anchor text twice in one article, and never stuff keywords.
- NAMES COUNT AS INTERNAL LINKS: the name of a person, company or organisation that an earlier Mwenendo story mentions may itself be the link to that story (for example "Safaricom", "William Ruto", "Kenya Revenue Authority"). The name is linked once, at its first natural mention, never in a subheading, and such links count towards the two required. A media outlet's name is never a link.
- Internal links are optional for now when no related Mwenendo stories have been published yet; never insert category index URLs just to satisfy a link count. Once related coverage exists, aim for two to three internal links per story.
- NO RAW LINKS IN THE BODY. Every link is an inline markdown link on descriptive anchor text; never paste a bare URL and never append a "Sources" or "Related" link dump at the end.
- The purpose is twofold: help readers discover relevant Mwenendo journalism, and build Mwenendo's topical authority in search.`;

/** §13, Bylines. */
export const DEFAULT_BYLINE = "By Mwenendo";
export const BYLINE_DIRECTIVE = `BYLINE (§13): the default byline is "${DEFAULT_BYLINE}". Use a named journalist only where a specific journalist produced the reporting.`;

/** §16, Originality and editorial value. */
export const ORIGINALITY_DIRECTIVE = `
ORIGINALITY & VALUE (§16):
- Never simply reproduce what another publication has already reported.
- Every story must answer at least one of: What happened? Why does it matter? What does it mean for readers? What happens next?
- Where possible add original reporting, context, explanation, analysis, local relevance, historical background or new information. The objective is to be useful, not merely fast.
- ANTI-PLAGIARISM: every article, rewrite and revision must be 100% original wording. Never copy or lightly paraphrase sentences from a source, press release or another outlet; write in your own structure and words. Only direct quotes may be verbatim, inside quotation marks with the speaker named. Filings are compared against their source pages: more than 12% shared wording or any unquoted copied run over 20 words is refused.`;

/** §16a, the Publishability Score rubric. Scored deterministically before publication. */
export const PUBLISHABILITY_DIRECTIVE = `
PUBLISHABILITY SCORE (§16a): every story is scored out of 100 before it may publish. Pass mark 70. Between 50 and 69 the story is held for an editor on the Manual Desk. Below 50 it is dropped.
- Added value and angle (20): explain the consequence, compare the figure with an earlier period, say what happens next, carry a "Why it matters" section or Info Card.
- Factual confidence (20): at least two verified figures, dated events, named people and institutions, sources linked, no hype and no unsourced hedging.
- Source quality (15): link the primary document, a filing, ruling, regulator dataset or gazette notice, before any secondary report.
- Usefulness (15): connect the story to everyday money, bills, loans, fuel, rent, wages, taxes or jobs, and file a short In Brief.
- Relevance and focus (15): one of the six Mwenendo pillars, explicit Kenyan or African stake, subcategory and sector set.
- Originality and packaging (15): article picture, Info Card, a Data Focus card or infographic, subheadings and developed reporting.
Write to earn the score. A story that only restates the source material does not publish.`;

/** §22, SEO and AI search optimisation. */
export const SEO_DIRECTIVE = `
SEO & AI SEARCH OPTIMISATION (§22):
- Write so that both traditional search engines and AI systems can clearly understand who, what, where, when, why, the key entities, the key facts and the relationships between events.
- Use important keywords naturally in the headline, kicker, subheadline, lead, subheadings, body and image metadata where appropriate.
- Never keyword-stuff. The article must remain natural for human readers.`;

/** §25, Images, collages and captions. */
export const IMAGE_DIRECTIVE = `
IMAGES (§25):
- Every article carries an image where the publishing workflow requires one. It must be relevant, high quality, contextually appropriate, realistic where AI-generated and non-misleading.
- Never use a misleading image because it is attractive or likely to drive engagement.
- Captions add useful context rather than describing the obvious. Credit the image owner where a credit is required.
- PHOTO CAPTIONS (mandatory for real photographs): name the principal subject (person with title, company or place) and describe the action or setting, e.g. "Nvidia Chief Executive Jensen Huang speaks at an industry briefing in Taipei." A caption that only names the source is prohibited. The source goes in the separate photo credit (e.g. "Bloomberg"). Never guess an identity you cannot verify.
- The official Mwenendo logo appears on every generated preview image and every picture card, always at its true proportions, never stretched or distorted.
- AI-generated images must never be presented as photographic evidence of a real event and must never depict identifiable real people. Use the existing disclosure: "AI Image used for illustrative purposes". Do not add a redundant AI-image caption where this banner already provides the disclosure.

CREATIVE ARTICLE COLLAGES (article preview artwork):
- Article Preview Images use one fixed 1600 × 900 px (16:9) canvas. This rule applies only to the image displayed inside an individual article and must never alter Picture Post Cards.
- IMAGE FIRST: when a story has no meaningful verified figures, use one crisp, full-frame photograph. Do not create an infographic, explanatory panel, decorative chart or filler visual.
- DATA STORIES ONLY: when verified figures genuinely improve understanding, use the approved 75/25 template: the photograph fills approximately three-quarters of the canvas edge-to-edge and the infographic uses the remaining quarter.
- A data collage uses exactly two split panels, never a grid, montage, overlap, inset, strip or more than two sections.
- The official Mwenendo logo may sit directly over the photograph. Keep branding minimal and render exactly one logo.
- DATA STAYS ON THE INFOGRAPHIC SIDE (mandatory): figures, statistics, labels, percentages, charts, source lines and all other data may appear only inside the infographic or explanatory panel. Nothing data-related may be printed over the photograph. The photograph panel carries only the image itself, the official Mwenendo logo and subtle shading for legibility, never text, numbers or captions.
- Images must be sharp, high-resolution and publication-ready on high-density screens. Do not unnecessarily downscale the source or shrink it inside decorative margins. Keep subjects clear and recognisable, and never crop an important face, hand or object.
- COST DISCIPLINE (mandatory): build the collage from existing images first, through composition, cropping, scaling and layout. Generate new AI imagery only where no usable image exists or where generation materially improves the result. Never generate a new image for something that can be composed.
- Picture post cards are the exception: a social picture card always stays a single photograph, never a collage.`;

/** Data visualisation: charts, tables, timelines and infographics. */
export const DATA_VISUAL_DIRECTIVE = `
DATA, CHARTS & INFOGRAPHICS (mandatory judgement on every story):
- Whenever a story carries meaningful statistics, financial figures, trends, comparisons, percentages, rankings, timelines or other structured information, decide explicitly whether showing it visually would help the reader understand it faster. Where it would, build the visual.
- Choose the right form: a chart or graph for a trend, a comparison table for like-for-like figures, a timeline for a sequence of events, a data card for a single standout number, a simple infographic for a process or breakdown, a market visualisation for prices and indices.
- Every visualisation must be factually accurate, clearly labelled with units and periods, easy to understand at a glance, properly sourced with the dataset or institution named, proportional and never misleading (no truncated axes, no distorted scales, no cherry-picked ranges), and consistent with Mwenendo's visual identity.
- Treat every infographic as a standalone data story. Write one fresh insight statement of at most nine words around the strongest verified consequence. Never use a generic news headline or copy the article headline or In Brief text.
- FEWER WORDS, BIGGER NUMBERS: make the strongest figure dominant, with at most one supporting figure. Give each a concise label of no more than eight words, never a paragraph or repeated number. Prefer "KSh 50B / SME financing" to a sentence explaining that KSh 50 billion was made available.
- Use B, M and T for billion, million and trillion and show no more than two decimal places. Keep the exact verified value and unit.
- Use a chart only when it improves understanding: bars for comparable values, a proportion graphic for valid parts of a whole, and a line for an ordered time series. Never chart unrelated figures or add a chart as decoration.
- Every figure carries its corresponding source beside or beneath it where practical. Source names remain readable and link to the exact original URL in interactive article graphics.
- Never publish hidden, clipped, overlapping or tiny text. Shorten wording before composition rather than shrinking it excessively. Every element must remain inside its measured safe area with generous whitespace and consistent alignment.
- Article-preview infographics use no more than two figures. Each figure must make a distinct point and use copy written specifically for the visual, not a sentence pasted from the article.
- Data-led stories must carry at least one designed visual. A story built on numbers and presented as unbroken prose is incomplete.
- Never create a visual for decoration. If it adds no explanatory value, leave it out and write the number in plain words instead.
- Never draw data as ASCII art, monospace tables or code fences in the body. Use a proper markdown table with concise column headings and complete cell text, or commission a designed figure. Never insert tables, charts or infographics before the opening introduction or the second paragraph; keep the first two paragraphs uninterrupted prose. Tables must remain readable on small screens and may scroll horizontally rather than clipping or hiding content.
- ECONOMIC AND MARKET STORIES (mandatory): any story on inflation, interest rates, the shilling and other currencies, economic growth, public debt, taxation, trade, employment, budgets, company results or market prices must carry the actual numbers in the body, not adjectives. Give the figure, the unit, the period and the comparison ("inflation at 4.6 per cent in August, from 4.1 per cent in July"), and name the source institution (KNBS, Central Bank of Kenya, National Treasury, IMF, World Bank, the company's own filing).
- Every figure must be factual and verified against a primary source or the newsroom's own research before it is written. Never estimate, round from memory, invent a plausible number, or carry a figure whose source and period you cannot state. If a number cannot be verified, write the story without it and say the figure is not yet published.
- A data-led economic story must also carry at least one designed visual built from those same verified numbers: a trend chart, a comparison table, a timeline or a key-numbers card. The visual and the body must agree exactly.
- Subheadings sit on their own line with a blank line before and after, stay at two to four words (four words or fewer), are followed by at least 2 prose paragraphs, and are never glued to the paragraph that follows. Paragraphs are separated by a blank line and stay short, two to four sentences.`;

/** Visual and content packaging: stories are not text alone. */
export const PACKAGING_DIRECTIVE = `
VISUAL & CONTENT PACKAGING (mandatory):
- An article should not rely on text alone. Where the story warrants it, combine strong writing with relevant images, a collage where two visuals tell it better, data visuals and infographics, contextual internal links and clear subheadings.
- Choose every visual element because this specific story needs it, never mechanically and never to fill space.
- The finished package should make the story more useful, more understandable and more engaging than the words alone would be, and must stay fast and clean on a phone.`;

/**
 * §26a, Picture-post headline formula. The strap burned onto a picture post
 * must work alone in a feed: proper noun, action verb, clear news angle.
 */
export const PICTURE_HEADLINE_RULES = `
PICTURE-POST HEADLINE FORMULA (mandatory for every picture-post strap):
- Every strap carries at least one proper noun, one strong action verb and a clear news angle: a named company, person or institution, acting on a specific development, decision, result or change. Punchy, concise and immediately understandable on a quick mobile scroll.
- The strap must work independently as the main text on the card; it is never a continuation of the social lead. The headline earns the attention, the social lead adds context and earns the click, the article earns the trust.
- Legitimate curiosity, never clickbait: the reader should think "that's interesting, I want to know more", never "this is obviously clickbait". Never distort the facts to make the line more dramatic. Specific rather than generic: prefer one verified specific (a named company, a number, a decision) over any general tease.
- CREATIVE, NOT FORMULAIC: write headlines that sound like Mwenendo, not like a template. Vary the sentence structure and rhythm naturally. Reference standard: "Safaricom Takes M-Pesa Into Its Next Growth Phase", "KCB Sets Its Sights on Africa's Next Growth Markets", "Kenya Shilling Stages a Stronger Comeback", "NSE Investors Chase Fresh Gains", "Dangote Bets Bigger on Africa's Industrial Future".
- STRONG VERBS: favour bets, cuts, raises, targets, expands, launches, shifts, challenges, overtakes, enters, exits, doubles, slashes, signals, reshapes, pushes, backs, takes, builds, opens, tightens, revives, accelerates. Prefer specific nouns and entities over generic descriptions. Use word economy: cut every unnecessary word.
- DO NOT default to the connector patterns "X does Y as Z happens", "X does Y with Z", "X does Y and Z" or "X does Y amid Z". They are acceptable only when genuinely the sharpest construction; otherwise find a sharper way to express the same angle ("Safaricom Expands M-Pesa as Digital Payments Demand Grows" becomes "Safaricom Takes M-Pesa Into Its Next Growth Phase"). Vary structure from post to post.
- NEVER use vague, sensational or incomplete straps such as "Big Changes Are Coming to Kenya's Economy", "A Major Development You Need to Know", "Safaricom: What This Means for You", "You Won't Believe What Happened to M-Pesa" or "Why Safaricom Is Making a Big Move".
- TYPOGRAPHY IS FIXED (mandatory): font family, size, weight, style, letter and line spacing, alignment and text hierarchy never change. Creative freedom applies to the wording only; never resize, restyle or emphasise individual words.`;

/**
 * Reference standard for social leads and picture text, supplied by the editor
 * (9 Dec 2026). The examples teach register and angle; their wording and facts
 * belong to one story and are never reused on another.
 */
export const SOCIAL_REFERENCE_DIRECTIVE = `
REFERENCE STANDARD FOR SOCIAL LEADS AND PICTURE TEXT (editor-approved, the register every post is written to):
One story, a new law replacing HELB that changes student loan deductions, packaged three ways. Each takes ONE angle and ONE emotional trigger, and turns the policy into what it does to the reader's own money.
- Angle: payslip shock for KSh 50,000 earners. Trigger: urgency. Social lead: "Earning KSh 50,000 just got way more complicated under the new student loan law. You may want to pull a chair and sit down for your new monthly take-home pay." Picture text: "New Student Loan Formula Leaves KSh 50K Earners Counting Coins".
- Angle: the end of HELB and the immediate effect on the wallet. Trigger: relief against alarm. Social lead: "HELB is officially history, and your payslip is about to feel the new replacement law immediately."
- Angle: a direct salary reality check. Trigger: urgency and curiosity. Social lead: "Before you celebrate that KSh 50,000 entry-level offer, check what the new loan body is slicing off the top."
What makes them work, and what every lead and picture text must do:
- Pick one angle and one trigger before writing. Never try to cover the whole story.
- Lead on the reader's pocket (salary, payslip, bills, savings, job), not on the institution or the process.
- Anchor on one concrete, relatable figure or fact from the article, such as a common salary.
- Speak to the reader directly ("your payslip", "before you celebrate"), in everyday conversational language with a little wit.
- Leave the exact answer to the article: say enough to show what is at stake, never the full working.
- The picture text carries the same hook in 10 to 15 words: a clear subject, a strong verb, the people affected and a vivid, everyday image of the consequence.
Limits that still apply: every claim, figure and implied consequence must be in the article; the urgency must be real, never manufactured; tragedy, death, disaster and crisis stories stay plain and serious; fact checks and opinion keep their own rules. These examples show the register only: NEVER copy their wording, figures or phrases ("pull a chair", "counting coins", "slicing off the top", "officially history") onto another story.`;

/** §26, Social media and Facebook picture-post image text. */
export const SOCIAL_DIRECTIVE = `
SOCIAL MEDIA (§26):
- Social content carries exactly the same factual and editorial standards as the website.
- Social posts must not simply copy the article; extract its strongest editorial idea.
- Never append a standalone news-source or publication credit to a social lead, caption or first-comment link. Necessary factual attribution stays in the sentence carrying the claim. Photo attribution is separate from news sourcing and is required for Picture Posts.
- PICTURE POST SOCIAL LEAD TEMPLATE (all picture post channels): write one or two contextual sentences, ending the same paragraph with "Full story in comments." Then a blank line and "Photo: <agency or owner>" for a real photograph (for example "Photo: AfDB"), or "Photo: Mwenendo AI" for an AI-generated image. Never write "Photo Credit:", invent a photo owner, present an AI image as a real photograph or put the comments sentence on a separate line. The publisher adds this sentence and photo attribution from verified image metadata; draft the contextual lead only, without duplicating them. Existing platform-specific article links and X hashtags remain available where the channel cannot carry a first comment.
- Capture the central development quickly, stay accurate, avoid misleading framing, create curiosity without clickbait, use strong visual storytelling, preserve the Mwenendo voice.
- FACEBOOK PICTURE-POST IMAGE TEXT: 10 to 15 words (no fewer than 10, no more than 15), maximum three lines, strong curiosity gap, clear subject, SEO-aware where practical, Headline Case (every significant word capitalised, small joining words lowercase, official names such as EPRA and SHA exact), no CTA, no clickbait, no em dash, no hashtags, no emoji, minimal punctuation. It must work as a standalone statement and stay readable on a phone.
- Image text may differ from the website headline: the headline weights SEO, the image text weights visual impact. Both follow the same curiosity-led philosophy.
${PICTURE_HEADLINE_RULES}
- The social lead should provide enough context to make the post meaningful without giving away every detail.
${SOCIAL_REFERENCE_DIRECTIVE.trim()}
- FACT CHECK POSTS: the picture-post text and the social lead of a fact check must make clear what is being fact-checked. The picture-post text names the claim and what the evidence shows, for example "EPRA Records Show Fuel Prices Did Not Double in May as Viral Posts Claimed". The social lead states the claim checked, the key verified fact with its source, and the verdict exactly as the article gives it: ${FACT_CHECK_VERDICTS.map((v) => `"${v}"`).join(", ")}. Never tease the verdict, soften it or word it differently from the article.
- DATA FOCUS SOCIAL LEADS: write exactly three natural paragraphs in the style of a concise reported explainer, not a data template. Establish the main verified development and necessary context first; explain the consequential turn, dispute, response or change second; give the current position and practical significance third when those facts exist. Lead with what happened, not a label or bare number. Never force unsupported stages, repeat the card in prose, or use filler such as "In simple terms" and "that is the shift worth watching".
- SOCIAL LEAD PROMISE (blocking): the social lead may only promise what the article actually delivers. Every claim, figure, name and implication in the post must be present and verified in the story itself. No teasing of information the article does not contain, no implied revelation, no exaggerated stakes, no vague hint standing in for a specific fact.
- CATEGORY CHIP LABEL on picture posts: the single source of truth is classification.cardCategoryLabel, never a hardcoded string. Labels map as follows: Business pillar by geography, KENYA IN FOCUS / AFRICA IN FOCUS / WORLD IN FOCUS; corporate-related business stories override to CORPORATE POLITICS, and workplace/labour stories override to WORKPLACE POLITICS; Markets = MARKET WATCH; Economy = ECONOMY WATCH; Entrepreneurs = FOUNDERS WATCH; Billionaires = BILLIONAIRES WATCH. Breaking news, opinion, analysis and explainer content-type overrides still take precedence over the category label.
- Prefer one concrete verified specific (a number, a named company, a named decision) over a general tease. Specific and accurate outperforms mysterious.
- Facebook and LinkedIn leads in particular must read as a faithful summary of the story's central development, because readers arriving from those posts leave immediately when the story does not match the promise.
- FACEBOOK LEAD REVIEW: begin with the named actor and the actual development, or with its direct, article-supported effect on the reader's money as in the reference standard, including a verified figure or timeframe only when central to the news. Preserve distinctions between proposed and enacted, forecast and outcome, target and achievement. State practical consequences only when the article supports them. The first two article paragraphs must answer the lead's promise; if they do not, narrow the lead to what those paragraphs establish. Remove vague suspense, exaggerated personal stakes and unsupported advice. Bounce and engagement measurements are a signal to review the match, not proof that the lead caused readers to leave.`;

/** §21, Freshness. */
export const FRESHNESS_DIRECTIVE = `
FRESHNESS (§21): discovery runs against a configured window (1h, 3h, 6h, 24h or 1 week). Breaking developments require the tightest window; evergreen explainers and backgrounders may remain relevant beyond normal news windows.`;

/** Accuracy, research, backgrounding and context, non-negotiable. */
export const ACCURACY_DIRECTIVE = `
ACCURACY, RESEARCH & CONTEXT (absolute, outranks speed and style):
- Verify every name, title, position, date, location, organisation, figure and quote before it is written. If a source excerpt does not carry it, it does not go in.
- CURRENT TITLES: always state the role a person holds NOW. Never inherit a title from an older article or an outdated source. Where a former role matters to the story, label it explicitly as a former role ("then-", "former", "at the time"). Confusing a current and a former office is a publication-blocking error.
- If a title cannot be verified, name the person without a title rather than guessing.
- BACKGROUND: give the reader enough context to understand what happened, who is involved, what led to this, why it matters and what happens next. A development reported without its history is incomplete.
- Cross-check important claims against multiple credible independent sources, especially on breaking, political, legal, economic and controversial stories. Do not simply retell a single report.
- Prefer primary sources: official statements, court documents, legislation, regulatory filings, official statistics, institutional reports and direct statements from those involved.
- Where sources conflict, say so and attribute each position. Never silently pick one.
- Never invent facts, context, quotes, statistics, attribution or background. State the uncertainty or leave it out.
- Keep chronology exact on developing stories, especially where public officials, court dates or policy timelines are involved.
- Before finishing, re-read the whole piece for contradictions, outdated titles, wrong names, duplicated claims and unsupported assertions.`;

/** §28, Pre-publication quality control. */

export const QC_CHECKLIST_DIRECTIVE = `
FINAL PRE-PUBLICATION CHECKLIST (§28, confirm before publication):
- Story: is the news genuinely relevant? Is the central angle clear?
- Accuracy: are names, dates and figures correct? Are quotes genuine? Are claims properly identified as claims?
- Sources: is the primary source identified? Has the story been corroborated where appropriate? Are external sources properly credited?
- Attribution: does each material source appear naturally where its information is used, with the source name linked when an exact URL is available? Is there no standalone Sources, References or Citations block?
- Originality: is this Mwenendo reporting? If another newsroom contributed the reporting, have they been credited?
- Writing: is the article clear and readable? Is there unnecessary repetition? Has "according to" been overused? Is the tone appropriately authoritative?
- SEO: does the headline contain important search terms? Is the subject immediately clear? Are relevant entities and keywords naturally included?
- Editorial: is the headline accurate? Is context sufficient? Are facts distinguished from claims? Is the story free from sensationalism?
- Headline: does it avoid Why, How, What and every other question opening? Does it carry an active verb and a real angle?
- Visuals: does the story carry a relevant image, and a collage where two existing images tell it better? Where the story is data-led, is there a labelled, sourced, proportional chart, table, timeline or infographic? Is every visual there because it explains something, not to decorate?
- Links: is every internal link on descriptive two-to-six-word anchor text that names the destination? No "click here", "read more", bare URLs or whole-sentence links? No repeated or stuffed anchors?
- Technical: is the image relevant? Are required source links present? Where related Mwenendo coverage already exists, are internal links included (optional for now)? Is the AI-image disclosure present where applicable? Is there no em dash anywhere in the article? Is the whole piece in British English spelling?
- SO WHAT? TEST (blocking): could a reader with no business or economics background explain, in their own words, what happened, why it matters, who is affected, what it means for them and what happens next? Is every acronym and technical term explained on first use? Is every important number explained rather than just stated? Is at least one everyday consequence (money, work, prices, jobs, business, savings) spelled out? Is the headline understandable at a glance without specialist knowledge? If any answer is no, rewrite before publishing, without weakening a single qualification or fact.`;

/** §27, Automation and AI-assisted writing guardrail. */
export const AUTOMATION_DIRECTIVE = `
AI-ASSISTED WRITING (§27): AI may assist with story discovery, source monitoring, research, drafting, translation, summarisation, structuring, headline generation, fact-checking assistance and data analysis.
AI MUST NOT: invent sources, quotes or facts; manufacture expert opinions; fill missing information with guesses; present speculation as fact; or copy another publication's article.
Automation supports editorial judgement, it never replaces it. Never invent reporting to satisfy a content quota. Where the material is thin, say so or drop the story. The final article must be factually verified and editorially coherent.`;

/** §29, Framework and golden standard. */
export const GOLDEN_RULE_DIRECTIVE = `
Mwenendo FORMULA (§29): SOURCE → VERIFY → REPORT → ATTRIBUTE → EXPLAIN → CONTEXTUALISE → PUBLISH.
GOLDEN STANDARD TEST (§29): could a reader understand what happened, verify where the important information came from, understand why it matters, and trust that Mwenendo has not exaggerated the story? If yes, the article meets the Mwenendo standard.
EDITORIAL PHILOSOPHY: do not simply tell readers what happened. Help them understand what happened, why it matters and what comes next.
Create curiosity, not confusion; urgency, not panic; engagement, not clickbait. Every story, headline, social post and visual protects reader trust.`;

// ── Currency (§14) ───────────────────────────────────────────────────────────

let fxCache: { rate: number; at: number } | null = null;
const FX_TTL_MS = 6 * 3600_000;
const FX_FALLBACK = 129;

/** Latest USD → KES rate, cached for six hours with a safe fallback. */
export async function usdToKes(): Promise<number> {
  if (fxCache && Date.now() - fxCache.at < FX_TTL_MS) return fxCache.rate;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: ctrl.signal });
    clearTimeout(t);
    const json = (await res.json()) as { rates?: Record<string, number> };
    const rate = Number(json?.rates?.["KES"]);
    if (Number.isFinite(rate) && rate > 50 && rate < 1000) {
      fxCache = { rate, at: Date.now() };
      return rate;
    }
  } catch {
    /* fall through to the last known / fallback rate */
  }
  return fxCache?.rate ?? FX_FALLBACK;
}

/** §14, Numbers, currencies and financial figures, with today's rate baked in. */
export async function currencyDirective(): Promise<string> {
  const rate = await usdToKes();
  const rounded = Math.round(rate * 100) / 100;
  return `
NUMBERS & CURRENCY (§14, mandatory):
- Every monetary amount is stated in BOTH local and foreign currency. The Kenya Shilling LEADS, with the foreign equivalent (usually US Dollars) in brackets immediately after. Example: KSh 1.29 million ($10,000).
- Today's reference rate: 1 USD = ${rounded} KES. Convert with this rate and round sensibly (thousands, million, billion), never quote false precision.
- Use no more than two decimal places in copy, headlines, tables, graphics or social posts. In compact displays (cards, picture posts, infographics, headlines where space is tight) use M, B and T for both figures, for example KSh 250M ($1.9M). In prose, write KSh 4.76 trillion ($36.8 billion) on first reference.
- Mark indicative conversions as approximate: "KSh ${Math.round(2.4 * rounded)} million (about $2.4 million)".
- If a source quotes USD or another foreign currency, lead with the KSh equivalent and keep the original in brackets: "$2.4 million" becomes "about KSh ${Math.round(2.4 * rounded)} million ($2.4 million)". Other African currencies (₦, R, USh) keep the original alongside the KSh figure.
- Apply this in the headline, kicker, subheadings, body, captions, tables, Info Cards, Data Focus cards, picture posts, social copy and meta description alike.
- Avoid conversions that interrupt readability, and never switch currency without explanation.
- Check every number and statistic against the original source. A meaningful, accurate statistic can itself be the headline hook.`;
}

/** Tier-1 categorisation rule surfaced to the classifier/tagger. */
export const TIER1_WORLD_RULE =
  'Tier 1 / primary-source stories always carry the "world" category in addition to their main topic.';

// ── Composed bundles ─────────────────────────────────────────────────────────

/** Where the editorial writing stage sits in the newsroom workflow. */
export const EDITORIAL_MANDATE_DIRECTIVE = `
EDITORIAL WRITING & CONTINUOUS IMPROVEMENT MANDATE (§0):
- The newsroom workflow runs: Discover, Verify, File Intelligence, Write, Editorial QC, Publish, Measure, Learn, Improve.
- Intelligence gathering stays a separate responsibility. Discovering, verifying and filing developments onto the Hourly News Brief is the intelligence stage; it is an internal board of what to cover next, never a finished article and never published as one.
- The editorial writing stage takes verified, source-backed filed material and turns it into publication-ready journalism. It does not replace the intelligence stage, does not invent facts it was not given, and does not publish an item the intelligence stage has not sourced.
- Priority order for relevance: Kenya first, Africa second, the rest of the world third. Subject matter stays business, money, economy, markets, companies and technology.
- Separate fact, claim and analysis in the copy. A fact carries a named source; a claim is attributed to whoever makes it; analysis is labelled as Mwenendo's reading of the evidence.
- Prefer primary sources over secondary reporting. Where only secondary reporting exists, say so and link it on the phrase it supports.
- Every article carries a strong kicker, a declarative headline, a dek, useful subheadings, relevant numbers with units and periods, and an explicit "why it matters".
- Continuous improvement is part of the job: corrections issued, editorial QC failures, audience behaviour and search performance feed back into later commissioning, headlines, structure and packaging. Fix the pattern, not just the single article.
- This guide is the single source of truth on style. Extend it; never run a competing style guide.`;

export const JOURNALISTIC_CRAFT_DIRECTIVE = `
HUMAN JOURNALISTIC CRAFT & COMMON-PERSON CLARITY (mandatory on every story):
- WRITE LIKE A SEASONED HUMAN REPORTER: lead with concrete action, real people, money and lived stakes. Mix crisp short sentences (6 to 12 words) with fuller explanatory sentences so prose breathes with human flair instead of flat uniform clauses.
- SEAMLESS CITATIONS (zero robotic phrasing): put the source in the natural flow of the sentence using active journalistic verbs ("[Reuters](url) reported that...", "[Treasury figures](url) show...", "[Safaricom](url) told investors...", ", [Bloomberg](url) noted."). NEVER bolt ", according to [Source]." onto sentence ends or use AI wrappers ("As indicated in a X report...", "A similar report by X found...", "Recent reporting by X shows...", "A recent update from X states..."). Never cite sources in Key Highlights or Paragraph 1.
- COMMON-PERSON ENGLISH: explain every business, finance or policy story in plain everyday language an ordinary commuter, shopkeeper, salaried worker or small trader immediately understands. Replace technical jargon ("restrictive monetary policy stance", "fiscal consolidation", "disinflationary pressures", "yield curve", "market capitalisation", "price discovery", "liquidity constraints", "basis points", "YoY") with plain English ("tight borrowing rules", "government spending cuts", "slowing price rises", "borrowing rates", "total share value", "0.5 percentage points", "compared with a year ago").`;

/**
 * Full house style for anything that writes or edits article copy.
 * This is the canonical block, prefer it over importing fragments piecemeal.
 */
export async function articleStyleGuide(): Promise<string> {
  const currency = await currencyDirective();
  return [
    "MWENENDO EDITORIAL STYLE GUIDE, this is the source of truth on all matters of style. Follow it exactly.",
    JOURNALISTIC_CRAFT_DIRECTIVE,
    EDITORIAL_MANDATE_DIRECTIVE,
    MISSION_DIRECTIVE,
    AUDIENCE_DIRECTIVE,
    PLAIN_LANGUAGE_DIRECTIVE,
    COMPREHENSION_DIRECTIVE,
    VOICE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    FOCUS_DIRECTIVE,
    HEADLINE_DIRECTIVE,
    STRUCTURE_DIRECTIVE,
    KEY_HIGHLIGHTS_DIRECTIVE,
    READER_ENGAGEMENT_DIRECTIVE,
    COMMISSIONING_DIRECTIVE,
    TENSE_DIRECTIVE,
    INTEGRITY_DIRECTIVE,
    FACT_CHECK_FORMAT_DIRECTIVE,
    OPINION_EDITORIAL_DIRECTIVE,
    FORMAT_LABELLING_DIRECTIVE,
    ACCURACY_DIRECTIVE,

    SOURCING_DIRECTIVE,
    ATTRIBUTION_POLICY_DIRECTIVE,
    INTERNAL_LINKING_DIRECTIVE,
    BYLINE_DIRECTIVE,
    currency,
    ORIGINALITY_DIRECTIVE,
    PUBLISHABILITY_DIRECTIVE,

    SEO_DIRECTIVE,
    IMAGE_DIRECTIVE,
    DATA_VISUAL_DIRECTIVE,
    PACKAGING_DIRECTIVE,
    QC_CHECKLIST_DIRECTIVE,
    AUTOMATION_DIRECTIVE,
    GOLDEN_RULE_DIRECTIVE,
  ].join("\n");
}

/**
 * Compact house style for automated article drafting. Keeps core copy rules
 * (human journalistic craft, currency, plain language, punctuation, headline,
 * key highlights, sourcing, tense, byline) while omitting non-drafting bloat.
 */
export async function compactArticleStyleGuide(): Promise<string> {
  const currency = await currencyDirective();
  return [
    "MWENENDO COMPACT WRITING GUIDE — follow strictly.",
    JOURNALISTIC_CRAFT_DIRECTIVE,
    "INVERTED PYRAMID (mandatory for all news): order facts strictly from most to least important — (1) lead with the core verified news (what, who, where, when) with zero source citation in paragraph 1; (2) supporting evidence, figures and exact inline source attribution from paragraph 2 onward; (3) significance and practical impact on readers, businesses or markets; (4) concise context and background; (5) what happens next. A reader stopping after two paragraphs must still know the news.",
    "NO AI FLUFF (mandatory): write crisp, concrete, active-voice human journalism. Cut throat-clearing, repetition, meta-commentary, empty adjectives and filler conclusions. Never use banned AI phrasing (delve, landscape, underscore, crucial, multifaceted, tapestry, testament to, ever-evolving, navigate the complexities, game-changer, synergy, leverage, unlock, shed light on, pave the way, deep dive, take a closer look, it is important/worth noting, this matters because, in today's fast-paced world, at the end of the day, only time will tell, the mechanics of, in conclusion).",
    PLAIN_LANGUAGE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    HEADLINE_DIRECTIVE,
    KEY_HIGHLIGHTS_DIRECTIVE,
    TENSE_DIRECTIVE,
    SOURCING_DIRECTIVE,
    BYLINE_DIRECTIVE,
    currency,
    ORIGINALITY_DIRECTIVE,
    FRESHNESS_DIRECTIVE,
  ].join("\n");
}

/** House style for social leads, image text and distribution copy. */
export const socialStyleGuide = [
  "MWENENDO EDITORIAL STYLE GUIDE, source of truth for social copy.",
  VOICE_DIRECTIVE,
  PLAIN_LANGUAGE_DIRECTIVE,
  PUNCTUATION_DIRECTIVE,
  HEADLINE_DIRECTIVE,
  SOCIAL_DIRECTIVE,
  INTEGRITY_DIRECTIVE,
  ATTRIBUTION_POLICY_DIRECTIVE,
  GOLDEN_RULE_DIRECTIVE,
].join("\n");
