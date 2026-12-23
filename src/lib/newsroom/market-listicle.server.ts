// The listicle article of an animated chart: saved as an ordinary story from the chart's own
// figures, and the address the chart's social posts carry once that story is live.
import { marketProjectSchema } from "./market-social";
import { draftMarketListicle } from "./market-listicle";
import { PODCAST_POST_SENT } from "./podcast-social";
import type { ChartArticle, ListicleInput } from "./market-listicle-input";
import type { ChartVideo } from "./chart-video";
import { cleanNewsMediaUrl } from "./media-url";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const ARTICLE_COLUMNS =
  "id, title, slug, status, excerpt, body, category, visibility, published_at";
const isLive = (post: Row | null) =>
  post !== null && post["status"] === "published" && (post["visibility"] ?? "public") === "public";

/** The article written from a chart, if there is one. */
export async function chartArticle(db: Db, chartId: string): Promise<ChartArticle | null> {
  const { data: chart } = await db
    .from("market_charts")
    .select("article_id")
    .eq("id", chartId)
    .maybeSingle();
  const articleId = (chart as { article_id?: string | null } | null)?.article_id;
  if (!articleId) return null;
  const { data: post } = await db
    .from("news_posts")
    .select(ARTICLE_COLUMNS)
    .eq("id", articleId)
    .maybeSingle();
  if (!post) return null;
  const p = post as Row;
  return {
    id: String(p["id"]),
    title: String(p["title"] ?? ""),
    slug: String(p["slug"] ?? ""),
    status: String(p["status"] ?? "draft"),
    excerpt: String(p["excerpt"] ?? ""),
    body: String(p["body"] ?? ""),
    category: String(p["category"] ?? ""),
    live: isLive(p),
  };
}

/** Where a chart's social posts send people: its listicle once that is live, otherwise the front page. */
export async function marketChartLink(db: Db, chartId: string): Promise<string> {
  const { absolutePublicUrl } = await import("@/lib/social-url");
  const home = absolutePublicUrl("/");
  const article = await chartArticle(db, chartId);
  if (!article?.live || !article.slug) return home;
  const { articleUrlForSlug } = await import("./publish-guard.server");
  const destination = articleUrlForSlug(article.slug);
  if (!destination) return home;
  const { distributionUrlFor } = await import("@/lib/shortlink.server");
  return distributionUrlFor({
    destinationUrl: destination,
    articleId: article.id,
    slug: article.slug,
    platform: null,
  });
}

