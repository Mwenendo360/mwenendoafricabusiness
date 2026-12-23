// Editor-controlled article collage designer.
// The editor chooses the photograph, the side it sits on, and writes every
// line of the data panel by hand. Nothing is generated and nothing is copied
// out of the article: each row must make its own distinct point.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import {
  NEWS_MEDIA_BUCKET,
  decodeNewsMediaKey,
  isComposedPreviewUrl,
  newsMediaUrl,
} from "@/lib/newsroom/media-url";
import { infographicCopyIsOriginal, isConciseInfographicLabel } from "@/lib/newsroom/infographics";
import { isPunchyPanelTitle } from "@/lib/newsroom/panel-text";
import { selectCollageTemplate } from "@/lib/newsroom/collage-templates";

const ARTICLE_PREVIEW_WIDTH = 1600;
const ARTICLE_PREVIEW_HEIGHT = 900;

const itemSchema = z.object({
  label: z.string().trim().min(3).max(64),
  display: z.string().trim().min(1).max(40),
  value: z.number().finite(),
  source_label: z.string().trim().max(80).optional().default(""),
  source_url: z.string().trim().max(4096).optional().default(""),
});

const inputSchema = z.object({
  id: z.string().uuid(),
  image_url: z.string().min(4).max(4096),
  image_side: z.enum(["left", "right"]).default("left"),
  panel: z.literal("data").default("data"),
  kicker: z.string().trim().max(60).optional().default(""),
  title: z.string().trim().max(110).optional().default(""),
  summary: z.string().trim().max(300).optional().default(""),
  source_label: z.string().trim().max(120).optional().default(""),
  photo_credit: z.string().trim().max(120).optional().default(""),
  article_headline: z.string().trim().max(200).optional().default(""),
  article_standfirst: z.string().trim().max(500).optional().default(""),
  items: z.array(itemSchema).max(2).optional().default([]),
});

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

type StorageClient = {
  storage: { from: (b: string) => { download: (p: string) => Promise<{ data: Blob | null }> } };
};

async function fetchImageBase64(source: string, db: StorageClient): Promise<string> {
  if (!/^https?:\/\//i.test(source)) return source.replace(/^data:[^;]+;base64,/, "");

  // Our own proxy links point at a private bucket and may not be reachable
  // from this server (or not yet deployed), so read the file straight from storage.
  try {
    const parsed = new URL(source);
    const key = parsed.pathname.startsWith("/api/public/news-image/")
      ? parsed.pathname.slice("/api/public/news-image/".length)
      : null;
    if (key) {
      const path = decodeNewsMediaKey(decodeURIComponent(key));
      if (path) {
        const { data } = await db.storage.from(NEWS_MEDIA_BUCKET).download(path);
        if (data) return bytesToBase64(new Uint8Array(await data.arrayBuffer()));
      }
    }
  } catch {
    // fall through to a plain download
  }

  const res = await fetch(source);
  if (!res.ok) throw new Error("That picture could not be downloaded. Try another one.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > 10 * 1024 * 1024) throw new Error("That picture is larger than 10MB.");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^;]+;base64,/, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Build one 1600 x 900 two-panel article preview exactly as the editor
 * specified it, save it to their gallery and hand back the URL for review.
 */
export const designArticleCollage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ context, data }) => {
    if (isComposedPreviewUrl(data.image_url)) {
      throw new Error(
        "That is an already finished preview, not a photograph. Pick or upload a real picture for the picture side.",
      );
    }
    const image = await fetchImageBase64(data.image_url, context.db as never);
    if (!image) throw new Error("Choose a human or context picture for one side of the split.");
    if (/^\s*(<svg|<\?xml)/i.test(atob(image.slice(0, 64)))) {
      throw new Error(
        "That picture is an already finished Mwenendo preview. Pick or upload a real photograph instead.",
      );
    }

    const { MWENENDO_LOGO_PNG_BASE64 } = await import("./brand-logo-data");
    const { composeDataCollage } = await import("./collage");

    let composed: string | null = null;

    if (data.panel === "data") {
      const items = data.items.filter((i) => i.label && i.display);
      if (items.length < 1)
        throw new Error("Add at least one number with a line explaining what it means.");
      if (
        !data.title ||
        !infographicCopyIsOriginal(data.title, [data.article_headline, data.article_standfirst])
      ) {
        throw new Error(
          "Write a fresh infographic title instead of repeating the article headline or In Brief text.",
        );
      }
      if (!isPunchyPanelTitle(data.title)) {
        throw new Error(
          'Write a finished infographic title of three to ten plain words, with no stray punctuation or stock phrases such as "by the numbers".',
        );
      }
      const labels = new Set<string>();
      const displays = new Set<string>();
      for (const item of items) {
        if (!isConciseInfographicLabel(item.label)) {
          throw new Error(
            `Rewrite the label for "${item.display}": it must be a complete, punchy phrase of two to seven words, with no commas, brackets or wording lifted from the article.`,
          );
        }
        const label = normalise(item.label);
        const display = normalise(item.display);
        if (
          !infographicCopyIsOriginal(item.label, [data.article_headline, data.article_standfirst])
        ) {
          throw new Error(
            `The explanation for "${item.display}" repeats the headline or In Brief text. Write a fresh line for the visual.`,
          );
        }
        if (labels.has(label))
          throw new Error(
            `Two rows say the same thing: "${item.label}". Each row must make its own point.`,
          );
        if (displays.has(display))
          throw new Error(
            `The figure "${item.display}" is repeated. Each row needs its own figure.`,
          );
        labels.add(label);
        displays.add(display);
      }
      composed = composeDataCollage({
        imageBase64: image,
        infographic: {
          id: "editor",
          kind: "bar",
          title: data.title || "By the numbers",
          subtitle: null,
          items: items.map((i) => ({
            label: i.label,
            value: i.value,
            display: i.display,
            note: null,
            source: i.source_label ? { label: i.source_label, url: i.source_url } : null,
          })),
          footnote: null,
          sources: data.source_label ? [{ label: data.source_label, url: "" }] : [],
        },
        logoBase64: MWENENDO_LOGO_PNG_BASE64,
        width: ARTICLE_PREVIEW_WIDTH,
        height: ARTICLE_PREVIEW_HEIGHT,
        imageSide: data.image_side,
        topic: data.kicker || null,
        templateId: selectCollageTemplate({
          topic: data.kicker,
          itemCount: items.length,
          panel: "data",
        }).id,
        photoCredit: data.photo_credit || null,
        headline: data.article_headline || null,
        standfirst: data.article_standfirst || null,
      });
      if (!composed)
        throw new Error("The panel text is too long to fit. Shorten the title or the row labels.");
    }

    if (!composed) throw new Error("The collage could not be composed from the supplied data.");
    const bytes = base64ToBytes(composed);
    const path = `${context.userId}/${data.id}/collage-${Date.now()}.svg`;
    const { error } = await context.db.storage
      .from("news-media")
      .upload(path, new Blob([new Uint8Array(bytes)], { type: "image/svg+xml" }), {
        contentType: "image/svg+xml",
        upsert: false,
      });
    if (error) throw new Error(`Could not save the collage: ${error.message}`);

    await context.db.from("news_media_gallery").upsert(
      {
        user_id: context.userId,
        storage_path: path,
        bucket: "news-media",
        kind: "collage",
        post_id: data.id,
        content_type: "image/svg+xml",
        caption: data.title || null,
      },
      { onConflict: "user_id,storage_path" },
    );

    return { url: newsMediaUrl(path), path };
  });
