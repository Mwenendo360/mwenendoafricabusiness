// Mwenendo — picture-post image text: write it, validate it, repair it.
//
// The strap burned onto a picture post is the single most-read line Mwenendo
// publishes, so it is held to the editorial style guide before a pixel is
// rendered: active voice, plain words, a complete thought, accurate to the
// story, and short enough to fit the safe area without truncation.
//
// The checks are deterministic first (free) and only escalate to a cheap AI
// rewrite when the deterministic repair cannot save the line. Nothing here can
// block publishing: the worst case returns the best fitted candidate we have.

import { aiJsonOptional } from "./ai.server";
import {
  stripEmDashes,
  scrubHouseStyle,
  headlineViolations,
  repairQuestionHeadline,
} from "./style-guide.server";
import { allowsQuestionHeadline } from "./format-label";
import { FACT_CHECK_STRAP_MIN_WORDS, isFactCheckQuestionStrap } from "./picture-checklist";
import { fixInstitutionNames, toHeadlineCase } from "./institution-names";
import { fitOverlayText, OVERLAY_MAX_CHARS, OVERLAY_MIN_CHARS } from "./overlay-fit";

export type ImageTextIssue =
  | "empty"
  | "house_style"
  | "too_short"
  | "too_long"
  | "truncated"
  | "passive_voice"
  | "clickbait"
  | "vague"
  | "no_actor"
  | "shouting"
  | "grammar"
  | "not_a_statement"
  | "repeats_headline";

export type ImageTextVerdict = {
  /** Safe to burn onto the image. */
  ok: boolean;
  /** The fitted text as it would be rendered. */
  text: string;
  issues: ImageTextIssue[];
};

// ─────────────────────────────── Deterministic checks

/** Auxiliary + past participle: the ordinary English passive construction. */
const PASSIVE = new RegExp(
  String.raw`\b(?:is|are|was|were|be|been|being|gets?|got|has been|have been|had been)\s+` +
    String.raw`(?:\w+ly\s+)?` +
    String.raw`(?:\w+(?:ed|en)\b|born|built|bought|caught|cut|dealt|found|given|held|hit|kept|` +
    String.raw`known|laid|led|left|lost|made|met|paid|put|read|run|sent|set|shot|shut|sold|` +
    String.raw`split|spread|struck|taught|told|won|` +
    String.raw`arrested|charged|jailed|sacked|fined|banned|halted|blocked|delayed|denied)\b`,
  "i",
);

/** Passive-looking phrases that are actually fine (state, not action). */
const PASSIVE_EXEMPT =
  /\b(?:is|are|was|were)\s+(?:based|located|due|set to|expected to|meant to)\b/i;

const CLICKBAIT = [
  "you won't believe",
  "you wont believe",
  "shocking",
  "shock",
  "jaw-dropping",
  "mind-blowing",
  "unbelievable",
  "insane",
  "crazy",
  "the truth about",
  "what happened next",
  "wait until you see",
  "this changes everything",
  "nobody is talking about",
  "everyone is talking about",
  "must see",
  "must read",
  "click",
  "swipe up",
  "link in bio",
  "here is why",
  "here's why",
  "number one reason",
];

/**
 * Vague, generic or artificial-curiosity straps the style guide names and bans.
 * A picture-post headline must name who did what; these never do.
 */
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

/** The strap formula needs a concrete named actor, not just a topic. */
const HAS_ACTOR = /\b(?:[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+)*|CBK|NSE|KRA|IMF|KSh|US|UK|EU|AI)\b/;

const DANGLING_END =
  /\b(?:and|but|as|with|to|of|for|from|in|on|at|by|the|a|an|that|which|while|after|before|when|its|their|his|her|our|your|is|are|was|were|has|have|had|will|can|could|would|should)$/i;

/** Repeated words ("the the"), stray double punctuation, spacing slips. */
function grammarSlips(s: string): boolean {
  if (/\b(\w+)\s+\1\b/i.test(s)) return true;
  if (/[,;:]{2,}|\s[,;:.]/.test(s)) return true;
  if (/\s{2,}/.test(s)) return true;
  if (/\.{2,}|…/.test(s)) return true;
  return false;
}

