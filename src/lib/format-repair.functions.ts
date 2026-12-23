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
    const repaired = repairArticleLinks(data.body);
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

    const system =
      "You are a senior sub-editor for Mwenendo. You reformat and rewrite article copy into Mwenendo house style without inventing anything. " +
      "Rules: keep every fact, name, figure and quote exactly as given, never add new facts. " +
      "Return clean markdown: a short italic kicker line, then short paragraphs of two to four sentences separated by a blank line, with ## subheadings where the story turns. " +
      "Hyperlinks: keep the same destination URLs already present, but the anchor text must be at most three words and must describe the exact source; never leave a raw URL in the text, never link an entire sentence, never link the same URL twice in one paragraph. " +
      "Keep image markdown as ![alt](url) on its own line and never turn an image URL into a text link. " +
      "Never use the em dash character; use a comma, colon, semicolon, full stop or parentheses. No emoji, no clickbait, no closing editor's note.";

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
      const cleaned = formatArticleBody(
        repairArticleLinks(text.replace(/^```(?:markdown)?\s*|\s*```$/g, "")),
      );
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
