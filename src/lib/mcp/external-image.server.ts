// Fallback picture intake for connected agents: store an externally generated
// or uploaded image permanently in the newsroom bucket and record it, so it can
// be attached as a NEW picture and never recycled on another Picture Post.

import { NEWS_MEDIA_BUCKET, newsMediaUrl } from "@/lib/newsroom/media-url";

export const MWENENDO_PICTURE_STANDARD =
  "Documentary editorial photograph of African business life, natural light, realistic skin tones, authentic African settings and clothing, high resolution, crisp sharp focus on the subject, never blurry, soft, motion-smeared or pixelated, publication quality. Prefer people in action showing authentic, context-appropriate emotion over static objects or empty rooms. No text, no captions, no logos, no watermarks, no charts, no numbers. No cartoon, no 3D render, no glossy AI look. Never depict a named real person.";

export const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Checks magic bytes so a mislabelled file is refused. */
export function sniffMime(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45
  )
    return "image/webp";
  return null;
}

export async function storeGeneratedImage(args: {
  bytes: Uint8Array;
  mime: string;
  purpose: "article_cover" | "picture_post";
  storyId?: string | null;
  prompt?: string | null;
  provider: string;
  aspect: string;
  width?: number | null;
  height?: number | null;
}): Promise<{ url: string; path: string; id: string | null }> {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const ext = MIME_EXT[args.mime] ?? "png";
  const path = `generated/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await firestoreAdmin.storage
    .from(NEWS_MEDIA_BUCKET)
    .upload(path, args.bytes, { contentType: args.mime, upsert: false });
  if (error) throw new Error(`Could not store the picture: ${error.message}`);
  const url = newsMediaUrl(path);
  const { data, error: insErr } = await firestoreAdmin
    .from("newsroom_visual_assets")
    .insert({
      asset_url: url,
      storage_path: path,
      purpose: args.purpose,
      aspect: args.aspect,
      source: `agent_${args.provider}`,
      story_id: args.storyId ?? null,
      width: args.width ?? null,
      height: args.height ?? null,
      credits_estimate: 0,
      reuse_log: [new Date().toISOString()],
      alt_text: args.prompt ? args.prompt.replace(/—/g, ",").trim().slice(0, 300) : null,
    })
    .select("id")
    .maybeSingle();
  if (insErr) console.error(`[storeGeneratedImage] registry insert failed: ${insErr.message}`);
  return { url, path, id: (data as { id?: string } | null)?.id ?? null };
}
