// Mwenendo — automatic Picture Post pre-review checklist.
//
// Every picture post must pass four house checks before it is allowed into
// Social Review:
//   1. it carries an image
//   2. it carries a catchy strap headline (house formula, 10-15 words)
//   3. nothing is truncated or left incomplete
//   4. it complies with house style
//
// Pure and deterministic: no AI, no network, no credits. Safe on both the
// browser (queue badges, editor) and the server (promotion gate).

import { fitOverlayText, OVERLAY_MAX_CHARS } from "./overlay-fit";
import { isHeadlineCased, toHeadlineCase } from "./institution-names";
import { hasLeadBoilerplate, isCompleteSentence, splitSentences } from "./social-lead";

export const PICTURE_STRAP_MIN_WORDS = 10;
export const PICTURE_STRAP_MAX_WORDS = 15;
/** A Fact Check strap that asks its question first may be this short. */
export const FACT_CHECK_STRAP_MIN_WORDS = 8;

/**
 * A Fact Check strap in the house form: a short question, then a line saying
 * the piece is a fact-check ("True or False? Fact-Checking Claims ...").
 * These are accepted as the editor wrote them.
 */
export function isFactCheckQuestionStrap(strap: string): boolean {
  return /\?\s+\S/.test(strap) && /\bfact[- ]?check/i.test(strap);
}

export type PictureCheckKey = "image" | "headline" | "complete" | "style";

export type PictureCheck = {
  key: PictureCheckKey;
  label: string;
  pass: boolean;
  /** Plain-language reason shown to the editor when the check fails. */
  reason: string | null;
};

export type PictureChecklistResult = {
  pass: boolean;
  passed: number;
  total: number;
  checks: PictureCheck[];
  /** One-line summary of everything that failed. */
  summary: string;
};

export type PictureChecklistInput = {
  imageUrl?: string | null;
  /** The strap burned onto the card. */
  imageText?: string | null;
  headline?: string | null;
  /** The caption that goes out with the post. */
  text?: string | null;
  /** True when the finished branded card has been composed. */
  composed?: boolean | null;
  /**
   * False when the card is the placeholder Mwenendo card drawn without the
   * story photograph. A placeholder never passes the image check.
   */
  hasPhoto?: boolean | null;
  /** The clean source photograph behind the card, when one is known. */
  photoUrl?: string | null;
};

/**
 * House-brand fallbacks are not story photographs: the default Mwenendo
 * social card and the bare logo never satisfy the picture requirement.
 */
export function isDefaultPlaceholderImage(url: string | null | undefined): boolean {
  const u = String(url ?? "")
    .trim()
    .toLowerCase();
  if (!u) return true;
  return (
    u.includes("mwenendo-social-card") ||
    u.includes("mwenendo-logo") ||
    u.includes("social-card.jpg") ||
    u.includes("placeholder")
  );
}

const QUESTION_OPENERS =
  /^(why|how|what|when|where|who|which|whose|is|are|do|does|did|can|could|should|will|would)\b/i;

/** The strap formula needs a concrete named actor, not just a topic. */
const HAS_ACTOR = /\b(?:[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+)*|CBK|NSE|KRA|IMF|KSh|US|UK|EU|AI)\b/;

const STRONG_VERB =
  /\b(?:bets?|cuts?|raises?|targets?|expands?|launch(?:es)?|shifts?|challenges?|overtakes?|enters?|exits?|doubles?|slashes?|signals?|reshapes?|pushes?|backs?|takes?|builds?|opens?|tightens?|revives?|accelerates?|adds?|posts?|reports?|wins?|lifts?|drops?|falls?|rises?|climbs?|hits?|plans?|buys?|sells?|names?|sets?|halts?|blocks?|approves?|rejects?|orders?|files?|seeks?|joins?|leads?|grows?|invests?|secures?|unveils?|returns?|holds?|keeps?|moves?|breaks?|ends?|starts?|scraps?|clears?|freezes?|extends?|trims?|boosts?|deepens?|widens?|narrows?|heads?|eyes|faces?|urges?|warns?|mulls?|taps?|vows?|pledges?|bans?|sues?|charges?|arrests?|lands?|grabs?|seals?|calls?|tells?|asks?|stages?|surges?|soars?|weighs?|locks?|signs?|meets?|hosts?|visits?|renews?|slams?|hails?|earns?|gains?|loses?|misses?|beats?|tops?|dips?|sparks?|fuels?)\b/i;

