// CMS image gallery: one place to review every newsroom picture, edit its
// alt text / caption / credit, and retire low-quality pictures so they are
// never reused again by editors, the pipeline or connected agents.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { firestoreAdmin } from "@/lib/firebase/db.server";
import { isLocalAdminContext } from "@/lib/firebase/env.server";
import { GEMINI_MODELS, geminiJson, hasGeminiApiKey } from "@/lib/gemini/server";
import { newsMediaUrl } from "@/lib/newsroom/media-url";
import snapshotData from "@/lib/public-news/snapshot.json";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function requireEditor(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
  claims?: Record<string, unknown> | null,
) {
  if (isLocalAdminContext(userId, claims)) return;
  if (!db) throw new Error("Editors only");
  const [{ data: a }, { data: m }] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "moderator" }),
  ]);
  if (a !== true && m !== true) throw new Error("Editors only");
}

export type GalleryImage = {
  id: string;
  table: "upload" | "asset";
  kind: string;
  url: string;
  alt_text: string;
  caption: string;
  credit: string;
  retired: boolean;
  reuse_count: number;
  created_at: string;
};

let fallbackGallery: GalleryImage[] | null = null;
const fallbackPostMeta = new Map<
  string,
  {
    cover_alt: string;
    image_caption: string | null;
    image_credit: string | null;
    image_type: string;
  }
>();

function getFallbackGallery(): GalleryImage[] {
  if (fallbackGallery) return fallbackGallery;
  const posts = ((snapshotData as { posts?: Array<Record<string, unknown>> }).posts ?? []).filter(
    (p) => typeof p.cover_image_url === "string" && p.cover_image_url.trim().length > 0,
  );
  const seeded: GalleryImage[] = [];
  const seenUrls = new Set<string>();
  for (const post of posts.slice(0, 24)) {
    const url = String(post.cover_image_url ?? "").trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const id = String(post.id ?? crypto.randomUUID());
    const imageType = String(post.image_type ?? "");
    const isUpload = imageType === "photo" || imageType === "collage" || Boolean(post.image_credit);
    seeded.push({
      id,
      table: isUpload ? "upload" : "asset",
      kind: isUpload
        ? imageType === "collage"
          ? "Collage"
          : "Uploaded photo"
        : "AI image · cover",
      url,
      alt_text: String(post.cover_alt ?? post.title ?? "").slice(0, 300),
      caption: isUpload ? String(post.image_caption ?? post.excerpt ?? "").slice(0, 400) : "",
      credit: isUpload ? String(post.image_credit ?? "Mwenendo Archive").slice(0, 160) : "",
      retired: false,
      reuse_count: isUpload ? 0 : 1,
      created_at: String(post.published_at ?? new Date().toISOString()),
    });
  }
  if (seeded.length === 0) {
    seeded.push(
      {
        id: "fallback-upload-1",
        table: "upload",
        kind: "Uploaded photo",
        url: "/mwenendo-social-card.jpg",
        alt_text: "Mwenendo newsroom social banner",
        caption: "Mwenendo business newsroom placeholder card.",
        credit: "Mwenendo",
        retired: false,
        reuse_count: 0,
        created_at: "2026-12-01T09:00:00.000Z",
      },
      {
        id: "fallback-asset-1",
        table: "asset",
        kind: "AI image · cover",
        url: "/mwenendo-social-card.jpg",
        alt_text: "Mwenendo editorial cover placeholder",
        caption: "",
        credit: "",
        retired: false,
        reuse_count: 1,
        created_at: "2026-12-01T08:00:00.000Z",
      },
    );
  }
  fallbackGallery = seeded;
  return fallbackGallery;
}

export function resetFallbackGalleryForTest() {
  fallbackGallery = null;
  fallbackPostMeta.clear();
}

