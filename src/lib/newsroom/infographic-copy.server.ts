// Fresh copy for the article preview's data panel.
//
// The panel is a separate piece of journalism from the headline and the In
// Brief summary. It never repeats either of them: the title frames what the
// figures show, and each row explains in its own words what one number
// measures. One cheap, cached AI call writes that copy; if the call is
// unavailable or returns anything unusable, a deterministic writer takes over,
// and neither path may introduce a figure the article did not report.

import { aiJsonOptional } from "./ai.server";
import {
  fallbackGraphicTitle,
  infographicCopyIsOriginal,
  isConciseInfographicLabel,
  type Infographic,
} from "./infographics";
import { isPunchyPanelTitle, tidyPanelLabel, tidyPanelText } from "./panel-text";

const FILLER = new Set([
  "the",
  "a",
  "an",
  "and",
  "but",
  "or",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "has",
  "have",
  "had",
  "that",
  "this",
  "these",
  "those",
  "it",
  "its",
  "which",
  "while",
  "also",
  "said",
  "says",
  "according",
  "reported",
  "however",
  "meanwhile",
  "after",
  "before",
  "over",
  "into",
]);

/** Compact one lifted clause into a short data label of at most seven words. */
function tighten(label: string): string {
  const words = label
    .replace(/\s+/g, " ")
    .replace(/[.;:]+$/, "")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length && FILLER.has(words[0]!.toLowerCase().replace(/[^a-z]/g, ""))) words.shift();
  const kept = words.slice(0, 7);
  while (kept.length && FILLER.has(kept[kept.length - 1]!.toLowerCase().replace(/[^a-z]/g, "")))
    kept.pop();
  if (kept.length < 3) return "";
  const text = kept.join(" ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function digitsIn(value: string): string[] {
  return (value.match(/\d[\d,.]*/g) ?? []).map((d) => d.replace(/[,\s]/g, ""));
}

/** No copy may carry a number the row's own verified figure does not contain. */
function keepsFiguresHonest(text: string, allowed: string[]): boolean {
  const permitted = new Set(allowed.flatMap((a) => digitsIn(a)));
  return digitsIn(text).every((d) => permitted.has(d));
}

function usable(
  text: string,
  references: Array<string | null | undefined>,
  allowedFigures: string[],
  max: number,
): boolean {
  const value = text.replace(/\s+/g, " ").trim();
  return (
    value.length >= 12 &&
    value.length <= max &&
    infographicCopyIsOriginal(value, references) &&
    keepsFiguresHonest(value, allowedFigures)
  );
}

type PanelCopy = { title: string; captions: string[] };

/**
 * Rewrite a verified graphic's wording so the panel reads as its own piece of
 * design, never as a second printing of the headline and In Brief.
 */
export async function craftPanelCopy(args: {
  infographic: Infographic;
  headline?: string | null;
  standfirst?: string | null;
  articleId?: string | null;
}): Promise<Infographic> {
  const graphic = args.infographic;
  const items = graphic.items.slice(0, 2);
  if (items.length === 0) return graphic;
  const refs = [args.headline, args.standfirst];

  const ai = await aiJsonOptional<PanelCopy>({
    name: "infographic-panel-copy",
    routine: true,
    cacheable: true,
    dedupeKey: `panel-copy:${args.articleId ?? graphic.id}:${items.map((i) => i.display).join("|")}`,
    maxTokens: 220,
    system:
      "You are Mwenendo's graphics editor. You write the copy printed on an article's data panel. " +
      "The panel is read beside the headline and the In Brief summary, so it must say something they do not: " +
      "it states the significance of the numbers in one concise insight. " +
      "Never reuse the headline or In Brief wording, never invent a figure, never add a number that is not in the figure you are given, " +
      "never use an em dash, and write British English. " +
      "Insight: at most nine words, no question opening and no generic news headline. " +
      "Each label: a plain noun phrase of at most seven words, with no full stop and no repeated figure.",
    user: [
      `HEADLINE (do not repeat): ${args.headline ?? ""}`,
      `IN BRIEF (do not repeat): ${args.standfirst ?? ""}`,
      "FIGURES:",
      ...items.map((i, n) => `${n + 1}. ${i.display} — reported as: ${i.label}`),
    ].join("\n"),
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "captions"],
      properties: {
        title: { type: "string" },
        captions: { type: "array", items: { type: "string" } },
      },
    },
  });

  const captions = items.map((item, index) => {
    const clean = tidyPanelLabel(ai?.captions?.[index] ?? "");
    if (
      usable(clean, [...refs, item.label], [item.display], 64) &&
      isConciseInfographicLabel(clean)
    ) {
      return clean;
    }
    // The AI line is unusable, so tighten the reported wording ourselves and
    // keep it only when it still reads as a finished, punchy label.
    const tightened = tidyPanelLabel(tighten(item.label));
    if (
      usable(tightened, refs, [item.display, item.label], 90) &&
      isConciseInfographicLabel(tightened)
    ) {
      return tightened;
    }
    const original = tidyPanelLabel(item.label);
    return isConciseInfographicLabel(original) ? original : "";
  });

  const aiTitle = tidyPanelText(ai?.title ?? "").replace(/[.:;]+$/, "");
  const title =
    usable(
      aiTitle,
      refs,
      items.map((i) => i.display),
      84,
    ) && isPunchyPanelTitle(aiTitle)
      ? aiTitle
      : isPunchyPanelTitle(graphic.title) && infographicCopyIsOriginal(graphic.title, refs)
        ? tidyPanelText(graphic.title)
        : fallbackGraphicTitle(items);

  // A figure with no publishable label is left out rather than printed with a
  // fragment beside it.
  const written = items
    .map((item, index) => ({ ...item, label: captions[index] ?? "" }))
    .filter((item) => item.label.length > 0);

  return {
    ...graphic,
    title,
    subtitle: null,
    items: written.length ? written : items,
  };
}
