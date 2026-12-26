import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { GEMINI_MODELS, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";
import { repairArticleLinks, needsDeepRewrite } from "@/lib/newsroom/format-repair";
import { formatArticleBody } from "@/lib/newsroom/format";

const InputSchema = z.object({
  title: z.string().trim().max(300).default(""),
  body: z.string().trim().min(1).max(40000),
  /** "auto" only rewrites when deterministic repair is not enough. */
  mode: z.enum(["auto", "rewrite"]).default("auto"),
});

/**
 * Improve an article body: deterministic link and layout repair first, then a
 * full house-style rewrite when the copy is still messy (or when forced).
 */
export const improveArticleFormat = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data }) => {
    const [
      {
        PUNCTUATION_DIRECTIVE,
        VOICE_DIRECTIVE,
        STRUCTURE_DIRECTIVE,
        currencyDirective,
        scrubHouseStyle,
        limitEditorialDecimals,
      },
      { reviewArticleBody },
    ] = await Promise.all([
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/prepublish-review"),
    ]);

    const deterministicClean = formatArticleBody(
      reviewArticleBody(limitEditorialDecimals(scrubHouseStyle(repairArticleLinks(data.body))))
        .body,
    );
    const repaired = deterministicClean || repairArticleLinks(data.body);
    const mustRewrite = data.mode === "rewrite" || needsDeepRewrite(repaired);
    // Long copy cannot survive a single-shot rewrite inside the model's output
    // budget, so it stays on the deterministic path instead of being truncated.
    const tooLongForAi = repaired.length > 14000;

    if (!mustRewrite || !hasGeminiApiKey() || tooLongForAi) {
      return {
        body: repaired,
        source: mustRewrite ? ("house" as const) : ("repair" as const),
        changed: repaired !== data.body,
      };
    }

    const currency = await currencyDirective();
    const system =
      "You are a senior sub-editor for Mwenendo. You reformat and rewrite article copy into Mwenendo house style without inventing anything.\n" +
      "Rules: keep every fact, name, figure and quote exactly as given, never add new facts.\n" +
      "Return clean markdown: short paragraphs of one to three sentences separated by a blank line, with catchy, descriptive, SEO-friendly ## subheadings (two to four words, at most four words, plain sentence case, never generic labels like 'The Details' or 'What Happens Next') every 250 to 300 words.\n" +
      "Place the introduction and second paragraph before any tables, charts or infographics. Never put 'Kicker:', a '# Key highlights' block, a trailing '## Sources' list, or a trailing '## In Summary' block in the body. Never cite a source in Key Highlights or the opening paragraph; move exact, identifiable attribution from paragraph two onward and never use vague credits like 'Recent reporting via Google News'.\n" +
      "Hyperlinks: keep the same destination URLs already present, but anchor text must be two to six descriptive words; never leave a raw URL in text, never link an entire sentence, never link local media outlets (name them in plain prose instead).\n" +
      "Keep image markdown as ![alt](url) on its own line and never turn an image URL into a text link.\n" +
      `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n${STRUCTURE_DIRECTIVE}\n${currency}\n` +
      "Use British English throughout (except official proper nouns). Never use the em dash character; no emoji, no clickbait, no closing editor's note.";

    try {
      const text = await geminiText({
        model: GEMINI_MODELS.text,
        system,
        user: [
          data.title ? `Headline: ${data.title}` : "",
          "Rewrite and reformat this article body in full. Return only the markdown body, complete from first line to last: never summarise, never shorten, never drop sections, images, embeds or the final paragraphs.",
          repaired,
        ]
          .filter(Boolean)
          .join("\n\n"),
        maxTokens: 8000,
      });
      if (text.length < 120) throw new Error("empty");
      const rawAi = text.replace(/^```(?:markdown)?\s*|\s*```$/g, "");
      const reviewed = reviewArticleBody(
        limitEditorialDecimals(scrubHouseStyle(repairArticleLinks(rawAi))),
      );
      const cleaned = formatArticleBody(reviewed.body);
      // Guard against silent content loss: a reformat may tighten copy a little,
      // but losing a fifth of the article (or any embed/image) means truncation.
      const marks = (s: string) => (s.match(/!\[[^\]]*\]\(|\[\[[a-z]+:/g) ?? []).length;
      if (cleaned.length < repaired.length * 0.8 || marks(cleaned) < marks(repaired)) {
        throw new Error("lossy");
      }
      return { body: cleaned, source: "ai" as const, changed: cleaned !== data.body };
    } catch {
      return { body: repaired, source: "house" as const, changed: repaired !== data.body };
    }
  });
