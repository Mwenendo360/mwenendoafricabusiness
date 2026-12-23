import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";

// Approvals desk: held first publications (status = review) and held
// revisions (pending versions). Every action runs as the signed-in editor.

export const listApprovals = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = context.db;
    if (!context.userId) {
      return {
        articles: [],
        revisions: [],
        lastCycleAt: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
      };
    }
    const [held, pending, events] = await Promise.all([
      db
        .from("news_posts")
        .select("id,title,excerpt,category,author_name,created_at")
        .eq("status", "review")
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("news_article_versions")
        .select("id,post_id,version_number,title,summary,content,created_at,metadata")
        .eq("metadata->>state", "pending_approval")
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("newsroom_events")
        .select("created_at")
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    if (held.error) throw new Error(held.error.message);
    if (pending.error) throw new Error(pending.error.message);
    const pendingRows = (pending.data ?? []) as Array<Record<string, unknown>>;
    const ids = [...new Set(pendingRows.map((v) => String(v["post_id"] ?? "")).filter(Boolean))];
    const live = ids.length
      ? ((await db.from("news_posts").select("id,title,excerpt,body").in("id", ids)).data ?? [])
      : [];
    const liveById = new Map(
      (live as Array<Record<string, unknown>>).map((p) => [String(p["id"]), p]),
    );
    return {
      articles: held.data ?? [],
      revisions: pendingRows.map((v) => ({
        ...v,
        metadata: undefined,
        live: liveById.get(String(v["post_id"] ?? "")) ?? null,
      })),
      lastCycleAt:
        ((events.data as Array<Record<string, unknown>> | null)?.[0]?.["created_at"] as
          | string
          | null) ?? null,
    };
  });

const Id = z.object({ id: z.string().min(1) });

export const approveHeldArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ context, data }) => {
    const { error } = await context.db.rpc("approve_article_publication", {
      p_post_id: data.id,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const rejectHeldArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ context, data }) => {
    const { error } = await context.db
      .from("news_posts")
      .update({ status: "draft" } as never)
      .eq("id", data.id)
      .eq("status", "review");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const approveHeldRevision = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ context, data }) => {
    const { error } = await context.db.rpc("approve_article_revision", {
      p_version_id: data.id,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const rejectHeldRevision = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ context, data }) => {
    const { error } = await context.db.rpc("reject_article_revision", {
      p_version_id: data.id,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
