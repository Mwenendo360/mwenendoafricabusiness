import { defineTool } from "../framework";
import { z } from "zod";
import {
  headlineViolations,
  houseStyleViolations,
  genericSubheadings,
  opensWithBannedDevice,
  opensWithQuestionWord,
} from "@/lib/newsroom/style-guide.server";
import { checkStructure, STRUCTURE_ANTI_PATTERNS } from "@/lib/newsroom/structure-guard";

export default defineTool({
  name: "check_house_style",
  title: "Check text against the Editorial Guide",
  description:
    "Lint a proposed Mwenendo headline, Key Highlights excerpt and body against the Editorial Guide before submitting. Returns every violation (empty means compliant): minimum 300 words across at least 3 prose paragraphs with background and context, banned punctuation and AI cliches, question-word headlines, hype openers, generic subheadings, subheadings over four words or with fewer than 2 prose paragraphs following them, Key Highlights (at most 3 teaser sentences of 12 to 18 words each, including the first lead intro; strong factual hooks, not story summaries), structure artefacts typed into the body (Kicker, Key highlights, In Summary), money without a KSh conversion, missing external source links (internal links are optional for now), and long sections without subheadings. Always pass excerpt and body together before `submit_article`.",
  inputSchema: {
    headline: z.string().trim().min(1).max(300).optional().describe("Proposed headline to check."),
    excerpt: z
      .string()
      .trim()
      .min(1)
      .max(1500)
      .optional()
      .describe("Proposed Key Highlights, one sentence per line."),
    body: z
      .string()
      .trim()
      .min(1)
      .max(50000)
      .optional()
      .describe("Proposed article body (markdown) to check."),
    content_type: z
      .string()
      .trim()
      .max(40)
      .optional()
      .describe(
        "The format the piece will be filed as. Send fact-check or opinion so the headline is checked against the labelling standard: the designation worked into the headline, never a bare 'FACT CHECK:' or 'OPINION:' prefix; these two formats may ask a question.",
      ),
    source_urls: z
      .array(z.string().url())
      .max(5)
      .optional()
      .describe(
        "Source pages used. The body is checked for copied wording against them (anti-plagiarism).",
      ),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ headline, excerpt, body, source_urls, content_type }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    if (!headline && !body && !excerpt) {
      return {
        content: [{ type: "text", text: "Provide a headline, excerpt, body, or all three." }],
        isError: true,
      };
    }
    const violations: string[] = [];
    if (headline) {
      if (opensWithQuestionWord(headline, content_type)) {
        violations.push(
          "Headline opens with a question word; rewrite as declarative or curiosity-led.",
        );
      }
      violations.push(...headlineViolations(headline, content_type));
    }
    if (body) {
      if (opensWithBannedDevice(body)) {
        violations.push(
          "Body opens with a banned device (Imagine, mechanics, hype or generic AI phrasing).",
        );
      }
      violations.push(...houseStyleViolations(body));
      for (const sub of genericSubheadings(body)) violations.push(`Generic subheading: "${sub}".`);
    }
    if (headline || body || excerpt) {
      const s = checkStructure({
        ...(headline ? { title: headline } : {}),
        excerpt: excerpt ?? null,
        body: body ?? null,
      });
      violations.push(...s.blocking, ...s.holding);
      for (const r of s.stripped)
        violations.push(`Remove the ${r} from the body; the page renders it itself.`);
      for (const a of s.advice) violations.push(`Advice (does not block filing): ${a}`);
    }
    if (body && source_urls?.length) {
      const { checkOriginality } = await import("@/lib/newsroom/originality-guard");
      const { fetchSourceTexts } = await import("@/lib/newsroom/originality-sources.server");
      const orig = checkOriginality(
        `${excerpt ?? ""}\n${body}`,
        await fetchSourceTexts(source_urls),
      );
      violations.push(...orig.violations.map((v) => `Originality: ${v}`));
    }
    const unique = [...new Set(violations)];
    const text = unique.length
      ? `Found ${unique.length} issue(s):\n${unique.map((v) => `- ${v}`).join("\n")}\n\n${STRUCTURE_ANTI_PATTERNS}`
      : "Compliant with the Editorial Guide checks.";
    return { content: [{ type: "text", text }] };
  },
});