export const listCmsGallery = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ show: z.enum(["active", "retired", "all"]).default("active") }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    await requireEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );

    if (!context.db) {
      const items = getFallbackGallery()
        .filter((item) => (data.show === "all" ? true : item.retired === (data.show === "retired")))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { items: structuredClone(items) };
    }

    const db = context.db;
    const up = db
      .from("news_media_gallery")
      .select("id, kind, storage_path, caption, photo_credit, alt_text, retired, created_at")
      .order("created_at", { ascending: false })
      .limit(300);
    const as = db
      .from("newsroom_visual_assets")
      .select("id, purpose, source, asset_url, alt_text, retired, reuse_count, created_at")
      .order("created_at", { ascending: false })
      .limit(300);
    const [{ data: ups, error: upErr }, { data: assets, error: asErr }] = await Promise.all([
      up,
      as,
    ]);
    if (upErr && asErr) {
      throw new Error(upErr.message || asErr.message || "Could not load the picture gallery.");
    }
    const matchesShow = (retired: unknown) =>
      data.show === "all" ? true : Boolean(retired) === (data.show === "retired");
    const resolveUploadUrl = (raw: unknown): string => {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!s) return "";
      if (s.startsWith("http://") || s.startsWith("https://") || s.startsWith("/")) return s;
      return newsMediaUrl(s);
    };
    const items: GalleryImage[] = [
      ...(ups ?? [])
        .filter((r) => Boolean(r.storage_path) && matchesShow(r.retired))
        .map((r) => ({
          id: String(r.id),
          table: "upload" as const,
          kind: r.kind === "collage" ? "Collage" : "Uploaded photo",
          url: resolveUploadUrl(r.storage_path),
          alt_text: String(r.alt_text ?? ""),
          caption: String(r.caption ?? ""),
          credit: String(r.photo_credit ?? ""),
          retired: Boolean(r.retired),
          reuse_count: 0,
          created_at: typeof r.created_at === "string" ? r.created_at : "",
        })),
      ...(assets ?? [])
        .filter((r) => Boolean(r.asset_url) && matchesShow(r.retired))
        .map((r) => ({
          id: String(r.id),
          table: "asset" as const,
          kind: `AI image · ${r.purpose || "asset"}`,
          url: String(r.asset_url),
          alt_text: String(r.alt_text ?? ""),
          caption: "",
          credit: "",
          retired: Boolean(r.retired),
          reuse_count: Number(r.reuse_count ?? 0) || 0,
          created_at: typeof r.created_at === "string" ? r.created_at : "",
        })),
    ]
      .filter((item) => Boolean(item.url))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { items };
  });

export const updateCmsGalleryImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        table: z.enum(["upload", "asset"]),
        alt_text: z.string().trim().max(300).optional(),
        caption: z.string().trim().max(400).optional(),
        credit: z.string().trim().max(160).optional(),
        retired: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (!context.db) {
      const target = getFallbackGallery().find(
        (item) => item.id === data.id && item.table === data.table,
      );
      if (!target) throw new Error("Image not found");
      if (data.alt_text !== undefined) target.alt_text = data.alt_text;
      if (data.retired !== undefined) target.retired = data.retired;
      if (data.table === "upload") {
        if (data.caption !== undefined) target.caption = data.caption;
        if (data.credit !== undefined) target.credit = data.credit;
      }
      return { ok: true };
    }

    const patch: Record<string, unknown> = {};
    if (data.alt_text !== undefined) patch.alt_text = data.alt_text || null;
    if (data.retired !== undefined) patch.retired = data.retired;
    if (data.table === "upload") {
      if (data.caption !== undefined) patch.caption = data.caption || null;
      if (data.credit !== undefined) patch.photo_credit = data.credit || null;
    }
    const { error } = await context.db
      .from(data.table === "upload" ? "news_media_gallery" : "newsroom_visual_assets")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Save the cover image's alt text, caption, credit and type on an article. */
