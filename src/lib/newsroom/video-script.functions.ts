import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { writeVideoScript } from "./video-script.server";
import { VIDEO_LENGTH_IDS } from "./video-script";

/**
 * Retells a queued video's article as a script written for video, at the length
 * the editor chose. Only runs when an editor asks, and saves nothing: the
 * editor sees the script in the box and decides what to keep.
 */
export const rewriteQueueVideoScript = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1),
        length: z.enum(VIDEO_LENGTH_IDS),
        portrait: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id, post_id, headline")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const queued = row as Record<string, unknown>;
    if (!queued["post_id"])
      return { ok: false as const, message: "This video has no article to write the script from." };
    const { data: post } = await db
      .from("news_posts")
      .select("title, excerpt, body")
      .eq("id", String(queued["post_id"]))
      .maybeSingle();
    const story = (post ?? {}) as Record<string, unknown>;
    return writeVideoScript({
      article: {
        title: String(story["title"] ?? queued["headline"] ?? ""),
        excerpt: String(story["excerpt"] ?? ""),
        body: String(story["body"] ?? ""),
      },
      length: data.length,
      portrait: data.portrait !== false,
    });
  });
