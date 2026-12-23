// Editorial format selector.
//
// Two jobs, in order:
//   1. Triage. Is this development worth covering at all? Weak items are
//      dismissed with a reason and never reach the Writing Desk.
//   2. Format. What shape should the story take? Deterministic rules decide
//      first and always have the final veto; a cheap cached model call only
//      suggests and justifies. Format follows the nature of the story, never
//      its novelty.

import { aiJsonOptional, backgroundTriageAi } from "./ai.server";
import { EDITORIAL_FORMATS } from "./config";

export type FormatInput = {
  headline: string;
  summary?: string | null;
  whatHappened?: string | null;
  whyItMatters?: string | null;
  suggestedFormat?: string | null;
  checkableClaim?: string | null;
  breaking?: boolean;
  developing?: boolean;
  importance?: number;
  confidence?: number;
  verificationStatus?: string | null;
  sourceUrl?: string | null;
  supportingUrls?: string[];
  hasFigures?: boolean;
  suggestedAngle?: string | null;
};

export type FormatDecision = {
  cover: boolean;
  /** Why the desk is, or is not, covering it. */
  reason: string;
  format: string;
  /** Shelf the item sits on in the Hourly News Brief board. */
  shelf: string;
  angle: string | null;
  priority: number;
};

const KNOWN: Set<string> = new Set(EDITORIAL_FORMATS.map((f) => f.value as string));

/** Formats that make a claim about the world and therefore need evidence. */
const EVIDENCE_FORMATS = new Set([
  "analysis",
  "explainer",
  "data-story",
  "investigation",
  "backgrounder",
  "trend",
]);
/** Formats that carry an argument rather than a report. */
const ARGUMENT_FORMATS = new Set(["opinion", "editorial", "commentary"]);

function normalise(slug: string | null | undefined): string | null {
  if (!slug) return null;
  const s = slug
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  const aliases: Record<string, string> = {
    news: "news-story",
    breaking: "breaking-news",
    "fact-checking": "fact-check",
    factcheck: "fact-check",
    data: "data-story",
  };
  const mapped = aliases[s] ?? s;
  return KNOWN.has(mapped) ? mapped : null;
}

function sourced(input: FormatInput): number {
  return (input.sourceUrl ? 1 : 0) + (input.supportingUrls?.filter(Boolean).length ?? 0);
}

/**
 * Hard editorial rules. A suggested format that fails one of these is replaced
 * by the closest honest alternative, never merely relabelled.
 */
export function enforceFormatRules(
  proposed: string,
  input: FormatInput,
): { format: string; reason: string } {
  const verified = (input.verificationStatus ?? "unverified") === "verified";
  const evidence = sourced(input);

  if (proposed === "breaking-news") {
    if (!input.breaking || (input.importance ?? 0) < 80 || !verified) {
      return {
        format: input.developing ? "developing" : "news-story",
        reason:
          "Breaking is reserved for a verified, genuinely urgent development, not for anything new.",
      };
    }
  }

  if (proposed === "fact-check" && !(input.checkableClaim ?? "").trim()) {
    return {
      format: "news-story",
      reason: "No specific checkable claim was recorded, so a fact check is not possible.",
    };
  }

  if (ARGUMENT_FORMATS.has(proposed)) {
    const hasArgument = Boolean((input.whyItMatters ?? "").trim().length > 40);
    if (!hasArgument) {
      return {
        format: "news-story",
        reason: "No argument was set out, so this is reported rather than argued.",
      };
    }
    if (proposed === "editorial" && (input.importance ?? 0) < 70) {
      return {
        format: "commentary",
        reason:
          "An editorial states Mwenendo's institutional position and is reserved for the biggest issues.",
      };
    }
  }

  if (EVIDENCE_FORMATS.has(proposed) && evidence < 1) {
    return {
      format: "news-story",
      reason: "Not enough evidence on file yet to support an interpretive format.",
    };
  }

  if (proposed === "data-story" && !input.hasFigures) {
    return {
      format: "news-story",
      reason: "No verified figures were supplied, so this cannot run as a data story.",
    };
  }

  return { format: proposed, reason: "" };
}

/** Deterministic first pass: free, and the only pass when the rules are clear. */
export function deterministicFormat(input: FormatInput): string {
  if (input.breaking && (input.importance ?? 0) >= 80) return "breaking-news";
  if (input.developing) return "developing";
  if ((input.checkableClaim ?? "").trim()) return "fact-check";
  if (input.hasFigures && sourced(input) >= 2) return "data-story";
  return "news-story";
}

