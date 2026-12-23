import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "@/lib/firebase/client";
import type { PublicDetailPost, PublicListPost } from "@/lib/public-news/snapshot";
import { normalizeCategory } from "@/lib/news-categories";

export type BookmarkItem = {
  id: string;
  uid: string;
  articleId: string;
  slug: string;
  title: string;
  category: string;
  coverImageUrl: string | null;
};

const VALID_PILLARS = new Set([
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
]);

export function sanitizeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
  return cleaned.length >= 2 ? cleaned : `story-${Date.now()}`;
}

function normalizePillar(category: string | null | undefined): string {
  const norm = normalizeCategory(category ?? "", "african-business");
  return VALID_PILLARS.has(norm) ? norm : "african-business";
}

export async function fetchPublishedFirestoreArticles(max = 60): Promise<PublicListPost[]> {
  const path = "articles";
  try {
    const q = query(
      collection(db, path),
      where("status", "==", "published"),
      where("visibility", "==", "public"),
      limit(Math.min(max, 60)),
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title ?? ""),
        slug: String(data.slug ?? d.id),
        excerpt: (data.excerpt as string | null) ?? null,
        cover_image_url: (data.cover_image_url as string | null) ?? null,
        category: String(data.category ?? "african-business"),
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
        author_name: (data.author_name as string | null) ?? "Mwenendo Desk",
        published_at: String(data.published_at ?? new Date().toISOString()),
        surfaces: Array.isArray(data.surfaces) ? data.surfaces.map(String) : ["news"],
        content_type: String(data.content_type ?? "article"),
        placements: [],
        priority: typeof data.priority === "number" ? data.priority : 3,
        visibility: "public",
        extra_categories: [],
        franchise: null,
        so_what: null,
        section: (data.section as string | null) ?? null,
        subsection: null,
        geo_scope: null,
        sectors: [],
        geographies: Array.isArray(data.geographies) ? data.geographies.map(String) : [],
      } as unknown as PublicListPost;
    });

    rows.sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));
    return rows;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchFirestoreArticleBySlug(slug: string): Promise<PublicDetailPost | null> {
  const path = "articles";
  try {
    const q = query(
      collection(db, path),
      where("status", "==", "published"),
      where("visibility", "==", "public"),
      where("slug", "==", slug),
      limit(1),
    );
    const snap = await getDocs(q);
    const d = snap.docs[0];
    if (!d) return null;
    const data = d.data();
    return {
      id: d.id,
      title: String(data.title ?? ""),
      slug: String(data.slug ?? d.id),
      excerpt: (data.excerpt as string | null) ?? null,
      body: String(data.body ?? ""),
      infographics: null,
      cover_image_url: (data.cover_image_url as string | null) ?? null,
      cover_alt: (data.cover_alt as string | null) ?? null,
      image_caption: (data.image_caption as string | null) ?? null,
      image_subject: null,
      image_credit: (data.image_credit as string | null) ?? null,
      image_type: (data.image_type as "ai" | "photo" | "collage") ?? "photo",
      category: String(data.category ?? "african-business"),
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      author_name: (data.author_name as string | null) ?? "Mwenendo Desk",
      published_at: String(data.published_at ?? new Date().toISOString()),
      franchise: null,
      so_what: null,
      video_storage_path: null,
      video_thumbnail_path: null,
      video_duration_seconds: null,
      video_width: null,
      video_height: null,
      audio_storage_path: null,
      audio_duration_seconds: null,
      attribution_class: null,
      attribution_credits: null,
      original_label: null,
      video_url: null,
      video_poster_url: null,
      audio_url: null,
      chart_video: null,
    } as unknown as PublicDetailPost;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function publishFirestoreArticle(params: {
  uid: string;
  authorName: string;
  title: string;
  excerpt: string;
  body: string;
  category: string;
  section?: string;
  coverImageUrl?: string;
  tags?: string[];
  geographies?: string[];
}): Promise<{ slug: string }> {
  const slug = sanitizeSlug(params.title);
  const path = `articles/${slug}`;
  const docRef = doc(db, "articles", slug);

  const payload = {
    title: params.title.trim().slice(0, 200),
    slug,
    excerpt: params.excerpt.trim().slice(0, 1500) || null,
    body: params.body.trim().slice(0, 60000),
    cover_image_url: params.coverImageUrl?.trim().slice(0, 2048) || null,
    cover_alt: params.title.trim().slice(0, 300),
    image_caption: null,
    image_credit: null,
    image_type: "photo" as const,
    category: normalizePillar(params.category),
    section: params.section?.trim().slice(0, 80) || null,
    author_name: params.authorName.trim().slice(0, 120) || "Mwenendo Desk",
    author_uid: params.uid,
    status: "published" as const,
    visibility: "public" as const,
    content_type: "article",
    priority: 4,
    tags: (params.tags ?? [])
      .map((t) => t.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 15),
    geographies: (params.geographies ?? ["africa"])
      .map((g) => g.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 10),
    surfaces: ["news"],
    published_at: new Date().toISOString().slice(0, 40),
    created_at_ts: serverTimestamp(),
    updated_at_ts: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
    return { slug };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function seedStarterArticlesToFirestore(params: {
  uid: string;
  posts: Array<PublicListPost & { body?: string }>;
}): Promise<number> {
  const batch = writeBatch(db);
  const subset = params.posts.slice(0, 10);
  const path = "articles";

  for (const post of subset) {
    const slug = sanitizeSlug(post.slug || post.title);
    const docRef = doc(db, "articles", slug);
    batch.set(docRef, {
      title: String(post.title).slice(0, 200),
      slug,
      excerpt: post.excerpt ? String(post.excerpt).slice(0, 1500) : null,
      body: String(post.body || post.excerpt || post.title).slice(0, 60000),
      cover_image_url: post.cover_image_url ? String(post.cover_image_url).slice(0, 2048) : null,
      cover_alt: String(post.title).slice(0, 300),
      image_caption: null,
      image_credit: null,
      image_type: "photo",
      category: normalizePillar(post.category),
      section: post.section ? String(post.section).slice(0, 80) : null,
      author_name: post.author_name ? String(post.author_name).slice(0, 120) : "Mwenendo Desk",
      author_uid: params.uid,
      status: "published",
      visibility: "public",
      content_type: String(post.content_type ?? "article").slice(0, 40),
      priority: typeof post.priority === "number" ? Math.min(5, Math.max(1, post.priority)) : 3,
      tags: Array.isArray(post.tags)
        ? post.tags.map((t) => String(t).slice(0, 80)).slice(0, 15)
        : [],
      geographies: Array.isArray(post.geographies)
        ? post.geographies.map((g) => String(g).slice(0, 80)).slice(0, 10)
        : [],
      surfaces: ["news"],
      published_at: String(post.published_at ?? new Date().toISOString()).slice(0, 40),
      created_at_ts: serverTimestamp(),
      updated_at_ts: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return subset.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearPublishedFirestoreArticles(): Promise<number> {
  const path = "articles";
  let deletedCount = 0;

  try {
    for (;;) {
      const q = query(collection(db, path), where("status", "==", "published"), limit(450));
      const snap = await getDocs(q);
      if (snap.empty) break;

      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
      deletedCount += snap.docs.length;
      if (snap.docs.length < 450) break;
    }
    return deletedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveSubscriberAlert(params: {
  uid: string;
  email: string;
  source: string;
}): Promise<{ already: boolean }> {
  const normalizedEmail = params.email.trim().toLowerCase().slice(0, 254);
  const subPath = `subscribers/${params.uid}`;
  const subRef = doc(db, "subscribers", params.uid);
  const privatePath = `users/${params.uid}/private/info`;
  const privateRef = doc(db, "users", params.uid, "private", "info");

  let already = false;
  try {
    const existing = await getDoc(subRef);
    if (existing.exists()) {
      already = Boolean(existing.data().active);
      await updateDoc(subRef, {
        email: normalizedEmail,
        source: params.source.slice(0, 40),
        active: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(subRef, {
        uid: params.uid,
        email: normalizedEmail,
        source: params.source.slice(0, 40),
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, subPath);
  }

  try {
    const priv = await getDoc(privateRef);
    if (priv.exists()) {
      await updateDoc(privateRef, {
        email: normalizedEmail,
        alertsActive: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, privatePath);
  }

  return { already };
}

export async function listUserBookmarks(uid: string): Promise<BookmarkItem[]> {
  const path = `users/${uid}/bookmarks`;
  try {
    const snap = await getDocs(query(collection(db, "users", uid, "bookmarks"), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        uid: String(data.uid ?? uid),
        articleId: String(data.articleId ?? d.id),
        slug: String(data.slug ?? d.id),
        title: String(data.title ?? ""),
        category: String(data.category ?? "african-business"),
        coverImageUrl: (data.coverImageUrl as string | null) ?? null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function toggleUserBookmark(params: {
  uid: string;
  article: {
    id: string;
    slug: string;
    title: string;
    category: string;
    cover_image_url?: string | null;
  };
}): Promise<{ saved: boolean }> {
  const safeId = sanitizeSlug(params.article.slug || params.article.id).slice(0, 128);
  const path = `users/${params.uid}/bookmarks/${safeId}`;
  const ref = doc(db, "users", params.uid, "bookmarks", safeId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
      return { saved: false };
    }
    await setDoc(ref, {
      uid: params.uid,
      articleId: safeId,
      slug: sanitizeSlug(params.article.slug),
      title: params.article.title.slice(0, 200),
      category: params.article.category.slice(0, 60),
      coverImageUrl: params.article.cover_image_url
        ? params.article.cover_image_url.slice(0, 2048)
        : null,
      savedAt: serverTimestamp(),
    });
    return { saved: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getAdminDatabaseCounts(): Promise<{
  articlesCount: number;
  subscribersCount: number;
}> {
  try {
    const [articlesAgg, subsAgg] = await Promise.all([
      getCountFromServer(collection(db, "articles")),
      getCountFromServer(collection(db, "subscribers")),
    ]);
    return {
      articlesCount: articlesAgg.data().count,
      subscribersCount: subsAgg.data().count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "articles");
  }
}
