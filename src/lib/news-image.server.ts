// AI featured-image generation for Mwenendo articles (including already
// published ones). The image is generated from the article itself — headline,
// kicker/excerpt, body, category and tone — and is never applied without an
// explicit editor confirmation.

import { GEMINI_MODELS, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";
import { generateNewsroomCover } from "@/lib/newsroom/cover.server";
import { deriveStatSummary } from "@/lib/newsroom/infographics";

export type ArticleImageBrief = {
  headline: string;
  kicker?: string | null;
  body?: string | null;
  category?: string | null;
};

/** Ask the AI editor for art direction grounded in the article's facts and tone. */
async function artDirectionFor(brief: ArticleImageBrief): Promise<string> {
  if (!hasGeminiApiKey()) return "";
  try {
    const out = await geminiText({
      model: GEMINI_MODELS.text,
      system:
        "You are a newspaper picture editor briefing a documentary photojournalist. Given an article, write 2-4 sentences of art direction for a realistic, documentary-style editorial image made specifically for THIS story. Name the concrete setting, subject, action, props, time of day, weather or light, and the emotional register, all drawn from the story's actual subject, sector and region, so the frame directly reflects the story, adds editorial value and could not be swapped onto another article. Match the tone: grave stories get restrained, credible framing; technology stories get real equipment and workspaces; economic, political, health, environmental and social stories each get their own true subject matter. Insist on documentary realism: natural available light, honest colour, correct anatomy and plausible objects. Never suggest text, logos, charts, gore, sensationalism, stock-photo cliches, or any real, named or identifiable person; use anonymous generic people, or the setting and objects instead. Never invent a specific incident the article does not report. Reply with the art direction only.",
      user: `Headline: ${brief.headline}\nKicker: ${brief.kicker ?? ""}\nCategory: ${brief.category ?? "general"}\n\nArticle:\n${(brief.body ?? "").slice(0, 2500)}`,
      maxTokens: 500,
    });
    return out.trim().slice(0, 800);
  } catch {
    return "";
  }
}

/**
 * Generate a candidate featured image. Returns the stored URL + path; the
 * caller decides whether to apply it to the article.
 */
export async function generateArticleImage(args: {
  ownerId: string;
  postId: string;
  brief: ArticleImageBrief;
}): Promise<{ url: string; path: string; alt: string } | null> {
  const direction = await artDirectionFor(args.brief);
  const dataVisual = deriveStatSummary({
    bodyMd: args.brief.body ?? "",
    id: "preview-data",
    title: args.brief.headline,
  });
  const cover = await generateNewsroomCover({
    ownerId: args.ownerId,
    storyId: args.postId,
    headline: args.brief.headline,
    standfirst: args.brief.kicker ?? (args.brief.body ?? "").slice(0, 300),
    topic: args.brief.category ?? "general",
    purpose: "article-preview",
    artDirection: direction || null,
    articleBody: args.brief.body ?? null,
    variant: "editor",
    dataVisual,
  });
  if (!cover) return null;
  return { url: cover.url, path: cover.path, alt: cover.alt };
}
