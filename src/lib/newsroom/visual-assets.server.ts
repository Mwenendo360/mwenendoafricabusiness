// Mwenendo Newsroom — shared visual asset library and cost metering.
//
// Every picture the newsroom needs passes through here first. The rule is
// "generate once, reuse many times": an asset already made for an article is
// reused for the preview, the link post and the social cards before a single
// credit is spent.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { newsMediaUrl } from "./media-url";

const BUCKET = "news-media";

/** Rough credit cost of one image render, used only for reporting. */
export const IMAGE_CREDIT_USD = 0.02;

export type VisualPurpose =
  | "source-photo"
  | "article-preview"
  | "picture-post"
  | "infographic"
  | "collage"
  | "social-adaptation";

export type VisualRef = { articleId?: string | null; storyId?: string | null };

export type VisualAssetRow = {
  id: string;
  article_id: string | null;
  story_id: string | null;
  purpose: string;
  aspect: string;
  asset_url: string;
  storage_path: string | null;
  source: string;
  reuse_count: number;
};

function key(ref: VisualRef): string | null {
  return ref.articleId ?? ref.storyId ?? null;
}

/** Record a metering event against the shared AI usage table. */
export async function recordVisualMetric(
  name: string,
  row: { calls?: number; reused?: number; skipped?: number; usd?: number } = {},
): Promise<void> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const { data } = await firestoreAdmin
      .from("newsroom_ai_usage")
      .select("id, calls, cache_hits, skipped, est_usd")
      .eq("day", day)
      .eq("name", name)
      .eq("tier", "image")
      .eq("model", "visual-pipeline")
      .maybeSingle();
    const prev = (data ?? null) as null | {
      id: string;
      calls: number;
      cache_hits: number;
      skipped: number;
      est_usd: number | string;
    };
    const next = {
      day,
      name,
      tier: "image",
      model: "visual-pipeline",
      calls: (prev?.calls ?? 0) + (row.calls ?? 0),
      cache_hits: (prev?.cache_hits ?? 0) + (row.reused ?? 0),
      skipped: (prev?.skipped ?? 0) + (row.skipped ?? 0),
      prompt_tokens: 0,
      completion_tokens: 0,
      est_usd: Number(prev?.est_usd ?? 0) + (row.usd ?? 0),
      updated_at: new Date().toISOString(),
    };
    if (prev?.id) {
      await firestoreAdmin
        .from("newsroom_ai_usage")
        .update(next as never)
        .eq("id", prev.id);
    } else {
      await firestoreAdmin.from("newsroom_ai_usage").insert(next as never);
    }
  } catch {
    /* metering must never break the newsroom */
  }
}

/**
 * Find an asset already produced for this article that satisfies the same
 * purpose and shape. Exact purpose first, then a source photograph, which can
 * always be re-framed locally into any other output.
 */
/** House rule: a picture may be reused at most once a day, once a week and 5 times a month. */
export const MAX_REUSES_PER_DAY = 1;
export const MAX_REUSES_PER_WEEK = 1;
export const MAX_REUSES_PER_MONTH = 5;
export const REUSE_LIMIT_TEXT = "once a day, once a week, five times in thirty days";

export function reuseAllowed(log: string[] | null | undefined, now = Date.now()): boolean {
  const times = (log ?? []).map((t) => Date.parse(t)).filter(Number.isFinite);
  const day = times.filter((t) => now - t < 24 * 3600_000).length;
  const week = times.filter((t) => now - t < 7 * 24 * 3600_000).length;
  const month = times.filter((t) => now - t < 30 * 24 * 3600_000).length;
  return day < MAX_REUSES_PER_DAY && week < MAX_REUSES_PER_WEEK && month < MAX_REUSES_PER_MONTH;
}

export async function findReusableAsset(
  ref: VisualRef,
  purpose: VisualPurpose,
  aspect: string,
): Promise<VisualAssetRow | null> {
  const id = key(ref);
  if (!id) return null;
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_visual_assets")
      .select(
        "id, article_id, story_id, purpose, aspect, asset_url, storage_path, source, reuse_count, reuse_log",
      )
      .or(`article_id.eq.${id},story_id.eq.${id}`)
      .order("created_at", { ascending: false })
      .limit(24);
    const rows = ((data ?? []) as Array<VisualAssetRow & { reuse_log?: string[] | null }>).filter(
      (r) => reuseAllowed(r.reuse_log),
    );
    return (
      rows.find((r) => r.purpose === purpose && r.aspect === aspect) ??
      (purpose === "source-photo" ? null : (rows.find((r) => r.purpose === "source-photo") ?? null))
    );
  } catch {
    return null;
  }
}

export type LibraryMatch = {
  asset_url: string;
  headline: string;
  story_id: string;
  published_at: string | null;

  reusable: boolean;
  reason: string;
};

