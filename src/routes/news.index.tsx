import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowRight,
  ChartColumn,
  Clock,
  Flame,
  Lightbulb,
  Newspaper,
  Quote,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { NewsMasthead, FORMAT_FILTERS } from "@/components/news/NewsMasthead";
import { TradingViewTicker } from "@/components/news/TradingViewTicker";
import { BreakingTicker } from "@/components/news/BreakingTicker";
import { LatestUpdatesFeed } from "@/components/news/LatestUpdatesFeed";
import { BillionaireIndexRail } from "@/components/news/BillionaireIndex";
import { NewsFooter } from "@/components/site/NewsFooter";
import { fetchPublishedFirestoreArticles } from "@/lib/firebase/news";
import { listPublishedPosts } from "@/lib/news-posts.functions";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { storyByline } from "@/lib/public-story";
import { categoryLabel } from "@/lib/news-categories";
import { detectPlaces, placeLabel } from "@/lib/news-geography";
import { breakingLive, planShelves } from "@/lib/front-page";
import type { PublicListPost } from "@/lib/public-news/snapshot";

export const Route = createFileRoute("/news/")({
  head: () => ({
    meta: [{ property: "og:url", content: "https://mwenendoafrica.business/" }],
    links: [{ rel: "canonical", href: "https://mwenendoafrica.business/" }],
  }),
  loader: async () => {
    const serverNow = Date.now();
    try {
      const res = await listPublishedPosts({
        data: { limit: 60, surface: "news", sort: "recent" },
      });
      return { posts: res.posts ?? [], serverNow };
    } catch {
      return { posts: [], serverNow };
    }
  },
  component: NewsIndexPage,
});

const fmtShortDate = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "";

const fmtFullDate = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

function leadTeaser(excerpt: string | null | undefined) {
  if (!excerpt) return "";
  return (
    excerpt
      .split("\n")
      .map((s) => s.replace(/^[-*•\s]+/, "").trim())
      .find(Boolean) ?? ""
  );
}

function matchesFormat(post: PublicListPost, format: string): boolean {
  const ct = (post.content_type ?? "").toLowerCase();
  const franchise = (post.franchise ?? "").toLowerCase();
  const placements = (post.placements ?? []).map((p) => p.toLowerCase());
  const tags = (post.tags ?? []).map((t) => t.toLowerCase());
  const text = `${post.title} ${post.excerpt ?? ""}`.toLowerCase();

  switch (format) {
    case "breaking":
      return (
        breakingLive(post) ||
        ct.includes("breaking") ||
        placements.includes("breaking") ||
        tags.includes("breaking")
      );
    case "explainer":
      return (
        ct === "explainer" ||
        franchise.includes("explainer") ||
        tags.some((t) => t.includes("explainer")) ||
        /\b(explained|how\s+kenya|how\s+africa|what\s+it\s+means|guide\s+to|why\s+your|inside\s+the)\b/i.test(
          text,
        )
      );
    case "analysis":
      return (
        ct === "analysis" ||
        franchise.includes("analysis") ||
        tags.some((t) => t.includes("analysis")) ||
        /\b(outlook|reforms?|strategy|debt|fiscal|monetary|shareholder|results|deficit|pressure|shift)\b/i.test(
          text,
        )
      );
    case "opinion":
      return (
        ct === "opinion" ||
        ct === "editorial" ||
        ct === "commentary" ||
        franchise.includes("opinion") ||
        tags.some((t) => t.includes("opinion") || t.includes("editorial")) ||
        /\b(debate|crisis|question|warning|stakes|challenge|reform|risk)\b/i.test(text)
      );
    case "fact-check":
      return (
        ct === "fact-check" ||
        ct === "fact_check" ||
        franchise.includes("fact") ||
        tags.some((t) => t.includes("fact")) ||
        /\b(fact-?check|audit|claim|verify|verified|shortfall|audit|court|regulator|probe)\b/i.test(
          text,
        )
      );
    default:
      return false;
  }
}

