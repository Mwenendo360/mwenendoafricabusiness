import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
const idsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(10) });

export const listQueueVideos = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => idsSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select("*")
      .eq("post_kind", "video")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const matching = (rows ?? []).filter(
      (row) =>
        data.ids.includes(row.id) ||
        (row.card_spec as { sourceQueueIds?: string[] } | null)?.sourceQueueIds?.some((id) =>
          data.ids.includes(id),
        ),
    );
    for (const row of matching) {
      if (row.permalink || !row.publer_post_id?.startsWith("buffer:")) continue;
      try {
        const { bufferQuery } = await import("@/lib/buffer.server");
        const result = await bufferQuery<{ post: { status: string; externalLink: string | null } }>(
          "query($input: PostInput!) { post(input: $input) { status externalLink } }",
          { input: { id: row.publer_post_id.slice(7) } },
        );
        if (result.post?.externalLink) {
          row.permalink = result.post.externalLink;
          await db
            .from("newsroom_social_queue")
            .update({ permalink: row.permalink } as never)
            .eq("id", row.id);
        }
      } catch {
        /* Keep the saved video visible if Buffer cannot be reached. */
      }
    }
    const newest = matching[0]?.card_spec as { videoAssetId?: string } | undefined;
    return {
      rows: matching.filter(
        (row) =>
          (row.card_spec as { videoAssetId?: string } | null)?.videoAssetId ===
          newest?.videoAssetId,
      ),
    };
  });

/** Explicit recovery of an already-uploaded legacy reel; reads never create posts. */
export const recoverQueueVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => idsSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select("*")
      .in("id", data.ids);
    if (error || !rows?.length) throw new Error("The saved reel could not be found.");
    const spec = rows[0]?.card_spec as Record<string, unknown> | null;
    const url = spec?.["videoUrl"];
    if (typeof url !== "string") throw new Error("No saved video is attached.");
    if (rows.some((row) => ["sending", "sent", "published", "scheduled"].includes(row.status)))
      throw new Error("This reel has already been sent.");
    const { data: existing } = await db
      .from("newsroom_social_queue")
      .select("id,card_spec")
      .eq("post_kind", "video")
      .contains("card_spec", { videoUrl: url });
    if (existing?.length) return { ids: existing.map((row) => row.id), url };
    const { createIndependentVideo } = await import("./video-posts.server");
    const ids = await createIndependentVideo(
      db,
      rows as Record<string, unknown>[],
      url,
      spec ?? {},
      (spec?.["reelSlides"] ?? []) as import("./card-canvas").ReelSlide[],
    );
    // Stop legacy picture rows accidentally sending the same video again.
    for (const row of rows) {
      const old = { ...((row.card_spec as Record<string, unknown>) ?? {}) };
      delete old["videoUrl"];
      const { error: updateError } = await db
        .from("newsroom_social_queue")
        .update({ card_spec: old } as never)
        .eq("id", row.id);
      if (updateError) throw new Error(updateError.message);
    }
    return { ids, url };
  });

export const clearQueueVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => idsSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select("*")
      .in("id", data.ids);
    if (error || rows?.length !== data.ids.length)
      throw new Error("Some video posts could not be found.");
    const { videoClearanceIssue } = await import("./video-posts.server");
    for (const row of rows) {
      const issue = videoClearanceIssue(row as Record<string, unknown>);
      if (issue) throw new Error(issue);
    }
    const { error: saveError } = await db
      .from("newsroom_social_queue")
      .update({
        approval_state: "approved",
        control_mode: "manual",
        paused: false,
        editing_until: null,
        last_error: null,
      } as never)
      .in("id", data.ids)
      .in("status", ["pending", "failed"]);
    if (saveError) throw new Error(saveError.message);
    return { ok: true };
  });

export const publishQueueVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => idsSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select("*")
      .in("id", data.ids);
    if (error || rows?.length !== data.ids.length)
      throw new Error("Some video posts could not be found.");
    const { videoClearanceIssue } = await import("./video-posts.server");
    // A page that already has the video is left alone, so the others can still be sent.
    const waiting = rows.filter(
      (row) => !["sending", "sent", "published", "scheduled"].includes(row.status),
    );
    if (!waiting.length) throw new Error("This video has already gone out on every page.");
    for (const row of waiting) {
      const issue = videoClearanceIssue(row as Record<string, unknown>);
      if (issue) throw new Error(issue);
      if (row.approval_state !== "approved")
        throw new Error("Clear the video manually before publishing.");
    }
    const sendIds = waiting.map((row) => row.id);
    const { runCreditFree } = await import("./ai-intent.server");
    return runCreditFree("publishing a manually cleared video", async () => {
      const { processAutoPostQueue } = await import("./autopost.server");
      const { loadSettings } = await import("./pipeline.server");
      const { config } = await loadSettings();
      await processAutoPostQueue(config, {
        ids: sendIds,
        limit: sendIds.length,
        force: true,
        manualVideo: true,
      });
      const { data: outcomes, error: readError } = await db
        .from("newsroom_social_queue")
        .select("id,platform,status,permalink,last_error,comment_status")
        .in("id", data.ids);
      if (readError) throw new Error(readError.message);
      return { rows: outcomes ?? [] };
    });
  });
