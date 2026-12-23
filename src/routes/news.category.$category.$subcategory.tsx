import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listPublishedPosts } from "@/lib/news-posts.functions";
import { SectionStories } from "@/components/news/SectionStories";
import { NewsMasthead } from "@/components/news/NewsMasthead";
import { NewsFooter } from "@/components/site/NewsFooter";
import { categoryLabel, resolveCategory } from "@/lib/news-categories";
import { sectionFor, sectionsFor } from "@/lib/news-taxonomy";

export const Route = createFileRoute("/news/category/$category/$subcategory")({
  loader: async ({ params }) => {
    try {
      const res = await listPublishedPosts({
        data: {
          category: params.category,
          section: params.subcategory,
          limit: 24,
          surface: "news",
          sort: "recent",
        },
      });
      return { posts: res.posts ?? [] };
    } catch {
      return { posts: [] };
    }
  },
  head: ({ params }) => {
    const catLabel = categoryLabel(params.category);
    const subLabel =
      sectionFor(params.category, params.subcategory)?.label ??
      params.subcategory.replace(/-/g, " ");
    return {
      meta: [
        { title: `${subLabel} · ${catLabel} — Mwenendo News` },
        {
          name: "description",
          content: `${subLabel} coverage and analysis under ${catLabel} from Mwenendo News.`,
        },
      ],
    };
  },
  component: SubcategoryPage,
});

function SubcategoryPage() {
  const params = Route.useParams();
  const loaderData = Route.useLoaderData();
  const listFn = useServerFn(listPublishedPosts);

  const { data } = useQuery({
    queryKey: ["subcategory-page", params.category, params.subcategory],
    queryFn: async () =>
      listFn({
        data: {
          category: params.category,
          section: params.subcategory,
          limit: 24,
          surface: "news",
          sort: "recent",
        },
      }),
    initialData: loaderData,
  });

  const posts = data?.posts ?? [];
  const cat = resolveCategory(params.category);
  const catLabel = cat?.label ?? categoryLabel(params.category);
  const allSections = sectionsFor(params.category);
  const currentSection = sectionFor(params.category, params.subcategory);
  const subLabel = currentSection?.label ?? params.subcategory.replace(/-/g, " ");

  return (
    <div className="min-h-screen bg-background">
      <NewsMasthead activeCategory={params.category} />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <nav className="mb-4 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <Link to="/news" className="hover:text-brand">
            News
          </Link>
          <span>/</span>
          <Link
            to="/news/category/$category"
            params={{ category: params.category }}
            className="hover:text-brand"
          >
            {catLabel}
          </Link>
          <span>/</span>
          <span className="text-foreground">{subLabel}</span>
        </nav>

        <p className="text-xs font-semibold uppercase tracking-widest text-brand">{catLabel}</p>
        <h1 className="mt-2 font-serif text-3xl font-bold sm:text-4xl">{subLabel}</h1>
        {currentSection?.intent && (
          <p className="mt-2 max-w-2xl text-muted-foreground">{currentSection.intent}</p>
        )}

        {allSections.length > 0 && (
          <nav aria-label={`${catLabel} subcategories`} className="mt-6">
            <ul className="flex flex-wrap gap-2">
              {allSections.map((s) => {
                const active = s.slug === params.subcategory;
                return (
                  <li key={s.slug}>
                    <Link
                      to="/news/category/$category/$subcategory"
                      params={{ category: params.category, subcategory: s.slug }}
                      className={`inline-flex min-h-9 items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "border-brand bg-brand text-brand-foreground"
                          : "border-border bg-background text-foreground hover:border-brand hover:text-brand"
                      }`}
                    >
                      {s.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}

        {posts.length > 0 ? (
          <SectionStories initial={posts} category={params.category} section={params.subcategory} />
        ) : (
          <div className="mt-8 rounded-xl border border-border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">
              No stories are currently filed under {subLabel}.
            </p>
            <Link
              to="/news/category/$category"
              params={{ category: params.category }}
              className="mt-4 inline-flex items-center rounded-md bg-brand px-4 py-2 text-xs font-bold uppercase tracking-wider text-brand-foreground"
            >
              Browse all {catLabel} stories
            </Link>
          </div>
        )}
      </main>

      <NewsFooter />
    </div>
  );
}