export const updatePostImageMeta = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        cover_alt: z.string().trim().max(300),
        image_caption: z.string().trim().max(400).optional().default(""),
        image_credit: z.string().trim().max(160).optional().default(""),
        image_type: z.enum(["ai", "photo", "collage"]),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!data.cover_alt) throw new Error("Alternative text is required for every image.");
    if (data.image_type !== "ai" && (!data.image_caption || !data.image_credit))
      throw new Error("Real or uploaded photos need a caption and a source credit.");
    const isAi = data.image_type === "ai";

    const db = context.db ?? firestoreAdmin;
    const { data: own } = context.db
      ? await db.from("news_posts").select("user_id, slug").eq("id", data.id).maybeSingle()
      : { data: null };

    if (!context.db || !own) {
      await requireEditor(
        context.db,
        context.userId,
        (context as { claims?: Record<string, unknown> }).claims,
      );
      const posts = (snapshotData as { posts?: Array<Record<string, unknown>> }).posts ?? [];
      const post = posts.find((p) => String(p.id) === data.id);
      if (posts.length > 0 && !post) throw new Error("Article not found");
      fallbackPostMeta.set(data.id, {
        cover_alt: data.cover_alt,
        image_caption: isAi ? null : data.image_caption,
        image_credit: isAi ? "Mwenendo AI" : data.image_credit,
        image_type: data.image_type,
      });
      const slug = (post?.slug as string | undefined) ?? null;
      const { forgetPublicArticle } = await import("./public-news/cache.server");
      await forgetPublicArticle(slug);
      return { ok: true, slug };
    }

    if (own.user_id !== context.userId)
      await requireEditor(
        context.db,
        context.userId,
        (context as { claims?: Record<string, unknown> }).claims,
      );
    const { error } = await db
      .from("news_posts")
      .update({
        cover_alt: data.cover_alt,
        image_caption: isAi ? null : data.image_caption,
        image_credit: isAi ? "Mwenendo AI" : data.image_credit,
        image_type: data.image_type,
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    // The live article must show the new caption and credit at once.
    const { forgetPublicArticle } = await import("./public-news/cache.server");
    await forgetPublicArticle((own as { slug?: string | null }).slug);
    return { ok: true, slug: (own as { slug?: string | null }).slug ?? null };
  });

