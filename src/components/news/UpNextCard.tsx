import { Link } from "@tanstack/react-router";
import { ArrowRight, Newspaper } from "lucide-react";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

type Item = {
  slug: string;
  title: string;
  excerpt?: string | null;
  cover_image_url?: string | null;
  category?: string | null;
};

/** One prominent "Up Next" card shown after a story ends; links to the next relevant story. */
export function UpNextCard({
  currentSlug,
  related,
  latest,
  className = "mx-auto max-w-3xl px-4 pb-10 pt-4 sm:px-6",
}: {
  currentSlug: string;
  related: Item[];
  latest: Item[];
  className?: string;
}) {
  const next = [...related, ...latest].find((r) => r?.slug && r.slug !== currentSlug);
  if (!next) return null;
  const teaser = (next.excerpt ?? "")
    .split("\n")
    .map((s) => s.replace(/^[-*•\s]+/, "").trim())
    .find(Boolean);
  return (
    <section className={className} aria-label="Up next">
      <Link
        to="/news/$slug"
        params={{ slug: next.slug }}
        className="group block overflow-hidden rounded-2xl border-t-4 border-brand bg-card shadow-soft ring-1 ring-border transition hover:shadow-lg"
      >
        <div className="grid sm:grid-cols-[2fr_3fr]">
          <div className="aspect-video bg-muted sm:aspect-auto">
            {next.cover_image_url ? (
              <img
                src={displayNewsMediaUrl(next.cover_image_url)}
                alt={next.title}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div className="grid h-full w-full place-items-center">
                <Newspaper className="h-8 w-8 text-muted-foreground" />
              </div>
            )}
          </div>
          <div className="flex flex-col gap-3 p-5 sm:p-6">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-brand">
              Up next
            </p>
            {next.category && (
              <p className="text-xs uppercase tracking-wider text-muted-foreground">
                {next.category}
              </p>
            )}
            <h2 className="font-headline text-2xl leading-tight text-foreground group-hover:text-primary sm:text-[1.75rem]">
              {next.title}
            </h2>
            {teaser && (
              <p className="line-clamp-2 font-article text-[16px] text-foreground/75">{teaser}</p>
            )}
            <span className="mt-auto inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-brand">
              Read next story{" "}
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </span>
          </div>
        </div>
      </Link>
    </section>
  );
}
