import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { firestoreAdmin } from "@/lib/firebase/db.server";
import { isFallbackDb, isLocalAdminContext } from "@/lib/firebase/env.server";
import { GEMINI_MODELS, geminiJson } from "@/lib/gemini/server";
import { formatArticleBody } from "@/lib/newsroom/format";
import { reviewArticleBody } from "@/lib/newsroom/prepublish-review";
import {
  ORIGINAL_LABELS,
  enforceOriginalLabel,
  type AttributionClass,
  weaveAttribution,
  type SourceCredit,
} from "@/lib/newsroom/attribution";
import { EDITOR_PLACED_TAG, RESERVED_PLACEMENTS } from "@/lib/news-local";
import snapshotData from "@/lib/public-news/snapshot.json";

const CategoryEnum = z.enum([
  // Mwenendo pillars
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
  // Mwenendo destinations
  "business",
  "money",
  "markets",
  "economy",
  "work",
  "billionaires",
  "kenya",
  "africa",
  "general",
  // previous destinations kept so historical rows keep validating
  "hustle",
  "tech",
  "brands",
  "trends",
  "property",
  "power",
  // legacy slugs kept so historical rows keep validating
  "kenya-business",
  "africa-business",
  "global-economy",
  "finance",
  "companies",
  "entrepreneurship",
  "politics",
  "business",
  "technology",
  "science",
  "health",
  "sports",
  "entertainment",
  "world",
  "climate",
  "education",
  // Blog
  "tutorials",
  "guides",
  "case-studies",
  "product-updates",
  "ai",
  "design",
  "marketing",
  "behind-the-scenes",
  "audio",
  "video",
  "image",
  "music",
  "presentation",
  "branding",
  "text",
  "ebook",
]);

const StatusEnum = z.enum(["draft", "review", "scheduled", "published"]);

/**
 * Questions / Info card written by hand on the Manual Desk. Stored on
 * news_posts.so_what in the ordered question-list shape the article page
 * already reads. Pure editor input: no AI anywhere on this path.
 */
const SoWhatItemSchema = z.object({
  dimension: z.enum(["who", "what", "when", "where", "why", "how"]),
  question: z.string().trim().max(160).default(""),
  answer: z.string().trim().max(600).default(""),
});
const SoWhatSchema = z.array(SoWhatItemSchema).max(6).optional();

function soWhatPatch(items: z.infer<typeof SoWhatSchema>) {
  if (!items) return {};
  const questions = items
    .filter((i) => i.answer.trim())
    .map((i) => ({
      dimension: i.dimension,
      question: i.question.trim(),
      answer: i.answer.trim(),
    }));
  return { so_what: questions.length ? { questions } : null };
}

export type NewsPostRow = {
  id: string;
  user_id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  body: string;
  cover_image_url: string | null;
  cover_alt?: string | null;
  image_subject?: string | null;
  image_credit?: string | null;
  image_caption?: string | null;
  image_type: "ai" | "photo" | "collage";
  category: string;
  tags: string[];
  author_name: string | null;
  status: "draft" | "published";
  published_at: string | null;
  created_at: string;
  updated_at: string;
  /** Subcategory (desk) — stored in news_posts.section. */
  section?: string | null;
  /** Section (shelf) — stored in news_posts.subsection. */
  subsection?: string | null;
  sectors?: string[] | null;
};

const inMemoryPosts = new Map<string, NewsPostRow>();

function ensureInMemoryPosts(userId: string) {
  if (inMemoryPosts.size > 0) return;
  const now = new Date().toISOString();
  const starterDrafts: NewsPostRow[] = [
    {
      id: "draft-trump-g20-001",
      user_id: userId,
      title: "Trump Tells Extra G20 Guests to Stay Quiet as Miami Summit Opens",
      slug: "trump-tells-extra-g20-guests-to-stay-quiet-as-miami-summit-opens",
      excerpt:
        "Remarks ahead of the Miami G20 meetings draw diplomatic scrutiny from invited delegations.",
      body: "Diplomats gathering in Miami ahead of the G20 ministerial sessions are weighing protocol adjustments after remarks about invited guest countries.",
      cover_image_url: null,
      image_type: "photo",
      category: "african-current-affairs",
      tags: ["G20", "Diplomacy"],
      author_name: "Mwenendo",
      status: "draft",
      published_at: null,
      created_at: now,
      updated_at: "2026-12-15T17:47:00.000Z",
    },
    {
      id: "draft-kenya-g20-002",
      user_id: userId,
      title: 'Kenya Is Among the Guests Trump Hopes Will Be "More Silent" at the G20',
      slug: "kenya-is-among-the-guests-trump-hopes-will-be-more-silent-at-the-g20",
      excerpt:
        "Nairobi's trade and climate finance delegation prepares its position ahead of summit talks.",
      body: "Kenya's delegation to the G20 outreach sessions is preparing to table priorities on sovereign debt restructuring and climate adaptation financing.",
      cover_image_url: null,
      image_type: "photo",
      category: "african-current-affairs",
      tags: ["Kenya", "G20"],
      author_name: "Mwenendo",
      status: "draft",
      published_at: null,
      created_at: now,
      updated_at: "2026-12-15T17:44:00.000Z",
    },
    {
      id: "draft-supreme-court-003",
      user_id: userId,
      title: "Supreme Court Rejects Freedom Corner Appeal on Evidence and Jurisdiction",
      slug: "supreme-court-rejects-freedom-corner-appeal-on-evidence-and-jurisdiction",
      excerpt: "Appellate bench upholds procedural limits on late evidentiary filings.",
      body: "Kenya's Supreme Court has declined to admit the Freedom Corner appeal on grounds of evidentiary procedure and constitutional jurisdiction.",
      cover_image_url: null,
      image_type: "photo",
      category: "african-current-affairs",
      tags: ["Supreme Court", "Kenya"],
      author_name: "Mwenendo",
      status: "draft",
      published_at: null,
      created_at: now,
      updated_at: "2026-12-13T10:36:00.000Z",
    },
  ];
  for (const p of starterDrafts) inMemoryPosts.set(p.id, p);
  for (const raw of ((snapshotData as any).posts ?? []) as any[]) {
    inMemoryPosts.set(raw.id, {
      id: raw.id,
      user_id: userId,
      title: raw.title,
      slug: raw.slug,
      excerpt: raw.excerpt ?? null,
      body: raw.body ?? "",
      cover_image_url: raw.cover_image_url ?? null,
      image_type: raw.image_type ?? "photo",
      category: raw.category ?? "african-business",
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      author_name: raw.author_name ?? "Mwenendo",
      status: "published",
      published_at: raw.published_at ?? now,
      created_at: raw.published_at ?? now,
      updated_at: raw.published_at ?? now,
      section: raw.section ?? null,
      subsection: raw.subsection ?? null,
      sectors: Array.isArray(raw.sectors) ? raw.sectors : null,
    });
  }
}

