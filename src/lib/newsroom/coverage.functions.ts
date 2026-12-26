import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";

const ClusterInputSchema = z.object({
  headline: z.string().trim().min(8).max(300),
  url: z.string().url().max(2048),
  source: z.string().trim().max(160).optional(),
  domain: z.string().trim().max(160).optional(),
  publishedAt: z.string().trim().max(60).nullish(),
  snippet: z.string().trim().max(1200).optional(),
  region: z.string().trim().max(120).optional(),
  topic: z.string().trim().max(120).nullish(),
  related: z
    .array(
      z.object({
        url: z.string().url().max(2048),
        title: z.string().trim().max(300).optional(),
        source: z.string().trim().max(160).optional(),
        domain: z.string().trim().max(160).optional(),
      }),
    )
    .max(20)
    .optional(),
});

/** Preview the full information landscape around one detected story. */
export const previewStoryCluster = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => ClusterInputSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { buildStoryCluster } = await import("./coverage.server");
    return buildStoryCluster(data);
  });

/** Cluster the coverage and export it to the Command Centre as one lead. */
export const exportStoryClusterToNewsroom = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    ClusterInputSchema.extend({ note: z.string().trim().max(600).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const [{ buildStoryCluster, exportClusterAsLead }, { loadSettings }] = await Promise.all([
      import("./coverage.server"),
      import("./pipeline.server"),
    ]);
    const settings = await loadSettings();
    const cluster = await buildStoryCluster(data);
    const res = await exportClusterAsLead(cluster, settings.config, {
      note: data.note,
      topic: data.topic ?? undefined,
    });
    return { ...res, cluster };
  });

/**
 * Top Stories → finished article, in one pass.
 *
 * Retrieves and verifies the coverage, writes the full Mwenendo article on the
 * original news angle, runs the mandatory automated checks (fact-check,
 * attribution audit, confidence, duplicate and image gates) and hands it
 * straight to publishing and distribution. No lead review step: only a story
 * that FAILS a critical check is flagged for a human.
 */
export const publishTopStoryDirect = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => ClusterInputSchema.parse(d))
  .handler(async ({ data, context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const [{ buildStoryCluster, exportClusterAsLead }, pipeline] = await Promise.all([
      import("./coverage.server"),
      import("./pipeline.server"),
    ]);

    const settings = await pipeline.loadSettings();
    const cluster = await buildStoryCluster(data);
    const exported = await exportClusterAsLead(cluster, settings.config, {
      topic: data.topic ?? undefined,
      direct: true,
    });
    if (exported.duplicate) {
      return {
        duplicate: true,
        duplicate_kind: exported.duplicate_kind ?? ("queued" as const),
        lead_status: exported.lead_status ?? null,
        post_title: exported.post_title ?? null,
        outcome: "duplicate" as const,
        cluster,
        slug: exported.slug ?? null,
      };
    }

    if (!exported.lead_id) {
      throw new Error("The story could not be prepared for writing.");
    }

    const { data: fetchedRow, error: fetchRowError } = await db
      .from("newsroom_leads")
      .select("*")
      .eq("id", exported.lead_id)
      .maybeSingle();
    const row = fetchedRow ?? exported.lead ?? null;
    if (!row) {
      throw new Error(
        fetchRowError?.message
          ? `The story could not be prepared for writing (${fetchRowError.message}).`
          : "The story could not be prepared for writing.",
      );
    }

    const result = await pipeline.processLead(row as never, {
      ...settings.config,
      writer_mode: "internal",
    });

    const { data: after } = await db
      .from("newsroom_leads")
      .select("status, post_id, review_reason, last_error")
      .eq("id", exported.lead_id)
      .maybeSingle();
    const status = (after as { status?: string } | null)?.status ?? "";
    let slug: string | null = null;
    const postId = (after as { post_id?: string | null } | null)?.post_id ?? null;
    if (postId) {
      const { data: post } = await db
        .from("news_posts")
        .select("slug")
        .eq("id", postId)
        .maybeSingle();
      slug = ((post as { slug?: string } | null)?.slug ?? null) as string | null;
    }

    return {
      duplicate: false,
      lead_id: exported.lead_id,
      outcome: result.outcome,
      status,
      slug,
      reason: ((after as { review_reason?: string | null } | null)?.review_reason ??
        (after as { last_error?: string | null } | null)?.last_error ??
        null) as string | null,
      sources: exported.sources,
      independent_sources: exported.independent_sources ?? 0,
      cluster,
    };
  });
