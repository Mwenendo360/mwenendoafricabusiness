import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import type { FirestoreDbClient } from "@/lib/firebase/db.server";
import { newsMediaUrl } from "@/lib/newsroom/media-url";

const BUCKET = "news-media";
const MAX_BYTES = 8 * 1024 * 1024; // 8MB
const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);

function b64ToBuffer(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Permanent proxy link (signed links expire; the proxy re-signs on demand). */
function mediaUrl(path: string) {
  return newsMediaUrl(path);
}

type Details = {
  alt?: string | undefined;
  caption?: string | undefined;
  credit?: string | undefined;
};

/** Every editor upload/import lands in the Uploaded Images gallery, with the details typed for it. */
async function recordUpload(
  db: FirestoreDbClient,
  userId: string,
  path: string,
  contentType: string,
  details: Details = {},
) {
  const { error } = await db.from("news_media_gallery").upsert(
    {
      user_id: userId,
      storage_path: path,
      bucket: BUCKET,
      kind: "upload",
      content_type: contentType,
      caption: details.caption || null,
      alt_text: details.alt || null,
      photo_credit: details.credit || null,
    },
    { onConflict: "user_id,storage_path" },
  );
  if (error) console.error("[inline-images] gallery record failed", error.message);
}

/** The newsroom gallery for the picture picker: uploads, collages and AI pictures, searchable, never retired ones. */
export const listImageLibrary = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().max(120).default("") }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    const { newsroomRoleOf } = await import("@/lib/newsroom/admin.server");
    if (!(await newsroomRoleOf(context.userId, context.db, context.claims)))
      throw new Error("You need a newsroom role to use the gallery.");
    const { loadImagePicker } = await import("@/lib/newsroom/image-picker.server");
    return { items: await loadImagePicker(data.q) };
  });

/** Upload an image from the editor (file → base64 from browser). */
export const uploadInlineImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filename: z.string().min(1).max(200),
        content_type: z.string().min(1).max(80),
        data_base64: z.string().min(1).max(15_000_000),
        alt: z.string().trim().max(300).optional(),
        caption: z.string().trim().max(400).optional(),
        credit: z.string().trim().max(160).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!ALLOWED_TYPES.has(data.content_type)) {
      throw new Error("Unsupported image type. Use PNG, JPEG, WebP, GIF, or SVG.");
    }
    const bytes = b64ToBuffer(data.data_base64);
    if (bytes.byteLength > MAX_BYTES) throw new Error("File too large (max 8MB).");

    const safeName =
      data.filename
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .replace(/^[._]+/, "")
        .slice(-120) || "image";
    const path = `${context.userId}/inline/${crypto.randomUUID()}-${safeName}`;
    const { error } = await context.db.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: data.content_type, upsert: false });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    await recordUpload(context.db, context.userId, path, data.content_type, {
      alt: data.alt,
      caption: data.caption,
      credit: data.credit,
    });
    return { url: mediaUrl(path), path };
  });

/** Fetch an external image URL and store it server-side (avoids hot-link / CORS issues). */
export const importExternalImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        url: z.string().url().max(2000),
        alt: z.string().trim().max(300).optional(),
        caption: z.string().trim().max(400).optional(),
        credit: z.string().trim().max(160).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const res = await fetch(data.url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Could not fetch image (HTTP ${res.status}).`);
    const ct = res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!ALLOWED_TYPES.has(ct)) {
      throw new Error(`URL did not return an image (got ${ct || "unknown"}).`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) throw new Error("Image too large (max 8MB).");
    const ext = ct.split("/")[1]?.replace("+xml", "") ?? "img";
    const path = `${context.userId}/inline/${crypto.randomUUID()}.${ext}`;
    const { error } = await context.db.storage
      .from(BUCKET)
      .upload(path, buf, { contentType: ct, upsert: false });
    if (error) throw new Error(`Save failed: ${error.message}`);
    await recordUpload(context.db, context.userId, path, ct, {
      alt: data.alt,
      caption: data.caption || `Imported from ${new URL(data.url).hostname}`,
      credit: data.credit,
    });
    return { url: mediaUrl(path), path };
  });