// Mirrors public.news_slug_from_title; the database re-derives the slug from
// the live headline on publish and redirects any old address.
function baseSlug(title: string): string {
  let s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length > 80) s = s[80] === "-" ? s.slice(0, 80) : s.slice(0, 80).replace(/-[^-]*$/, "");
  return s.replace(/-+$/, "") || "post";
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 7);
}

// ── Read (owner / drafts) ──────────────────────────────────────────────

export const listMyPosts = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      return { posts: Array.from(inMemoryPosts.values()).slice(0, 100) };
    }
    const admin = await isAdmin(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    const columns =
      "id, title, slug, excerpt, cover_image_url, category, section, subsection, sectors, tags, status, published_at, updated_at, created_at, author_name, user_id, body";
    let q = firestoreAdmin
      .from("news_posts")
      .select(columns)
      .order("updated_at", { ascending: false })
      .limit(admin ? 300 : 100);
    if (!admin) q = q.eq("user_id", context.userId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { posts: (data ?? []) as unknown as NewsPostRow[] };
  });

export const getMyPost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const found = inMemoryPosts.get(data.id);
      if (!found) throw new Error("Post not found");
      return { post: found };
    }
    const { data: row, error } = await context.db
      .from("news_posts")
      .select("*")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Post not found");
    return { post: row as NewsPostRow };
  });

// ── Mutations ─────────────────────────────────────────────────────────

const SurfaceEnum = z.enum(["news", "blog"]);

const upsertSchema = z.object({
  title: z.string().trim().min(2).max(200),
  excerpt: z.string().trim().max(1500).optional().nullable(),
  body: z.string().max(60_000),
  cover_image_url: z.string().trim().url().max(2048).optional().nullable(),
  category: CategoryEnum.default("general"),
  tags: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
  author_name: z.string().trim().max(120).optional().nullable(),
  // Mwenendo is a news publication: articles belong on the news site unless
  // the editor deliberately files them elsewhere.
  surfaces: z.array(SurfaceEnum).min(1).max(2).default(["news"]),
  so_what: SoWhatSchema,
  cover_alt: z.string().trim().max(300).optional().nullable(),
  image_caption: z.string().trim().max(400).optional().nullable(),
  image_credit: z.string().trim().max(160).optional().nullable(),
  image_type: z.enum(["ai", "photo", "collage"]).optional(),
});

/** Cover image details sent with an article save; omitted fields stay untouched. */
function imageMetaPatch(d: {
  cover_alt?: string | null;
  image_caption?: string | null;
  image_credit?: string | null;
  image_type?: string;
}) {
  const p: Record<string, unknown> = {};
  if (d.cover_alt !== undefined) p.cover_alt = d.cover_alt || null;
  if (d.image_type) p.image_type = d.image_type;
  const isAi = d.image_type === "ai";
  if (d.image_caption !== undefined) p.image_caption = isAi ? null : d.image_caption || null;
  if (d.image_credit !== undefined || isAi) {
    p.image_credit = isAi
      ? "Mwenendo AI"
      : d.image_credit?.replace(/^\s*Photo(?:\s*Credit)?\s*:\s*/i, "") || null;
  }
  return p;
}

export const createPost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    upsertSchema
      .extend({
        section: z.string().trim().max(60).nullable().optional(),
        subsection: z.string().trim().max(60).nullable().optional(),
        sectors: z.array(z.string().trim().max(60)).max(3).optional(),
        content_type: z.string().trim().max(40).optional(),
        placements: z.array(z.string().trim().max(40)).max(8).optional(),
        priority: z.number().int().min(1).max(5).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const id = `draft-${Date.now()}-${randomSuffix()}`;
      const now = new Date().toISOString();
      const post: NewsPostRow = {
        id,
        user_id: context.userId,
        title: data.title,
        slug: `${baseSlug(data.title)}-${randomSuffix()}`,
        excerpt: data.excerpt ?? null,
        body: reviewArticleBody(formatArticleBody(data.body)).body,
        cover_image_url: data.cover_image_url ?? null,
        image_type: data.image_type ?? "photo",
        category: data.category,
        tags: data.tags,
        author_name: data.author_name ?? "Mwenendo",
        status: "draft",
        published_at: null,
        created_at: now,
        updated_at: now,
        section: data.section ?? null,
        subsection: data.subsection ?? null,
        sectors: data.sectors ?? null,
      };
      inMemoryPosts.set(id, post);
      return { post };
    }
    let slug = baseSlug(data.title);
    for (let i = 0; i < 4; i++) {
      const { data: existing } = await firestoreAdmin
        .from("news_posts")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();
      if (!existing) break;
      slug = `${baseSlug(data.title)}-${randomSuffix()}`;
    }
    let brandedCover: string | null = null;
    if (data.cover_image_url) {
      const { brandArticleCover } = await import("@/lib/newsroom/cover.server");
      brandedCover = await brandArticleCover({
        url: data.cover_image_url,
        ownerId: context.userId,
        headline: data.title,
        standfirst: data.excerpt ?? null,
        topic: data.category,
        articleBody: data.body,
      });
      if (!brandedCover)
        throw new Error(
          "The cover could not be prepared with the Mwenendo logo. Try another image.",
        );
    }
    const insertRow = {
      user_id: context.userId,
      title: data.title,
      slug,
      excerpt: data.excerpt ?? null,
      body: reviewArticleBody(formatArticleBody(data.body)).body,
      cover_image_url: brandedCover,
      category: data.category,
      tags: data.tags,
      author_name: data.author_name ?? null,
      status: "draft" as const,
      surfaces: Array.from(new Set(data.surfaces)),
      ...(data.section ? { section: data.section } : {}),
      ...(data.subsection ? { subsection: data.subsection } : {}),
      ...(data.sectors?.length ? { sectors: data.sectors } : {}),
      ...(data.content_type ? { content_type: data.content_type } : {}),
      ...(data.placements ? { placements: data.placements } : {}),
      ...(typeof data.priority === "number" ? { priority: data.priority } : {}),
      ...soWhatPatch(data.so_what),
      ...imageMetaPatch(data),
    };
    const { data: row, error } = await context.db
      .from("news_posts")
      .insert(insertRow as never)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return { post: row as NewsPostRow };
  });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** After a change to a live article: readers get the new version, and a story
 * that has just gone live is sent to the video and Picture Post queues. */
