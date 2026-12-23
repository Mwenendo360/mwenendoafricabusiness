import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Newspaper, X } from "lucide-react";

export type RelatedCard = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  cover_image_url: string | null;
  category?: string;
  published_at: string | null;
};

/** Thin progress bar: gives readers a sense of length so they keep going. */
export function ReadingProgress() {
  const [pct, setPct] = useState(0);
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
      setPct(Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-transparent" aria-hidden>
      <div
        className="h-full bg-primary transition-[width] duration-150"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** Compact in-body recommendation, placed roughly halfway through the story. */
export function InlineReadNext({ item }: { item: RelatedCard }) {
  return (
    <aside className="my-8 rounded-xl border border-border bg-muted/40 p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">Read next</p>
      <Link
        to="/news/$slug"
        params={{ slug: item.slug }}
        className="group mt-2 flex items-center gap-3"
      >
        {item.cover_image_url ? (
          <img
            src={item.cover_image_url}
            alt=""
            loading="lazy"
            className="h-16 w-24 flex-none rounded-lg object-cover"
          />
        ) : (
          <div className="grid h-16 w-24 flex-none place-items-center rounded-lg bg-muted">
            <Newspaper className="h-5 w-5 text-muted-foreground" />
          </div>
        )}
        <span className="text-sm font-semibold leading-snug group-hover:text-primary">
          {item.title}
        </span>
      </Link>
    </aside>
  );
}

/** Latest headlines list, cheap to scan and easy to tap on mobile. */
export function LatestRail({ items }: { items: RelatedCard[] }) {
  if (!items.length) return null;
  return (
    <section className="mx-auto max-w-5xl px-4 pt-10 sm:px-6">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        Latest from Mwenendo
      </h2>
      <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card">
        {items.map((r) => (
          <li key={r.id}>
            <Link
              to="/news/$slug"
              params={{ slug: r.slug }}
              className="group flex items-center justify-between gap-3 px-4 py-3"
            >
              <span className="line-clamp-2 text-sm font-medium group-hover:text-primary">
                {r.title}
              </span>
              <ArrowRight className="h-4 w-4 flex-none text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Next-story bar. Appears once the reader is well into the piece (60% of the
 * way down), on every screen size, so moving on is one tap. The reader can
 * close it, and it stays closed for that story.
 */
export function NextStoryBar({ item }: { item: RelatedCard | undefined }) {
  const [show, setShow] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
      setShow(window.scrollY / scrollable >= 0.6);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (!item || !show || closed) return null;
  return (
    <aside
      aria-label="Next story"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 p-3 backdrop-blur sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-88 sm:rounded-xl sm:border sm:shadow-lg"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <Link
          to="/news/$slug"
          params={{ slug: item.slug }}
          className="group flex min-w-0 items-center gap-3"
        >
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-brand">
            Next
          </span>
          <span className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold leading-snug group-hover:text-brand">
            {item.title}
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
        </Link>
        <button
          type="button"
          onClick={() => setClosed(true)}
          aria-label="Hide next story"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

/** Split markdown near the middle at a paragraph boundary. */
export function splitBody(body: string): [string, string] {
  const paras = body.split(/\n{2,}/);
  if (paras.length < 6) return [body, ""];
  const mid = Math.floor(paras.length / 2);
  return [paras.slice(0, mid).join("\n\n"), paras.slice(mid).join("\n\n")];
}

/**
 * Split markdown into sections at subheadings (##/###/####).
 * Chunk 0 is the intro before the first subheading; each later chunk starts
 * with its subheading. Used to drop a Read next CTA after every section.
 */
export function splitBySubheadings(body: string): string[] {
  const src = (body || "").trim();
  if (!src) return [];
  const lines = src.split("\n");
  const chunks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (/^#{2,4}\s+\S/.test(line.trim()) && current.some((l) => l.trim())) {
      chunks.push(current.join("\n").trim());
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.some((l) => l.trim())) chunks.push(current.join("\n").trim());
  return chunks.filter(Boolean);
}
