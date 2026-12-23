import { splitDeck, DECK_LINE_CHARS } from "./headline-deck";
import { allowsQuestionHeadline, labelledFormat } from "./format-label";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";

const Input = z.object({
  headline: z.string().trim().max(300).default(""),
  excerpt: z.string().max(3000).optional().default(""),
  body: z.string().max(40000).optional().default(""),
  instruction: z.string().trim().max(300).optional().default(""),
  contentType: z.string().trim().max(40).optional().default(""),
});

/** A closing question mark is a fault everywhere except Fact Check and Opinion headlines. */
function questionMarkNotes(h: string, contentType: string): string[] {
  return /\?\s*$/.test(h) && !allowsQuestionHeadline(contentType)
    ? ["ends with a question mark"]
    : [];
}

function lengthNotes(h: string): string[] {
  if (!h) return [];
  if (h.length < 20) return ["too short (under 20 characters)"];
  if (h.length > 120) return ["too long (over 120 characters)"];
  return [];
}

/** Check the headline can be set as a cascading deck (line 1 >= 2 >= 3, max three lines). */
export function deckFlowNotes(h: string, width = DECK_LINE_CHARS): string[] {
  if (!h.trim()) return [];
  if (splitDeck(h, width)) return [];
  if (h.trim().length > width * 3)
    return ["too long to fit three cascading lines on screen; tighten the headline"];
  return [
    "deck flow: no way to break this into a tapering deck (line 1 longest, then shorter, max three lines); rephrase so the opening words carry more weight",
  ];
}

/** Free, deterministic house-style audit of a headline. No AI. */
export const auditHeadline = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }) => {
    const { headlineViolations } = await import("@/lib/newsroom/style-guide.server");
    const h = data.headline.trim();
    return {
      issues: [
        ...headlineViolations(h, data.contentType),
        ...questionMarkNotes(h, data.contentType),
        ...lengthNotes(h),
        ...deckFlowNotes(h),
      ],
    };
  });

/** AI rewrite plus alternative angles, filtered through the house rules. */
export const suggestHeadlines = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data }) => {
    const sg = await import("@/lib/newsroom/style-guide.server");
    const { aiJson } = await import("@/lib/newsroom/ai.server");
    const labelled = labelledFormat(data.contentType);
    const context = [
      data.headline ? `Current headline: ${data.headline}` : "No headline yet.",
      data.excerpt ? `Key Highlights:\n${data.excerpt}` : "",
      data.body ? `Article opening:\n${data.body.slice(0, 3500)}` : "",
      data.instruction ? `Editor instruction: ${data.instruction}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      const out = await aiJson<{
        rewrite: string;
        reason: string;
        alternatives: Array<{ angle: string; headline: string }>;
      }>({
        name: "headline_assistant",
        system:
          "You are Mwenendo's headline sub-editor. Follow the house headline standard exactly. Use only facts present in the material; never invent figures. Title case, British English, no em dash, no question words at the start, no question marks, no jargon, no banned words. Money in KSh first with the foreign amount in brackets, M/B/T notation, at most two decimal places. Keep headlines under 110 characters. Deck flow: when the headline wraps on screen (about 26 characters per line), line 1 must be the longest, line 2 no longer than line 1, line 3 no longer than line 2, three lines maximum.\n\n" +
          sg.HEADLINE_DIRECTIVE +
          (labelled
            ? `\n\nThis piece is ${labelled === "fact_check" ? "a Fact Check" : "an Opinion piece"}. The rule below overrides the ban on question openings and question marks for it, and every headline you return must follow it.\n${sg.FORMAT_LABELLING_DIRECTIVE}`
            : ""),
        user: `${context}\n\nReturn: rewrite (the best compliant version of the current headline, or a new one if none), reason (one short sentence on what you fixed), and four alternatives with angle labels: "Direct news", "Reader impact", "Data-led", "Industry angle".`,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["rewrite", "reason", "alternatives"],
          properties: {
            rewrite: { type: "string" },
            reason: { type: "string" },
            alternatives: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["angle", "headline"],
                properties: { angle: { type: "string" }, headline: { type: "string" } },
              },
            },
          },
        },
        routine: true,
        essential: true,
        maxTokens: 900,
      });
      const { fixInstitutionNames, capitaliseFirst } = await import("./institution-names");
      const fix = (h: string) =>
        capitaliseFirst(
          fixInstitutionNames(
            (labelled ? (x: string) => x : sg.repairQuestionHeadline)(
              sg.scrubHouseStyle(
                String(h ?? "")
                  .replace(/\s*—\s*/g, ": ")
                  .trim(),
              ),
            ),
          ),
        );
      const items = [
        { angle: "Rewrite", headline: fix(out.rewrite) },
        ...(out.alternatives ?? [])
          .slice(0, 4)
          .map((a) => ({ angle: a.angle, headline: fix(a.headline) })),
      ]
        .filter((a) => a.headline.length >= 8)
        .map((a) => ({
          ...a,
          issues: [
            ...sg.headlineViolations(a.headline, data.contentType),
            ...questionMarkNotes(a.headline, data.contentType),
            ...lengthNotes(a.headline),
            ...deckFlowNotes(a.headline),
          ],
        }))
        // Only compliant headlines are ever offered to the editor.
        .filter((a) => a.issues.length === 0);
      if (!items.length) {
        return {
          ok: false as const,
          error: "No suggestion passed every house rule this time. Add a steer and try again.",
        };
      }
      return { ok: true as const, reason: String(out.reason ?? ""), items };
    } catch (e) {
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : "The headline assistant is unavailable right now.",
      };
    }
  });
