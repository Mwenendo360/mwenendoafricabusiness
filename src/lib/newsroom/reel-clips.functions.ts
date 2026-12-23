import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { collectAiClip, fetchStockClip, searchStockClips, startAiClip } from "./reel-clips.server";
import type { AiClipState } from "./reel-clips";

type Storage = {
  from: (bucket: string) => {
    upload: (
      path: string,
      body: Blob,
      opts: { contentType: string; upsert: boolean },
    ) => Promise<{ error: { message: string } | null }>;
    createSignedUrl: (
      path: string,
      seconds: number,
    ) => Promise<{ data: { signedUrl: string } | null; error: unknown }>;
  };
};

/** Keeps a clip with the post's other media and returns its link. */
async function storeClip(
  storage: Storage,
  userId: string,
  rowId: string,
  bytes: Uint8Array,
  source: string,
): Promise<string> {
  const path = `${userId}/social/${rowId}/clip-${source}-${Date.now()}.mp4`;
  const { error } = await storage
    .from("news-media")
    .upload(path, new Blob([new Uint8Array(bytes)], { type: "video/mp4" }), {
      contentType: "video/mp4",
      upsert: false,
    });
  if (error) throw new Error(`The clip could not be stored: ${error.message}`);
  const { data: signed, error: signErr } = await storage
    .from("news-media")
    .createSignedUrl(path, 60 * 60 * 24 * 365);
  if (signErr || !signed?.signedUrl) throw new Error("Could not create a clip link.");
  return signed.signedUrl;
}

/** Searches free library footage for a slide. Costs nothing. */
export const searchReelStockClips = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ query: z.string().trim().min(2).max(80), portrait: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    return searchStockClips(data.query, data.portrait);
  });

/** Copies a chosen library clip into the post's own storage so it never disappears. */
export const importReelStockClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), clip_id: z.number().int().positive() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { bytes, credit } = await fetchStockClip(data.clip_id);
    return {
      url: await storeClip(
        db.storage as unknown as Storage,
        context.userId,
        data.id,
        bytes,
        "stock",
      ),
      credit,
    };
  });

/** Starts an AI-made clip from a slide's picture. Runs only when an editor asks, and uses AI credit. */
export const startReelAiClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        image_base64: z.string().min(100).max(6_000_000),
        mime: z.enum(["image/jpeg", "image/png"]),
        portrait: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    return startAiClip(
      data.image_base64.replace(/^data:[^;]+;base64,/, ""),
      data.mime,
      data.portrait,
    );
  });

/** Checks an AI clip that is being made; once finished it is stored with the post. */
export const collectReelAiClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ id: z.string().uuid(), job_id: z.string().regex(/^video_[A-Za-z0-9]{6,80}$/) })
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<AiClipState> => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const state = await collectAiClip(data.job_id);
    if (state.status !== "done") return state;
    return {
      status: "done",
      url: await storeClip(
        db.storage as unknown as Storage,
        context.userId,
        data.id,
        state.bytes,
        "ai",
      ),
    };
  });