/** AI suggestion of alt text (and a caption for real photos) for a gallery image. */
export const suggestGalleryImageMeta = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ url: z.string().min(1).max(2000), real: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (!hasGeminiApiKey()) {
      const matched = getFallbackGallery().find((g) => g.url === data.url);
      if (matched?.alt_text) {
        return {
          alt: matched.alt_text.slice(0, 300),
          caption: data.real ? (matched.caption || matched.alt_text).slice(0, 400) : "",
        };
      }
      throw new Error("GEMINI_API_KEY is not configured. Add it in Settings > Secrets.");
    }

    let imageUrl = data.url;
    if (!imageUrl.startsWith("data:")) {
      let buf: Uint8Array;
      let mime = "image/jpeg";
      const internal = /\/api\/public\/news-image\/([^/?#]+)/.exec(imageUrl);
      let storagePath: string | null = null;
      if (internal?.[1]) {
        const { decodeNewsMediaKey } = await import("@/lib/newsroom/media-url");
        storagePath = decodeNewsMediaKey(decodeURIComponent(internal[1]));
        if (!storagePath) throw new Error("Could not read the image (bad internal link)");
      } else if (!/^https?:\/\//i.test(imageUrl)) {
        storagePath = imageUrl.replace(/^\/+/, "");
      }

      if (storagePath) {
        const { data: blob, error: dlErr } = await (context.db ?? firestoreAdmin).storage
          .from("news-media")
          .download(storagePath);
        if (dlErr || !blob) throw new Error("Could not read the image from storage");
        buf = new Uint8Array(await blob.arrayBuffer());
        mime =
          blob.type ||
          (storagePath.endsWith(".png")
            ? "image/png"
            : storagePath.endsWith(".webp")
              ? "image/webp"
              : "image/jpeg");
      } else {
        const r = await fetch(imageUrl, { headers: { Accept: "image/*" } });
        if (!r.ok) throw new Error(`Could not read the image (${r.status})`);
        buf = new Uint8Array(await r.arrayBuffer());
        mime = (r.headers.get("content-type") ?? "image/jpeg").split(";")[0];
      }
      if (buf.byteLength > 12 * 1024 * 1024) throw new Error("Image too large for AI");
      let bin = "";
      for (let i = 0; i < buf.length; i += 8192)
        bin += String.fromCharCode(...buf.subarray(i, i + 8192));
      imageUrl = `data:${mime};base64,${btoa(bin)}`;
    }
    const system =
      "You are a newsroom photo editor for Mwenendo, a Kenyan business publication. British English. Never use em dashes. " +
      'Return JSON {"alt": string, "caption": string}. alt: factual description of what is visible, max 140 characters, no \'Image of\' prefix. ' +
      (data.real
        ? "caption: one or two present-tense journalistic sentences, max 200 characters, no credit line; name the principal subject (person with title, company or place) where verifiable and describe the action or setting, never just a source name. "
        : "caption: empty string. ") +
      "Never invent identities of people or places you cannot verify.";

    let parsed: { alt?: string; caption?: string } = {};
    try {
      parsed = await geminiJson<{ alt?: string; caption?: string }>({
        model: GEMINI_MODELS.lite,
        system,
        user: "Describe this image as json.",
        image: imageUrl,
        schema: {
          type: "object",
          properties: {
            alt: { type: "string" },
            caption: { type: "string" },
          },
          required: ["alt", "caption"],
        },
      });
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : "AI error describing image");
    }
    const clean = (s?: string) =>
      (s ?? "")
        .replace(/—/g, ",")
        .replace(/^["']+|["']+$/g, "")
        .trim();
    return {
      alt: clean(parsed.alt).slice(0, 300),
      caption: data.real ? clean(parsed.caption).slice(0, 400) : "",
    };
  });

/** Permanently delete a gallery picture (record and stored file). */
export const deleteCmsGalleryImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().min(1), table: z.enum(["upload", "asset"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireEditor(
      context.db,
      context.userId,
      (context as { claims?: Record<string, unknown> }).claims,
    );
    if (!context.db) {
      const list = getFallbackGallery();
      const idx = list.findIndex((item) => item.id === data.id && item.table === data.table);
      if (idx === -1) throw new Error("Image not found");
      list.splice(idx, 1);
      return { ok: true };
    }

    const db = context.db;
    if (data.table === "upload") {
      const { data: row } = await db
        .from("news_media_gallery")
        .select("storage_path")
        .eq("id", data.id)
        .maybeSingle();
      if (!row) throw new Error("Image not found");
      if (row.storage_path) {
        await db.storage.from("news-media").remove([row.storage_path]);
      }
      const { error } = await db.from("news_media_gallery").delete().eq("id", data.id);
      if (error) throw new Error(error.message);
    } else {
      const { data: row } = await db
        .from("newsroom_visual_assets")
        .select("asset_url")
        .eq("id", data.id)
        .maybeSingle();
      if (!row) throw new Error("Image not found");
      const assetUrl = String(row.asset_url ?? "");
      const proxyMatch = assetUrl.match(/\/api\/public\/news-image\/([^/?#]+)/);
      const fbMatch = assetUrl.match(/\/v0\/b\/[^/]+\/o\/([^?#]+)/);
      const { decodeNewsMediaKey } = await import("@/lib/newsroom/media-url");
      const storagePath = proxyMatch
        ? decodeNewsMediaKey(decodeURIComponent(proxyMatch[1]!))
        : fbMatch
          ? decodeURIComponent(fbMatch[1]!).replace(/^\/+/, "")
          : null;
      if (storagePath) await db.storage.from("news-media").remove([storagePath]);
      const { error } = await db.from("newsroom_visual_assets").delete().eq("id", data.id);
      if (error) throw new Error(error.message);
    }
    return { ok: true };
  });
