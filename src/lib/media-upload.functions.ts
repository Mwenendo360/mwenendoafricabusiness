import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb } from "@/lib/firebase/env.server";
import { displayNewsMediaUrl, NEWS_MEDIA_BUCKET, newsMediaUrl } from "@/lib/newsroom/media-url";

/**
 * Authenticated chunked upload fallback used by browser uploaders when direct
 * Firebase Storage `uploadBytes` is blocked by storage rules or bucket policies.
 * Writes base64 chunks into `newsroom_media_chunks` + manifest into
 * `newsroom_media_objects` so `/api/public/news-image/$` serves the asset immediately.
 */
export const uploadClientMediaChunk = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        path: z.string().min(5).max(512),
        content_type: z.string().min(3).max(120),
        byte_length: z
          .number()
          .int()
          .min(0)
          .max(15 * 1024 * 1024),
        chunk_index: z.number().int().min(0).max(79),
        total_chunks: z.number().int().min(1).max(80),
        data_b64: z.string().min(1).max(460_000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const cleanPath = data.path.replace(/^\/+/, "");
    if (!context.userId || !cleanPath.startsWith(`${context.userId}/`)) {
      throw new Error("Unauthorized upload path.");
    }
    const { newsroomRoleOf } = await import("@/lib/newsroom/admin.server");
    const role = await newsroomRoleOf(context.userId, context.db, context.claims);
    if (!role) {
      throw new Error("You need a newsroom role to upload media.");
    }

    if (isFallbackDb(context.db)) {
      return {
        path: cleanPath,
        url: displayNewsMediaUrl(newsMediaUrl(cleanPath)),
        done: data.chunk_index === data.total_chunks - 1,
      };
    }

    const { mediaObjectId } = await import("@/lib/firebase/db.server");
    const objectId = mediaObjectId(cleanPath);

    const { error: chunkErr } = await context.db.from("newsroom_media_chunks").upsert(
      {
        id: `${objectId}_${data.chunk_index}`,
        object_id: objectId,
        chunk_index: data.chunk_index,
        data_b64: data.data_b64,
      },
      { onConflict: "id" },
    );
    if (chunkErr) {
      throw new Error(`Upload chunk failed: ${chunkErr.message}`);
    }

    const isLast = data.chunk_index === data.total_chunks - 1;
    if (isLast) {
      const { error: metaErr } = await context.db.from("newsroom_media_objects").upsert(
        {
          id: objectId,
          path: cleanPath,
          bucket: NEWS_MEDIA_BUCKET,
          content_type: data.content_type,
          byte_length: data.byte_length,
          storage_backend: "firestore_chunks",
          download_token: null,
          chunk_count: data.total_chunks,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      );
      if (metaErr) {
        throw new Error(`Upload manifest failed: ${metaErr.message}`);
      }
    }

    return {
      path: cleanPath,
      url: displayNewsMediaUrl(newsMediaUrl(cleanPath)),
      done: isLast,
    };
  });
