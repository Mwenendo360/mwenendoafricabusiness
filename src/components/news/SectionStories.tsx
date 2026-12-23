import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { listPublishedPosts } from "@/lib/news-posts.functions";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

type Story = {
  id: string;
  slug: string;
  title: string;
  excerpt?: string | null;
  cover_image_url?: string | null;
  published_at?: string | null;
};

const PAGE = 24;
const fmtDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

/**
 * Story list for a section page: dated cards, 24 at a time. "Show more" first
 * reveals stories already loaded, then asks for older ones.
 */
export function SectionStories({
  initial,
  category,
  section,
}: {
  initial: Story[];
  category: string;
  section?: string;
}) {
  const [older, setOlder] = useState<Story[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [ended, setEnded] = useState(false);
  const list = useServerFn(listPublishedPosts);

  const seen = new Set<string>();
  const all = [...initial, ...older].filter((p) =>
    seen.has(p.id) ? false : (seen.add(p.id), true),
  );

  const more = useMutation({
    mutationFn: async () => {
      const before = all[all.length - 1]?.published_at;
      if (!before) return [] as Story[];
      const res = (await list({
        data: { category, ...(section ? { section } : {}), limit: PAGE, sort: "recent", before },
      })) as { posts?: Story[] };
      return res.posts ?? [];
    },
    onSuccess: (posts) => {
      if (posts.length < PAGE) setEnded(true);
      setOlder((cur) => [...cur, ...posts]);
      setShown((n) => n + PAGE);
    },
  });

  const visible = all.slice(0, shown);
  const canShowMore = shown < all.length || (!ended && all.length >= PAGE);
  const onMore = () => (shown < all.length ? setShown((n) => n + PAGE) : more.mutate());

  return (
    <>
      <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((p, i) => (
          <li
            key={p.id}
            className="group overflow-hidden rounded-xl border border-border bg-card transition hover:border-foreground/30"
          >
            <Link to="/news/$slug" params={{ slug: p.slug }} className="block">
              {p.cover_image_url ? (
                <img
                  src={displayNewsMediaUrl(p.cover_image_url)}
                  alt=""
                  loading={i < 3 ? "eager" : "lazy"}
                  decoding="async"
                  className="aspect-video w-full bg-muted object-cover"
                />
              ) : null}
              <div className="p-4">
                {p.published_at ? (
                  <time
                    dateTime={p.published_at}
                    className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    {fmtDate(p.published_at)}
                  </time>
                ) : null}
                <h2 className="mt-1 font-headline text-base font-bold leading-snug text-foreground transition-colors group-hover:text-brand">
                  {p.title}
                </h2>
                {p.excerpt ? (
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.excerpt}</p>
                ) : null}
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {canShowMore && visible.length > 0 && (
        <div className="mt-8 text-center">
          <Button variant="outline" onClick={onMore} disabled={more.isPending}>
            {more.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Show more
            stories
          </Button>
          {more.isError && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              Couldn't load more stories. Please try again.
            </p>
          )}
        </div>
      )}
    </>
  );
}
