import { ExternalLink, Quote } from "lucide-react";
import { EMBED_PLATFORMS, type SocialEmbed } from "@/lib/newsroom/embeds";

function platformLabel(p: string) {
  return EMBED_PLATFORMS.find((x) => x.value === p)?.label ?? "Source";
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Attribution-first social card. We render a linked quote rather than loading
 * a third-party embed script: no tracking, no layout jank, no cost, and the
 * source stays visible even if the original post is deleted.
 */
export function SocialEmbedCard({ embed }: { embed: SocialEmbed }) {
  return (
    <figure className="my-6 overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/40 px-4 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {platformLabel(embed.platform)}
          {embed.author ? (
            <span className="normal-case tracking-normal"> · {embed.author}</span>
          ) : null}
        </span>
        <a
          href={embed.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
        >
          View post <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <blockquote className="px-4 py-4">
        {embed.text ? (
          <p className="flex gap-2 text-base leading-relaxed text-foreground/90">
            <Quote className="mt-1 h-4 w-4 shrink-0 text-primary/60" />
            <span>{embed.text}</span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Post on {platformLabel(embed.platform)}.</p>
        )}
        <footer className="mt-3 text-xs text-muted-foreground">
          Source:{" "}
          <a
            href={embed.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-primary underline"
          >
            {embed.author
              ? `${embed.author} on ${platformLabel(embed.platform)}`
              : hostOf(embed.url)}
          </a>
        </footer>
      </blockquote>
    </figure>
  );
}
