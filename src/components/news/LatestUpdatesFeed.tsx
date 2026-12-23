import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { listPublishedPosts } from "@/lib/news-posts.functions";

type Item = { id: string; slug: string; title: string; published_at: string | null };
const PAGE = 15;

export function LatestUpdatesFeed({
  initial,
  fmtDate,
  infinite,
  variant = "rail",
  onNavigate,
}: {
  initial: Item[];
  fmtDate: (d: string | null) => string;
  infinite: boolean;
  variant?: "rail" | "drawer";
  onNavigate?: () => void;
}) {
  const drawer = variant === "drawer";
  const boxRef = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const q = useInfiniteQuery({
    queryKey: ["news-published", "latest-infinite"],
    initialPageParam: null as string | null,
    enabled: infinite && mounted,
    queryFn: async ({ pageParam }) => {
      const r = (await listPublishedPosts({
        data: {
          limit: PAGE,
          surface: "news",
          sort: "recent",
          ...(pageParam ? { before: pageParam } : {}),
        },
      })) as { posts: Item[] };
      return r.posts ?? [];
    },
    getNextPageParam: (last) =>
      last.length < PAGE ? undefined : (last[last.length - 1]?.published_at ?? undefined),
  });

  const seen = new Set<string>();
  const items = [...initial, ...(infinite ? (q.data?.pages.flat() ?? []) : [])]
    .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
    .sort(
      (a, b) => new Date(b.published_at ?? 0).getTime() - new Date(a.published_at ?? 0).getTime(),
    );

  useEffect(() => {
    if (!infinite || !sentinel.current) return;
    const ob = new IntersectionObserver(
      (e) => {
        if (e[0]?.isIntersecting && q.hasNextPage && !q.isFetchingNextPage) q.fetchNextPage();
      },
      { root: boxRef.current, rootMargin: "120px" },
    );
    ob.observe(sentinel.current);
    return () => ob.disconnect();
  }, [infinite, q.hasNextPage, q.isFetchingNextPage, q]);

  return (
    <div
      ref={boxRef}
      aria-label="Latest headlines"
      tabIndex={0}
      className={
        drawer
          ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 [scrollbar-width:thin]"
          : "mt-2 max-h-[460px] overflow-y-auto pr-1 [scrollbar-width:thin]"
      }
    >
      <ul className={drawer ? "divide-y divide-border" : "space-y-2"}>
        {items.map((p, index) => (
          <li key={p.id} className={drawer ? "py-4" : "border-l-2 border-border pl-2.5"}>
            <Link
              to="/news/$slug"
              params={{ slug: p.slug }}
              onClick={onNavigate}
              className={
                drawer
                  ? "group grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3"
                  : "group block"
              }
            >
              <div className="min-w-0">
                {drawer && (
                  <span className="mb-1 block font-sans text-[10px] font-bold text-brand">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                )}
                <p
                  suppressHydrationWarning
                  className="text-[10px] uppercase tracking-wider text-muted-foreground"
                >
                  {fmtDate(p.published_at)}
                </p>
                <p
                  className={
                    drawer
                      ? "mt-1 font-headline text-lg font-semibold leading-snug group-hover:text-brand"
                      : "mt-0.5 line-clamp-2 font-serif text-xs font-semibold leading-snug group-hover:underline"
                  }
                >
                  {p.title}
                </p>
              </div>
              {drawer && (
                <ArrowUpRight
                  aria-hidden
                  className="mt-5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-brand"
                />
              )}
            </Link>
          </li>
        ))}
      </ul>
      {infinite && (
        <div
          ref={sentinel}
          className="py-3 text-center text-[10px] uppercase tracking-wider text-muted-foreground"
        >
          {mounted && (q.isFetchingNextPage || q.isLoading) ? (
            <Loader2
              aria-label="Loading older headlines"
              className="mx-auto h-4 w-4 animate-spin"
            />
          ) : q.isError ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => (q.hasNextPage ? q.fetchNextPage() : q.refetch())}
            >
              Try loading headlines again
            </Button>
          ) : q.hasNextPage === false ? (
            items.length === 0 ? (
              "No published stories yet."
            ) : (
              "You have reached the earliest stories"
            )
          ) : null}
        </div>
      )}
      {!infinite && items.length === 0 && (
        <p className="py-3 text-center text-[11px] text-muted-foreground">
          No published stories yet.
        </p>
      )}
    </div>
  );
}