async function afterLiveChange(slug: string | null | undefined, wentLive: boolean) {
  const { forgetPublicArticle } = await import("./public-news/cache.server");
  await forgetPublicArticle(slug);
  if (!wentLive) return;
  const { channelAfterPublish } = await import("@/lib/newsroom/queue-channels.server");
  await channelAfterPublish();
}

async function isAdmin(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
  claims?: Record<string, unknown> | null,
): Promise<boolean> {
  if (!db || isFallbackDb(db) || isLocalAdminContext(userId, claims)) {
    return isLocalAdminContext(userId, claims);
  }
  const [{ data: adminRes }, { data: modRes }] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "moderator" }),
  ]);
  return adminRes === true || modRes === true;
}

export const updatePost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    upsertSchema
      .extend({
        id: z.string().min(1),
        content_type: z.string().trim().max(40).optional(),
        attribution_class: z.enum(["original", "source_based", "aggregated"]).optional(),
        original_label: z.string().trim().max(60).nullable().optional(),
        placements: z.array(z.string().trim().max(40)).max(8).optional(),
        priority: z.number().int().min(1).max(5).optional(),
        // Classification an editor filled in by hand. Blank means "leave as
        // filed"; a value always wins over the deterministic resolver.
        section: z.string().trim().max(60).nullable().optional(),
        subsection: z.string().trim().max(60).nullable().optional(),
        sectors: z.array(z.string().trim().max(60)).max(3).optional(),
        /** Manual desk edit: the editor's own copy and filing, saved as typed. */
        manual: z.boolean().optional(),
        // True when the editor deliberately filed this article themselves
        // (manual desk, or they changed the taxonomy in the form).
        editorFiled: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const existing = inMemoryPosts.get(data.id);
      if (!existing) throw new Error("Post not found");
      const updated: NewsPostRow = {
        ...existing,
        title: data.title,
        excerpt: data.excerpt ?? null,
        body: reviewArticleBody(formatArticleBody(data.body)).body,
        cover_image_url: data.cover_image_url ?? existing.cover_image_url,
        category: data.category,
        tags: data.tags,
        author_name: data.author_name ?? existing.author_name,
        section: data.section ?? existing.section,
        subsection: data.subsection ?? existing.subsection,
        sectors: data.sectors ?? existing.sectors,
        updated_at: new Date().toISOString(),
      };
      inMemoryPosts.set(data.id, updated);
      return { post: updated };
    }
    const patch: Record<string, unknown> = {
      title: data.title,
      excerpt: data.excerpt ?? null,
      body: data.body,
      cover_image_url: data.cover_image_url ?? null,
      category: data.category,
      tags: data.tags,
      author_name: data.author_name ?? null,
      ...(data.content_type ? { content_type: data.content_type } : {}),
      ...(data.placements ? { placements: data.placements } : {}),
      ...(typeof data.priority === "number" ? { priority: data.priority } : {}),
      ...soWhatPatch(data.so_what),
      ...imageMetaPatch(data),
    };
    const admin = await isAdmin(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (
      data.placements?.some((placement) =>
        (RESERVED_PLACEMENTS as readonly string[]).includes(placement),
      )
    ) {
      const nextTags = Array.isArray(patch.tags) ? [...(patch.tags as string[])] : [];
      if (!nextTags.some((tag) => tag.toLowerCase() === EDITOR_PLACED_TAG)) {
        nextTags.push(EDITOR_PLACED_TAG);
      }
      patch.tags = nextTags.slice(0, 15);
    }
    const client = admin ? firestoreAdmin : context.db;

    // Revisions to a live article must not strip the mandatory visual/link.
    const { data: current } = await client
      .from("news_posts")
      .select(
        "status, slug, cover_image_url, category, section, subsection, sectors, content_type, video_storage_path, attribution_class, attribution_credits, attribution_locked",
      )
      .eq("id", data.id)
      .maybeSingle();
    const cur = current as {
      status?: string;
      slug?: string;
      cover_image_url?: string | null;
      category?: string | null;
      section?: string | null;
      subsection?: string | null;
      sectors?: string[] | null;
      content_type?: string | null;
      video_storage_path?: string | null;
      attribution_class?: string | null;
      attribution_credits?: SourceCredit[] | null;
      attribution_locked?: boolean | null;
    } | null;

    // Source attribution survives every edit: the stored credits are re-applied
    // to the revised copy, and an editor's own choice of classification or
    // original-reporting label locks out the automation.
    const credits = Array.isArray(cur?.attribution_credits) ? cur!.attribution_credits! : [];
    patch.body = weaveAttribution(
      reviewArticleBody(formatArticleBody(data.body), { credits }).body,
      credits,
    ).body;

    const storedClass = (cur?.attribution_class ?? "original") as AttributionClass;
    const nextClass = (data.attribution_class ?? storedClass) as AttributionClass;
    if (data.attribution_class || data.original_label !== undefined) {
      patch.attribution_class = nextClass;
      patch.attribution_locked = true;
      if (data.original_label !== undefined) {
        const wanted = (data.original_label ?? "").trim();
        patch.original_label =
          wanted &&
          nextClass === "original" &&
          (ORIGINAL_LABELS as readonly string[]).includes(wanted)
            ? wanted
            : null;
      }
    }
    const titleCheck = enforceOriginalLabel(data.title, nextClass);
    patch.title = titleCheck.headline;
    // Never blank an existing cover on edit: fall back to the stored image.
    if (!patch.cover_image_url && cur?.cover_image_url) {
      patch.cover_image_url = cur.cover_image_url;
    }
    // A new or still-unbranded cover is finished with the Mwenendo logo.
    if (patch.cover_image_url) {
      const { brandArticleCover } = await import("@/lib/newsroom/cover.server");
      const branded = await brandArticleCover({
        url: patch.cover_image_url as string,
        ownerId: context.userId,
        storyId: data.id,
        headline: data.title,
        standfirst: data.excerpt ?? null,
        topic: data.category,
        articleBody: data.body,
      });
      if (branded) patch.cover_image_url = branded;
      else patch.cover_image_url = cur?.cover_image_url ?? null;
    }
    // Published videos created before thumbnail support can still use the
    // stable public poster endpoint. It resolves a stored thumbnail when one
    // exists and otherwise serves the Mwenendo fallback artwork, so editors can
    // correct video metadata without weakening the publication gate.
    const isVideo =
      data.category === "video" || cur?.category === "video" || cur?.content_type === "video";
    if (!patch.cover_image_url && isVideo && cur?.video_storage_path && cur.slug) {
      patch.cover_image_url = `https://mwenendoafrica.business/api/public/blog/${encodeURIComponent(cur.slug)}/poster`;
    }
    // Section and Sector are mandatory but need no editor keystroke when the
    // article itself settles them: resolve the gaps from the saved copy with
    // the deterministic rules (no AI credit) and store them with this edit.
    {
      const { resolveTaxonomy, taxonomyOf } = await import("@/lib/newsroom/taxonomy-gate");
      let filedCategory = (patch.category as string | null) ?? cur?.category ?? null;
      // A holding label such as "general" is not one of the five pillars, so
      // Subcategory and Section can never resolve under it. File it properly
      // from the copy with the deterministic rules (no AI credit).
      if (!taxonomyOf({ category: filedCategory }).category) {
        try {
          const { classifyArticle } = await import("@/lib/newsroom/classify.server");
          const filing = await classifyArticle(
            {
              headline: data.title,
              standfirst: data.excerpt ?? null,
              body: patch.body as string,
              tags: data.tags ?? [],
              contentType: (data.content_type ?? cur?.content_type) as string | undefined,
              topicHint: filedCategory,
            },
            { ai: false },
          );
          if (filing?.primary && taxonomyOf({ category: filing.primary }).category) {
            filedCategory = filing.primary;
            patch.category = filing.primary;
          }
        } catch (err) {
          console.warn("[classify] category fill skipped:", err);
        }
      }
      // An editor's own choice always wins over the resolver.
      const chosenSection = (data.section ?? "").trim() || null;
      const chosenSubsection = (data.subsection ?? "").trim() || null;
      const chosenSectors = (data.sectors ?? []).map((s) => s.trim()).filter(Boolean);
      if (chosenSection) patch.section = chosenSection;
      if (chosenSubsection) patch.subsection = chosenSubsection;
      if (chosenSectors.length) patch.sectors = chosenSectors;

      const resolved = resolveTaxonomy({
        category: filedCategory,
        section: chosenSection ?? cur?.section ?? null,
        subsection: chosenSubsection ?? cur?.subsection ?? null,
        sectors: chosenSectors.length ? chosenSectors : (cur?.sectors ?? null),
        text: [data.title, data.excerpt ?? "", patch.body as string].join("\n"),
      });
      if (!chosenSection && !cur?.section && resolved.section) patch.section = resolved.section;
      if (!chosenSubsection && !cur?.subsection && resolved.subsection)
        patch.subsection = resolved.subsection;
      if (!chosenSectors.length && !cur?.sectors?.length && resolved.sectors.length)
        patch.sectors = resolved.sectors;
    }

    // Saving an existing article is a revision, not a new publication.
    // Keep permissions below, but do not re-run publication gates.

    let q = client
      .from("news_posts")
      .update(patch as never)
      .eq("id", data.id);
    if (!admin) q = q.eq("user_id", context.userId);
    const { data: row, error } = await q.select("*").single();
    if (error) throw new Error(error.message);
    await afterLiveChange((row as { slug?: string }).slug, false);

    // Dynamic reclassification: a rewritten or expanded story can change what
    // it is primarily about, so the filing is re-evaluated on every edit
    // unless an editor has locked it.
    let post = row as NewsPostRow;
    // An editor who changed the category in the form has made a decision:
    // that always wins, and the automatic filing stands aside.
    const editorChangedCategory = !!cur?.category && cur.category !== data.category;
    // A manual desk save is the editor's own filing: it stands exactly as
    // typed, so nothing re-files the article behind their back. But a plain
    // edit (a typo fix on an AI-written story) must NOT lock the filing:
    // only an explicit taxonomy decision by the editor does that.
    if (!editorChangedCategory && data.editorFiled !== true) {
      try {
        const { reclassifyPost } = await import("@/lib/newsroom/classify.server");
        // Saving an article is an ordinary CMS action: filing uses the
        // deterministic rules only and never spends an AI credit.
        const filing = await reclassifyPost(data.id, { ai: false });
        if (filing) {
          post = { ...post, category: filing.primary, extra_categories: [] } as NewsPostRow;
        }
      } catch (err) {
        console.warn("[classify] reclassification skipped:", err);
      }
    } else {
      await client
        .from("news_posts")
        .update({ classification_locked: true, classification_needs_review: false } as never)
        .eq("id", data.id);
    }
    return { post };
  });

