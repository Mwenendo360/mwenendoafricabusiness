import { Fragment } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { Link } from "@tanstack/react-router";
import remarkGfm from "remark-gfm";
import { InfographicCard } from "@/components/news/Infographic";
import { AsciiFigureCard } from "@/components/news/AsciiFigure";
import { SocialEmbedCard } from "@/components/news/SocialEmbed";
import { extractAsciiFigures } from "@/lib/newsroom/ascii-figure";
import { splitByEmbeds } from "@/lib/newsroom/embeds";
import { splitByTv } from "@/lib/tv";
import { TvPlayer } from "@/components/news/TvPlayer";
import { splitByInfographics, type Infographic } from "@/lib/newsroom/infographics";
import { repairArticleLinks } from "@/lib/newsroom/format-repair";
import { CHART_VIDEO_MARKER, type ChartVideo } from "@/lib/newsroom/chart-video";
import { ChartVideoPlayer } from "@/components/news/ChartVideoPlayer";

// Reading layout: generous, consistent air between a subheading and the copy
// beneath it, and between paragraphs, on every screen size. Spacing comes from
// margins only, never from blank characters in the copy.
const PROSE =
  "space-y-6 font-article text-[19px] sm:text-[20px] leading-[1.7] text-foreground/90 [&_h2]:mt-12 [&_h2]:mb-5 [&_h2]:font-headline [&_h2]:text-[1.75rem] [&_h2]:font-medium [&_h2]:leading-snug [&_h2]:text-foreground [&_h3]:mt-10 [&_h3]:mb-4 [&_h3]:font-headline [&_h3]:text-[1.4rem] [&_h3]:font-medium [&_h3]:leading-snug [&_h3]:text-foreground [&_p]:my-5 [&_p]:leading-[1.7] [&_h2+p]:mt-0 [&_h3+p]:mt-0 [&_a]:text-primary [&_a]:underline [&_a:hover]:opacity-80 [&_strong]:font-semibold [&_em]:italic [&_blockquote]:my-6 [&_blockquote]:border-l-4 [&_blockquote]:border-primary/40 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted-foreground [&_ul]:my-5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5 [&_hr]:my-10 [&_hr]:border-border [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_pre]:my-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_img]:my-7 [&_img]:rounded-xl";

const MARKDOWN_COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="my-8 overflow-x-auto rounded-lg border border-border shadow-soft">
      <table className="w-full min-w-[38rem] border-collapse text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-foreground text-background">{children}</thead>,
  th: ({ children }) => (
    <th className="border-r border-background/20 px-4 py-3 text-left text-xs font-bold uppercase tracking-[0.08em] last:border-r-0">
      {children}
    </th>
  ),
  tbody: ({ children }) => <tbody className="divide-y divide-border bg-card">{children}</tbody>,
  tr: ({ children }) => (
    <tr className="transition-colors even:bg-muted/35 hover:bg-muted/60">{children}</tr>
  ),
  td: ({ children }) => (
    <td className="border-r border-border px-4 py-3 align-top leading-relaxed last:border-r-0">
      {children}
    </td>
  ),
};

/** A link to another Mwenendo story, written with or without the site address. */
const STORY_LINK =
  /^(?:https?:\/\/(?:www\.)?(?:mwenendoafrica\.business|mwenendo\.news))?\/(?:news\/)?([a-z0-9][a-z0-9-]*)\/?$/i;

// On the reader's page a link to another story opens inside the app, without
// reloading the site or passing through a redirect.
const READER_COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  a: ({ href, title, children }) => {
    const slug = STORY_LINK.exec(href ?? "")?.[1];
    if (slug && slug.toLowerCase() !== "news") {
      return (
        <Link to="/news/$slug" params={{ slug }} {...(title ? { title } : {})}>
          {children}
        </Link>
      );
    }
    return (
      <a href={href} {...(title ? { title } : {})}>
        {children}
      </a>
    );
  },
};

export function NewsMarkdown({
  children,
  infographics,
  reader = false,
  chartVideo = null,
}: {
  children: string;
  infographics?: Infographic[] | null;
  /** True on the public story page, where story links navigate in place. */
  reader?: boolean;
  /** Played where the body carries the chart video marker; without it the marker is dropped. */
  chartVideo?: ChartVideo | null;
}) {
  const body = repairArticleLinks(children);
  const graphics = infographics ?? [];
  // Older bodies can still carry signed storage links or angle-bracketed
  // URLs; repair them at render so no token is ever shown to a reader.
  // The chart video marker is placed by the story page at render; it is never shown as text.
  const pieces = body.split(CHART_VIDEO_MARKER);

  return (
    <div className={PROSE}>
      {pieces.map((piece, p) => (
        <Fragment key={p}>
          {p > 0 && chartVideo && p === 1 ? <ChartVideoPlayer video={chartVideo} /> : null}
          {splitByInfographics(piece).map((part, n) => {
            const i = `${p}-${n}`;
            if (part.type === "md") {
              return splitByTv(part.value).map((tv, t) =>
                tv.type === "tv" ? (
                  <TvPlayer
                    key={`${i}-tv${t}`}
                    path={tv.embed.path}
                    shape={tv.embed.shape}
                    title={tv.embed.title}
                  />
                ) : (
                  splitByEmbeds(tv.value).map((chunk, k) =>
                    chunk.type === "embed" ? (
                      <SocialEmbedCard key={`${i}-e${k}`} embed={chunk.embed} />
                    ) : (
                      extractAsciiFigures(chunk.value).map((seg, j) =>
                        seg.type === "figure" ? (
                          <AsciiFigureCard key={`${i}-${k}-${j}`} figure={seg.figure} />
                        ) : (
                          <ReactMarkdown
                            key={`${i}-${k}-${j}`}
                            remarkPlugins={[remarkGfm]}
                            components={reader ? READER_COMPONENTS : MARKDOWN_COMPONENTS}
                          >
                            {seg.value}
                          </ReactMarkdown>
                        ),
                      )
                    ),
                  )
                ),
              );
            }
            const g = graphics.find((x) => x.id === part.id);
            return g ? <InfographicCard key={i} graphic={g} /> : null;
          })}
        </Fragment>
      ))}
    </div>
  );
}
