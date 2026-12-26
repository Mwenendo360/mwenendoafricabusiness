import { useEffect, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Bookmark, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { getPublishedPost } from "@/lib/news-posts.functions";
import { StoryBody } from "@/components/news/StoryBody";
import { StoryTags } from "@/components/news/StoryTags";
import { ArticleAudience } from "@/components/news/ArticleAudience";
import { ArticleAudio } from "@/components/news/ArticleAudio";
import { CiteThisStory } from "@/components/news/CiteThisStory";
import { NewsDisclaimer } from "@/components/news/NewsDisclaimer";
import { UpNextCard } from "@/components/news/UpNextCard";
import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";
import { ReaderAccountMenu } from "@/components/news/ReaderAccountMenu";
import { NewsFooter } from "@/components/site/NewsFooter";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import {
  fetchFirestoreArticleBySlug,
  listUserBookmarks,
  sanitizeSlug,
  toggleUserBookmark,
} from "@/lib/firebase/news";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { storyByline } from "@/lib/public-story";
import { categoryLabel } from "@/lib/news-categories";

export const Route = createFileRoute("/news/$slug")({
  loader: async ({ params }) => {
    try {
      const res = await getPublishedPost({ data: { slug: params.slug } });
      if (res.redirectTo) {
        throw redirect({
          to: "/news/$slug",
          params: { slug: res.redirectTo },
        });
      }
      return res;
    } catch (e) {
      if ((e as { isRedirect?: boolean })?.isRedirect) throw e;
      return {
        post: null,
        related: [],
        latest: [],
        crossLinks: [],
        chartVideo: null,
        redirectTo: null,
      };
    }
  },
  head: ({ loaderData, params }) => {
    const post = loaderData?.post;
    const slug = post?.slug || params.slug;
    const canonicalUrl = slug
      ? `https://mwenendoafrica.business/${slug}`
      : "https://mwenendoafrica.business/";
    return {
      meta: [
        { title: post ? `${post.title} — Mwenendo News` : "Story — Mwenendo News" },
        { name: "description", content: post?.excerpt?.split("\n")[0] || "" },
        { property: "og:type", content: "article" },
        { property: "og:url", content: canonicalUrl },
        { property: "og:title", content: post?.title || "" },
        { property: "og:description", content: post?.excerpt?.split("\n")[0] || "" },
        ...(post?.cover_image_url
          ? [{ property: "og:image", content: displayNewsMediaUrl(post.cover_image_url) }]
          : []),
      ],
      links: [{ rel: "canonical", href: canonicalUrl }],
    };
  },
  component: StoryPage,
});

function StoryPage() {
  const params = Route.useParams();
  const loaderData = Route.useLoaderData();
  const getFn = useServerFn(getPublishedPost);
  const queryClient = useQueryClient();
  const { user, authReady, signInWithGoogle } = useFirebaseAuth();
  const [progress, setProgress] = useState(0);
  const [savingBookmark, setSavingBookmark] = useState(false);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const { data } = useQuery({
    queryKey: ["story", params.slug],
    queryFn: async () => getFn({ data: { slug: params.slug } }),
    initialData: loaderData,
  });

  const firestorePostQuery = useQuery({
    queryKey: ["firebase-article", params.slug],
    queryFn: () => fetchFirestoreArticleBySlug(params.slug),
    enabled: mounted,
  });

  const bookmarksQuery = useQuery({
    queryKey: ["firebase-bookmarks", user?.uid],
    queryFn: () => listUserBookmarks(user!.uid),
    enabled: Boolean(authReady && user?.uid),
  });

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const total = doc.scrollHeight - doc.clientHeight;
      if (total <= 0) {
        setProgress(0);
        return;
      }
      setProgress(Math.min(100, Math.max(0, (window.scrollY / total) * 100)));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [params.slug]);

  const post = firestorePostQuery.data ?? data?.post;
  if (!post) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-24 text-center">
        <h1 className="font-serif text-3xl font-bold">Story Not Available</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          This story may have been updated, moved, or is temporarily unavailable.
        </p>
        <Link
          to="/news"
          className="mt-6 inline-flex items-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Return to Mwenendo News
        </Link>
      </main>
    );
  }

  const fmtDate = (d: string | null) =>
    d
      ? new Date(d).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
      : "";

  const highlights = (post.excerpt ?? "")
    .split("\n")
    .map((l) => l.replace(/^[-*•\s]+/, "").trim())
    .filter(Boolean);

  const cover = post.cover_image_url ? (
    <figure className="mt-6">
      <div className="relative aspect-video overflow-hidden rounded-2xl border border-border bg-muted">
        <img
          src={displayNewsMediaUrl(post.cover_image_url)}
          alt={post.cover_alt || post.title}
          className="h-full w-full object-cover"
          decoding="async"
        />
      </div>
      {(post.image_caption || post.image_credit || post.image_type === "ai") && (
        <figcaption className="mt-2 text-center text-xs leading-relaxed text-muted-foreground">
          {post.image_caption && <span>{post.image_caption} </span>}
          {post.image_type === "ai" ? (
            <span className="font-medium text-foreground/80">Photo: Mwenendo AI</span>
          ) : post.image_credit ? (
            <span className="font-medium text-foreground/80">
              Photo: {post.image_credit.replace(/^\s*Photo(?:\s*Credit)?\s*:\s*/i, "")}
            </span>
          ) : null}
        </figcaption>
      )}
    </figure>
  ) : null;

  const audienceItems = [...(data?.related ?? []), ...(data?.latest ?? [])];

  return (
    <div className="bg-background">
      {/* Reading progress bar */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-transparent" aria-hidden="true">
        <div
          className="h-full bg-primary transition-[width] duration-150"
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* Top Story Navigation */}
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 pt-3 sm:px-6 sm:pt-8">
        <Link
          to="/news"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All news
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={savingBookmark}
            onClick={async () => {
              setSavingBookmark(true);
              try {
                const activeUser = user ?? (await signInWithGoogle());
                if (!activeUser) return;
                const res = await toggleUserBookmark({
                  uid: activeUser.uid,
                  article: {
                    id: post.id,
                    slug: post.slug,
                    title: post.title,
                    category: post.category ?? "african-business",
                    cover_image_url: post.cover_image_url,
                  },
                });
                await queryClient.invalidateQueries({
                  queryKey: ["firebase-bookmarks", activeUser.uid],
                });
                toast.success(
                  res.saved ? "Story saved to your account." : "Removed from saved stories.",
                );
              } catch {
                toast.error("Could not update saved stories.");
              } finally {
                setSavingBookmark(false);
              }
            }}
            className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold uppercase tracking-wider transition ${
              (bookmarksQuery.data ?? []).some(
                (b) => b.articleId === sanitizeSlug(post.slug || post.id),
              )
                ? "border-brand bg-brand-soft text-brand"
                : "border-border text-foreground hover:border-brand hover:text-brand"
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {(bookmarksQuery.data ?? []).some(
                (b) => b.articleId === sanitizeSlug(post.slug || post.id),
              )
                ? "Saved"
                : "Save"}
            </span>
          </button>
          <AdminNewsroomLink />
          <ReaderAccountMenu />
        </div>
      </div>

      <article className="mx-auto max-w-3xl px-4 pb-12 pt-3 sm:px-6 sm:pt-6">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {post.category && categoryLabel(post.category) && (
            <Link to="/news/category/$category" params={{ category: post.category }}>
              <span className="inline-flex items-center rounded-md border border-transparent bg-secondary px-2.5 py-0.5 text-xs font-semibold uppercase text-secondary-foreground transition-colors hover:bg-primary hover:text-primary-foreground">
                {categoryLabel(post.category)}
              </span>
            </Link>
          )}
          <time dateTime={post.published_at ?? undefined} className="text-muted-foreground">
            {fmtDate(post.published_at)}
          </time>
          <span className="text-muted-foreground">
            · By{" "}
            <Link
              to="/news/about"
              hash="newsroom"
              className="hover:text-foreground hover:underline"
            >
              {storyByline(post.author_name, post.category)}
            </Link>
          </span>
        </div>

        <h1 className="mt-3 font-headline text-[2rem] font-normal leading-[1.12] tracking-[-0.01em] text-foreground sm:mt-4 sm:text-[2.75rem] lg:text-[3.25rem]">
          {post.title}
        </h1>

        {highlights.length > 0 && (
          <section
            className="mt-4 rounded-xl border border-border bg-muted/40 px-4 py-3.5 sm:mt-6 sm:px-6 sm:py-5"
            aria-labelledby="key-highlights"
          >
            <h2
              id="key-highlights"
              className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-foreground"
            >
              <CheckCircle2 className="h-4 w-4 text-brand-accent" aria-hidden="true" />
              Key Highlights
            </h2>
            <ul className="mt-3 space-y-2.5">
              {highlights.map((h, i) => (
                <li
                  key={i}
                  className="flex gap-3 font-article text-[18px] leading-[1.55] text-foreground/85 sm:text-[20px]"
                >
                  <span
                    className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <span className="max-w-[64ch] text-pretty">{h}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <ArticleAudio
          title={post.title}
          excerpt={post.excerpt}
          body={post.body}
          author={post.author_name}
          className="mt-5"
        />

        <StoryBody
          slug={params.slug}
          body={post.body}
          infographics={post.infographics}
          related={data?.related}
          latest={data?.latest}
          crossLinks={data?.crossLinks}
          cover={cover}
          chartVideo={data?.chartVideo}
        />

        <StoryTags tags={post.tags} className="mt-8" />

        <ArticleAudience items={audienceItems} currentSlug={params.slug} />

        <CiteThisStory
          title={post.title}
          slug={post.slug}
          publishedAt={post.published_at}
          author={post.author_name}
          className="mt-6"
        />

        <NewsDisclaimer imageType={post.image_type} className="mt-6" />
      </article>

      <UpNextCard
        currentSlug={params.slug}
        related={data?.related ?? []}
        latest={data?.latest ?? []}
      />

      <NewsFooter />
    </div>
  );
}
