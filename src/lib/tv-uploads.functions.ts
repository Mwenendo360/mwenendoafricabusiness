import { createServerFn } from "@tanstack/react-start";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb, isLocalAdminContext } from "@/lib/firebase/env.server";
import { newsMediaUrl, NEWS_MEDIA_BUCKET } from "@/lib/newsroom/media-url";

// Manually uploaded Mwenendo TV videos. Files sit in the private news-media
// bucket and are served through the token-free proxy URL.

async function assertEditor(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
  claims?: Record<string, unknown> | null,
) {
  if (!db || isFallbackDb(db)) {
    if (isLocalAdminContext(userId, claims)) return;
    throw new Error("Only editors can upload TV videos.");
  }
  const [a, m] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "moderator" }),
  ]);
  if (!a.data && !m.data) throw new Error("Only editors can upload TV videos.");
}

export const createTvUploadUrl = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: { fileName: string; contentType: string }) => d)
  .handler(async ({ data, context }) => {
    await assertEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (!/^video\/(mp4|webm|quicktime)$/.test(data.contentType))
      throw new Error("Upload an MP4, WebM or MOV video.");
    const ext =
      data.contentType === "video/webm"
        ? "webm"
        : data.contentType === "video/quicktime"
          ? "mov"
          : "mp4";
    const path = `${context.userId}/tv/video-${Date.now()}.${ext}`;
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data: signed, error } = await firestoreAdmin.storage
      .from(NEWS_MEDIA_BUCKET)
      .createSignedUploadUrl(path);
    if (error || !signed) throw new Error("Could not prepare the upload.");
    return { path, token: signed.token };
  });

export const saveTvUpload = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(
    (d: {
      path: string;
      title: string;
      shape: string;
      fileName?: string;
      size?: number;
      width?: number;
      height?: number;
    }) => d,
  )
  .handler(async ({ data, context }) => {
    await assertEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (!data.path.startsWith(`${context.userId}/tv/`)) throw new Error("Invalid upload.");
    const title = data.title.trim().slice(0, 200);
    if (title.length < 3) throw new Error("Add a title.");
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { error } = await firestoreAdmin.from("ready_video_uploads").insert({
      user_id: context.userId,
      storage_path: data.path,
      public_url: newsMediaUrl(data.path),
      title,
      format_preset: data.shape,
      file_name: data.fileName ?? null,
      size_bytes: data.size ?? null,
      width: data.width ?? null,
      height: data.height ?? null,
    });
    if (error) throw new Error("Could not save the video.");
    return { ok: true };
  });

export const deleteTvUpload = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: { id: string }) => d)
  .handler(async ({ data, context }) => {
    await assertEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data: row } = await firestoreAdmin
      .from("ready_video_uploads")
      .select("storage_path")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) return { ok: true };
    await firestoreAdmin.from("ready_video_uploads").delete().eq("id", data.id);
    await firestoreAdmin.storage.from(NEWS_MEDIA_BUCKET).remove([row.storage_path]);
    return { ok: true };
  });