export function shelfFor(input: FormatInput, format: string): string {
  if (format === "breaking-news") return "breaking";
  if (format === "developing") return "developing";
  if (format === "fact-check") return "verification";
  if (format === "data-story" || input.hasFigures) return "data_markets";
  if ((input.importance ?? 0) >= 70) return "major_leads";
  if ((input.importance ?? 0) < 45) return "emerging";
  return "ideas";
}

/**
 * Decide whether to cover a development and in what shape.
 * One cheap cached model call at most; rules decide when the call is skipped.
 */
export async function decideFormat(input: FormatInput): Promise<FormatDecision> {
  const importance = Math.max(0, Math.min(100, Math.round(input.importance ?? 50)));
  const confidence = Math.max(0, Math.min(100, Math.round(input.confidence ?? 50)));

  // Triage: too thin to be worth the desk's time.
  if (importance < 25) {
    return {
      cover: false,
      reason: "Not important enough for Mwenendo readers.",
      format: "news-story",
      shelf: "emerging",
      angle: null,
      priority: 1,
    };
  }
  if (confidence < 25 || sourced(input) === 0) {
    return {
      cover: false,
      reason: "No usable source, so there is nothing to report from.",
      format: "news-story",
      shelf: "verification",
      angle: null,
      priority: 1,
    };
  }

  const rulesFormat = deterministicFormat(input);
  let chosen = rulesFormat;
  let angle: string | null = input.suggestedAngle ?? null;
  let why = "Chosen from the nature of the development.";

  const suggested = normalise(input.suggestedFormat);
  const unsure = !input.breaking && !input.developing && !(input.checkableClaim ?? "").trim();

  // Format is a rules call when the connected agent owns triage and curation.
  if (backgroundTriageAi() && (unsure || (suggested && suggested !== rulesFormat))) {
    const ai = await aiJsonOptional<{
      format?: string;
      angle?: string;
      reason?: string;
      cover?: boolean;
    }>({
      name: "editorial-format",
      routine: true,
      cacheable: true,
      dedupeKey: `format:${input.headline}`,
      maxTokens: 180,
      system: [
        "You are Mwenendo's commissioning editor choosing the editorial format for a development.",
        "Format follows the nature of the story, never its novelty. Never call something breaking simply because it is new.",
        "Never label analysis as news, opinion as fact, or commission a fact check without a specific checkable claim.",
        "British English. Never use an em dash.",
      ].join(" "),
      user: [
        `Headline: ${input.headline}`,
        input.summary ? `Summary: ${input.summary}` : "",
        input.whatHappened ? `What happened: ${input.whatHappened}` : "",
        input.whyItMatters ? `Why it matters: ${input.whyItMatters}` : "",
        input.checkableClaim ? `Checkable claim: ${input.checkableClaim}` : "",
        `Sources on file: ${sourced(input)}. Verification: ${input.verificationStatus ?? "unverified"}.`,
        `Allowed formats: ${EDITORIAL_FORMATS.map((f) => f.value).join(", ")}`,
        "Decide whether Mwenendo should cover this at all, the best format, and a one-sentence angle.",
        "Set cover to false only when the development is irrelevant to Kenyan or African business readers, unsourced or already fully covered. Routine economic data, central bank figures, currency levels and standard corporate news ARE covered: set cover true and pick news-story.",
      ]
        .filter(Boolean)
        .join("\n"),
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["cover", "format", "angle", "reason"],
        properties: {
          cover: { type: "boolean" },
          format: { type: "string" },
          angle: { type: "string" },
          reason: { type: "string" },
        },
      },
    });

    if (ai) {
      // The model only advises on covering. A well sourced, important
      // development is never dropped on its say-so: routine economic and
      // corporate news is exactly what the desk exists to report.
      const strongEnough = importance >= 60 && confidence >= 50 && sourced(input) >= 1;
      if (ai.cover === false && !strongEnough) {
        return {
          cover: false,
          reason: (ai.reason ?? "Not worth covering.").trim(),
          format: rulesFormat,
          shelf: "emerging",
          angle: null,
          priority: 1,
        };
      }
      chosen = normalise(ai.format) ?? rulesFormat;
      angle = (ai.angle ?? "").trim() || angle;
      why = (ai.reason ?? "").trim() || why;
    }
  }

  const enforced = enforceFormatRules(chosen, input);
  if (enforced.reason) why = enforced.reason;

  const priority =
    (enforced.format === "breaking-news" ? 40 : 0) +
    (enforced.format === "developing" ? 15 : 0) +
    Math.round(importance * 0.5) +
    Math.round(confidence * 0.2);

  return {
    cover: true,
    reason: why,
    format: enforced.format,
    shelf: shelfFor(input, enforced.format),
    angle,
    priority: Math.max(1, Math.min(100, priority)),
  };
}
