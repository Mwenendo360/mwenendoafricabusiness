import { normaliseBritishSpelling, stripEmDashes } from "./editorial-text";

// Mwenendo — social lead shaping. Client and server safe, deterministic, no AI.
//
// Two house rules live here:
//   1. A social lead never opens with a canned, content-free phrase.
//   2. A social lead is never truncated: it is built from WHOLE sentences and
//      sized to the TARGET PLATFORM's own budget, which is not the same on
//      Facebook, X, LinkedIn and WhatsApp.

/**
 * How long a lead may run on each network, and how many complete sentences it
 * carries. Nothing is ever cut mid-sentence to reach these numbers: a sentence
 * that does not fit is left out instead.
 */
export const PLATFORM_LEAD_BUDGET: Record<string, { max: number; sentences: number }> = {
  facebook: { max: 220, sentences: 2 },
  twitter: { max: 180, sentences: 2 },
  x: { max: 180, sentences: 2 },
  linkedin: { max: 320, sentences: 2 },
  whatsapp: { max: 250, sentences: 2 },
  threads: { max: 220, sentences: 1 },
  instagram: { max: 200, sentences: 1 },
};

export function leadBudget(platform: string): { max: number; sentences: number } {
  const p = String(platform ?? "").toLowerCase();
  return PLATFORM_LEAD_BUDGET[p] ?? PLATFORM_LEAD_BUDGET.facebook!;
}

/** Canned openers that carry no information. Banned from every Mwenendo lead. */
export const LEAD_BOILERPLATE_PHRASES = [
  "there is more to this than the headline",
  "there's more to this than the headline",
  "here is what is actually going on",
  "here's what is actually going on",
  "here's what's actually going on",
  "the detail most people missed",
  "worth a closer look",
  "the part that matters",
  "here is the thing",
  "in simple terms",
  "let us break this down",
  "let's break this down",
  "you need to know this",
  "the numbers tell the story",
];

const BOILERPLATE_RE = new RegExp(
  `^(?:${LEAD_BOILERPLATE_PHRASES.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b[\\s:,.!-]*`,
  "i",
);

/** Remove a canned opener from the front of a lead or of any paragraph in it. */
export function stripLeadBoilerplate(input: string | null | undefined): string {
  const out = String(input ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => {
      let l = line.replace(/\s+/g, " ").trim();
      for (let i = 0; i < 3 && BOILERPLATE_RE.test(l); i++)
        l = l.replace(BOILERPLATE_RE, "").trim();
      return l ? l.charAt(0).toUpperCase() + l.slice(1) : "";
    })
    .join("\n")
    .trim();
  return out;
}

/** True when the text opens on, or contains, a banned canned phrase. */
export function hasLeadBoilerplate(input: string | null | undefined): string | null {
  const low = String(input ?? "").toLowerCase();
  return LEAD_BOILERPLATE_PHRASES.find((p) => low.includes(p)) ?? null;
}

/** Split into complete sentences, keeping their terminating punctuation. */
export function splitSentences(input: string): string[] {
  const protectedAbbreviations = String(input ?? "").replace(
    /\b(No|Mr|Mrs|Ms|Dr|Prof|Co|Inc|Ltd|Ref|Art|Sec|Vol|Para|LR)\.(?=\s+[A-Z0-9])/gi,
    "$1\u2024",
  );
  return protectedAbbreviations
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'“‘])/)
    .map((s) => s.replace(/\u2024/g, ".").trim())
    .filter(Boolean);
}

const JOINING_WORD =
  /^(?:and|but|or|as|with|to|of|for|from|in|on|at|by|the|a|an|that|which|while|after|before|when|its|their|his|her|our|your|is|are|was|were|has|have|had|will|can|could|would|should|amid|over|into)$/i;

// A full stop after an abbreviation or reference prefix is not a finished
// thought. This catches weak generations such as "...status quo on LR No."
// before they can be mistaken for a complete sentence.
const DANGLING_ABBREVIATION = /\b(?:no|nr|ref|art|sec|cl|vol|pp|para|lr)\.$/i;

