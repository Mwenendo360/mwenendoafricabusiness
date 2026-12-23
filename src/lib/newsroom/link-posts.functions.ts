import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { articleUrlForSlug, imageIsReachable } from "./publish-guard.server";
import { mergeConfig } from "./config";

const platformSchema = z.enum(["facebook", "twitter", "linkedin"]);

export type LinkPostArticle = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  cover_image_url: string;
  published_at: string | null;
};

export const listLinkPostArticles = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ search: z.string().trim().max(120).optional().default("") }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const { assertAdmin } = await import("./admin.server");
    const db = await assertAdmin(context.userId, context.claims, context.db);
    let query = db
      .from("news_posts")
      .select("id, title, slug, excerpt, cover_image_url, published_at")
      .eq("status", "published")
      .eq("visibility", "public")
      .not("cover_image_url", "is", null)
      .order("published_at", { ascending: false, nullsFirst: false })
      .limit(80);
    if (data.search) query = query.ilike("title", `%${data.search}%`);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return {
      articles: (rows ?? []).filter((row): row is LinkPostArticle => Boolean(row.cover_image_url)),
    };
  });

export const createLinkPostDistribution = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        post_id: z.string().trim().min(1),
        text: z.string().trim().min(1).max(4000),
        platforms: z
          .array(platformSchema)
          .min(1)
          .max(3)
          .transform((items) => [...new Set(items)]),
        scheduled_at: z.string().datetime().nullable().optional().default(null),
        publish_now: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { assertAdmin } = await import("./admin.server");
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: article, error } = await db
      .from("news_posts")
      .select("id, title, slug, cover_image_url, status, visibility")
      .eq("id", data.post_id)
      .maybeSingle();
    if (error || !article) throw new Error(error?.message ?? "Published article not found.");
    if (article.status !== "published" || article.visibility !== "public") {
      throw new Error("Only public, published Mwenendo articles can become Link Posts.");
    }
    if (!article.cover_image_url) throw new Error("This article has no approved preview image.");
    const image = await imageIsReachable(article.cover_image_url);
    if (!image.ok) throw new Error(`The approved article preview is unavailable. ${image.reason}`);
    const linkUrl = articleUrlForSlug(article.slug);
    if (!linkUrl) throw new Error("This article has no valid public link.");
    const { data: settings } = await db
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const autopost = mergeConfig(settings?.config as object | undefined).autopost;
    const controlMode = autopost.control_mode ?? "auto";
    const approvalState =
      controlMode === "auto"
        ? "not_required"
        : controlMode === "manual"
          ? "pending"
          : autopost.require_social_review !== true && autopost.require_approval !== true
            ? "not_required"
            : "in_review";

    const scheduleKey = data.scheduled_at ?? null;
    let duplicateQuery = db
      .from("newsroom_social_queue")
      .select("id, platform")
      .eq("post_id", article.id)
      .eq("post_kind", "link")
      .in("platform", data.platforms)
      .in("status", ["pending", "sent", "scheduled"]);
    duplicateQuery = scheduleKey
      ? duplicateQuery.eq("scheduled_at", scheduleKey)
      : duplicateQuery.is("scheduled_at", null);
    const { data: duplicates } = await duplicateQuery;
    if ((duplicates ?? []).length) {
      const names = (duplicates ?? [])
        .map((row) => (row.platform === "twitter" ? "X" : row.platform))
        .join(", ");
      throw new Error(`A matching Link Post is already queued for ${names}.`);
    }

    const { data: recent } = await db
      .from("newsroom_social_queue")
      .select("repost_seq")
      .eq("post_id", article.id)
      .eq("post_kind", "link")
      .order("repost_seq", { ascending: false })
      .limit(1);
    const repostSeq = Number(recent?.[0]?.repost_seq ?? -1) + 1;
    const rows = data.platforms.map((platform) => ({
      post_id: article.id,
      slug: article.slug,
      headline: article.title,
      platform,
      post_kind: "link",
      channel: "publer",
      status: "pending",
      text: data.text,
      image_url: article.cover_image_url,
      image_aspect: "16:9",
      image_text: null,
      link_url: linkUrl,
      link_in_comment: platform !== "twitter",
      comment_text: platform !== "twitter" ? `Full story: ${linkUrl}` : null,
      comment_status: platform !== "twitter" ? "pending" : "none",
      scheduled_at: data.publish_now ? null : scheduleKey,
      repost_seq: repostSeq,
      control_mode: controlMode,
      approval_state: approvalState,
      paused: false,
    }));
    const { data: inserted, error: insertError } = await db
      .from("newsroom_social_queue")
      .insert(rows)
      .select("id, platform");
    if (insertError) throw new Error(insertError.message);

    if (data.publish_now && inserted?.length) {
      const { loadSettings } = await import("./pipeline.server");
      const { processAutoPostQueue } = await import("./autopost.server");
      const settings = await loadSettings();
      const result = await processAutoPostQueue(settings.config, {
        force: true,
        limit: inserted.length,
        ids: inserted.map((row) => row.id),
      });
      return {
        queued: inserted.length,
        sent: true,
        processed: Number(result.processed ?? 0),
        published: Number(result.published ?? 0),
        failed: Number(result.failed ?? 0),
      };
    }
    return { queued: inserted?.length ?? 0, sent: false, processed: 0, published: 0, failed: 0 };
  });
