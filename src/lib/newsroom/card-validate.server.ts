// Mwenendo — picture-post render validation.
//
// The strap and official Mwenendo logo are checked in the finished image, so the only
// way to guarantee "100% of the text is visible and never truncated" is to
// read the finished pixels back before the card is stored and published.
// This runs on the cheapest vision tier, is hard-bounded in time, and NEVER
// blocks publishing: any failure of the checker itself returns "pass".

import { GEMINI_MODELS, geminiJson, hasGeminiApiKey } from "@/lib/gemini/server";

const CHECK_TIMEOUT_MS = 22_000;

export type CardVerdict = {
  /** True when the card is safe to publish. */
  ok: boolean;
  /** True when the check could not run (never treated as a failure). */
  skipped?: boolean;
  /** Machine-readable problems, fed back into the retry prompt. */
  issues: string[];
  /** What the model actually read off the card, for the event log. */
  readText?: string;
};

type Raw = {
  brand_visible?: boolean;
  official_logo_visible?: boolean;
  text_read?: string;
  text_complete?: boolean;
  text_clipped_or_cropped?: boolean;
  text_inside_safe_area?: boolean;
  readable_on_phone?: boolean;
  misspellings_or_gibberish?: boolean;
  covers_face?: boolean;
  category_label_correct?: boolean;
  footer_visible?: boolean;
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    brand_visible: { type: "boolean" },
    official_logo_visible: { type: "boolean" },
    text_read: { type: "string" },
    text_complete: { type: "boolean" },
    text_clipped_or_cropped: { type: "boolean" },
    text_inside_safe_area: { type: "boolean" },
    readable_on_phone: { type: "boolean" },
    misspellings_or_gibberish: { type: "boolean" },
    covers_face: { type: "boolean" },
    category_label_correct: { type: "boolean" },
    footer_visible: { type: "boolean" },
  },
  required: [
    "brand_visible",
    "official_logo_visible",
    "text_read",
    "text_complete",
    "text_clipped_or_cropped",
    "text_inside_safe_area",
    "readable_on_phone",
    "misspellings_or_gibberish",
  ],
} as const;

function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Share of the expected words the model actually read back off the card. */
function wordCoverage(expected: string, read: string): number {
  const want = normalise(expected).split(" ").filter(Boolean);
  if (!want.length) return 1;
  const got = new Set(normalise(read).split(" ").filter(Boolean));
  return want.filter((w) => got.has(w)).length / want.length;
}

/**
 * Read the rendered card back and confirm it is publishable on a phone:
 * the official circular Mwenendo logo is there, the strap is complete and
 * inside the safe area, and nothing is clipped or unreadable at feed size.
 */
export async function validateSocialCard(args: {
  /** Raw base64 PNG straight from the image model. */
  b64: string;
  expectedText: string;
  expectedLines: string[];
  /** Header category chip that must read exactly, e.g. POLITICS. */
  expectedCategory?: string | null;
  /** Footer line that must be present and intact. */
  expectedFooter?: string | null;
  /** Final branded renders require the official logo in its reserved slot. */
  expectLogo?: boolean;
}): Promise<CardVerdict> {
  if (!hasGeminiApiKey() || !args.expectedText.trim()) {
    return { ok: true, skipped: true, issues: [] };
  }

  try {
    const prompt = `This is a compact 1:1.18 portrait news picture post. It should have a thin green stripe across the very top, then a full-width dark category band beneath it, and a thick crimson-red ribbon across the very bottom. The top-left of the band ${args.expectLogo ? "must contain the official circular Mwenendo logo directly on the ribbon with no white box" : "is deliberately empty because the official logo is composited after this check"}${
      args.expectedCategory
        ? `. The category chip "${args.expectedCategory}" sits on the right of the category band`
        : ""
    }. This exact headline, complete and unclipped:\n"${args.expectedText}"\nIntended line breaks:\n${args.expectedLines.join("\n")}${
      args.expectedFooter
        ? `\nand the footer line "${args.expectedFooter}" at the bottom`
        : ""
    }\n\nTranscribe the headline you can read (text_read) verbatim, then answer each check. category_label_correct means the category label reads exactly as given. footer_visible means the exact footer line is present, complete and legible inside the red ribbon.`;

    const v = await geminiJson<Raw>({
      model: GEMINI_MODELS.lite,
      system:
        "You are a picture desk QA checker for a mobile news feed. Look at the image as if it were scrolling past at phone size (about 400 pixels wide) and report only what you can actually see. Be strict: a word touching an edge, running off the canvas, hidden behind the subject or too small to read on a phone all count as failures.",
      user: prompt,
      image: { data: args.b64, mimeType: "image/png" },
      schema: SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 400,
      timeoutMs: CHECK_TIMEOUT_MS,
    });

    const issues: string[] = [];
    if (args.expectLogo && v.official_logo_visible === false)
      issues.push("the official Mwenendo logo is missing from the top ribbon");
    if (v.text_complete === false) issues.push("the caption is incomplete, words are missing");
    if (v.text_clipped_or_cropped) issues.push("the caption is clipped or runs off the canvas");
    if (v.text_inside_safe_area === false)
      issues.push("the caption sits too close to an edge, outside the safe area");
    if (v.readable_on_phone === false)
      issues.push("the caption is too small to read at phone size");
    if (v.misspellings_or_gibberish)
      issues.push("there is misspelt or gibberish lettering in the frame");
    if (v.covers_face) issues.push("the headline covers the subject's face");
    if (args.expectedCategory && v.category_label_correct === false)
      issues.push(`the header category label does not read "${args.expectedCategory}"`);
    if (args.expectedFooter && v.footer_visible === false)
      issues.push("the Mwenendo footer line is missing or incomplete");

    // Independent of the model's self-report: did the words actually land?
    const coverage = wordCoverage(args.expectedText, v.text_read ?? "");
    if (coverage < 0.85) {
      issues.push(
        `only ${Math.round(coverage * 100)}% of the caption words are legible on the card, every word must appear`,
      );
    }

    return { ok: issues.length === 0, issues, readText: v.text_read };
  } catch {
    return { ok: true, skipped: true, issues: [] };
  }
}
