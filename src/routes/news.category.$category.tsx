import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { listPublishedPosts } from "@/lib/news-posts.functions";
import { SectionStories } from "@/components/news/SectionStories";
import { BillionaireIndexPreview } from "@/components/news/BillionaireIndex";
import { NewsMasthead } from "@/components/news/NewsMasthead";
import { NewsFooter } from "@/components/site/NewsFooter";
import { fetchPublishedFirestoreArticles } from "@/lib/firebase/news";
import { categoryBlurb, categoryLabel, resolveCategory } from "@/lib/news-categories";
import { sectionsFor } from "@/lib/news-taxonomy";

export const Route = createFileRoute("/news/category/$category")({
  loader: async ({ params }) => {
    try {
      const res = await listPublishedPosts({
        data: { category: params.category, limit: 24, surface: "news", sort: "recent" },
      });
      return { posts: res.posts ?? [] };
    } catch {
      return { posts: [] };
    }
  },
  head: ({ params }) => ({
    meta: [
      { title: `${categoryLabel(params.category)} — Mwenendo News` },
      {
        name: "description",
        content:
          categoryBlurb(params.category) ||
          `Verified news, reporting, and analysis on ${categoryLabel(params.category)}.`,
      },
    ],
  }),
  component: CategoryPage,
});

function CategoryPage() {
  const params = Route.useParams();
  const loaderData = Route.useLoaderData();
  const listFn = useServerFn(listPublishedPosts);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const { data } = useQuery({
    queryKey: ["category-page", params.category],
    queryFn: async () =>
      listFn({
        data: { category: params.category, limit: 24, surface: "news", sort: "recent" },
      }),
    initialData: loaderData,
  });

  const firestoreArticlesQuery = useQuery({
    queryKey: ["firebase-articles"],
    queryFn: () => fetchPublishedFirestoreArticles(60),
    enabled: mounted,
  });

  const basePosts = data?.posts ?? [];
  const remotePosts = (firestoreArticlesQuery.data ?? []).filter(
    (p) => p.category === params.category,
  );
  const remoteSlugs = new Set(remotePosts.map((p) => p.slug));
  const posts = [...remotePosts, ...basePosts.filter((p) => !remoteSlugs.has(p.slug))];
  const cat = resolveCategory(params.category);
  const label = cat?.label ?? categoryLabel(params.category);
  const blurb = cat?.blurb || categoryBlurb(params.category);
  const sections = sectionsFor(params.category);

  return (
    <div className="min-h-screen bg-background">
      <NewsMasthead activeCategory={params.category} />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <Link
          to="/news"
          className="mb-6 inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-brand"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All news
        </Link>

        <p className="text-xs font-semibold uppercase tracking-widest text-brand">Mwenendo</p>
        <h1 className="mt-2 font-serif text-3xl font-bold sm:text-4xl">{label}</h1>
        {blurb && <p className="mt-2 max-w-2xl text-muted-foreground">{blurb}</p>}

        {sections.length > 0 && (
          <nav aria-label={`${label} subcategories`} className="mt-6">
            <ul className="flex flex-wrap gap-2">
              {sections.map((s) => (
                <li key={s.slug}>
                  <Link
                    to="/news/category/$category/$subcategory"
                    params={{ category: params.category, subcategory: s.slug }}
                    className="inline-flex min-h-9 items-center rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground transition hover:border-brand hover:text-brand"
                  >
                    {s.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {params.category === "african-billionaires" && <BillionaireIndexPreview />}

        {posts.length > 0 ? (
          <SectionStories initial={posts} category={params.category} />
        ) : (
          <div className="mt-8 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            No stories published in this section yet.
          </div>
        )}
      </main>

      <NewsFooter />
    </div>
  );
}
