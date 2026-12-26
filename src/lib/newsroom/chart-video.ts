// The chart video shown inside a chart's listicle. Browser-safe: the story page places it and
// the article read supplies it, so the body text itself never carries a media address.
export type ChartVideo = {
  url: string;
  poster: string | null;
  shape: "wide" | "vertical" | "square";
  title: string;
};

/** Where the video sits in a body being drawn. Added at render only, never saved with the story. */
export const CHART_VIDEO_MARKER = "[[chart-video]]";
/** The paragraph the video follows. */
export const CHART_VIDEO_AFTER = 3;

const isParagraph = (block: string) =>
  block.trim().length > 0 && !/^\s*(#|!\[|>|\||[-*+]\s|\d+[.)]\s|\[\[|```|<)/.test(block);

/**
 * Puts the video marker straight after the third paragraph of prose. Headings, pictures, tables,
 * lists and quotes are not counted; a body with fewer paragraphs takes it after its last one.
 */
export function placeChartVideo(body: string, after = CHART_VIDEO_AFTER): string {
  const text = body.replaceAll(CHART_VIDEO_MARKER, "").trim();
  const blocks = text.split(/\n{2,}/);
  const minAfter = Math.max(2, after);
  let seen = 0;
  let at = -1;
  for (let i = 0; i < blocks.length && seen < minAfter; i++)
    if (isParagraph(blocks[i] ?? "")) {
      seen++;
      at = i;
    }
  if (at < 0) return text ? `${text}\n\n${CHART_VIDEO_MARKER}` : CHART_VIDEO_MARKER;
  return [...blocks.slice(0, at + 1), CHART_VIDEO_MARKER, ...blocks.slice(at + 1)].join("\n\n");
}