const VAGUE = [
  "big changes are coming",
  "major development",
  "what this means for you",
  "what you need to know",
  "you need to know",
  "making a big move",
  "a big move",
  "game changer",
  "things are about to change",
  "everything is about to change",
  "here is what happened",
  "this is why it matters",
  "what happens next",
  "the big picture",
];

const CLICKBAIT = [
  "you won't believe",
  "you wont believe",
  "shocking",
  "jaw-dropping",
  "mind-blowing",
  "unbelievable",
  "insane",
  "the truth about",
  "what happened next",
  "wait until you see",
  "this changes everything",
  "nobody is talking about",
  "everyone is talking about",
  "must see",
  "must read",
  "swipe up",
  "link in bio",
  "like if you agree",
  "drop a comment",
  "tag someone",
  "share this",
];

const DANGLING_END =
  /\b(?:and|but|as|with|to|of|for|from|in|on|at|by|the|a|an|that|which|while|after|before|when|its|their|his|her|our|your|is|are|was|were|has|have|had|will|can|could|would|should|amid|over|into)$/i;

/** Extra unfinished endings: comparatives, adjectives and prepositions that need a following word. */
const DANGLING_TAIL =
  /\b(?:since|until|toward|towards|than|between|among|against|despite|without|within|via|per|big|biggest|major|key|new|top|first|largest|highest|lowest|more|less|most|record|its|this|these|those|another|other|such|both|each|every|some|any|all|whether|if|because|so|or|nor|yet|amid|around|through|across|up|down|off|out)$/i;

/** True when the strap is the article headline with its tail cut off. */
export function isTruncatedHeadline(strap: string, headline: string): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9%.' ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const a = norm(strap);
  const b = norm(headline);
  if (!a || !b || a === b) return false;
  return b.startsWith(`${a} `);
}

const EM_DASH = /—|―|–|--/;