const norm = (s: string) =>
  s
    .replace(/[^a-z0-9 ]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** True when `fitted` lost any word of `original` (the card would show a chopped strap). */
export function stripsWords(original: string, fitted: string): boolean {
  const a = norm(original).split(" ").filter(Boolean);
  const b = norm(fitted).split(" ").filter(Boolean);
  return b.length < a.length;
}

/**
 * Validates a strap exactly as it will be rendered: fitted to the safe area,
 * then checked for voice, clarity, truthfulness signals and truncation.
 */
export const PICTURE_STRAP_MIN_WORDS = 10;
export const PICTURE_STRAP_MAX_WORDS = 15;

export function validateImageText(
  input: string,
  headline?: string,
  contentType?: string | null,
): ImageTextVerdict {
  // A Fact Check or Opinion strap may ask its question; every other strap is declarative.
  // A strap in the house Fact Check form (a question, then a line saying it is
  // a fact-check) is taken as written: it may ask, may be shorter and may
  // quote a passive claim such as "Was Fired".
  const factCheckStrap = isFactCheckQuestionStrap(String(input ?? ""));
  const asks = allowsQuestionHeadline(contentType) || factCheckStrap;
  // Every strap passes through the same house repairs first: official
  // institution names, British spelling, no em dash, no question opener and
  // a capital first letter.
  const housed = toHeadlineCase(
    fixInstitutionNames(
      asks
        ? scrubHouseStyle(stripEmDashes(input ?? ""))
        : repairQuestionHeadline(scrubHouseStyle(stripEmDashes(input ?? ""))),
    ),
  );
  const fit = fitOverlayText(housed);
  const s = fit.text;
  const issues: ImageTextIssue[] = [];

  if (!s) return { ok: false, text: "", issues: ["empty"] };
  if (s.length < OVERLAY_MIN_CHARS) issues.push("too_short");
  if (s.length > OVERLAY_MAX_CHARS) issues.push("too_long");
  const wordCount = s.split(/\s+/).filter(Boolean).length;
  if (wordCount < (factCheckStrap ? FACT_CHECK_STRAP_MIN_WORDS : PICTURE_STRAP_MIN_WORDS))
    issues.push("too_short");
  if (wordCount > PICTURE_STRAP_MAX_WORDS) issues.push("too_long");
  if (!fit.fits) issues.push("truncated");
  if (DANGLING_END.test(s)) issues.push("truncated");
  // Hard gate: if fitting the card dropped any word, the strap is chopped.
  if (stripsWords(housed, s)) issues.push("truncated");
  if (wordCount < 3) issues.push("not_a_statement");

  if (!factCheckStrap && PASSIVE.test(s) && !PASSIVE_EXEMPT.test(s)) issues.push("passive_voice");

  const low = s.toLowerCase();
  if (CLICKBAIT.some((p) => low.includes(p))) issues.push("clickbait");
  if (VAGUE.some((p) => low.includes(p))) issues.push("vague");
  if (!HAS_ACTOR.test(s)) issues.push("no_actor");

  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters.length > 6 && letters === letters.toUpperCase()) issues.push("shouting");

  if (grammarSlips(s)) issues.push("grammar");
  if (headlineViolations(s).some((v) => !(asks && v === "question-word headline opening")))
    issues.push("house_style");

  if (headline && norm(headline) && norm(s) === norm(headline)) issues.push("repeats_headline");

  return { ok: issues.length === 0, text: s, issues };
}

// ─────────────────────────────── Deterministic repair

/** Turn the commonest passive constructions into active phrasing, for free. */
function activeVoiceRepair(s: string): string {
  let out = s;
  // "X was arrested by police" → "Police arrested X"
  const byAgent = out.match(
    /^(.{3,60}?)\s+(?:is|are|was|were|has been|have been|had been)\s+(\w+(?:ed|en)|arrested|charged|jailed|sacked|fined|banned|halted|blocked|denied|won|sold|told|paid|made|set|sent)\s+by\s+(.{2,40})$/i,
  );
  if (byAgent) {
    const [, object, verb, agent] = byAgent;
    out = `${agent!.trim().replace(/^./, (c) => c.toUpperCase())} ${verb!.toLowerCase()} ${object!.trim()}`;
    return out.replace(/\s+/g, " ").trim();
  }
  // "X is expected to rise" is a state, leave it. Drop empty agentless passives
  // that read as officialese: "Funding was approved" → "Funding wins approval"
  // is a rewrite we do not attempt blind; the AI pass handles those.
  return out;
}