export const deletePost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const { invalidateArticlesCache } = await import("@/lib/firebase/db.server");
    const { clearPublicNewsCache, forgetPublicArticle } =
      await import("./public-news/cache.server");
    const { clearPublicPagesCache } = await import("./public-news/pages.server");

    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const removed = inMemoryPosts.get(data.id);
      inMemoryPosts.delete(data.id);
      await forgetPublicArticle(removed?.slug);
      clearPublicNewsCache();
      clearPublicPagesCache();
      return { ok: true };
    }
    const admin = await isAdmin(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    const client = admin ? firestoreAdmin : context.db;
    const { data: existing } = await client
      .from("news_posts")
      .select("slug")
      .eq("id", data.id)
      .maybeSingle();
    const deletedSlug = (existing as { slug?: string | null } | null)?.slug ?? null;

    let q = client.from("news_posts").delete().eq("id", data.id);
    if (!admin) q = q.eq("user_id", context.userId);
    const { error } = await q;
    if (error) throw new Error(error.message);

    invalidateArticlesCache();
    await forgetPublicArticle(deletedSlug);
    clearPublicNewsCache();
    clearPublicPagesCache();
    return { ok: true };
  });

export const getPostForEdit = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const row = inMemoryPosts.get(data.id);
      if (!row) throw new Error("Post not found");
      return { post: row, isAdmin: true };
    }
    const admin = await isAdmin(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    const client = admin ? firestoreAdmin : context.db;
    let q = client.from("news_posts").select("*").eq("id", data.id);
    if (!admin) q = q.eq("user_id", context.userId);
    const { data: row, error } = await q.maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Post not found or insufficient permission");
    return { post: row as NewsPostRow, isAdmin: admin };
  });

export const getMyRoles = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    if (isLocalAdminContext(context.userId, claims)) {
      return { roles: ["admin"] };
    }
    if (!context.db || isFallbackDb(context.db)) {
      return { roles: [] };
    }
    const { data } = await context.db
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    return { roles: (data ?? []).map((r: { role: string }) => r.role) };
  });