function matchesCountry(post: PublicListPost, placeSlug: string): boolean {
  const geos = (post.geographies ?? []).map((g) => g.toLowerCase());
  if (geos.includes(placeSlug)) return true;
  if (post.geo_scope && post.geo_scope.toLowerCase() === placeSlug) return true;
  const detected = detectPlaces(`${post.title} ${post.excerpt ?? ""}`, 4);
  return detected.includes(placeSlug);
}

const PILLAR_ROW_1 = [
  { slug: "african-business", label: "Corporate Watch" },
  { slug: "african-markets", label: "African Markets" },
  { slug: "african-economy", label: "African Economy" },
] as const;

const PILLAR_ROW_2 = [
  { slug: "african-entrepreneurs", label: "African Entrepreneurs" },
  { slug: "african-billionaires", label: "African Billionaires" },
  { slug: "african-current-affairs", label: "African Current Affairs" },
] as const;

const SHELF_META = [
  { key: "explainer", title: "Explainer", icon: Lightbulb },
  { key: "analysis", title: "Analysis", icon: ChartColumn },
  { key: "opinion", title: "Opinion", icon: Quote },
  { key: "fact-check", title: "Fact-Check", icon: ShieldCheck },
] as const;

function NewsIndexPage() {
  const loaderData = Route.useLoaderData();
  const listFn = useServerFn(listPublishedPosts);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [activeFormat, setActiveFormat] = useState<string | null>(null);
  const [activeCountry, setActiveCountry] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["news-front-page"],
    queryFn: async () => {
      const res = await listFn({
        data: { limit: 60, surface: "news", sort: "recent" },
      });
      return { posts: res.posts ?? [] };
    },
    initialData: loaderData,
  });

  const firestoreArticlesQuery = useQuery({
    queryKey: ["firebase-articles"],
    queryFn: () => fetchPublishedFirestoreArticles(60),
    enabled: mounted,
  });

  const posts = useMemo(() => {
    const remote = (firestoreArticlesQuery.data ?? []) as PublicListPost[];
    const base = (data?.posts ?? []) as PublicListPost[];
    if (remote.length === 0) return base;
    const seen = new Set(remote.map((p) => p.slug));
    return [...remote, ...base.filter((p) => !seen.has(p.slug))];
  }, [firestoreArticlesQuery.data, data?.posts]);
  const breakingNow = mounted ? undefined : loaderData?.serverNow;
  const breakingPosts = posts.filter((p) => breakingLive(p, breakingNow));

  const isFiltered = Boolean(search.trim() || activeCategory || activeFormat || activeCountry);

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return posts.filter((p) => {
      if (activeCategory && p.category !== activeCategory) return false;
      if (activeFormat && !matchesFormat(p, activeFormat)) return false;
      if (activeCountry && !matchesCountry(p, activeCountry)) return false;
      if (
        q &&
        !`${p.title} ${p.excerpt ?? ""} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [posts, search, activeCategory, activeFormat, activeCountry]);

  // Unfiltered front-page story allocation
  const leadPost = posts[0];
  const alsoReadPosts = posts.slice(1, 3);
  const latestRailInitial = posts.slice(0, 12);
  const trendingPosts = useMemo(() => {
    const prioritySorted = [...posts]
      .filter((p) => p.id !== leadPost?.id)
      .sort(
        (a, b) =>
          (b.priority ?? 0) - (a.priority ?? 0) ||
          (b.published_at ?? "").localeCompare(a.published_at ?? ""),
      );
    return prioritySorted.slice(0, 5);
  }, [posts, leadPost?.id]);

  const mostReadPosts = useMemo(() => posts.slice(5, 11), [posts]);

  const shelves = useMemo(() => {
    const taken = [leadPost, ...alsoReadPosts];
    const buildItems = (format: string) => {
      const matched = posts.filter((p) => matchesFormat(p, format));
      const matchedIds = new Set(matched.map((p) => p.id));
      return [...matched, ...posts.filter((p) => !matchedIds.has(p.id))];
    };
    return planShelves(taken, [
      { key: "explainer", items: buildItems("explainer"), take: 4 },
      { key: "analysis", items: buildItems("analysis"), take: 4 },
      { key: "opinion", items: buildItems("opinion"), take: 4 },
      { key: "fact-check", items: buildItems("fact-check"), take: 4 },
    ]);
  }, [posts, leadPost, alsoReadPosts]);

  const pillarStories = useMemo(() => {
    const map: Record<string, PublicListPost[]> = {};
    for (const pillar of [...PILLAR_ROW_1, ...PILLAR_ROW_2]) {
      map[pillar.slug] = posts.filter((p) => p.category === pillar.slug).slice(0, 4);
    }
    return map;
  }, [posts]);

  const resetAll = () => {
    setSearch("");
    setActiveCategory(null);
    setActiveFormat(null);
    setActiveCountry(null);
  };

  return (
    <div className="min-h-screen bg-background">
      <NewsMasthead
        search={search}
        onSearchChange={setSearch}
        activeCategory={activeCategory}
        onSelectCategory={(slug) => {
          setActiveCategory(slug);
        }}
        activeFormat={activeFormat}
        onSelectFormat={(slug) => {
          setActiveFormat(slug);
        }}
        activeCountry={activeCountry}
        onSelectCountry={(slug) => {
          setActiveCountry(slug);
        }}
        onResetAll={resetAll}
      />

      <TradingViewTicker />
      {breakingPosts.length > 0 && <BreakingTicker items={breakingPosts} now={breakingNow} />}

      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)]">
          {/* Left Sticky Editorial Rail */}
          <aside className="order-2 space-y-6 lg:order-1 lg:sticky lg:top-20 lg:max-h-[calc(100vh-5rem)] lg:self-start lg:overflow-y-auto lg:pr-1 [scrollbar-width:thin]">
            {/* Latest updates */}
            <div className="hidden lg:block">
              <div className="rounded-md border border-border bg-card p-3 shadow-sm">
                <div className="flex items-center gap-1.5 border-b border-border pb-1.5">
                  <Clock className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  <h2 className="m-0 font-serif text-[11px] font-black uppercase tracking-wider">
                    Latest updates
                  </h2>
                </div>
                <LatestUpdatesFeed
                  initial={latestRailInitial}
                  fmtDate={fmtShortDate}
                  infinite={true}
                  variant="rail"
                />
              </div>
            </div>

            {/* Trending now */}
            {trendingPosts.length > 0 && (
              <div className="rounded-md border border-border bg-card p-3 shadow-sm">
                <div className="flex items-center gap-1.5 border-b border-border pb-1.5">
                  <Flame className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  <h2 className="m-0 font-serif text-[11px] font-black uppercase tracking-wider">
                    Trending now
                  </h2>
                </div>
                <ol className="mt-2 space-y-3">
                  {trendingPosts.map((story, i) => (
                    <li key={story.id} className="flex items-start gap-2.5">
                      <span className="font-serif text-lg font-black leading-none text-brand/70 tabular-nums">
                        {i + 1}
                      </span>
                      <Link
                        to="/news/$slug"
                        params={{ slug: story.slug }}
                        className="group min-w-0 flex-1"
                      >
                        <p className="line-clamp-3 font-serif text-[13px] font-bold leading-snug group-hover:underline">
                          {story.title}
                        </p>
                        <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                          {categoryLabel(story.category)} · {fmtShortDate(story.published_at)}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Billionaire Index Rail */}
            <BillionaireIndexRail />

            {/* Most read */}
            {mostReadPosts.length > 0 && (
              <div className="rounded-md border border-border bg-card p-3 shadow-sm">
                <div className="flex items-center gap-1.5 border-b border-border pb-1.5">
                  <TrendingUp className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  <h2 className="m-0 font-serif text-[11px] font-black uppercase tracking-wider">
                    Most read
                  </h2>
                </div>
                <ul className="mt-2 space-y-2.5">
                  {mostReadPosts.map((story) => (
                    <li key={story.id}>
                      <Link
                        to="/news/$slug"
                        params={{ slug: story.slug }}
                        className="group flex items-start gap-2"
                      >
                        <div className="h-10 w-12 shrink-0 overflow-hidden bg-muted">
                          {story.cover_image_url ? (
                            <img
                              src={displayNewsMediaUrl(story.cover_image_url)}
                              alt={story.title}
                              className="h-full w-full object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-muted-foreground">
                              <Newspaper className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <p className="min-w-0 line-clamp-2 font-serif text-xs font-semibold leading-snug group-hover:underline">
                          {story.title}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>

          {/* Main Front-Page Content */}
          <section className="order-1 min-w-0 space-y-10 lg:order-2">
            {isFiltered ? (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-brand pb-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-brand">
                      Filtered Edition · {filteredPosts.length}{" "}
                      {filteredPosts.length === 1 ? "story" : "stories"}
                    </p>
                    <h1 className="mt-0.5 font-serif text-2xl font-black sm:text-3xl">
                      {[
                        activeCategory ? categoryLabel(activeCategory) : null,
                        activeFormat
                          ? (FORMAT_FILTERS.find((f) => f.slug === activeFormat)?.label ??
                            activeFormat)
                          : null,
                        activeCountry ? placeLabel(activeCountry) : null,
                        search.trim() ? `“${search.trim()}”` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </h1>
                  </div>
                  <div className="flex items-center gap-3">
                    {activeCategory && (
                      <Link
                        to="/news/category/$category"
                        params={{ category: activeCategory }}
                        className="text-xs font-bold uppercase tracking-wider text-brand hover:underline"
                      >
                        Full {categoryLabel(activeCategory)} section →
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={resetAll}
                      className="rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-semibold hover:border-brand hover:text-brand"
                    >
                      Back to Today
                    </button>
                  </div>
                </div>

                {filteredPosts.length === 0 ? (
                  <div className="rounded-lg border border-border bg-card p-10 text-center">
                    <p className="font-serif text-xl font-bold">No matching stories found</p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Try clearing a filter or broadening your search query.
                    </p>
                    <button
                      type="button"
                      onClick={resetAll}
                      className="mt-4 inline-flex items-center rounded-md bg-brand px-4 py-2 text-xs font-bold uppercase tracking-wider text-brand-foreground"
                    >
                      Reset filters
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredPosts.map((story) => (
                      <article key={story.id} className="group">
                        <Link to="/news/$slug" params={{ slug: story.slug }} className="block">
                          <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
                            {story.cover_image_url && (
                              <img
                                src={displayNewsMediaUrl(story.cover_image_url)}
                                alt={story.title}
                                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                                loading="lazy"
                                decoding="async"
                              />
                            )}
                          </div>
                          <h3 className="mt-2.5 line-clamp-3 font-serif text-[17px] font-bold leading-snug tracking-tight group-hover:underline">
                            {story.title}
                          </h3>
                          {story.excerpt && (
                            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                              {leadTeaser(story.excerpt)}
                            </p>
                          )}
                          <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            <span className="text-brand">{categoryLabel(story.category)}</span> ·{" "}
                            {fmtShortDate(story.published_at)}
                          </p>
                        </Link>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Lead Story + Also Read */}
                {leadPost ? (
                  <div>
                    <div className="mb-3 flex items-center gap-2 border-b-2 border-brand pb-1.5">
                      <span className="bg-brand px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-brand-foreground">
                        Lead story
                      </span>
                      <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Today&apos;s lead
                      </span>
                    </div>

                    <div className="grid gap-6 md:grid-cols-3">
                      {/* Primary Hero Story */}
                      <article className="md:col-span-2">
                        <Link
                          to="/news/$slug"
                          params={{ slug: leadPost.slug }}
                          className="group block"
                        >
                          <div className="relative">
                            <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
                              {leadPost.cover_image_url && (
                                <img
                                  src={displayNewsMediaUrl(leadPost.cover_image_url)}
                                  alt={leadPost.title}
                                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                                />
                              )}
                            </div>
                          </div>
                          <div className="mt-4">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-brand">
                              {categoryLabel(leadPost.category)}
                            </p>
                            <h1 className="mt-1 font-serif text-3xl font-black leading-tight tracking-tight group-hover:underline sm:text-4xl">
                              {leadPost.title}
                            </h1>
                            {leadPost.excerpt && (
                              <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
                                {leadTeaser(leadPost.excerpt)}
                              </p>
                            )}
                            <p className="mt-3 text-xs text-muted-foreground">
                              By {storyByline(leadPost.author_name, leadPost.category)} ·{" "}
                              {fmtFullDate(leadPost.published_at)}
                            </p>
                            <span className="mt-4 inline-flex items-center gap-2 rounded-md bg-brand px-4 py-2 text-xs font-bold uppercase tracking-wider text-brand-foreground transition group-hover:bg-brand/90">
                              Read the full story
                              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          </div>
                        </Link>
                      </article>

                      {/* Also Read Stack */}
                      <div className="space-y-5 md:border-l md:border-border md:pl-6">
                        <h2 className="font-serif text-xs font-black uppercase tracking-[0.14em] text-brand">
                          ALSO READ
                        </h2>
                        {alsoReadPosts.map((story) => (
                          <article key={story.id} className="relative">
                            <Link
                              to="/news/$slug"
                              params={{ slug: story.slug }}
                              className="group block"
                            >
                              <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
                                {story.cover_image_url && (
                                  <img
                                    src={displayNewsMediaUrl(story.cover_image_url)}
                                    alt={story.title}
                                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                                    loading="lazy"
                                    decoding="async"
                                  />
                                )}
                              </div>
                              <h3 className="mt-2 line-clamp-3 font-serif text-base font-bold leading-tight group-hover:underline">
                                {story.title}
                              </h3>
                              <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                <span className="text-brand">{categoryLabel(story.category)}</span>{" "}
                                · {fmtShortDate(story.published_at)}
                              </p>
                            </Link>
                          </article>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border bg-card p-8 text-center sm:p-12">
                    <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand">
                      Fresh Edition
                    </p>
                    <h1 className="mt-2 font-serif text-2xl font-black tracking-tight sm:text-3xl">
                      No stories published yet
                    </h1>
                    <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
                      The newsroom edition is clean and ready for new reporting. Open the Newsroom
                      CMS to file or commission your next lead.
                    </p>
                  </div>
                )}

                {/* Mobile Latest Headlines */}
                {posts.length > 0 && (
                  <section className="rounded-lg border border-border bg-card p-4 shadow-sm lg:hidden">
                    <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                      <h2 className="inline-flex items-center gap-2 font-serif text-sm font-black uppercase tracking-[0.14em]">
                        <Clock className="h-4 w-4 text-brand" aria-hidden="true" />
                        Latest headlines
                      </h2>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {posts.slice(0, 6).map((story) => (
                        <Link
                          key={story.id}
                          to="/news/$slug"
                          params={{ slug: story.slug }}
                          className="group block border-l-2 border-border pl-2.5"
                        >
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {fmtShortDate(story.published_at)}
                          </p>
                          <p className="mt-0.5 line-clamp-2 font-serif text-sm font-bold leading-snug group-hover:underline">
                            {story.title}
                          </p>
                        </Link>
                      ))}
                    </div>
                  </section>
                )}

                {/* 4 Editorial Format Shelves: Explainer, Analysis, Opinion, Fact-Check */}
                {SHELF_META.map(({ key, title, icon: Icon }) => {
                  const items = shelves[key] ?? [];
                  if (!items.length) return null;
                  return (
                    <section key={key} className="border-t-2 border-foreground/90 pt-5">
                      <div className="mb-4 flex items-center justify-between gap-2">
                        <h2 className="inline-flex items-center gap-2 font-serif text-lg font-black uppercase tracking-tight">
                          <span aria-hidden="true" className="h-5 w-1 bg-brand" />
                          <Icon className="h-4 w-4 text-brand" aria-hidden="true" />
                          {title}
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveFormat(key)}
                          className="text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-brand"
                        >
                          View all →
                        </button>
                      </div>
                      <div className="grid gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
                        {items.map((story) => (
                          <article key={story.id} className="relative">
                            <Link
                              to="/news/$slug"
                              params={{ slug: story.slug }}
                              className="group block"
                            >
                              <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
                                {story.cover_image_url && (
                                  <img
                                    src={displayNewsMediaUrl(story.cover_image_url)}
                                    alt={story.title}
                                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                                    loading="lazy"
                                    decoding="async"
                                  />
                                )}
                              </div>
                              <h3 className="mt-2.5 line-clamp-3 font-serif text-[17px] font-bold leading-snug tracking-tight group-hover:underline">
                                {story.title}
                              </h3>
                              <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                <span className="text-brand">{categoryLabel(story.category)}</span>{" "}
                                · {fmtShortDate(story.published_at)}
                              </p>
                            </Link>
                          </article>
                        ))}
                      </div>
                    </section>
                  );
                })}

                {/* Pillar Showcase Grids (Row 1 + Row 2) */}
                {[PILLAR_ROW_1, PILLAR_ROW_2].map((row, rowIdx) => (
                  <section key={rowIdx} className="border-t-2 border-foreground/90 pt-5">
                    <div className="grid gap-x-6 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
                      {row.map((pillar) => {
                        const list = pillarStories[pillar.slug] ?? [];
                        const top = list[0];
                        const rest = list.slice(1, 4);
                        return (
                          <div key={pillar.slug} className="min-w-0">
                            <div className="mb-3 flex items-center justify-between gap-2 border-b border-foreground/80 pb-1.5">
                              <h2 className="m-0">
                                <Link
                                  to="/news/category/$category"
                                  params={{ category: pillar.slug }}
                                  className="inline-flex min-w-0 items-center gap-2 text-left hover:text-brand"
                                >
                                  <span aria-hidden="true" className="h-3 w-1 shrink-0 bg-brand" />
                                  <span className="truncate font-serif text-[11px] font-black uppercase tracking-[0.12em]">
                                    {pillar.label}
                                  </span>
                                </Link>
                              </h2>
                              <Link
                                to="/news/category/$category"
                                params={{ category: pillar.slug }}
                                className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-brand"
                              >
                                More →
                              </Link>
                            </div>

                            {top ? (
                              <>
                                <article className="relative">
                                  <Link
                                    to="/news/$slug"
                                    params={{ slug: top.slug }}
                                    className="group block"
                                  >
                                    <div className="aspect-[16/9] w-full overflow-hidden bg-muted">
                                      {top.cover_image_url && (
                                        <img
                                          src={displayNewsMediaUrl(top.cover_image_url)}
                                          alt={top.title}
                                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      )}
                                    </div>
                                    <h3 className="mt-2.5 line-clamp-3 font-serif text-[17px] font-bold leading-snug tracking-tight group-hover:underline">
                                      {top.title}
                                    </h3>
                                    <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                      <span className="text-brand">{pillar.label}</span> ·{" "}
                                      {fmtShortDate(top.published_at)}
                                    </p>
                                  </Link>
                                </article>

                                {rest.length > 0 && (
                                  <ul className="mt-3 space-y-3">
                                    {rest.map((item) => (
                                      <li key={item.id} className="border-t border-border/60 pt-3">
                                        <div className="relative">
                                          <Link
                                            to="/news/$slug"
                                            params={{ slug: item.slug }}
                                            className="group flex gap-3"
                                          >
                                            <div className="h-16 w-20 shrink-0 overflow-hidden bg-muted">
                                              {item.cover_image_url && (
                                                <img
                                                  src={displayNewsMediaUrl(item.cover_image_url)}
                                                  alt={item.title}
                                                  className="h-full w-full object-cover"
                                                  loading="lazy"
                                                  decoding="async"
                                                />
                                              )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                              <h3 className="line-clamp-3 font-serif text-sm font-bold leading-snug group-hover:underline">
                                                {item.title}
                                              </h3>
                                              <p className="mt-1 text-[11px] uppercase tracking-wider text-muted-foreground">
                                                {pillar.label} · {fmtShortDate(item.published_at)}
                                              </p>
                                            </div>
                                          </Link>
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </>
                            ) : (
                              <p className="py-4 text-xs text-muted-foreground">
                                Latest {pillar.label} dispatches coming soon.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </>
            )}
          </section>
        </div>
      </div>

      <NewsFooter />
    </div>
  );
}
