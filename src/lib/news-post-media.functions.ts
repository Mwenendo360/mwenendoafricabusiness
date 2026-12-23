// Editor-supplied photography for Mwenendo articles: direct uploads, a
// collage builder that composes real photographs, and an AI caption writer.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { GEMINI_MODELS, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";
import { newsMediaUrl } from "@/lib/newsroom/media-url";

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function extFromContentType(ct: string): string {
  const m: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  return m[ct.toLowerCase()] ?? "png";
}

async function signMedia(path: string): Promise<string> {
  return newsMediaUrl(path);
}

/** Save an uploaded/composed image into the editor's internal gallery. */
async function recordInGallery(
  db: any,
  userId: string,
  args: {
    path: string;
    kind: string;
    postId?: string;
    contentType?: string;
    caption?: string;
    subjectName?: string;
    photoCredit?: string;
  },
) {
  await db.from("news_media_gallery").upsert(
    {
      user_id: userId,
      storage_path: args.path,
      bucket: "news-media",
      kind: args.kind,
      post_id: args.postId ?? null,
      content_type: args.contentType ?? null,
      caption: args.caption ?? null,
      subject_name: args.subjectName || null,
      photo_credit: args.photoCredit || null,
    },
    { onConflict: "user_id,storage_path" },
  );
}

async function storePng(
  db: any,
  userId: string,
  postId: string,
  bytes: Uint8Array,
  kind: string,
) {
  const path = `${userId}/posts/${postId}/${kind}-${Date.now()}.png`;
  const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
  const { error } = await db.storage
    .from("news-media")
    .upload(path, blob, { contentType: "image/png", upsert: false });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  await recordInGallery(db, userId, { path, kind, postId, contentType: "image/png" });
  return { path, url: await signMedia(path) };
}

/** List the editor's saved gallery images, newest first. */
export const listNewsGallery = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(120).default(60) }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const { data: rows, error } = await context.db
      .from("news_media_gallery")
      .select("id, storage_path, kind, caption, subject_name, photo_credit, created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    const items = await Promise.all(
      (rows ?? []).map(async (r: any) => ({
        id: r.id as string,
        kind: r.kind as string,
        caption: (r.caption as string | null) ?? "",
        subject_name: (r.subject_name as string | null) ?? "",
        photo_credit: (r.photo_credit as string | null) ?? "",
        created_at: r.created_at as string,
        url: await signMedia(r.storage_path as string),
      })),
    );
    return { items };
  });

/** Update the subject name and photo credit stored with a gallery image. */
export const updateNewsGalleryMeta = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1).max(128),
        subject_name: z.string().trim().max(160).optional().default(""),
        photo_credit: z.string().trim().max(160).optional().default(""),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { error } = await context.db
      .from("news_media_gallery")
      .update({
        subject_name: data.subject_name || null,
        photo_credit: data.photo_credit || null,
      } as never)
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Remove an image from the gallery (and from storage). */
export const deleteNewsGalleryItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1).max(128) }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: row } = await context.db
      .from("news_media_gallery")
      .select("storage_path")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!row) throw new Error("Image not found in your gallery.");
    await context.db.storage
      .from("news-media")
      .remove([(row as { storage_path: string }).storage_path]);
    const { error } = await context.db
      .from("news_media_gallery")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Upload a real photograph for use as the featured image or in a collage. */
export const uploadPostPhoto = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1).max(128),
        content_type: z.string().min(3).max(80),
        data_base64: z.string().min(10).max(14_000_000), // ~10MB binary
        subject_name: z.string().trim().max(160).optional().default(""),
        photo_credit: z.string().trim().max(160).optional().default(""),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const ct = data.content_type.toLowerCase();
    if (!ct.startsWith("image/")) throw new Error("Expected an image file.");
    const bytes = base64ToBytes(data.data_base64);
    if (bytes.byteLength > 10 * 1024 * 1024) throw new Error("Image too large (max 10MB).");
    const path = `${context.userId}/posts/${data.id}/photo-${Date.now()}.${extFromContentType(ct)}`;
    const blob = new Blob([new Uint8Array(bytes)], { type: ct });
    const { error } = await context.db.storage
      .from("news-media")
      .upload(path, blob, { contentType: ct, upsert: false });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    await recordInGallery(context.db, context.userId, {
      path,
      kind: "upload",
      postId: data.id,
      contentType: ct,
      subjectName: data.subject_name,
      photoCredit: data.photo_credit,
    });
    return { url: await signMedia(path), path };
  });

/**
 * Compose exactly two supplied assets into a split collage. The first is the
 * human/context image and the second is an infographic or explanatory visual.
 */
export const createPostCollage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1).max(128),
        image_urls: z.array(z.string().url().max(2048)).length(2),
        layout: z.literal("split").default("split"),
        note: z.string().trim().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const images: string[] = [];
    for (const url of data.image_urls) {
      const res = await fetch(url);
      if (!res.ok) throw new Error("One of the photographs could not be downloaded.");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > 10 * 1024 * 1024)
        throw new Error("One of the photographs is larger than 10MB.");
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
      images.push(btoa(binary));
    }
    const { composeCollage } = await import("@/lib/newsroom/collage");
    const b64 = await composeCollage(images, {
      width: 1600,
      height: 900,
      layout: data.layout,
    });
    if (!b64) throw new Error("The collage came back empty. Please try again.");
    const stored = await storePng(
      context.db,
      context.userId,
      data.id,
      base64ToBytes(b64),
      "collage",
    );
    return { url: stored.url, path: stored.path };
  });

/** Write an SEO-friendly caption / alt text for a photograph or collage. */
export const captionPostImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        image_url: z.string().url().max(2048),
        headline: z.string().trim().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!hasGeminiApiKey()) throw new Error("GEMINI_API_KEY is not configured.");

    const { data: post } = await context.db
      .from("news_posts")
      .select("title, excerpt, category")
      .eq("id", data.id)
      .maybeSingle();

    // Inline the image so Gemini never has to fetch a remote/private URL.
    const imgRes = await fetch(data.image_url);
    if (!imgRes.ok) throw new Error("Could not read the image.");
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const dataUrl = `data:${imgRes.headers.get("content-type") ?? "image/png"};base64,${Buffer.from(buf).toString("base64")}`;

    const raw = await geminiText({
      model: GEMINI_MODELS.text,
      system:
        "You are an Mwenendo picture desk editor. Write one factual caption of 15 to 30 words describing exactly what is visible, in plain sentence case. It doubles as alt text, so be concrete and searchable. Never guess names of real people, never use the long dash character, never editorialise. Reply with the caption only.",
      user: `Article headline: ${data.headline ?? (post as { title?: string } | null)?.title ?? ""}\nKicker: ${(post as { excerpt?: string | null } | null)?.excerpt ?? ""}\nCategory: ${(post as { category?: string | null } | null)?.category ?? "general"}`,
      image: dataUrl,
    });
    const caption = raw.replace(/—/g, ",").trim();
    if (!caption) throw new Error("No caption was returned. Please try again.");
    return { caption: caption.slice(0, 300) };
  });