/** American spellings the house style replaces with British forms. */
const AMERICANISMS =
  /\b(?:labor|organiz(?:e|ed|es|ation)|realiz(?:e|ed|es)|recogniz(?:e|ed|es)|analyz(?:e|ed|es)|program(?!me)s?|defense|center|behavior|favor(?:ite)?|traveler)\b/i;

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Fallback: a word with a typical verb ending (reports, surged, Eyes, is losing). */
const NOT_VERBS = new Set([
  "news",
  "analysis",
  "business",
  "series",
  "basis",
  "crisis",
  "access",
  "process",
  "success",
  "sales",
  "prices",
  "shares",
  "markets",
  "rates",
  "costs",
  "funds",
  "loans",
  "taxes",
  "jobs",
  "earnings",
  "profits",
  "losses",
  "results",
  "plans",
  "bonds",
  "deals",
  "firms",
  "banks",
  "its",
  "this",
  "has",
  "was",
  "is",
  "as",
  "us",
  "less",
  "unless",
  "across",
  "red",
  "need",
  "speed",
  "seed",
  "feed",
  "hundred",
  "billionaires",
  "millionaires",
  "investors",
  "workers",
  "farmers",
  "traders",
  "users",
  "customers",
  "things",
  "holdings",
  "earnings",
  "savings",
  "findings",
  "openings",
]);
function hasLikelyVerb(s: string): boolean {
  return words(s).some((w) => {
    const t = w.replace(/[^A-Za-z']/g, "");
    if (!t) return false;
    const low = t.toLowerCase();
    if (NOT_VERBS.has(low) || low.length < 4) return false;
    return (
      /(?:ed|es|ing|ens|ifies|izes|ises)$/.test(low) ||
      /^(?:eyes|eyed|faces|sees|gets|puts|runs|pays|owes|loses|lost|won|made|makes|gave|gives|sold|bought|paid|rose|fell|grew|hit|told|says|said|heads|heads)$/.test(
        low,
      )
    );
  });
}
const clean = (s: string | null | undefined) => String(s ?? "").trim();

/** Credit labels are metadata, not sentences; preserve the actual lead checks. */
function captionBody(text: string): string {
  return text
    .replace(/^[ \t]*Photo(?:[ \t]+Credit)?[ \t]*:[^\r\n]*$/gim, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/full story in comments\.?/gi, " ")
    .replace(/(^|\s)#[\p{L}\p{N}_]+[.!?]?/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function checkPicturePost(input: PictureChecklistInput): PictureChecklistResult {
  const strap = clean(input.imageText) || clean(input.headline);
  const caption = captionBody(clean(input.text));
  const checks: PictureCheck[] = [];

  // 1. Image -----------------------------------------------------------------
  // Every picture post needs a real story photograph. The default Mwenendo
  // card, the bare logo and a missing photo all fail this check.
  const hasImage = Boolean(clean(input.imageUrl));
  const brandFallback =
    isDefaultPlaceholderImage(input.imageUrl) ||
    (input.photoUrl !== undefined && isDefaultPlaceholderImage(input.photoUrl));
  const placeholderOnly = hasImage && (input.hasPhoto === false || brandFallback);
  const imagePass = hasImage && !placeholderOnly;
  checks.push({
    key: "image",
    label: "Picture post has a real story photograph",
    pass: imagePass,
    reason: !hasImage
      ? "No picture attached. Upload one or let the connected assistant supply it."
      : placeholderOnly
        ? "Only the default Mwenendo card is attached. A real story photograph is required before this post can be cleared."
        : null,
  });

  // 2. Catchy headline -------------------------------------------------------
  const strapWords = words(strap).length;
  const headlineReasons: string[] = [];
  const factCheckStrap = isFactCheckQuestionStrap(strap);
  const minWords = factCheckStrap ? FACT_CHECK_STRAP_MIN_WORDS : PICTURE_STRAP_MIN_WORDS;
  if (!strap) headlineReasons.push("the strap headline is empty");
  else {
    if (strapWords < minWords)
      headlineReasons.push(
        `the strap is ${strapWords} words, the house rule is ${minWords} to ${PICTURE_STRAP_MAX_WORDS}`,
      );
    if (strapWords > PICTURE_STRAP_MAX_WORDS)
      headlineReasons.push(
        `the strap is ${strapWords} words, the house rule is ${minWords} to ${PICTURE_STRAP_MAX_WORDS}`,
      );
    // Only a Fact Check strap may open on its question.
    if (QUESTION_OPENERS.test(strap) && !factCheckStrap)
      headlineReasons.push("it opens with a question word");
    if (!HAS_ACTOR.test(strap)) headlineReasons.push("it names no company, person or institution");
    if (
      !STRONG_VERB.test(strap) &&
      !/\bresign(?:s|ed|ing)?\b/i.test(strap) &&
      !hasLikelyVerb(strap)
    )
      headlineReasons.push("it has no strong action verb");
    const low = strap.toLowerCase();
    const repeated = low.match(/\b([a-z]+)\s+\1\b/);
    if (repeated) headlineReasons.push(`it repeats the word "${repeated[1]}"`);
    if (/[,;:.!?]{2,}|\s[,;:.]|\(\s*\)/.test(strap))
      headlineReasons.push("it has broken punctuation");
    if (/^[a-z]/.test(strap)) headlineReasons.push("it does not start with a capital letter");
    else if (!isHeadlineCased(strap))
      headlineReasons.push(`it is not in headline case (expected "${toHeadlineCase(strap)}")`);
    if (
      /\b(?:a)\s+(?:[aeio][a-z]+)\b/i.test(strap) &&
      !/\ba\s+(?:one|euro|uni[a-z]*|use[a-z]*)\b/i.test(strap)
    )
      headlineReasons.push('it uses "a" before a vowel sound');
    if (VAGUE.some((p) => low.includes(p))) headlineReasons.push("it uses a vague, generic line");
  }
  checks.push({
    key: "headline",
    label: "Catchy headline (10 to 15 words, named actor, strong verb)",
    pass: headlineReasons.length === 0,
    reason: headlineReasons.length ? headlineReasons.join("; ") : null,
  });

  // 3. Nothing truncated -----------------------------------------------------
  const completeReasons: string[] = [];
  if (strap) {
    const fit = fitOverlayText(strap);
    if (!fit.fits) completeReasons.push("the strap does not fit the card safe area");
    // Compare words only: a letter-case change (e.g. "NCBA" -> "Ncba") is not a cut.
    const sig = (t: string) =>
      t
        .replace(/[.!?]+$/, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
    if (sig(fit.text) !== sig(strap))
      completeReasons.push("the strap would be shortened on the card");
    if (strap.length > OVERLAY_MAX_CHARS)
      completeReasons.push("the strap is too long for the card");
    const tail = strap.replace(/[.!?]+$/, "").trim();
    // "Kenyans Buy More", "Firms Spend Less": a verb followed by more/less is a finished phrase.
    const verbComparative =
      /\b(?:buy|buys|bought|sell|sells|sold|spend|spends|spent|invest|invests|pay|pays|paid|earn|earns|borrow|borrows|save|saves|lend|lends|import|imports|export|exports|cost|costs|want|wants|get|gets|need|needs|owe|owes|charge|charges|produce|produces|hire|hires|use|uses|eat|eat|drink|drinks)\s+(?:more|less)$/i.test(
        tail,
      );
    if (DANGLING_END.test(strap) || (DANGLING_TAIL.test(tail) && !verbComparative))
      completeReasons.push("the strap ends on an unfinished word");
    if (/\.{2,}|…/.test(strap)) completeReasons.push("the strap trails off");
    if (isTruncatedHeadline(strap, clean(input.headline)))
      completeReasons.push("the strap is the article headline cut short");
  }
  if (caption) {
    if (/\.{3}|…$/.test(caption)) completeReasons.push("the caption trails off");
    if (DANGLING_END.test(caption.replace(/[.!?]+$/, "").trim()))
      completeReasons.push("the caption ends mid-sentence");
    if (!/[.!?"'’”)]$/.test(caption))
      completeReasons.push("the caption has no closing punctuation");
    // Every sentence in the lead must be a finished thought, not a fragment.
    const fragment = splitSentences(caption).find((s) => !isCompleteSentence(s) && s.length > 40);
    if (fragment) completeReasons.push("a sentence in the caption is incomplete");
  } else {
    completeReasons.push("the caption is empty");
  }
  checks.push({
    key: "complete",
    label: "No truncated or incomplete text",
    pass: completeReasons.length === 0,
    reason: completeReasons.length ? completeReasons.join("; ") : null,
  });

  // 4. House style -----------------------------------------------------------
  const styleReasons: string[] = [];
  const all = `${strap}\n${caption}`;
  if (EM_DASH.test(all)) styleReasons.push("it contains a dash the house style bans");
  const lowAll = all.toLowerCase();
  const bait = CLICKBAIT.find((p) => lowAll.includes(p));
  if (bait) styleReasons.push(`it uses clickbait wording ("${bait}")`);
  const letters = strap.replace(/[^A-Za-z]/g, "");
  if (letters.length > 6 && letters === letters.toUpperCase())
    styleReasons.push("the strap is in capitals");
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(all)) styleReasons.push("it contains emoji");
  // Hashtags are allowed in social captions (X captions carry them by policy);
  // only the strap burned onto the card must stay hashtag-free.
  if (/#\w+/.test(strap)) styleReasons.push("the card strap contains a hashtag");
  const american = all.match(AMERICANISMS);
  if (american) styleReasons.push(`it uses the American spelling "${american[0]}"`);
  if (/\*\*?[^*]+\*\*?/.test(strap)) styleReasons.push("the strap contains asterisks");
  const canned = hasLeadBoilerplate(all);
  if (canned) styleReasons.push(`it uses the banned filler phrase "${canned}"`);
  checks.push({
    key: "style",
    label: "Complies with house style",
    pass: styleReasons.length === 0,
    reason: styleReasons.length ? styleReasons.join("; ") : null,
  });

  const failed = checks.filter((c) => !c.pass);
  return {
    pass: failed.length === 0,
    passed: checks.length - failed.length,
    total: checks.length,
    checks,
    summary: failed.length
      ? `Checklist ${checks.length - failed.length}/${checks.length}: ${failed.map((c) => `${c.label}: ${c.reason}`).join(" | ")}`
      : `Checklist ${checks.length}/${checks.length} passed`,
  };
}