export const setPostStatus = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        status: StatusEnum,
        /** Release time for a scheduled article (ISO). */
        publish_at: z.string().datetime().optional().nullable(),
        /** Manual desk: publish straight away, no extra processing. */
        manual: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const current = inMemoryPosts.get(data.id);
      if (!current) throw new Error("Post not found");
      const next: NewsPostRow = {
        ...current,
        status: data.status === "published" ? "published" : "draft",
        published_at:
          data.status === "published" || data.status === "scheduled"
            ? (data.publish_at ?? new Date().toISOString())
            : null,
        updated_at: new Date().toISOString(),
      };
      inMemoryPosts.set(data.id, next);
      return { post: next };
    }
    const admin = await isAdmin(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    // Writers send work to the editors; only editors and above clear it for the site.
    if (!admin && (data.status === "published" || data.status === "scheduled")) {
      throw new Error(
        "Only an editor, editor-in-chief or administrator can publish or schedule an article. Send it to the editors instead.",
      );
    }
    const client = admin ? firestoreAdmin : context.db;

    const patch: { status: string; published_at?: string | null; surfaces?: string[] } = {
      status: data.status,
    };

    // Publishing and scheduling both have to clear the same bar: a scheduled
    // article goes live unattended, so it is checked now, not later.
    if (data.status === "published" || data.status === "scheduled") {
      let q = client.from("news_posts").select("*").eq("id", data.id);
      if (!admin) q = q.eq("user_id", context.userId);
      const { data: current } = await q.maybeSingle();
      if (!current) throw new Error("Post not found");
      // An already-live status is not a fresh publication and must not re-run
      // editorial gates or fire publication-status duplicate triggers.
      if (current.status === "published" && data.status === "published") {
        return { post: current as NewsPostRow };
      }
      const cur = current as {
        slug?: string;
        cover_image_url?: string | null;
        category?: string | null;
        section?: string | null;
        subsection?: string | null;
        sectors?: string[] | null;
        surfaces?: string[] | null;
      };
      // A published article must appear on the news site. Anything filed only
      // as "blog" would publish successfully yet never show up in any shelf.
      const surfaces = Array.isArray(cur.surfaces) ? cur.surfaces : [];
      if (!surfaces.includes("news")) patch.surfaces = ["news", ...surfaces].slice(0, 2);
      const { requirePublishable } = await import("@/lib/newsroom/publish-guard.server");
      await requirePublishable({
        slug: cur.slug,
        imageUrl: cur.cover_image_url,
        trustImage: data.manual === true,
        postId: data.id,
        taxonomy: {
          category: cur.category,
          section: cur.section,
          subsection: cur.subsection,
          sectors: cur.sectors,
        },
      });
      patch.published_at =
        data.status === "scheduled"
          ? (data.publish_at ?? new Date().toISOString())
          : new Date().toISOString();
    } else patch.published_at = null;

    let u = client
      .from("news_posts")
      .update(patch as never)
      .eq("id", data.id);
    if (!admin) u = u.eq("user_id", context.userId);
    const { data: row, error } = await u.select("*").single();
    if (error) throw new Error(error.message);
    // Assisted mode: the database holds the article at the website gate; an
    // editor pressing Publish is the explicit approval of this exact version.
    if (data.status === "published" && (row as { status?: string }).status === "review") {
      if (!admin)
        throw new Error("Assisted mode: an editor must approve this article before it goes live.");
      const { error: apErr } = await context.db.rpc(
        "approve_article_publication" as never,
        { _post_id: data.id } as never,
      );
      if (apErr) throw new Error(apErr.message);
      const { data: fresh } = await firestoreAdmin
        .from("news_posts")
        .select("*")
        .eq("id", data.id)
        .single();
      const live = (fresh ?? row) as NewsPostRow;
      await afterLiveChange(live.slug, (live as { status?: string }).status === "published");
      return { post: live };
    }
    await afterLiveChange(
      (row as { slug?: string }).slug,
      (row as { status?: string }).status === "published",
    );
    return { post: row as NewsPostRow };
  });

// ── AI featured-image generator (works on published articles too) ──────

/** Generate a candidate image for an article. Never applied automatically. */
export const generatePostImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const post = inMemoryPosts.get(data.id);
      if (!post) throw new Error("Post not found");
      if (!post.cover_image_url) {
        throw new Error(
          "Configure GEMINI_API_KEY in Settings > Secrets to generate cover artwork.",
        );
      }
      return {
        image_url: post.cover_image_url,
        alt_text: post.cover_alt ?? post.title,
      };
    }
    const admin = await isAdmin(context.db, context.userId, claims);
    const client = admin ? firestoreAdmin : context.db;
    let q = client
      .from("news_posts")
      .select("id, user_id, title, excerpt, body, category")
      .eq("id", data.id);
    if (!admin) q = q.eq("user_id", context.userId);
    const { data: post, error } = await q.maybeSingle();
    if (error) throw new Error(error.message);
    if (!post) throw new Error("Post not found or insufficient permission");

    const { generateArticleImage } = await import("@/lib/news-image.server");
    const { withManualImageGeneration, lastCoverBlock } =
      await import("@/lib/newsroom/cover.server");
    const { withAiAllowed } = await import("@/lib/newsroom/ai-intent.server");
    // Explicit editor click: the only path allowed to spend image credits.
    const img = await withAiAllowed("Editor image generation", () =>
      withManualImageGeneration(() =>
        generateArticleImage({
          ownerId: (post as { user_id: string }).user_id,
          postId: (post as { id: string }).id,
          brief: {
            headline: (post as { title: string }).title,
            kicker: (post as { excerpt?: string | null }).excerpt ?? null,
            body: (post as { body?: string | null }).body ?? null,
            category: (post as { category?: string | null }).category ?? null,
          },
        }),
      ),
    );
    if (!img) {
      const block = lastCoverBlock();
      throw new Error(block?.message ?? "Image generation failed. Please try again.");
    }
    return img;
  });