/**
 * The hook rule, shared by every strap prompt: the line must earn the click
 * from a true fact, never by hiding or inflating the news.
 */
export const STRAP_HOOK_RULE =
  'HOOK: the strap must be catchy and give the reader a reason to click through to the article. Build it on the most striking true element of the story: what is at stake, the tension, the unexpected turn, the surprising figure or who gains and who loses. It should leave the reader wanting the detail only the article supplies, while still saying who did what. The intrigue must come from a real fact in the article: never hide the news, exaggerate it or tease a payoff the article does not deliver. A flat summary of the story is not good enough. Editor-approved reference for the hook: "New Student Loan Formula Leaves KSh 50K Earners Counting Coins" (a clear subject, a strong verb, the people affected and a vivid everyday image of what it costs them). Match that standard, never reuse its wording.';

// ─────────────────────────────── AI repair (cheapest tier)

async function aiRewrite(args: {
  draft: string;
  headline: string;
  standfirst?: string;
  bodyMd?: string;
  issues: ImageTextIssue[];
  postId?: string | null;
}): Promise<string | null> {
  const out = await aiJsonOptional<{ image_text: string }>({
    tier: "lite",
    name: "image_text_repair",
    routine: true,
    dedupeKey: `imgtext:${args.postId ?? ""}:${args.draft}:${args.issues.sort().join(",")}`,
    cacheTtlMinutes: 1440,
    temperature: 0.5,
    system: `You are the Mwenendo picture editor. You write the short bold strap burned onto a news picture post.

Hard rules:
- FORMULA: PROPER NOUN + STRONG ACTION VERB + CLEAR NEWS ANGLE. Name the company, person or institution, have them act, and state the specific development, decision, result or change. A reader scrolling on a phone must see who did what almost instantly.
- ${STRAP_HOOK_RULE}
- CREATIVE, NOT FORMULAIC: write like a professional headline writer, not a template. Vary the structure and rhythm. Reference standard: "Safaricom Takes M-Pesa Into Its Next Growth Phase", "KCB Sets Its Sights on Africa's Next Growth Markets", "Kenya Shilling Stages a Stronger Comeback", "Dangote Bets Bigger on Africa's Industrial Future". Favour strong verbs: bets, cuts, raises, targets, shifts, overtakes, doubles, slashes, signals, reshapes, pushes, builds, opens, tightens, revives, accelerates. Cut every unnecessary word.
- DO NOT default to "X does Y as/with/and/amid Z" connectors; only use one when it is genuinely the sharpest construction.
- ACTIVE VOICE ONLY. Name the doer and let them act ("Court frees three suspects", not "Three suspects were freed").
- NEVER vague, sensational or generic: no "Big Changes Are Coming", "A Major Development You Need to Know", "What This Means for You", "making a big move" or anything that hides the actual news. Never distort the facts for drama.
- The strap must work alone as the card's main text; it is never a continuation of the social lead. The strap earns the attention, the lead earns the click.
- 10 to 15 words (no fewer than 10, no more than 15), at most ${OVERLAY_MAX_CHARS} characters including spaces. Count before answering.
- Grammatical and correctly punctuated: keep apostrophes in possessives and contractions ("Kenya's", not "Kenyas").
- One complete thought that finishes cleanly. Never end on a connector, never trail off, never use an ellipsis.
- Simple everyday English. No jargon, no officialese, no acronyms a normal reader would not know.
- Punchy, clear and intriguing, but strictly true to the article. No clickbait, no exaggeration, no manufactured urgency, no withheld payoff, no ALL CAPS, no emoji, no hashtags, no URL, no final full stop.
- Headline Case: every significant word opens with a capital ("Safaricom Takes M-Pesa Into Its Next Growth Phase"); small joining words (of, in, by, the) stay lowercase. Official institution names keep their form (EPRA, SHA, CBK). No quotation marks. Minimal punctuation. Never use an em dash.
- Do not repeat the headline word for word: carry the sharpest true takeaway instead.

Return JSON: { "image_text": "..." }`,
    user: `HEADLINE: ${args.headline}
STANDFIRST: ${args.standfirst ?? ""}
CURRENT STRAP: ${args.draft}
PROBLEMS TO FIX: ${args.issues.join(", ")}
ARTICLE (trimmed):
${(args.bodyMd ?? "").slice(0, 1500)}`,
    schema: {
      type: "object",
      properties: { image_text: { type: "string" } },
      required: ["image_text"],
      additionalProperties: false,
    },
  }).catch(() => null);
  const text = (out?.image_text ?? "").trim();
  return text || null;
}

