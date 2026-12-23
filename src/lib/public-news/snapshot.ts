import snapshot from "./snapshot.json";

type Row = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  body: string;
  infographics: unknown;
  cover_image_url: string | null;
  cover_alt: string | null;
  image_caption: string | null;
  image_subject: string | null;
  image_credit: string | null;
  image_type: string | null;
  category: string;
  tags: string[];
  author_name: string | null;
  published_at: string | null;
  surfaces: string[];
  content_type: string;
  placements: string[];
  priority: number;
  visibility: string;
  extra_categories: string[];
  franchise: string | null;
  so_what: string | null;
  section: string | null;
  subsection: string | null;
  geo_scope: string | null;
  sectors: string[];
  geographies: string[];
  video_storage_path: string | null;
  video_thumbnail_path: string | null;
  video_duration_seconds: number | null;
  video_width: number | null;
  video_height: number | null;
  audio_storage_path: string | null;
  audio_duration_seconds: number | null;
  attribution_class: string | null;
  attribution_credits: unknown;
  original_label: string | null;
};
export type PublicListPost = Pick<
  Row,
  | "id"
  | "title"
  | "slug"
  | "excerpt"
  | "cover_image_url"
  | "category"
  | "tags"
  | "author_name"
  | "published_at"
  | "surfaces"
  | "content_type"
  | "placements"
  | "priority"
  | "visibility"
  | "extra_categories"
  | "franchise"
  | "so_what"
  | "section"
  | "subsection"
  | "geo_scope"
  | "sectors"
  | "geographies"
>;
export type PublicDetailPost = Pick<
  Row,
  | "id"
  | "title"
  | "slug"
  | "excerpt"
  | "body"
  | "infographics"
  | "cover_image_url"
  | "cover_alt"
  | "image_caption"
  | "image_subject"
  | "image_credit"
  | "image_type"
  | "category"
  | "tags"
  | "author_name"
  | "published_at"
  | "franchise"
  | "so_what"
  | "video_storage_path"
  | "video_thumbnail_path"
  | "video_duration_seconds"
  | "video_width"
  | "video_height"
  | "audio_storage_path"
  | "audio_duration_seconds"
  | "attribution_class"
  | "attribution_credits"
  | "original_label"
> & {
  video_url: string | null;
  video_poster_url: string | null;
  audio_url: string | null;
  chart_video?: import("@/lib/newsroom/chart-video").ChartVideo | null;
};
export type RelatedCard = Pick<
  Row,
  "id" | "slug" | "title" | "excerpt" | "cover_image_url" | "category" | "published_at"
>;
export type PublicListResult = { posts: PublicListPost[]; unavailable?: boolean };
export type PublicDetailResult = {
  post: PublicDetailPost | null;
  related: RelatedCard[];
  latest?: RelatedCard[];
  crossLinks?: { phrase: string; slug: string; title: string }[];
  redirectTo: string | null;
  audioReaderEnabled?: boolean;
  unavailable?: boolean;
};
export type ListFilter = {
  category?: string;
  section?: string;
  sector?: string;
  geography?: string;
  search?: string;
  surface?: string;
  before?: string;
  limit?: number;
  sort?: "priority" | "recent";
};
export type SnapshotPost = PublicListPost & PublicDetailPost;

export function filterSnapshot(
  rows: SnapshotPost[],
  filter: ListFilter,
  now = Date.now(),
): PublicListPost[] {
  return rows
    .filter((p) => p.visibility === "public" && p.published_at && Date.parse(p.published_at) <= now)
    .filter((p) => !filter.category || filter.category === "all" || p.category === filter.category)
    .filter((p) => !filter.section || p.section === filter.section)
    .filter((p) => !filter.sector || p.sectors?.includes(filter.sector))
    .filter((p) => !filter.geography || p.geographies?.includes(filter.geography))
    .filter((p) => !filter.surface || p.surfaces?.includes(filter.surface))
    .filter((p) => !filter.search || p.title.toLowerCase().includes(filter.search.toLowerCase()))
    .filter((p) => !filter.before || (p.published_at ?? "") < filter.before)
    .sort(
      (a, b) =>
        (filter.sort === "recent" ? 0 : (b.priority ?? 0) - (a.priority ?? 0)) ||
        (b.published_at ?? "").localeCompare(a.published_at ?? ""),
    )
    .slice(0, filter.limit ?? 30);
}

// The JSON is typed from its contents, which vary between captures.
function rows(): SnapshotPost[] {
  return snapshot.posts as unknown as SnapshotPost[];
}
export function savedList(filter: ListFilter): PublicListResult | undefined {
  return snapshot.capturedAt ? { posts: filterSnapshot(rows(), filter) } : undefined;
}
export function savedArticle(slug: string): PublicDetailResult | undefined {
  const posts = filterSnapshot(rows(), { sort: "recent", limit: rows().length });
  const post = rows().find((p) => p.slug === slug && posts.some((r) => r.id === p.id));
  if (!post) return undefined;
  return {
    post,
    related: posts.filter((p) => p.id !== post.id && p.category === post.category).slice(0, 6),
    latest: posts.filter((p) => p.id !== post.id).slice(0, 5),
    redirectTo: null,
    audioReaderEnabled: false,
  };
}