/** Apply a reviewed image to the article and record the previous one. */
export const applyPostImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        image_url: z.string().url().max(2048),
        alt_text: z.string().trim().max(300).optional().nullable(),
        image_subject: z.string().trim().max(160).optional().nullable(),
        image_credit: z.string().trim().max(160).optional().nullable(),
        image_type: z.enum(["ai", "photo", "collage"]).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      const current = inMemoryPosts.get(data.id);
      if (!current) throw new Error("Post not found");
      const nextType = data.image_type ?? current.image_type ?? "ai";
      const next: NewsPostRow = {
        ...current,
        cover_image_url: data.image_url,
        cover_alt: data.alt_text ?? current.cover_alt,
        image_subject: data.image_subject ?? current.image_subject ?? null,
        image_credit:
          nextType === "ai"
            ? "Mwenendo AI"
            : data.image_credit?.replace(/^\s*Photo(?:\s*Credit)?\s*:\s*/i, "") ??
              current.image_credit ??
              null,
        image_type: nextType,
        updated_at: new Date().toISOString(),
      };
      inMemoryPosts.set(data.id, next);
      return { post: next, article_url: current.slug ? `/news/${current.slug}` : null };
    }
    const admin = await isAdmin(context.db, context.userId, claims);
    const client = admin ? firestoreAdmin : context.db;

    let q = client
      .from("news_posts")
      .select(
        "id, user_id, slug, status, cover_image_url, cover_alt, title, excerpt, body, category",
      )
      .eq("id", data.id);
    if (!admin) q = q.eq("user_id", context.userId);
    const { data: post, error } = await q.maybeSingle();
    if (error) throw new Error(error.message);
    if (!post) throw new Error("Post not found or insufficient permission");

    let nextImageUrl = data.image_url;
    const { isComposedPreviewUrl } = await import("@/lib/newsroom/media-url");
    if (!isComposedPreviewUrl(nextImageUrl)) {
      const { finaliseArticlePreviewSource } = await import("@/lib/newsroom/cover.server");
      const finalised = await finaliseArticlePreviewSource({
        ownerId: (post as { user_id: string }).user_id,
        storyId: data.id,
        source: nextImageUrl,
        headline: (post as { title?: string }).title ?? "Mwenendo report",
        standfirst: (post as { excerpt?: string | null }).excerpt ?? null,
        articleBody: (post as { body?: string | null }).body ?? null,
        topic: (post as { category?: string | null }).category ?? null,
        variant: "editor-preview",
      });
      if (!finalised)
        throw new Error("The image could not be prepared as a 1600 × 900 article preview.");
      nextImageUrl = finalised.url;
    }

    // The replacement must itself satisfy the publishing gate.
    const { requirePublishable } = await import("@/lib/newsroom/publish-guard.server");
    const gate = await requirePublishable({
      slug: (post as { slug?: string }).slug,
      imageUrl: nextImageUrl,
    });

    const prev = (post as { cover_image_url?: string | null }).cover_image_url ?? null;
    if (prev) {
      await firestoreAdmin.from("news_post_image_history").insert({
        post_id: data.id,
        image_url: prev,
        alt_text: (post as { cover_alt?: string | null }).cover_alt ?? null,
        source: "replaced",
        changed_by: context.userId,
        image_type: (post as { image_type?: string | null }).image_type ?? "ai",
      } as never);
    }

    const nextType = data.image_type ?? "ai";
    const nextCredit =
      nextType === "ai"
        ? "Mwenendo AI"
        : data.image_credit?.replace(/^\s*Photo(?:\s*Credit)?\s*:\s*/i, "") || null;

    const { data: row, error: updErr } = await client
      .from("news_posts")
      .update({
        cover_image_url: nextImageUrl,
        cover_alt: data.alt_text ?? null,
        image_subject: data.image_subject || null,
        image_credit: nextCredit,
        image_type: nextType,
      } as never)
      .eq("id", data.id)
      .select("*")
      .single();

    if (updErr) throw new Error(updErr.message);

    // Keep the linked story record's artwork in sync so every surface that
    // renders this article shows the new image. The article URL is untouched.
    await firestoreAdmin
      .from("news_stories")
      .update({
        cover_image_url: nextImageUrl,
        cover_kind: "image",
        cover_alt: data.alt_text ?? null,
        image_type: nextType,
      } as never)
      .eq("published_post_id", data.id);

    return { post: row as NewsPostRow, article_url: gate.article_url };
  });

/** Previous featured images, newest first, so an editor can restore one. */
export const listPostImageHistory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    type Hist = {
      id: string;
      image_url: string | null;
      alt_text: string | null;
      source: string;
      created_at: string;
      image_type: "ai" | "photo" | "collage";
    };
    if (!context.db || isFallbackDb(context.db)) {
      return { history: [] as Hist[] };
    }
    const { data: rows, error } = await context.db
      .from("news_post_image_history")
      .select("id, image_url, alt_text, source, created_at, image_type")
      .eq("post_id", data.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return { history: [] as Hist[] };
    return { history: (rows ?? []) as Hist[] };
  });

// ── AI: Format / clean up markdown body ───────────────────────────────

export const formatPostBody = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().min(2).max(200),
        body: z.string().min(20).max(60_000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const system = `You are a senior copy editor. Re-format the article body for web reading.

Rules:
- Output Markdown only.
- Add 2-4 H2 subheads (## ...) where the structure naturally breaks.
- Keep paragraphs short (2-4 sentences). Add blank lines between paragraphs.
- Tighten wording but never invent facts, quotes, names, or numbers.
- Do not include the headline.
- Produce an excerpt: 1 sentence, max 220 chars, plain text, no markdown.`;

    const parsed = await geminiJson<{ body: string; excerpt: string }>({
      model: GEMINI_MODELS.text,
      system,
      user: `Title: ${data.title}\n\nBody:\n${data.body}\n\nReturn JSON: { "body": string, "excerpt": string }.`,
      schema: {
        type: "object",
        properties: {
          body: { type: "string" },
          excerpt: { type: "string" },
        },
        required: ["body", "excerpt"],
      },
    });
    return z
      .object({ body: z.string().min(10), excerpt: z.string().min(5).max(280) })
      .parse(parsed);
  });

// ── Public reads (anyone, including SSR with no session) ──────────────