// ─────────────────────────────── Public entry point

export type ImageTextResult = {
  /** Final text to burn in — always fitted, never truncated mid-thought. */
  text: string;
  /** True when the final text passed every check. */
  ok: boolean;
  /** Problems that survived every repair attempt, for the event log. */
  issues: ImageTextIssue[];
  /** How the final text was produced. */
  source: "draft" | "repaired" | "ai" | "fallback";
};

/**
 * Validate → repair → re-validate a picture-post strap before rendering.
 *
 * Order of attempts, cheapest first:
 *   1. the draft as written
 *   2. a deterministic active-voice repair
 *   3. one cheap AI rewrite against the exact issues found
 *   4. the standfirst, then the headline, fitted
 */
export async function ensureImageText(args: {
  draft: string;
  headline: string;
  standfirst?: string;
  bodyMd?: string;
  postId?: string | null;
  /** Skip the AI pass (used where an AI call is not permitted). */
  offline?: boolean;
  /** The article's format: Fact Check and Opinion straps may ask a question. */
  contentType?: string | null;
}): Promise<ImageTextResult> {
  const first = validateImageText(args.draft, args.headline, args.contentType);
  if (first.ok) return { text: first.text, ok: true, issues: [], source: "draft" };

  const repaired = validateImageText(
    activeVoiceRepair(first.text),
    args.headline,
    args.contentType,
  );
  if (repaired.ok) return { text: repaired.text, ok: true, issues: [], source: "repaired" };

  if (!args.offline) {
    const rewritten = await aiRewrite({
      draft: first.text || args.headline,
      headline: args.headline,
      standfirst: args.standfirst ?? "",
      bodyMd: args.bodyMd ?? "",
      issues: first.issues,
      postId: args.postId ?? null,
    });
    if (rewritten) {
      const check = validateImageText(rewritten, args.headline, args.contentType);
      if (check.ok) return { text: check.text, ok: true, issues: [], source: "ai" };
    }
  }

  // Deterministic fallbacks, still validated so nothing clipped ever ships.
  for (const candidate of [args.standfirst ?? "", args.headline]) {
    const check = validateImageText(candidate, args.headline, args.contentType);
    if (check.ok || (check.issues.length === 1 && check.issues[0] === "repeats_headline")) {
      return { text: check.text, ok: check.ok, issues: check.issues, source: "fallback" };
    }
  }

  const best = repaired.text || first.text || fitOverlayText(args.headline).text;
  return { text: best, ok: false, issues: first.issues, source: "fallback" };
}

// ─────────────────────────────── Alternatives for the editor

export type ImageTextOption = {
  text: string;
  ok: boolean;
  issues: ImageTextIssue[];
  problems?: string[];
};

/**
 * Offer the editor several genuinely different straps to choose from instead
 * of silently replacing the line. Free-form guidance is honoured, house rules
 * still apply, and every option is returned fitted and validated.
 */