/** True when a line reads as a finished thought, not a chopped fragment. */
export function isCompleteSentence(s: string): boolean {
  const t = String(s ?? "").trim();
  if (t.length < 25) return false;
  if (!/[.!?]["'”’)]?$/.test(t)) return false;
  if (/\.{2,}|…/.test(t)) return false;
  if (DANGLING_ABBREVIATION.test(t.replace(/["'”’)]$/, ""))) return false;
  const lastWord =
    t
      .replace(/["'”’).!?]+$/, "")
      .split(/\s+/)
      .pop() ?? "";
  return !JOINING_WORD.test(lastWord);
}

/** True when a generated lead contains at least one genuinely complete sentence. */
export function isUsableSocialLead(input: string | null | undefined): boolean {
  const clean = stripLeadBoilerplate(input)
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
    .trim();
  if (clean.length < 45) return false;
  const sentences = splitSentences(clean);
  return sentences.length > 0 && sentences.every(isCompleteSentence);
}

/**
 * Build a lead from WHOLE sentences only, within the platform budget. A
 * sentence that would not fit is left out rather than cut, so the lead can
 * never hang, trail off or end mid-clause.
 */
export function wholeSentences(candidates: string[], max: number, maxSentences: number): string {
  const seen = new Set<string>();
  const picked: string[] = [];
  let length = 0;
  for (const candidate of candidates) {
    for (const sentence of splitSentences(candidate)) {
      if (picked.length >= maxSentences) break;
      const s = isCompleteSentence(sentence) ? sentence : `${sentence.replace(/[\s,;:-]+$/, "")}.`;
      if (!isCompleteSentence(s)) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      const added = length === 0 ? s.length : length + 1 + s.length;
      if (added > max) continue;
      seen.add(key);
      picked.push(s);
      length = added;
    }
    if (picked.length >= maxSentences) break;
  }
  return picked.join(" ").trim();
}

/**
 * Final house pass on a social lead, applied to new copy and to copy written
 * before these rules existed: canned openers removed, whole sentences only,
 * sized to the target platform's own budget.
 */
export function normaliseSocialCopy(text: string): string {
  return stripLeadBoilerplate(normaliseBritishSpelling(stripEmDashes(text)));
}

export function tidySocialLead(platform: string, text: string): string {
  const budget = leadBudget(platform);
  const raw = normaliseSocialCopy(String(text ?? ""))
    .replace(/\r/g, "")
    .trim();
  if (!raw) return "";

  // WhatsApp keeps its bold headline line; the explainer below it is tidied.
  const lines = raw
    .split(/\n{2,}/)
    .map((l) => l.trim())
    .filter(Boolean);
  const bold = lines[0] && /^\*[^*]+\*$/.test(lines[0]) ? lines.shift()! : null;

  const cleaned = lines.map((l) => stripLeadBoilerplate(l)).filter(Boolean);
  const fitted = wholeSentences(cleaned, budget.max, budget.sentences);
  // Never return an empty lead: if nothing survives the budget, keep the
  // cleaned copy rather than shipping a blank post.
  const body = fitted || cleaned.join("\n\n");
  return [bold, body].filter(Boolean).join("\n\n").trim();
}

/** Attribution is metadata: extract it before fitting the actual lead. */
export function picturePhotoCredit(text: string): string | null {
  return text.match(/^[ \t]*Photo(?:[ \t]+Credit)?[ \t]*:[ \t]*([^\r\n]*)/im)?.[1]?.trim() || null;
}

export function stripPictureMetadata(text: string): string {
  return text
    .replace(/^[ \t]*Photo(?:[ \t]+Credit)?[ \t]*:[^\r\n]*$/gim, "")
    .replace(/\bFull\s+story\s+in\s+comments\.?/gi, "")
    .trim();
}

/** Metadata and links cannot make an unfinished contextual lead complete. */
export function hasCompleteSocialLead(text: string): boolean {
  const body = stripPictureMetadata(normaliseSocialCopy(text))
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
    .trim();
  return Boolean(body) && splitSentences(body).every(isCompleteSentence);
}

/** Shared picture-post assembly for queue drafts, rewrites and final delivery. */
export function picturePostCaption(
  platform: string,
  text: string,
  options: {
    photoCredit?: string | null;
    imageType?: string | null;
    link?: string | null;
    tags?: string;
  } = {},
): string {
  const credit =
    options.imageType === "ai"
      ? "Mwenendo AI Illustration"
      : options.photoCredit === undefined
        ? picturePhotoCredit(text)
        : options.photoCredit;
  const cleanCredit = credit
    ?.replace(/^\s*Photo(?:\s+Credit)?\s*:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  const lead = tidySocialLead(
    platform,
    stripPictureMetadata(text)
      .replace(/\bFull\s+(?:article|story)\s*(?:here)?\s*:?\s*https?:\/\/\S+/gi, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1"),
  );
  return [
    lead ? `${lead} Full story in comments.` : "",
    options.link,
    options.tags,
    cleanCredit ? `Photo: ${cleanCredit}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
