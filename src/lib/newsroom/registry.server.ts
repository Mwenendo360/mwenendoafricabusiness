// The articles list: every article in one searchable, filterable table.
import { atLeast, boardColumn, type BoardColumn, type NewsroomRole } from "./roles";

export const REGISTRY_PAGE_SIZE = 25;

export type RegistryRow = {
  id: string;
  title: string;
  slug: string | null;
  excerpt: string | null;
  category: string | null;
  author_name: string | null;
  column: BoardColumn;
  words: number;
  mine: boolean;
  updated_at: string | null;
  published_at: string | null;
};
export type RegistryQuery = {
  q: string;
  stage: BoardColumn | "all";
  pillar: string;
  onlyMine: boolean;
  page: number;
};
export type RegistryData = { rows: RegistryRow[]; total: number; page: number; pageSize: number };

const COLS =
  "id, title, slug, excerpt, category, author_name, status, desk_stage, user_id, updated_at, published_at, body";

const countWords = (body: string | null) => (body ? (body.trim().match(/\S+/g)?.length ?? 0) : 0);

import snapshotData from "@/lib/public-news/snapshot.json";

/** Editors and above see every article; a writer sees only their own. */
export async function loadRegistry(
  userId: string,
  role: NewsroomRole,
  query: RegistryQuery,
): Promise<RegistryData> {
  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (!hasFirestoreAdmin()) {
    const term = (query.q ?? "").trim().toLowerCase();
    let posts =
      (
        snapshotData as {
          posts?: Array<{
            id: string;
            title: string;
            slug: string;
            excerpt: string | null;
            category: string | null;
            author_name: string | null;
            published_at: string | null;
            body: string | null;
          }>;
        }
      ).posts ?? [];
    if (query.pillar) {
      posts = posts.filter((p) => p.category === query.pillar);
    }
    if (term) {
      posts = posts.filter(
        (p) =>
          (p.title && p.title.toLowerCase().includes(term)) ||
          (p.slug && p.slug.toLowerCase().includes(term)) ||
          (p.author_name && p.author_name.toLowerCase().includes(term)),
      );
    }
    const total = posts.length;
    const from = query.page * REGISTRY_PAGE_SIZE;
    const paged = posts.slice(from, from + REGISTRY_PAGE_SIZE);
    return {
      total,
      page: query.page,
      pageSize: REGISTRY_PAGE_SIZE,
      rows: paged.map((r) => ({
        id: r.id,
        title: r.title,
        slug: r.slug,
        excerpt: r.excerpt,
        category: r.category,
        author_name: r.author_name,
        column: "published",
        words: countWords(r.body),
        mine: true,
        updated_at: r.published_at,
        published_at: r.published_at,
      })),
    };
  }

  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const own = query.onlyMine || !atLeast(role, "editor");
  let q = firestoreAdmin.from("news_posts").select(COLS, { count: "exact" });
  if (own) q = q.eq("user_id", userId);
  if (query.stage === "published" || query.stage === "scheduled") q = q.eq("status", query.stage);
  else if (query.stage === "ready") q = q.eq("status", "review");
  else if (query.stage === "in_work") q = q.eq("status", "draft").eq("desk_stage", "in_work");
  else if (query.stage === "draft") q = q.eq("status", "draft").neq("desk_stage", "in_work");
  if (query.pillar) q = q.eq("category", query.pillar);
  // Characters that mean something to the filter syntax are dropped from the search words.
  const term = query.q
    .replace(/[%_,()"\\*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (term) {
    const like = `"%${term}%"`;
    q = q.or(`title.ilike.${like},slug.ilike.${like},author_name.ilike.${like}`);
  }
  const from = query.page * REGISTRY_PAGE_SIZE;
  const { data, count, error } = await q
    .order("updated_at", { ascending: false })
    .range(from, from + REGISTRY_PAGE_SIZE - 1);
  if (error) throw new Error("The articles could not be loaded. Please try again.");
  const rows = (data ?? []) as unknown as Array<{
    id: string;
    title: string;
    slug: string | null;
    excerpt: string | null;
    category: string | null;
    author_name: string | null;
    status: string;
    desk_stage: string;
    user_id: string | null;
    updated_at: string | null;
    published_at: string | null;
    body: string | null;
  }>;
  return {
    total: count ?? rows.length,
    page: query.page,
    pageSize: REGISTRY_PAGE_SIZE,
    rows: rows.map((r) => ({
      id: r.id,
      title: r.title,
      slug: r.slug,
      excerpt: r.excerpt,
      category: r.category,
      author_name: r.author_name,
      column: boardColumn(r.status, r.desk_stage),
      words: countWords(r.body),
      mine: r.user_id === userId,
      updated_at: r.updated_at,
      published_at: r.published_at,
    })),
  };
}