export async function suggestImageTextOptions(args: {
  draft: string;
  headline: string;
  standfirst?: string;
  bodyMd?: string;
  guidance?: string;
  postId?: string | null;
  count?: number;
}): Promise<ImageTextOption[]> {
  const count = Math.min(Math.max(args.count ?? 4, 2), 6);
  const { checkPicturePost } = await import("./picture-checklist");
  const strapCheck = (text: string) =>
    checkPicturePost({ imageText: text, text: "Placeholder caption." }).checks.filter(
      (c) => (c.key === "headline" || c.key === "complete" || c.key === "style") && !c.pass,
    );
  const currentProblems = strapCheck(args.draft || args.headline)
    .map((c) => c.reason)
    .filter(Boolean)
    .join("; ");
  const out = await aiJsonOptional<{ options: string[] }>({
    tier: "lite",
    routine: true,
    name: "image_text_options",
    // Editor pressed the button: this must run even when the budget governor
    // is degrading routine background calls.
    essential: true,
    temperature: 0.9,
    maxTokens: 400,
    system: `You are the Mwenendo picture editor. You propose alternative straps for the bold line burned onto a news picture post.

Give ${count} genuinely different options, not rewordings of one another: vary the angle (the actor, the number, the consequence, the tension) AND vary the sentence structure, so the set does not read like one template. Stay strictly true to the article.

Rules for every option:
- FORMULA: PROPER NOUN + STRONG ACTION VERB + CLEAR NEWS ANGLE. Name who did what, around a specific development, decision, result or change. Reference standard for structure variety: "Safaricom Takes M-Pesa Into Its Next Growth Phase", "KCB Sets Its Sights on Africa's Next Growth Markets", "Kenya Shilling Stages a Stronger Comeback", "NSE Investors Chase Fresh Gains".
- ${STRAP_HOOK_RULE}
- Creative and editorial, never formulaic: strong verbs (bets, cuts, targets, shifts, overtakes, doubles, slashes, signals, reshapes, builds, opens, tightens, revives, accelerates), specific nouns, word economy, natural professional rhythm. Do NOT default to "X does Y as/with/and/amid Z" connectors; at most one option in the set may use that pattern, and only when it is genuinely the sharpest construction.
- Active voice, name the doer.
- 10 to 15 words (no fewer than 10, no more than 15), at most ${OVERLAY_MAX_CHARS} characters including spaces.
- One complete thought, grammatical, in Headline Case (every significant word capitalised, small joining words lowercase, official names such as EPRA and SHA exact), no final full stop.
- Plain everyday British English, no jargon, no clickbait, no hype, no emoji, no hashtags, no quotation marks, no em dash.
- Never vague or generic: no "Big Changes Are Coming", "What This Means for You", "A Major Development You Need to Know". Specific and accurate beats mysterious.
- Each option must work alone as the card's main text, never a continuation of the social lead.
- Never invent a fact or figure that is not in the article.

Return JSON: { "options": ["...", "..."] }`,
    user: `HEADLINE: ${args.headline}
STANDFIRST: ${args.standfirst ?? ""}
CURRENT STRAP: ${args.draft}
WHY THE CURRENT STRAP FAILS THE HOUSE CHECKLIST (every option must fix these): ${currentProblems || "it passes; offer sharper alternatives"}
EDITOR'S GUIDANCE (follow it where it does not break the rules): ${args.guidance?.trim() || "none given"}
ARTICLE (trimmed):
${(args.bodyMd ?? "").slice(0, 1800)}`,
    schema: {
      type: "object",
      properties: { options: { type: "array", items: { type: "string" } } },
      required: ["options"],
      additionalProperties: false,
    },
  }).catch(() => null);

  const seen = new Set<string>();
  const options: ImageTextOption[] = [];
  for (const raw of out?.options ?? []) {
    const check = validateImageText(stripEmDashes(String(raw ?? "")), args.headline);
    const key = norm(check.text);
    if (!check.text || seen.has(key)) continue;
    seen.add(key);
    const fails = strapCheck(check.text).map((c) => c.reason ?? c.label);
    options.push({
      text: check.text,
      ok: check.ok && fails.length === 0,
      issues: check.issues,
      problems: fails,
    });
  }
  if (options.filter((o) => o.ok).length < 2 && out) {
    const failed = options
      .filter((o) => !o.ok)
      .map((o) => `"${o.text}" fails: ${(o.problems ?? []).join("; ")}`)
      .join("\n");
    const again = await aiJsonOptional<{ options: string[] }>({
      tier: "lite",
      routine: true,
      name: "image_text_options_retry",
      essential: true,
      temperature: 0.7,
      maxTokens: 400,
      system: `You write Mwenendo picture post straps. Every strap MUST: start with or clearly name a PROPER NOUN actor (company, person, institution, country); use ONE strong action verb in active voice (bets, cuts, targets, overtakes, doubles, slashes, locks, opens, tightens, pushes, wins, loses, raises, faces); have a clear news angle and a strong hook that gives the reader a reason to click, drawn from a real fact in the article (the stake, the tension, the surprising figure); be 10 to 15 words, never fewer than 10; at most ${OVERLAY_MAX_CHARS} characters; Headline Case (every significant word capitalised, small joining words like of/in/by/the lowercase, official names such as EPRA and SHA exact); no final full stop; no question words at the start; no em dash, no quotation marks, no clickbait. Only facts from the article. Count the words before answering. Return JSON { "options": [...] } with ${count} options.`,
      user: `HEADLINE: ${args.headline}\nSTANDFIRST: ${args.standfirst ?? ""}\nTHESE FAILED, do not repeat their mistakes:\n${failed || "none"}\nARTICLE:\n${(args.bodyMd ?? "").slice(0, 1800)}`,
      schema: {
        type: "object",
        properties: { options: { type: "array", items: { type: "string" } } },
        required: ["options"],
        additionalProperties: false,
      },
    }).catch(() => null);
    for (const raw of again?.options ?? []) {
      const check = validateImageText(stripEmDashes(String(raw ?? "")), args.headline);
      const key = norm(check.text);
      if (!check.text || seen.has(key)) continue;
      seen.add(key);
      const fails = strapCheck(check.text).map((c) => c.reason ?? c.label);
      options.push({
        text: check.text,
        ok: check.ok && fails.length === 0,
        issues: check.issues,
        problems: fails,
      });
    }
  }
  // Options that pass the house checklist come first.
  options.sort((a, b) => Number(b.ok) - Number(a.ok));

  // Always offer at least the house-style repair of what is already there, so
  // the button is useful even when the model is unavailable.
  if (options.length === 0) {
    const repaired = await ensureImageText({
      draft: args.draft || args.headline,
      headline: args.headline,
      standfirst: args.standfirst,
      bodyMd: args.bodyMd,
      postId: args.postId ?? null,
    });
    if (repaired.text && norm(repaired.text) !== norm(args.draft)) {
      options.push({ text: repaired.text, ok: repaired.ok, issues: repaired.issues });
    }
  }

  // Zero-credit fallback: when the model is unavailable or returns too little,
  // build alternatives from the article's own words so there is always a choice.
  if (options.length < 2) {
    const tidy = (s: string) =>
      stripEmDashes(s)
        .replace(/["“”‘’]/g, "")
        .replace(/\s+/g, " ")
        .replace(/[.!?;:,\s]+$/, "")
        .trim();
    const words = (s: string) => s.split(/\s+/).filter(Boolean);
    const clip = (s: string) =>
      words(s)
        .slice(0, 15)
        .join(" ")
        .replace(/\b(and|or|as|with|of|to|the|a|an|in|on|for|at|by)$/i, "")
        .trim();
    const head = tidy(args.headline);
    const [kicker, rest] = head.includes(":") ? head.split(/:\s*/, 2) : ["", head];
    const sentences =
      `${args.standfirst ?? ""} ${(args.bodyMd ?? "").replace(/[#*_>`[\]()]/g, " ")}`
        .split(/(?<=[.!?])\s+/)
        .map(tidy)
        .filter((s) => words(s).length >= 8)
        .slice(0, 6);
    const candidates = [
      rest,
      head.replace(/:\s*/, ", "),
      kicker && rest ? `${rest}, ${kicker.toLowerCase()}` : "",
      ...sentences.map((s) => {
        const first = s.split(/,\s+(?:but|while|as|after|amid)\s+/i)[0];
        return words(first).length >= 10 ? first : s;
      }),
    ]
      .map((c) => clip(tidy(c)))
      .filter((c) => words(c).length >= 6);
    for (const c of candidates) {
      if (options.length >= count) break;
      const check = validateImageText(c, args.headline);
      const text = check.text || c;
      const key = norm(text);
      if (!text || seen.has(key) || key === norm(args.draft)) continue;
      seen.add(key);
      const fails = strapCheck(text).map((f) => f.reason ?? f.label);
      options.push({
        text,
        ok: check.ok && fails.length === 0,
        issues: check.issues,
        problems: fails,
      });
    }
    options.sort((a, b) => Number(b.ok) - Number(a.ok));
  }
  // Only offer straps that meet the picture post headline rules when any do.
  // Never offer a non-compliant strap: when none pass, return nothing and the
  // editor is asked for a steer instead.
  return options.filter((o) => o.ok).slice(0, count);
}