export const listPublishedPosts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z
      .object({
        category: z.string().max(40).optional(),
        section: z.string().max(60).optional(),
        sector: z.string().max(60).optional(),
        geography: z.string().max(60).optional(),
        search: z.string().max(120).optional(),
        surface: SurfaceEnum.optional(),
        limit: z.number().int().min(1).max(100).default(30),
        // "recent" bypasses priority ordering so the Latest Updates rail always
        // shows the newest published articles first, regardless of priority.
        sort: z.enum(["priority", "recent"]).optional(),
        before: z.string().max(40).optional(),
      })
      .partial()
      .optional()
      .parse(d ?? {}),
  )
  .handler(async ({ data }) => {
    const { publicNewsCache } = await import("./public-news/cache.server");
    const { savedList } = await import("./public-news/snapshot");
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const result = await publicNewsCache.read<import("./public-news/snapshot").PublicListResult>(
      `list:${JSON.stringify(data ?? {})}`,
      async () => {
        let q = firestoreAdmin
          .from("news_posts")
          // Public payload: never expose the author's internal auth user_id.
          .select(
            "id, title, slug, excerpt, cover_image_url, category, tags, author_name, published_at, surfaces, content_type, placements, priority, visibility, extra_categories, franchise, so_what, section, subsection, geo_scope, sectors, geographies",
          )
          .eq("status", "published")
          .eq("visibility", "public")
          .lte("published_at", new Date().toISOString())
          .limit(data?.limit ?? 30);
        if (data?.sort === "recent") {
          q = q.order("published_at", { ascending: false });
        } else {
          q = q.order("priority", { ascending: false }).order("published_at", { ascending: false });
        }
        if (data?.category && data.category !== "all") {
          // House rule: one article belongs to exactly one category.
          q = q.eq("category", data.category);
        }
        // Subcategory, sector and geography are independent filters, combinable
        // with the category so discovery can narrow on any dimension.
        if (data?.section) q = q.eq("section", data.section);
        if (data?.sector) q = q.contains("sectors", [data.sector]);
        if (data?.geography) q = q.contains("geographies", [data.geography]);
        if (data?.search) q = q.ilike("title", `%${data.search}%`);
        if (data?.surface) q = q.contains("surfaces", [data.surface]);
        if (data?.before) q = q.lt("published_at", data.before);
        const { data: rows, error } = await q;
        if (error) throw new Error(error.message);
        return { posts: rows ?? [] };
      },
      () => savedList(data ?? {}),
      () => ({ posts: [], unavailable: true }),
    );
    if (
      result.source === "stale" ||
      result.source === "snapshot" ||
      result.source === "unavailable"
    ) {
      setResponseHeader("x-mwenendo-fallback", result.source);
      setResponseHeader("cache-control", "private, no-store");
    }
    return result.value;
  });

export const getPublishedPost = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const { publicNewsCache } = await import("./public-news/cache.server");
    const { savedArticle } = await import("./public-news/snapshot");
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const result = await publicNewsCache.read<import("./public-news/snapshot").PublicDetailResult>(
      `article:${data.slug}`,
      async () => {
        const { data: post, error } = await firestoreAdmin
          .from("news_posts")
          .select(
            "id, title, slug, excerpt, body, infographics, cover_image_url, cover_alt, image_caption, image_subject, image_credit, image_type, category, tags, author_name, published_at, franchise, so_what, video_storage_path, video_thumbnail_path, video_duration_seconds, video_width, video_height, audio_storage_path, audio_duration_seconds, attribution_class, attribution_credits, original_label",
          )
          .eq("status", "published")
          .eq("visibility", "public")
          .lte("published_at", new Date().toISOString())
          .eq("slug", data.slug)
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!post) {
          // Merged or renamed article: hand the caller the canonical slug so the
          // old URL answers with a permanent redirect instead of a 404.
          const { data: hop } = await firestoreAdmin
            .from("news_slug_redirects")
            .select("target_slug")
            .eq("slug", data.slug)
            .maybeSingle();
          const redirectTo = (hop as { target_slug?: string } | null)?.target_slug ?? null;
          return { post: null, related: [], redirectTo };
        }

        // Videos live in Firebase Storage — hand the public page a fresh URL.
        const signVideo = async (path: string | null) => {
          if (!path) return null;
          const { data: signed } = await firestoreAdmin.storage
            .from("video-assets")
            .createSignedUrl(path, 60 * 60 * 24 * 7);
          return signed?.signedUrl ?? null;
        };
        const signAudio = async (path: string | null) => {
          if (!path) return null;
          const { data: signed } = await firestoreAdmin.storage
            .from("video-assets")
            .createSignedUrl(path, 60 * 60 * 24 * 7);
          return signed?.signedUrl ?? null;
        };
        // A listicle written from an animated chart plays that chart inside the story.
        const { chartVideoForArticle } = await import("@/lib/newsroom/market-listicle.server");
        const [videoUrl, videoPosterUrl, audioUrl, chartVideo] = await Promise.all([
          signVideo(post.video_storage_path ?? null),
          signVideo(post.video_thumbnail_path ?? null),
          signAudio((post as { audio_storage_path?: string | null }).audio_storage_path ?? null),
          chartVideoForArticle(firestoreAdmin, post.id).catch(() => null),
        ]);

        // Related stories: score recent coverage by shared category, tag overlap
        // and headline-word overlap so "Read next" is genuinely relevant rather
        // than just the newest item in the same section.
        const { data: pool } = await firestoreAdmin
          .from("news_posts")
          .select(
            "id, title, slug, excerpt, cover_image_url, category, extra_categories, section, subsection, geo_scope, tags, published_at",
          )
          .eq("status", "published")
          .eq("visibility", "public")
          .lte("published_at", new Date().toISOString())
          .neq("id", post.id)
          .order("published_at", { ascending: false })
          .limit(300);

        const STOP = new Set([
          "the",
          "a",
          "an",
          "of",
          "in",
          "on",
          "to",
          "for",
          "and",
          "or",
          "with",
          "after",
          "over",
          "from",
          "at",
          "by",
          "as",
          "is",
          "are",
          "was",
          "were",
          "its",
          "new",
          "says",
          "said",
          "kenya",
          "kenyan",
        ]);
        const words = (s: string) =>
          new Set(
            s
              .toLowerCase()
              .replace(/[^a-z0-9\s]/g, " ")
              .split(/\s+/)
              .filter((w) => w.length > 3 && !STOP.has(w)),
          );
        const baseWords = words(`${post.title} ${post.excerpt ?? ""}`);
        const baseTags = new Set(((post.tags ?? []) as string[]).map((t) => t.toLowerCase()));
        // An editor's in-body links are stronger evidence of relevance than a
        // shared broad desk: carry those choices into Read Next too.
        const editorialLinks = new Set(
          [...String(post.body ?? "").matchAll(/\]\(\/news\/([^\s)#?]+)(?:[?#][^\s)]*)?\)/g)].map(
            (match) => match[1],
          ),
        );
        const now = Date.now();
        const { relatedness } = await import("@/lib/newsroom/classify.server");
        const base = {
          category: String(post.category ?? "general"),
          extra_categories: ((post as any).extra_categories ?? []) as string[],
          section: (post as any).section ?? null,
          subsection: (post as any).subsection ?? null,
          geo_scope: (post as any).geo_scope ?? null,
          tags: (post.tags ?? []) as string[],
        };

        const scored = ((pool ?? []) as Array<Record<string, any>>).map((r) => {
          // Editorial closeness first: same subsection beats same section, which
          // beats merely sharing a broad category.
          let score = relatedness(base, {
            category: String(r.category ?? "general"),
            extra_categories: (r.extra_categories ?? []) as string[],
            section: r.section ?? null,
            subsection: r.subsection ?? null,
            geo_scope: r.geo_scope ?? null,
            tags: (r.tags ?? []) as string[],
          });
          if (editorialLinks.has(String(r.slug))) score += 100;
          const tags = new Set(((r.tags ?? []) as string[]).map((t) => String(t).toLowerCase()));
          for (const t of tags) if (baseTags.has(t)) score += 1;
          const rw = words(String(r.title ?? ""));
          for (const w of rw) if (baseWords.has(w)) score += 1.5;
          if (r.cover_image_url) score += 0.5;
          const ageDays = r.published_at ? (now - Date.parse(r.published_at)) / 864e5 : 90;
          score += Math.max(0, 2 - ageDays / 7); // recency nudge, never dominant
          return { row: r, score };
        });

        scored.sort((a, b) => b.score - a.score);
        const related = scored.slice(0, 6).map((s) => s.row);
        const relatedSlugs = new Set(related.map((r) => String(r.slug)));
        const latest = ((pool ?? []) as Array<Record<string, any>>)
          .filter((r) => !relatedSlugs.has(String(r.slug)))
          .slice(0, 5);

        // Names in this story that earlier coverage is filed under; the page
        // turns the first few into in-text links.
        const { crossLinkCandidates } = await import("@/lib/newsroom/cross-links");
        const crossLinks = crossLinkCandidates(
          String(post.body ?? ""),
          ((pool ?? []) as Array<Record<string, any>>).map((r) => ({
            slug: String(r.slug ?? ""),
            title: String(r.title ?? ""),
            tags: (r.tags ?? []) as string[],
          })),
        );

        // Global admin switch for the free listen-to-this-article player.
        let audioReaderEnabled = true;
        try {
          const { data: settings } = await firestoreAdmin
            .from("newsroom_settings")
            .select("config")
            .eq("id", "default")
            .maybeSingle();
          const cfg = ((settings as { config?: Record<string, unknown> } | null)?.config ?? {}) as {
            article_audio_enabled?: boolean;
          };
          audioReaderEnabled = cfg.article_audio_enabled !== false;
        } catch {
          /* settings are advisory: default the reader on */
        }

        type RelatedCard = {
          id: string;
          slug: string;
          title: string;
          excerpt: string | null;
          cover_image_url: string | null;
          category: string;
          published_at: string | null;
        };

        return {
          post: {
            ...post,
            video_url: videoUrl,
            video_poster_url: videoPosterUrl,
            audio_url: audioUrl,
            chart_video: chartVideo,
          },
          audioReaderEnabled,
          redirectTo: null as string | null,
          related: related as unknown as RelatedCard[],
          latest: latest as unknown as RelatedCard[],
          crossLinks,
        };
      },
      () => savedArticle(data.slug),
      () => ({ post: null, related: [], latest: [], redirectTo: null, unavailable: true }),
    );
    if (
      result.source === "stale" ||
      result.source === "snapshot" ||
      result.source === "unavailable"
    ) {
      setResponseHeader("x-mwenendo-fallback", result.source);
      setResponseHeader("cache-control", "private, no-store");
    }
    return result.value;
  });

