// Purpose-written copy for article-preview explanatory panels.
// These panels are visual journalism, not a second printing of the headline
// or In Brief. One cheap cached call finds a distinct, grounded angle, while a
// neutral deterministic fallback keeps previews usable when AI is unavailable.

import { aiJsonOptional } from "./ai.server";
import { infographicCopyIsOriginal, isCompleteInfographicSentence } from "./infographics";

export type ContextPanelCopy = { title: string; summary: string; points: string[] };

function clean(value: string): string {
  return value.replace(/—/g, ",").replace(/\s+/g, " ").trim();
}

function validTitle(value: string, references: Array<string | null | undefined>): boolean {
  const text = clean(value).replace(/[.:;]+$/, "");
  return (
    text.length >= 12 &&
    text.length <= 72 &&
    text.split(" ").length <= 9 &&
    !/^(why|how|what|when|where|who|which)\b/i.test(text) &&
    infographicCopyIsOriginal(text, references)
  );
}

function validSummary(value: string, references: Array<string | null | undefined>): boolean {
  const text = clean(value);
  return (
    text.length <= 150 &&
    isCompleteInfographicSentence(text) &&
    infographicCopyIsOriginal(text, references)
  );
}

function fallback(topic?: string | null): ContextPanelCopy {
  const subject = clean(topic ?? "business")
    .replace(/[^a-zA-Z0-9 &'/-]/g, "")
    .slice(0, 40);
  return {
    title:
      subject && subject.toLowerCase() !== "general"
        ? `The forces reshaping ${subject}`
        : "The forces behind the development",
    summary: "A closer look at the decisions, pressures and consequences behind the story.",
    points: ["Immediate trigger", "Wider pressure", "Next consequence"],
  };
}

function validPoint(value: string, references: Array<string | null | undefined>): boolean {
  const text = clean(value).replace(/[.!?:;]+$/, "");
  const words = text.split(" ").filter(Boolean);
  return (
    text.length >= 5 &&
    text.length <= 36 &&
    words.length >= 2 &&
    words.length <= 5 &&
    infographicCopyIsOriginal(text, references)
  );
}

/** Write a distinct explanatory angle for a non-numeric article preview. */
export async function craftContextPanelCopy(args: {
  headline: string;
  standfirst?: string | null;
  topic?: string | null;
  body?: string | null;
  articleId?: string | null;
}): Promise<ContextPanelCopy> {
  const refs = [args.headline, args.standfirst];
  const deterministic = fallback(args.topic);
  const ai = await aiJsonOptional<ContextPanelCopy>({
    name: "context-panel-copy",
    routine: true,
    cacheable: true,
    dedupeKey: `context-panel:${args.articleId ?? args.headline}:${args.standfirst ?? ""}`,
    maxTokens: 180,
    system:
      "You are Mwenendo's graphics editor. Write copy for the explanatory half of a two-panel article preview when the story has no useful figures. " +
      "The title and supporting sentence must add a distinct visual angle, consequence, tension, process or wider meaning grounded only in the supplied story. " +
      "Never repeat, closely paraphrase or merely shorten the article headline or In Brief. Do not invent facts, figures, names or claims. " +
      "Use British English and no em dash. The title must be punchy, declarative, at most nine words and must not open with a question word. " +
      "The summary must be one short, complete sentence with final punctuation and at most eighteen words. " +
      "Also supply exactly three distinct two-to-five-word points that map the story's trigger, central pressure and likely consequence. " +
      "Each point must be specific to this story, but must not add any fact that is absent from the article.",
    user: [
      `HEADLINE (do not repeat): ${args.headline}`,
      `IN BRIEF (do not repeat): ${args.standfirst ?? ""}`,
      `TOPIC: ${args.topic ?? "business"}`,
      `ARTICLE EXCERPT: ${clean(args.body ?? "").slice(0, 1800)}`,
    ].join("\n"),
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "summary", "points"],
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        points: { type: "array", minItems: 3, maxItems: 3, items: { type: "string" } },
      },
    },
  });

  const proposedTitle = clean(ai?.title ?? "").replace(/[.:;]+$/, "");
  const title = validTitle(proposedTitle, refs) ? proposedTitle : deterministic.title;
  const proposedSummary = clean(ai?.summary ?? "");
  const summary = validSummary(proposedSummary, [...refs, title])
    ? proposedSummary
    : deterministic.summary;
  const proposedPoints = (ai?.points ?? []).map(clean);
  const points =
    proposedPoints.length === 3 &&
    proposedPoints.every((point, index) =>
      validPoint(point, [...refs, title, summary, ...proposedPoints.slice(0, index)]),
    )
      ? proposedPoints.map((point) => point.replace(/[.!?:;]+$/, ""))
      : deterministic.points;

  return { title, summary, points };
}
