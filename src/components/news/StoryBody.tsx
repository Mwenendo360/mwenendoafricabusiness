// The body of a public story: opening paragraph, picture, then the rest with at most two
// suggestions inside it. A chart listicle also carries its chart video.
import type { ReactNode } from "react";
import { NewsMarkdown } from "@/components/news/NewsMarkdown";
import { InlineReadNext, splitBody, splitBySubheadings } from "@/components/news/ReadNext";
import { formatArticleBody } from "@/lib/newsroom/format";
import { applyCrossLinks, type CrossLink } from "@/lib/newsroom/cross-links";
import { placeChartVideo, type ChartVideo } from "@/lib/newsroom/chart-video";
import type { Infographic } from "@/lib/newsroom/infographics";

type Suggestion = { slug: string; title: string } & Record<string, unknown>;

export function StoryBody({
  slug,
  body,
  infographics,
  related,
  latest,
  crossLinks,
  cover,
  chartVideo,
}: {
  slug: string;
  body: string;
  infographics?: Infographic[] | null;
  related?: Suggestion[] | null;
  latest?: Suggestion[] | null;
  crossLinks?: CrossLink[];
  cover?: ReactNode;
  /** The animated chart this story was written from, when it is a chart listicle. */
  chartVideo?: ChartVideo | null;
}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pool: any[] = [];
  const seen = new Set<string>([slug]);
  for (const r of [...(related ?? []), ...(latest ?? [])]) {
    if (!r?.slug || seen.has(r.slug)) continue;
    seen.add(r.slug);
    pool.push(r);
  }
  const infos = infographics ?? [];
  const video = chartVideo ?? null;
  // A chart listicle plays its chart straight after the third paragraph.
  const formatted = formatArticleBody(body || "");
  const articleBody = video ? placeChartVideo(formatted) : formatted;

  // House structure: introduction, then the preview image, then the
  // nut graph and the rest of the story.
  const blocks = articleBody.split(/\n{2,}/);
  const introIdx = blocks.findIndex(
    (b) => b.trim() && !/^\s*(#|!\[|>|\||```|~~~|\[\[)/.test(b),
  );
  const intro = introIdx >= 0 ? blocks[introIdx]! : "";
  // Names in the story link to earlier coverage, below the opening
  // paragraph so nothing pulls a reader away before the news.
  const remainingBlocks =
    introIdx >= 0 ? [...blocks.slice(0, introIdx), ...blocks.slice(introIdx + 1)] : blocks;
  const rest = applyCrossLinks(
    remainingBlocks.join("\n\n"),
    crossLinks ?? [],
  );

  const sections = splitBySubheadings(rest);
  // At most two suggestions inside a story, a third and two thirds of
  // the way down; Up next carries the rest after the last paragraph.
  const gaps = sections.length - 1;
  const stops =
    gaps <= 2 ? [0, 1].slice(0, gaps) : [Math.floor(gaps / 3), Math.floor((2 * gaps) / 3)];
  return (
    <div className="mt-6 sm:mt-10">
      {intro && (
        <NewsMarkdown reader infographics={infos} chartVideo={video}>
          {intro}
        </NewsMarkdown>
      )}
      {cover}
      {sections.length > 1 && pool.length
        ? sections.map((chunk, i) => (
            <div key={i}>
              <NewsMarkdown reader infographics={infos} chartVideo={video}>
                {chunk}
              </NewsMarkdown>
              {stops.includes(i) && pool[stops.indexOf(i)] && (
                <InlineReadNext item={pool[stops.indexOf(i)]} />
              )}
            </div>
          ))
        : (() => {
            const [first, second] = splitBody(rest);
            const inline = pool[0];
            return (
              <>
                <NewsMarkdown reader infographics={infos} chartVideo={video}>
                  {first}
                </NewsMarkdown>
                {second && inline && <InlineReadNext item={inline} />}
                {second && (
                  <NewsMarkdown reader infographics={infos} chartVideo={video}>
                    {second}
                  </NewsMarkdown>
                )}
              </>
            );
          })()}
    </div>
  );
}