export const clearPublishedPosts = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({}).optional().parse(d))
  .handler(async ({ context }) => {
    const { invalidateArticlesCache } = await import("@/lib/firebase/db.server");
    const { clearInMemoryPublishedCards } = await import("@/lib/newsroom/board.server");
    const { clearPublicNewsCache } = await import("./public-news/cache.server");
    const { clearPublicPagesCache } = await import("./public-news/pages.server");

    if (!context.db || isFallbackDb(context.db)) {
      ensureInMemoryPosts(context.userId);
      let deletedCount = 0;
      for (const [id, post] of inMemoryPosts.entries()) {
        if (post.status === "published") {
          inMemoryPosts.delete(id);
          deletedCount++;
        }
      }
      clearInMemoryPublishedCards();
      clearPublicNewsCache();
      clearPublicPagesCache();
      return { ok: true, deletedCount };
    }

    const claims = (context as { claims?: Record<string, unknown> }).claims;
    const admin = await isAdmin(context.db, context.userId, claims);
    const idToken = (context as { idToken?: string | null }).idToken;
    if (!admin || !idToken) {
      throw new Error("Only signed-in administrators can clear all published articles.");
    }

    let deletedCount = 0;
    const deletedSlugs: string[] = [];

    for (;;) {
      const { data: batch, error: listErr } = await firestoreAdmin
        .from("news_posts")
        .select("id, slug")
        .eq("status", "published")
        .limit(500);
      if (listErr) throw new Error(listErr.message);
      const rows = (batch ?? []) as Array<{ id: string; slug?: string | null }>;
      if (rows.length === 0) break;

      const ids = rows.map((r) => r.id).filter(Boolean);
      for (const r of rows) {
        if (r.slug) deletedSlugs.push(r.slug);
      }
      if (ids.length === 0) break;

      const { error: delErr } = await firestoreAdmin.from("news_posts").delete().in("id", ids);
      if (delErr) throw new Error(delErr.message);
      deletedCount += ids.length;
      if (rows.length < 500) break;
    }

    if (deletedSlugs.length > 0) {
      for (let i = 0; i < deletedSlugs.length; i += 200) {
        const chunk = deletedSlugs.slice(i, i + 200);
        try {
          await firestoreAdmin.from("news_slug_redirects").delete().in("new_slug", chunk);
        } catch {
          /* redirect cleanup is best-effort */
        }
      }
    }

    try {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ status: "archived", post_id: null } as never)
        .eq("status", "published");
    } catch {
      /* lead archival is best-effort */
    }

    try {
      await firestoreAdmin
        .from("news_stories")
        .update({ status: "archived" } as never)
        .eq("status", "published");
    } catch {
      /* story archival is best-effort */
    }

    clearInMemoryPublishedCards();
    invalidateArticlesCache();
    clearPublicNewsCache();
    clearPublicPagesCache();

    return { ok: true, deletedCount };
  });