/**
 * Keyword search across pictures already in the Mwenendo library, so a story
 * can reuse a relevant photograph instead of paying for a new one. Reuse
 * limits (once a day, once a week, five times in thirty days) are reported per picture.
 */
export async function searchImageLibrary(query: string, limit = 8): Promise<LibraryMatch[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const { data } = await firestoreAdmin
      .from("news_stories")
      .select("id, title, headline, cover_image_url, created_at")
      .not("cover_image_url", "is", null)
      .or(`title.ilike.%${q}%,headline.ilike.%${q}%`)
      .order("created_at", { ascending: false })
      .limit(Math.min(24, Math.max(1, limit) * 3));
    const rows = (data ?? []) as unknown as Array<{
      id: string;
      title: string | null;
      headline: string | null;
      cover_image_url: string | null;
      created_at: string | null;
    }>;

    const out: LibraryMatch[] = [];
    // Substring matching pairs unrelated stories ("SHA" inside another word).
    // Only whole-word matches count.
    const boundary = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    const candidates = rows.filter((r) => {
      const url = String(r.cover_image_url ?? "");
      if (!url || url.includes("mwenendo-social-card")) return false;
      return boundary.test(`${r.headline ?? ""} ${r.title ?? ""}`);
    });
    if (candidates.length === 0) return [];

    const candidateUrls = Array.from(
      new Set(candidates.map((c) => String(c.cover_image_url ?? "")).filter(Boolean)),
    ).slice(0, 30);

    const [{ data: assetRows }, { data: retiredGalleryRows }] = await Promise.all([
      firestoreAdmin
        .from("newsroom_visual_assets")
        .select("asset_url, reuse_log, retired")
        .in("asset_url", candidateUrls),
      firestoreAdmin
        .from("news_media_gallery")
        .select("storage_path")
        .eq("retired", true)
        .limit(300),
    ]);

    const assetByUrl = new Map<
      string,
      { asset_url?: string; retired?: boolean; reuse_log?: string[] | null }
    >();
    for (const a of (assetRows ?? []) as Array<{
      asset_url?: string;
      retired?: boolean;
      reuse_log?: string[] | null;
    }>) {
      if (a.asset_url && !assetByUrl.has(a.asset_url)) {
        assetByUrl.set(a.asset_url, a);
      }
    }

    const retiredPaths = ((retiredGalleryRows ?? []) as Array<{ storage_path?: string | null }>)
      .map((g) => String(g.storage_path ?? ""))
      .filter(Boolean);

    for (const r of candidates) {
      const url = String(r.cover_image_url ?? "");
      const asset = assetByUrl.get(url);
      // Editors retire low-quality pictures in the CMS gallery: never offer them again.
      if (asset?.retired) continue;
      const tail = url.split("/").pop() ?? "__none__";
      if (tail !== "__none__" && retiredPaths.some((p) => p.endsWith(tail))) continue;
      const log = asset?.reuse_log ?? [];
      const ok = reuseAllowed(log);
      out.push({
        asset_url: url,
        headline: String(r.headline ?? r.title ?? ""),
        story_id: r.id,
        published_at: r.created_at,
        reusable: ok,
        reason: ok ? "Within reuse limits" : `Reuse limit reached: ${REUSE_LIMIT_TEXT}`,
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function recordVisualAsset(args: {
  ref: VisualRef;
  purpose: VisualPurpose;
  aspect: string;
  width?: number | null;
  height?: number | null;
  assetUrl: string;
  storagePath?: string | null;
  source: "generated" | "agent" | "existing" | "upload";
  originTaskId?: string | null;
  creditsEstimate?: number;
}): Promise<void> {
  try {
    await firestoreAdmin.from("newsroom_visual_assets").insert({
      article_id: args.ref.articleId ?? null,
      story_id: args.ref.storyId ?? null,
      purpose: args.purpose,
      aspect: args.aspect,
      width: args.width ?? null,
      height: args.height ?? null,
      asset_url: args.assetUrl,
      storage_path: args.storagePath ?? null,
      source: args.source,
      origin_task_id: args.originTaskId ?? null,
      credits_estimate: args.creditsEstimate ?? 0,
    } as never);
  } catch {
    /* the picture still ships even if the library note fails */
  }
}

export async function noteReuse(assetId: string): Promise<void> {
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_visual_assets")
      .select("reuse_count, reuse_log")
      .eq("id", assetId)
      .maybeSingle();
    const row = (data ?? null) as { reuse_count?: number; reuse_log?: string[] | null } | null;
    const count = Number(row?.reuse_count ?? 0) + 1;
    // Keep only the last 30 days of reuse history.
    const cutoff = Date.now() - 30 * 24 * 3600_000;
    const log = [
      ...(row?.reuse_log ?? []).filter((t) => Date.parse(t) > cutoff),
      new Date().toISOString(),
    ];
    await firestoreAdmin
      .from("newsroom_visual_assets")
      .update({ reuse_count: count, reuse_log: log } as never)
      .eq("id", assetId);
  } catch {
    /* reporting only */
  }
  await recordVisualMetric("image_reuse", { reused: 1, usd: -IMAGE_CREDIT_USD });
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

/** Download any stored or remote asset as base64, decoding internal keys. */
export async function downloadAssetBase64(url: string): Promise<string | null> {
  try {
    const internal = /\/api\/public\/news-image\/([^/?#]+)/.exec(url);
    if (internal?.[1]) {
      const path = decodeURIComponent(
        atob(decodeURIComponent(internal[1]).replace(/-/g, "+").replace(/_/g, "/")),
      );
      const { data } = await firestoreAdmin.storage.from(BUCKET).download(path);
      if (data) return bytesToBase64(new Uint8Array(await data.arrayBuffer()));
    }
    if (!/^https?:\/\//i.test(url)) {
      const { data } = await firestoreAdmin.storage.from(BUCKET).download(url);
      if (data) return bytesToBase64(new Uint8Array(await data.arrayBuffer()));
      return null;
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    return bytesToBase64(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

/** Store a raw photograph so every later output can reuse it for free. */
export async function storeSourcePhotoAsset(args: {
  ownerId: string;
  storyId: string;
  ref: VisualRef;
  aspect: string;
  base64: string;
  source: "generated" | "agent" | "existing";
}): Promise<string | null> {
  try {
    const clean = args.base64.replace(/^data:[^;]+;base64,/, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const path = `${args.ownerId}/${args.storyId}/source-photo-${args.aspect}-${Date.now()}.png`;
    const { error } = await firestoreAdmin.storage
      .from(BUCKET)
      .upload(path, new Blob([bytes], { type: "image/png" }), {
        contentType: "image/png",
        upsert: false,
      });
    if (error) return null;
    const url = newsMediaUrl(path);
    await recordVisualAsset({
      ref: args.ref,
      purpose: "source-photo",
      aspect: args.aspect,
      assetUrl: url,
      storagePath: path,
      source: args.source,
      creditsEstimate: args.source === "generated" ? IMAGE_CREDIT_USD : 0,
    });
    return url;
  } catch {
    return null;
  }
}

/**
 * Copy an externally hosted picture (agent-made ChatGPT/Grok images, editor
 * links) into our own storage and record it in the library, so a published
 * picture never disappears when the outside host expires it. Returns the
 * permanent internal URL, or the original URL if the copy cannot be made.
 */
export async function archiveExternalImage(args: {
  url: string;
  ref: VisualRef;
  purpose?: VisualPurpose;
  aspect?: string;
  source?: "generated" | "agent" | "existing" | "upload";
  originTaskId?: string | null;
}): Promise<string> {
  const url = args.url;
  if (!/^https?:\/\//i.test(url) || /\/api\/public\/news-image\//.test(url)) return url;
  try {
    const { data: known } = await firestoreAdmin
      .from("newsroom_visual_assets")
      .select("asset_url, storage_path")
      .eq("origin_url" as never, url as never)
      .not("storage_path", "is", null)
      .limit(1)
      .maybeSingle();
    const k = known as { asset_url?: string } | null;
    if (k?.asset_url) return k.asset_url;
    const res = await fetch(url);
    if (!res.ok) return url;
    const ct = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim();
    if (!ct.startsWith("image/")) return url;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 2048) return url;
    const ext = ct.includes("png")
      ? "png"
      : ct.includes("webp")
        ? "webp"
        : ct.includes("svg")
          ? "svg"
          : "jpg";
    // Paths must start with a UUID for the public image address to resolve.
    const owner = args.ref.storyId ?? args.ref.articleId ?? "00000000-0000-0000-0000-000000000000";
    const path = `${owner}/library/archived-${Date.now()}.${ext}`;
    const { error } = await firestoreAdmin.storage
      .from(BUCKET)
      .upload(path, new Blob([bytes], { type: ct }), { contentType: ct, upsert: false });
    if (error) return url;
    const permanent = newsMediaUrl(path);
    try {
      await firestoreAdmin.from("newsroom_visual_assets").insert({
        article_id: args.ref.articleId ?? null,
        story_id: args.ref.storyId ?? null,
        purpose: args.purpose ?? "source-photo",
        aspect: args.aspect ?? "16:9",
        asset_url: permanent,
        storage_path: path,
        source: args.source ?? "agent",
        origin_task_id: args.originTaskId ?? null,
        origin_url: url,
        credits_estimate: 0,
      } as never);
    } catch {
      /* stored copy still serves */
    }
    return permanent;
  } catch {
    return url;
  }
}