/** Points every post of a chart that has not gone out at the chart's current link, first comment included. */
export async function relinkMarketChart(db: Db, chartId: string): Promise<number> {
  const { marketChartPosts } = await import("./market-social.server");
  const waiting = (await marketChartPosts(db, chartId)).filter(
    (r) => !PODCAST_POST_SENT.includes(String(r["status"])) && r["status"] !== "sending",
  );
  if (!waiting.length) return 0;
  const link = await marketChartLink(db, chartId);
  const { composeLinkComment } = await import("./autopost.server");
  let changed = 0;
  for (const row of waiting) {
    if (row["link_url"] === link) continue;
    const comment = row["link_in_comment"] === true;
    const { error } = await db
      .from("newsroom_social_queue")
      .update({
        link_url: link,
        ...(comment
          ? { comment_text: composeLinkComment(String(row["platform"]), link, "video") }
          : {}),
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", String(row["id"]));
    if (!error) changed++;
  }
  return changed;
}

const slugOf = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "") || "ranking";

/**
 * Saves the listicle as a draft story tied to its chart, or updates the draft already there.
 * `userDb` writes as the signed-in editor, so the newsroom's own rules for stories apply.
 * The picture uses the normal article-preview pipeline, independently of the video poster.
 */
export async function saveChartListicle(
  db: Db,
  userDb: Db,
  userId: string,
  input: ListicleInput,
): Promise<{ id: string; slug: string; created: boolean }> {
  const { data: found } = await db
    .from("market_charts")
    .select("id, project, poster_url, article_id")
    .eq("id", input.chart_id)
    .maybeSingle();
  const chart = found as {
    project?: unknown;
    poster_url?: string | null;
    article_id?: string | null;
  } | null;
  if (!chart) throw new Error("That chart is no longer saved.");
  const project = marketProjectSchema.parse(chart.project);
  const { data: existing } = chart.article_id
    ? await db
        .from("news_posts")
        .select("id, slug, status, cover_image_url, image_type, image_credit")
        .eq("id", chart.article_id)
        .maybeSingle()
    : { data: null };
  const current = existing as {
    id: string;
    slug: string;
    status: string;
    cover_image_url?: string | null;
    image_type?: string | null;
    image_credit?: string | null;
  } | null;
  if (current?.status === "published")
    throw new Error("This listicle is already live. Correct it in the article editor.");
  const articleId = current?.id ?? crypto.randomUUID();
  const drafted = draftMarketListicle(project);
  const { resolveTaxonomy } = await import("./taxonomy-gate");
  const { formatArticleBody } = await import("./format");
  const { reviewArticleBody } = await import("./prepublish-review");
  const source = (project.dataset.sourceName.split("·")[0] ?? project.dataset.sourceName).trim();
  // Filed by what the chart measures, not by the source's name ("World Bank" is not a banking story).
  const subject = `${input.title} ${project.dataset.title} ${project.dataset.metric}`.replaceAll(
    source,
    " ",
  );
  const { detectSectors } = await import("@/lib/news-sectors");
  const filed = resolveTaxonomy({
    category: input.category,
    text: subject,
    sectors: [detectSectors(subject, 1)[0] ?? "public-sector"],
  });
  const body = reviewArticleBody(formatArticleBody(input.body)).body;
  // Older drafts used the chart poster and this explicit credit. Retain genuine
  // editor pictures, but never recycle that legacy screenshot through the gallery.
  const needsPicture =
    !current?.cover_image_url ||
    current.cover_image_url === chart.poster_url ||
    current.image_credit?.startsWith("Mwenendo Data Focus,");
  let pictureFields = {};
  if (needsPicture) {
    const { loadSettings } = await import("./pipeline.server");
    await loadSettings();
    const { generateNewsroomCover, withManualImageGeneration, lastCoverBlock } =
      await import("./cover.server");
    const { withAiAllowed } = await import("./ai-intent.server");
    const cover = await withAiAllowed("Editor-requested listicle picture", () =>
      withManualImageGeneration(() =>
        generateNewsroomCover({
          ownerId: userId,
          storyId: articleId,
          headline: input.title,
          standfirst: input.excerpt,
          topic: input.category,
          purpose: "article-preview",
          articleBody: body,
          variant: "listicle-editorial",
        }),
      ),
    );
    if (!cover || cover.url === chart.poster_url)
      throw new Error(
        lastCoverBlock()?.message ??
          "The article picture could not be acquired. Your edits are unchanged; try again or attach a picture in the article editor.",
      );
    pictureFields = {
      cover_image_url: cover.url,
      cover_alt: cover.alt,
      image_type: "ai",
      image_caption: null,
      image_credit: null,
    };
  }
  const fields = {
    title: input.title,
    excerpt: input.excerpt,
    body,
    category: input.category,
    section: filed.section,
    subsection: filed.subsection,
    sectors: filed.sectors,
    content_type: "listicle",
    tags: drafted.tags,
    geo_scope: drafted.geoScope,
    so_what: drafted.questions.length ? { questions: drafted.questions } : null,
    ...pictureFields,
  };
  if (current) {
    const { error } = await userDb
      .from("news_posts")
      .update(fields as never)
      .eq("id", current.id);
    if (error) throw new Error(`The listicle could not be saved: ${error.message}`);
    return { id: current.id, slug: current.slug, created: false };
  }
  let slug = slugOf(input.title);
  const { data: taken } = await db.from("news_posts").select("id").eq("slug", slug).maybeSingle();
  if (taken) slug = `${slug.slice(0, 72)}-${crypto.randomUUID().slice(0, 6)}`;
  const { data: row, error } = await userDb
    .from("news_posts")
    .insert({
      id: articleId,
      user_id: userId,
      slug,
      status: "draft",
      surfaces: ["news"],
      author_name: "Mwenendo",
      ...fields,
    } as never)
    .select("id, slug")
    .single();
  if (error || !row)
    throw new Error(
      `The listicle could not be saved: ${error?.message ?? "no article was created"}`,
    );
  const made = row as { id: string; slug: string };
  await db
    .from("market_charts")
    .update({ article_id: made.id } as never)
    .eq("id", input.chart_id);
  return { id: made.id, slug: made.slug, created: true };
}

/**
 * The chart video a story page plays inside a chart's listicle: the newest cleared or published
 * video of the chart the article was written from. A chart changed since it was cleared has none.
 */
export async function chartVideoForArticle(db: Db, articleId: string): Promise<ChartVideo | null> {
  const { data } = await db
    .from("market_charts")
    .select("title, status, video_url, poster_url, shape:project->>shape")
    .eq("article_id", articleId)
    .neq("status", "draft")
    .not("video_url", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  const chart = ((data ?? []) as Row[])[0];
  const url = chart ? String(chart["video_url"] ?? "") : "";
  if (!chart || chart["status"] === "draft" || !/^https:\/\//i.test(url)) return null;
  const shape =
    chart["shape"] === "vertical" || chart["shape"] === "square" ? chart["shape"] : "wide";
  const poster =
    typeof chart["poster_url"] === "string" && chart["poster_url"]
      ? cleanNewsMediaUrl(chart["poster_url"])
      : null;
  return {
    url: cleanNewsMediaUrl(url),
    poster,
    shape,
    title: String(chart["title"] ?? "").trim() || "Mwenendo Data Focus",
  };
}

/** Forgets the saved public copy of a chart's live listicle, so a newly cleared video shows at once. */
export async function refreshChartArticle(db: Db, chartId: string): Promise<void> {
  const article = await chartArticle(db, chartId);
  if (!article?.live || !article.slug) return;
  const { forgetPublicArticle } = await import("@/lib/public-news/cache.server");
  await forgetPublicArticle(article.slug);
}
