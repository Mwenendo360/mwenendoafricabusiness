// Autonomous Newsroom — automatic cover image generation.
// Every auto-published story gets an original editorial illustration so the
// article lands on Mwenendo complete with artwork.

import { AsyncLocalStorage } from "node:async_hooks";
import { firestoreAdmin } from "@/lib/firebase/db.server";
import { GeminiApiError, geminiGenerateImage, hasGeminiApiKey } from "@/lib/gemini/server";

import { fitOverlayText } from "./overlay-fit";
import { buildCardTemplate } from "./fb-template";
import { CARD_LOGO_SIZE, CARD_LOGO_X, CARD_LOGO_Y, RIBBON_WORDMARK } from "./card-canvas";
import { MWENENDO_LOGO_PNG_BASE64 } from "./brand-logo-data";
import { infographicHasMeaningfulData, type Infographic } from "./infographics";
import { selectCollageTemplate } from "./collage-templates";

import {
  downloadAssetBase64,
  findReusableAsset,
  IMAGE_CREDIT_USD,
  noteReuse,
  recordVisualMetric,
  storeSourcePhotoAsset,
  type VisualRef,
} from "./visual-assets.server";
import { awaitAgentAsset, enqueueVisualTask, type VisualAssetType } from "./visual-queue.server";

import { newsMediaUrl } from "./media-url";
const BUCKET = "news-media";
const SIGNED_URL_TTL = 60 * 60 * 24 * 365; // 1 year

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^;]+;base64,/, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function embeddedImageMime(base64: string): string {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  if (clean.startsWith("iVBOR")) return "image/png";
  if (clean.startsWith("R0lGOD")) return "image/gif";
  if (clean.startsWith("UklGR")) return "image/webp";
  return "image/jpeg";
}

/** Accept base64 PNGs or URLs and return base64 payloads for local composition. */
async function loadImagesAsBase64(sources: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const src of sources) {
    try {
      if (!/^https?:\/\//i.test(src)) {
        out.push(src.replace(/^data:[^;]+;base64,/, ""));
        continue;
      }
      const res = await fetch(src);
      if (!res.ok) continue;
      out.push(bytesToBase64(new Uint8Array(await res.arrayBuffer())));
    } catch {
      // A missing source just means the collage falls back to generation.
    }
  }
  return out;
}

export type NewsroomCover = {
  url: string;
  path: string;
  alt: string;
  caption: string;
  /**
   * False when the stored file is a clean photograph that still needs the
   * house card (headline, chip, logo, ribbon) drawn over it in the newsroom.
   */
  composed?: boolean;
};

/**
 * Render canvases. "1200x1416" is the compact 1:1.18 picture-post template.
 * The exact height is not divisible by 16, so generation uses 1200 x 1424,
 * only eight pixels taller. This preserves the intended proportions.
 */
export type CoverSize = "1536x1024" | "1024x1536" | "1024x1024" | "1200x1416";
export const ARTICLE_PREVIEW_WIDTH = 1600;
export const ARTICLE_PREVIEW_HEIGHT = 900;

/**
 * The image model only accepts canvases whose width and height are both
 * supported by this model, so the compact template uses the nearest available
 * aspect ratio. Never substitute the much taller 2:3 canvas.
 */
const API_SIZE: Record<CoverSize, "1536x1024" | "1024x1536" | "1024x1024" | "1200x1424"> = {
  "1536x1024": "1536x1024",
  "1024x1536": "1024x1536",
  "1024x1024": "1024x1024",
  "1200x1416": "1200x1424",
};

// The API size is normalised above, so there is no fallback to a canvas with a
// conflicting aspect ratio.
const SIZE_FALLBACK: Partial<Record<CoverSize, CoverSize>> = {};

/**
 * Generate + store an editorial cover image for an autonomous story.
 * Never throws — publishing must not fail because artwork failed.
 */
export async function generateNewsroomCover(args: {
  ownerId: string;
  storyId: string;
  headline: string;
  standfirst?: string | null;
  topic?: string | null;
  /** Canvas to render on. Defaults to the 16:9 article hero. */
  size?: CoverSize;
  /** Extra art direction, e.g. platform-specific composition notes. */
  artDirection?: string | null;
  /**
   * Short, bold phrase burned into the image (Facebook picture-post
   * treatment). When set, the image is rendered as the branded Mwenendo card
   * template instead of the usual text-free editorial photo.
   */
  overlayText?: string | null;
  /** Category label for the header chip, e.g. POLITICS, BUSINESS, WORLD. */
  category?: string | null;
  /** Renders the BREAKING NEWS variant: red header bar, headline first. */
  breaking?: boolean;
  /** Optional single supporting line under the headline. */
  contextLine?: string | null;
  /** Distinguishes multiple variants of the same story in storage. */
  variant?: string | null;
  /**
   * Exactly two existing assets to be combined locally: one human/context
   * image and one infographic or explanatory visual.
   */
  collageSources?: string[] | null;
  /** Collage layout when composing locally. Defaults to the split screen. */
  collageLayout?: "split";
  /** Verified article data rendered locally beside the human photograph. */
  dataVisual?: Infographic | null;
  /**
   * House default: article previews are one strong photograph with the brand
   * mark and nothing else. A data panel is only composed when a caller asks
   * for it explicitly for that particular preview.
   */
  allowDataPanel?: boolean;
  /** Existing licensed/source photograph for the human half of a data collage. */
  humanImageSource?: string | null;
  /** Credit for an existing human photograph used in the collage. */
  humanImageCredit?: string | null;
  /** Article copy used to commission a distinct explanatory panel when no figures exist. */
  articleBody?: string | null;
  /** Keeps article previews and social picture cards on independent layouts. */
  purpose?: "article-preview" | "picture-post";
  /** Published article this artwork belongs to, used for asset reuse. */
  articleId?: string | null;
  /**
   * Set false when the image is destined for the social card renderer: that
   * renderer draws the official mark itself, so baking a second logo into the
   * photograph would print it twice.
   */
  watermark?: boolean;
  /** Editor rejected the current picture: skip reuse and generate a new one. */
  forceFresh?: boolean;
}): Promise<NewsroomCover | null> {
  if (
    !hasGeminiApiKey() &&
    args.collageSources?.length !== 2 &&
    !(args.dataVisual && args.humanImageSource) &&
    !args.humanImageSource
  )
    return null;

  const picturePost = args.purpose === "picture-post";
  const size: CoverSize = picturePost ? (args.size ?? "1200x1416") : "1536x1024";
  // Fit the caption to the safe area before it is burned in: complete thought,
  // no mid-word cut, no more than four short lines.
  const overlayFit = fitOverlayText(args.overlayText ?? "");
  const overlay = overlayFit.text;
  const overlayLines = overlayFit.lines;
  const candidateData = args.allowDataPanel === true ? args.dataVisual : null;
  const dataVisual = infographicHasMeaningfulData(candidateData) ? candidateData : null;
  const articleTemplate = selectCollageTemplate({
    topic: args.topic ?? args.category,
    itemCount: dataVisual?.items.length ?? 0,
    panel: dataVisual ? "data" : "context",
  });
  // Autonomous picture cards are complete branded templates. A blank overlay
  // must never silently degrade them to an ordinary photograph. The only
  // permitted text-free picture-post calls are explicit raw-photo requests:
  // watermark:false for the canvas editor (which draws the mark itself) and
  // watermark:true for surfaces without a template (link posts), where the
  // logo is burned into the corner of the photograph here.
  if (picturePost && !overlay && args.watermark === undefined) return null;

  const basePrompt = `A high-end editorial news photograph made specifically to illustrate the story below, for the hero slot of a serious news website. It must read as professional press photography, not as a generic stock picture or an obviously synthetic image.

HEADLINE: ${args.headline}
CONTEXT: ${(args.standfirst ?? "").slice(0, 400)}
TOPIC: ${args.topic ?? "general news"}

RELEVANCE (highest priority): the scene must be specific to this story's actual subject, sector, setting and region. Choose the setting, props, clothing, architecture, equipment and light that a picture desk would send a photographer to shoot for this exact story. Reject anything interchangeable or generically "corporate".
TONE MATCHING: match the editorial register of the story - politics and governance read institutional and restrained; business and economy read grounded and practical; technology reads modern, tactile and equipment-led; health reads clinical and humane; environment and climate read outdoors and elemental; social and human-interest read intimate and warm. Never lighten a grave story or dramatise a routine one.
REALISM (technical): shot on a full-frame camera with a fast prime, 35mm or 50mm equivalent, natural available light with believable direction and falloff, accurate white balance, natural skin tones, shallow but plausible depth of field, honest colour, fine photographic grain, sharp focus on the subject with organic background separation. No HDR glow, no plastic skin, no oversaturation, no cinematic teal-and-orange grading, no illustration or 3D-render look.
IMAGE QUALITY (mandatory): high resolution, crisp and sharp on the main subject; never blurry, soft, motion-smeared, noisy, pixelated or over-compressed. Prefer people actively doing something tied to the story (trading, building, farming, serving customers, negotiating) with authentic, context-appropriate emotion over static objects, empty rooms or still-lifes.
ANATOMY AND OBJECTS: correct human anatomy, five fingers per hand, natural posture, symmetrical undistorted faces, correctly formed teeth and eyes, plausible clothing seams, coherent machinery, vehicles, signage shapes and architecture. No warped limbs, no melted objects, no duplicated or impossible details, no nonsense hardware.
COMPOSITION: a single clear focal subject, deliberate framing, clean foreground and background layering, room at the top and bottom of the frame so nothing important is cropped by social platforms. Keep the TOP LEFT corner visually calm and uncluttered: the official Mwenendo logo is composited there afterwards, so nothing important may sit in that corner.
ARTICLE PREVIEW INPUT: create only one strong human or contextual photograph. Do not create a collage, diptych, montage, inset or second photographic panel. The application adds a separate infographic panel only when the article contains meaningful verified data.
EMOTION AND ACTION: genuine, restrained human feeling appropriate to the story, carried by posture, gesture and expression while something is actually happening. Never staged, never exaggerated, never a posed portrait smiling at the camera.
${args.artDirection ?? ""}
Strictly avoid: any text, headlines, captions, logos, watermarks, charts with words, wrong-country flags, gore, sensationalism, stock-photo cliches such as handshake-over-a-desk, generic pointing-at-a-laptop, or floating holographic interfaces.
PEOPLE RULE (absolute): never depict, resemble or imply any real, named or identifiable person - no politicians, celebrities, officials, athletes or other public figures, living or dead, and no likeness of anyone named in the story. Use anonymous, fictional, generic people only; where a real individual is central to the story, show the setting, objects, crowd or wider context instead of a stand-in for them.
ACCURACY RULE: illustrate only what the story supports. Do not invent a specific incident, casualty, document, verdict or scene that the reporting does not describe, and never compose the frame so it appears to document a particular real event. This image is contextual illustration only.`;

  const template = buildCardTemplate({
    imageText: overlay,
    category: args.category ?? args.topic ?? null,
    breaking: args.breaking,
    context: args.contextLine ?? null,
  });

  const prompt = basePrompt;

  // Free path first: when two usable pictures already exist, the collage is
  // composed locally and nothing is generated.
  let bytes: Uint8Array | null = null;
  let contentType = "image/png";
  let extension = "png";
  // Picture Posts: true only when the stored file already carries the finished
  // house card. The newsroom composes the card when this is false.
  let composedCard = true;

  // Picture Posts reuse one deterministic house template. Existing imagery is
  // preferred; only a missing photograph may invoke image generation. The
  // model never draws card text, logos, panels or ribbons.
  if (picturePost && overlay) {
    let photoBase64: string | null = null;
    if (args.humanImageSource) {
      const loaded = await loadImagesAsBase64([args.humanImageSource]);
      photoBase64 = loaded[0] ?? null;
    }
    if (!photoBase64) {
      photoBase64 = await acquirePhotoBase64({
        args,
        assetType: "picture-post-image",
        prompt: basePrompt,
        size: "1536x1024",
      });
    }
    // The published runtime cannot rasterise the branded card (no WebAssembly
    // on the server), so the clean photograph is stored here and the newsroom
    // browser draws the finished house card from the same deterministic
    // template. Nothing about the layout, wording or branding changes.
    if (photoBase64) {
      bytes = base64ToBytes(photoBase64);
      contentType = embeddedImageMime(photoBase64);
      extension =
        contentType === "image/png"
          ? "png"
          : contentType === "image/webp"
            ? "webp"
            : contentType === "image/gif"
              ? "gif"
              : "jpg";
      composedCard = false;
    }
  }

  // Editor's raw-photo request for a picture card: no burned-in text, no
  // watermark. The canvas editor draws the ribbon, headline and logo itself,
  // so all that is needed here is a clean photograph. Callers without a
  // branding template of their own (link posts) pass watermark:true and get
  // the official mark burned into the corner instead.
  if (picturePost && !overlay) {
    let photoBase64: string | null = null;
    if (args.humanImageSource) {
      const loaded = await loadImagesAsBase64([args.humanImageSource]);
      photoBase64 = loaded[0] ?? null;
    }
    if (!photoBase64) {
      photoBase64 = await acquirePhotoBase64({
        args,
        assetType: "picture-post-image",
        prompt: basePrompt,
        size: "1536x1024",
      });
    }
    if (photoBase64) {
      if (args.watermark === true) photoBase64 = await watermarkOfficialLogo(photoBase64);
      bytes = base64ToBytes(photoBase64);
    }
  }

  // Preferred article-preview treatment: one human photograph plus one exact,
  // locally rendered data panel. No AI ever redraws or rewrites the figures.
  if (!picturePost && !overlay && dataVisual) {
    let humanBase64: string | null = null;
    if (args.humanImageSource) {
      const loaded = await loadImagesAsBase64([args.humanImageSource]);
      humanBase64 = loaded[0] ?? null;
    }
    if (!humanBase64) {
      humanBase64 = await acquirePhotoBase64({
        args,
        assetType: "collage-component",
        prompt: `${basePrompt}\n\nHUMAN HALF: Create one strong, documentary-style human scene for the photographic side of an editorial data collage. Keep every face and the person's full relevant body or working gesture completely inside a generous safe area. Do not crop heads, faces, hands or essential objects. Leave breathing room around the subject for proportional fitting into a wide 16:9 composition. Do not include charts, numbers, text, logos, borders or a second panel.`,
        size: "1536x1024",
      });
    }
    if (humanBase64) {
      const { composeDataCollage } = await import("./collage");
      const { craftPanelCopy } = await import("./infographic-copy.server");
      // The panel is written for the graphic, so it never reprints the
      // headline or the In Brief summary sitting next to it.
      const panelGraphic = await craftPanelCopy({
        infographic: dataVisual,
        headline: args.headline,
        standfirst: args.standfirst,
        articleId: args.storyId,
      });
      const side =
        Array.from(args.headline).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 2 === 0
          ? "left"
          : "right";
      const composed = composeDataCollage({
        imageBase64: humanBase64,
        infographic: panelGraphic,
        logoBase64: MWENENDO_LOGO_PNG_BASE64,
        width: ARTICLE_PREVIEW_WIDTH,
        height: ARTICLE_PREVIEW_HEIGHT,
        imageSide: side,
        topic: args.topic,
        templateId: articleTemplate.id,
        photoCredit: args.humanImageSource ? args.humanImageCredit : null,
        headline: args.headline,
        standfirst: args.standfirst,
      });
      if (composed) {
        bytes = base64ToBytes(composed);
        contentType = "image/svg+xml";
        extension = "svg";
      }
    }
  }

  // No meaningful data means no infographic: use one sharp, full-frame image.
  if (!bytes && !picturePost && !overlay && args.humanImageSource) {
    const loaded = await loadImagesAsBase64([args.humanImageSource]);
    const { composeFullFramePreview } = await import("./collage");
    const composed = loaded[0]
      ? composeFullFramePreview({
          imageBase64: loaded[0],
          logoBase64: MWENENDO_LOGO_PNG_BASE64,
          width: ARTICLE_PREVIEW_WIDTH,
          height: ARTICLE_PREVIEW_HEIGHT,
          photoCredit: args.humanImageCredit,
        })
      : null;
    if (composed) {
      bytes = base64ToBytes(composed);
      contentType = "image/svg+xml";
      extension = "svg";
    }
  }

  if (!bytes && !picturePost) {
    // Free routes first: an existing photograph for this article, or one the
    // connected assistant produces, before any paid render.
    const reused = overlay
      ? null
      : await acquirePhotoBase64({ args, assetType: "article-image", prompt, size });
    const rendered = reused
      ? base64ToBytes(reused)
      : await renderCard({
          prompt,
          size,
          overlay,
          overlayLines: template.lines.length ? template.lines : overlayLines,
          expectedCategory: overlay ? template.category : null,
          expectedFooter: RIBBON_WORDMARK,
          retryPrompt: null,
          // Article previews are branded by the finished 1600 × 900 template
          // below. Branding this source photograph here would create two logos.
          watermark: picturePost ? args.watermark !== false : false,
        });
    if (rendered && !picturePost) {
      const { composeFullFramePreview } = await import("./collage");
      const composed = composeFullFramePreview({
        imageBase64: bytesToBase64(rendered),
        logoBase64: MWENENDO_LOGO_PNG_BASE64,
        width: ARTICLE_PREVIEW_WIDTH,
        height: ARTICLE_PREVIEW_HEIGHT,
      });
      if (composed) {
        bytes = base64ToBytes(composed);
        contentType = "image/svg+xml";
        extension = "svg";
      }
    } else {
      bytes = rendered;
    }
  }

  if (!bytes) return null;
  if (!picturePost && !(await validateArticlePreviewAsset(bytes, contentType))) {
    console.error("[cover] rejected non-conformant article preview", { contentType });
    return null;
  }

  try {
    const path = `${args.ownerId}/${args.storyId}/${args.variant ? `${args.variant}-` : "cover-"}${Date.now()}.${extension}`;

    const { error: upErr } = await firestoreAdmin.storage
      .from(BUCKET)
      .upload(path, new Blob([new Uint8Array(bytes)], { type: contentType }), {
        contentType,
        upsert: false,
      });
    if (upErr) {
      console.error("[cover] upload failed", upErr.message);
      return null;
    }

    return {
      url: newsMediaUrl(path),
      path,
      composed: composedCard,
      alt: args.headline.slice(0, 200),
      caption: args.humanImageCredit
        ? dataVisual?.items?.length
          ? `${args.humanImageCredit}. Data visualisation by Mwenendo.`
          : args.humanImageCredit
        : dataVisual?.items?.length
          ? "AI-generated illustration with verified article data. Graphic by Mwenendo."
          : "AI-generated illustration by Mwenendo.",
    };
  } catch {
    return null;
  }
}

async function validateArticlePreviewAsset(
  bytes: Uint8Array,
  contentType: string,
): Promise<boolean> {
  if (contentType === "image/svg+xml") {
    const svg = new TextDecoder().decode(bytes);
    return (
      /<svg\b/.test(svg) &&
      /width="1600"/.test(svg) &&
      /height="900"/.test(svg) &&
      /data-mwenendo-preview="(?:data-collage|full-image)"/.test(svg) &&
      /data-mwenendo-logo-count="1"/.test(svg) &&
      (svg.match(/data-mwenendo-logo-count=/g)?.length ?? 0) === 1 &&
      /data:image\/png;base64,/.test(svg)
    );
  }
  if (contentType === "image/png") {
    try {
      const { PNG } = await import("pngjs");
      const png = PNG.sync.read(Buffer.from(bytes));
      return png.width === ARTICLE_PREVIEW_WIDTH && png.height === ARTICLE_PREVIEW_HEIGHT;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Normalise any editor-selected source into the mandatory article-preview
 * system before it can be assigned as a cover.
 */
export async function finaliseArticlePreviewSource(args: {
  ownerId: string;
  storyId: string;
  source: string;
  headline: string;
  standfirst?: string | null;
  topic?: string | null;
  articleBody?: string | null;
  variant?: string;
}): Promise<NewsroomCover | null> {
  const loaded = await loadImagesAsBase64([args.source]);
  if (!loaded[0]) return null;
  const { composeFullFramePreview } = await import("./collage");
  const composed = composeFullFramePreview({
    imageBase64: loaded[0],
    logoBase64: MWENENDO_LOGO_PNG_BASE64,
    width: ARTICLE_PREVIEW_WIDTH,
    height: ARTICLE_PREVIEW_HEIGHT,
  });
  if (!composed) return null;
  const svgText = new TextDecoder().decode(base64ToBytes(composed));
  if (
    !svgText.includes('width="1600"') ||
    !svgText.includes('height="900"') ||
    !svgText.includes("data-mwenendo-preview") ||
    !svgText.includes('data-mwenendo-logo-count="1"') ||
    (svgText.match(/data-mwenendo-logo-count=/g)?.length ?? 0) !== 1
  )
    return null;
  const path = `${args.ownerId}/${args.storyId}/${args.variant ?? "editor-source"}-${Date.now()}.svg`;
  const { error } = await firestoreAdmin.storage
    .from(BUCKET)
    .upload(path, new Blob([new Uint8Array(base64ToBytes(composed))], { type: "image/svg+xml" }), {
      contentType: "image/svg+xml",
      upsert: false,
    });
  if (error) return null;
  return {
    url: newsMediaUrl(path),
    path,
    alt: args.headline.slice(0, 200),
    caption: "Editorial visual by Mwenendo.",
  };
}

/**
 * One render on the image model. Picture posts routinely take a minute or more,
 * so there is no client-side deadline here: cutting the call short was the main
 * reason a corrected caption "could not be re-rendered". A transient failure is
 * retried once at a cheaper quality so an editor's fix always lands.
 */
/**
 * Billing and policy refusals (402 no credits, 403 blocked) are terminal: the
 * same request will fail identically, so retrying only burns more calls. The
 * last one is kept here so the desk can be told WHY a card is missing instead
 * of silently publishing a story with no artwork.
 */
let lastTerminalImageError: { at: number; status: number; message: string } | null = null;

export function lastCoverBlock(): { status: number; message: string } | null {
  if (!lastTerminalImageError) return null;
  // A block older than an hour may well have been paid off since.
  if (Date.now() - lastTerminalImageError.at > 10 * 60 * 1000) return null;
  return { status: lastTerminalImageError.status, message: lastTerminalImageError.message };
}

/**
 * Cost-first photograph acquisition. Nothing is generated until every free
 * route has been tried: an asset already made for this article, then the
 * connected assistant's task queue, and only then the image model.
 */
async function acquirePhotoBase64(args: {
  args: {
    ownerId: string;
    storyId: string;
    articleId?: string | null;
    headline: string;
    forceFresh?: boolean;
  };
  assetType: VisualAssetType;
  prompt: string;
  size: CoverSize;
}): Promise<string | null> {
  const ref: VisualRef = { articleId: args.args.articleId ?? null, storyId: args.args.storyId };
  const aspect = args.size;
  // An editor who rejected the current picture asked for a brand new one:
  // skip stored assets and the agent queue and go straight to generation.
  const fresh = args.args.forceFresh === true;

  // 1. Reuse: one photograph serves the preview, the link post and the cards.
  const existing = fresh ? null : await findReusableAsset(ref, "source-photo", aspect);
  if (existing) {
    const b64 = await downloadAssetBase64(existing.storage_path ?? existing.asset_url);
    if (b64) {
      await noteReuse(existing.id);
      return b64;
    }
  }

  // 2. Non-blocking check for any pre-supplied asset or quick autonomous generation.
  if (!fresh && !paidImageGenerationEnabled()) {
    const queued = await enqueueVisualTask({
      ref,
      assetType: args.assetType,
      aspect,
      prompt: args.prompt,
      instructions: `Editorial photograph for "${args.args.headline}". Return one image at ${aspect}. No text, logos or panels.`,
      priority: 60,
    });
    if (queued.assetUrl) {
      const b64 = await downloadAssetBase64(queued.assetUrl);
      if (b64) return b64;
    }
  }

  // 3. Gemini image generation (when authorized manually or by Autonomous mode).
  // When Gemini is unavailable or out of credits, leave null for manual upload fallback.
  const generated = await generateImageBytes(args.prompt, args.size, "medium");
  if (!generated) return null;
  await recordVisualMetric("image_generate", { calls: 1, usd: IMAGE_CREDIT_USD });
  await storeSourcePhotoAsset({
    ownerId: args.args.ownerId,
    storyId: args.args.storyId,
    ref,
    aspect,
    base64: generated,
    source: "generated",
  });
  return generated;
}

const manualImageScope = new AsyncLocalStorage<boolean>();
const autoImageScope = new AsyncLocalStorage<boolean>();

/** Explicit, editor-initiated image generation. */
export function withManualImageGeneration<T>(fn: () => Promise<T>): Promise<T> {
  return manualImageScope.run(true, fn);
}

/** Autonomous Engine image generation (gallery -> Gemini -> manual fallback on quota exhaustion). */
export function withAutonomousImageGeneration<T>(fn: () => Promise<T>): Promise<T> {
  return autoImageScope.run(true, fn);
}

export function paidImageGenerationEnabled(): boolean {
  return manualImageScope.getStore() === true || autoImageScope.getStore() === true;
}

const ASPECT_FOR_SIZE: Record<CoverSize, "3:2" | "2:3" | "1:1" | "4:5"> = {
  "1536x1024": "3:2",
  "1024x1536": "2:3",
  "1024x1024": "1:1",
  "1200x1416": "4:5",
};

async function generateImageBytes(
  prompt: string,
  size: CoverSize,
  quality: "medium" | "low" = "medium",
) {
  if (!paidImageGenerationEnabled()) return null;
  if (!hasGeminiApiKey()) return null;
  if (lastCoverBlock() !== null) return null;
  // Manual newsroom work never pays for artwork: uploads, crops and the
  // 1600 x 900 preview build are deterministic and stay available.
  {
    const { aiCallPermitted } = await import("./ai-intent.server");
    if (!aiCallPermitted()) return null;
  }
  try {
    const generated = await geminiGenerateImage({
      prompt,
      aspectRatio: ASPECT_FOR_SIZE[size] ?? "16:9",
    });
    if (!generated?.base64) return null;
    lastTerminalImageError = null;
    return generated.base64;
  } catch (err) {
    if (err instanceof GeminiApiError && (err.status === 402 || err.status === 403)) {
      lastTerminalImageError = {
        at: Date.now(),
        status: err.status,
        message:
          "Image generation is unavailable with the current Gemini API key or billing tier. Check Settings > Secrets.",
      };
    } else if (err instanceof GeminiApiError && err.status === 429) {
      lastTerminalImageError = {
        at: Date.now(),
        status: 429,
        message:
          "Image generation is paused due to Gemini rate limit or quota exhaustion. Using fallback artwork until quota resets.",
      };
      console.warn(
        `[cover] image generation paused (429 quota/rate limit) size=${API_SIZE[size]} — falling back to existing/branded artwork`,
      );
    } else {
      console.error(
        `[cover] image generation failed size=${API_SIZE[size]} quality=${quality}:`,
        err,
      );
    }
    return null;
  }
}

/**
 * Render, and on a transient miss try once more at a cheaper quality. If the
 * model rejects the template canvas outright, retry on the nearest
 * portrait canvas it does accept: the layout is proportional, so the card
 * still comes out on-template.
 */
async function renderWithFallback(prompt: string, size: CoverSize) {
  // A terminal billing/policy block short-circuits every further attempt:
  // re-sending the same request just burns calls against a closed account.
  const blocked = () => lastCoverBlock() !== null;
  if (blocked()) return null;

  const first = await generateImageBytes(prompt, size, "medium");
  if (first) return first;
  if (blocked()) return null;

  const cheaper = await generateImageBytes(prompt, size, "low");
  if (cheaper) return cheaper;
  if (blocked()) return null;

  const alt = SIZE_FALLBACK[size];
  if (!alt) return null;
  const altFirst = await generateImageBytes(prompt, alt, "medium");
  if (altFirst) return altFirst;
  if (blocked()) return null;
  return await generateImageBytes(prompt, alt, "low");
}

/**
 * Render the card and, when text is burned in, read the finished pixels back
 * at feed size before it is stored. A card that fails the mobile check (brand
 * missing, headline clipped, words dropped, type too small, footer lost) is
 * re-rendered once with the specific faults fed back into the prompt, and the
 * better of the two attempts ships. A rendered social card that fails both
 * checks is rejected, so an unbranded card can never reach distribution.
 */
async function renderCard(args: {
  prompt: string;
  size: CoverSize;
  overlay: string;
  overlayLines: string[];
  expectedCategory?: string | null;
  expectedFooter?: string | null;
  retryPrompt: ((issues: string[]) => string) | null;
  watermark?: boolean;
}): Promise<Uint8Array | null> {
  const firstRaw = await renderWithFallback(args.prompt, args.size);
  if (!firstRaw) return null;
  const first = args.size === "1200x1416" ? await normalisePictureCardCanvas(firstRaw) : firstRaw;
  // Every Mwenendo picture carries the mark, not only the social cards: plain
  // editorial artwork gets the logo as a discreet bottom-right watermark.
  if (!args.overlay || !args.retryPrompt)
    return base64ToBytes(args.watermark === false ? first : await watermarkOfficialLogo(first));

  // The official mark is painted into the reserved top-left slot of the
  // category band, with no panel or box behind it. The card renderer draws its
  // logo in the exact same slot, so a card that later passes through the
  // editor lands one mark precisely on top of this one, never two.
  const brand = (b64: string) => drawOfficialLogo(b64, "card");

  const { validateSocialCard } = await import("./card-validate.server");
  const check = (b64: string) =>
    validateSocialCard({
      b64,
      expectedText: args.overlay,
      expectedLines: args.overlayLines,
      expectedCategory: args.expectedCategory ?? null,
      expectedFooter: args.expectedFooter ?? null,
    });

  const verdict = await check(first);
  if (verdict.ok) {
    const branded = await brand(first);
    const brandedVerdict = await validateSocialCard({
      b64: branded,
      expectedText: args.overlay,
      expectedLines: args.overlayLines,
      expectedCategory: args.expectedCategory ?? null,
      expectedFooter: args.expectedFooter ?? null,
      expectLogo: true,
    });
    if (brandedVerdict.ok) return base64ToBytes(branded);
  }

  const secondRaw = await renderWithFallback(args.retryPrompt(verdict.issues), args.size);
  if (!secondRaw) return base64ToBytes(await brand(first));
  const second =
    args.size === "1200x1416" ? await normalisePictureCardCanvas(secondRaw) : secondRaw;

  const recheck = await check(second);
  if (recheck.ok) {
    const branded = await brand(second);
    const brandedVerdict = await validateSocialCard({
      b64: branded,
      expectedText: args.overlay,
      expectedLines: args.overlayLines,
      expectedCategory: args.expectedCategory ?? null,
      expectedFooter: args.expectedFooter ?? null,
      expectLogo: true,
    });
    if (brandedVerdict.ok) return base64ToBytes(branded);
  }
  console.error("[cover] social card rejected after branding/readability checks", {
    first: verdict.issues,
    second: recheck.issues,
  });
  return null;
}

/** Crop only the model's documented 8px canvas surplus, preserving the card spec. */
async function normalisePictureCardCanvas(imageBase64: string): Promise<string> {
  try {
    const { PNG } = await import("pngjs");
    const src = PNG.sync.read(Buffer.from(imageBase64, "base64"));
    if (src.width === 1200 && src.height === 1416) return imageBase64;
    const out = new PNG({ width: 1200, height: 1416 });
    const scale = Math.max(1200 / src.width, 1416 / src.height);
    const cropW = 1200 / scale;
    const cropH = 1416 / scale;
    const offsetX = (src.width - cropW) / 2;
    const offsetY = (src.height - cropH) / 2;
    for (let y = 0; y < 1416; y += 1) {
      const sy = Math.min(src.height - 1, Math.max(0, Math.round(offsetY + (y / 1416) * cropH)));
      for (let x = 0; x < 1200; x += 1) {
        const sx = Math.min(src.width - 1, Math.max(0, Math.round(offsetX + (x / 1200) * cropW)));
        const si = (sy * src.width + sx) * 4;
        const di = (y * 1200 + x) * 4;
        out.data[di] = src.data[si] ?? 0;
        out.data[di + 1] = src.data[si + 1] ?? 0;
        out.data[di + 2] = src.data[si + 2] ?? 0;
        out.data[di + 3] = src.data[si + 3] ?? 255;
      }
    }
    return PNG.sync.write(out).toString("base64");
  } catch {
    return imageBase64;
  }
}

/**
 * Paint the official circular logo onto a rendered image.
 * `card` sits top-left inside the picture-post category band;
 * `article-watermark` sits TOP RIGHT on standalone editorial preview images.
 */
async function drawOfficialLogo(
  imageBase64: string,
  place: "card" | "article-watermark",
): Promise<string> {
  try {
    const { PNG } = await import("pngjs");
    const card = PNG.sync.read(Buffer.from(imageBase64, "base64"));
    const logo = PNG.sync.read(Buffer.from(MWENENDO_LOGO_PNG_BASE64, "base64"));

    const target =
      place === "card"
        ? Math.round(card.width * (CARD_LOGO_SIZE / 1200))
        : Math.max(72, Math.round(card.width * 0.12));
    const margin = Math.round(card.width * 0.035);
    // Card uses TOP LEFT; article previews use TOP RIGHT per Mwenendo style guide.
    const left =
      place === "card"
        ? Math.round(card.width * (CARD_LOGO_X / 1200))
        : card.width - margin - target;
    const top = place === "card" ? Math.round(card.height * (CARD_LOGO_Y / 1416)) : margin;
    if (left < 0 || top < 0 || left + target > card.width || top + target > card.height)
      return imageBase64;

    // A soft dark halo keeps the mark legible over a light photograph.
    if (place === "article-watermark") {
      const pad = Math.round(target * 0.18);
      const cx = left + target / 2;
      const cy = top + target / 2;
      const r = target / 2 + pad;
      for (
        let y = Math.max(0, Math.floor(cy - r));
        y < Math.min(card.height, Math.ceil(cy + r));
        y += 1
      ) {
        for (
          let x = Math.max(0, Math.floor(cx - r));
          x < Math.min(card.width, Math.ceil(cx + r));
          x += 1
        ) {
          const d = Math.hypot(x - cx, y - cy);
          if (d > r) continue;
          const fade = Math.min(1, (r - d) / pad);
          const a = 0.38 * fade;
          const di = (y * card.width + x) * 4;
          for (let c = 0; c < 3; c += 1)
            card.data[di + c] = Math.round(card.data[di + c] * (1 - a));
        }
      }
    }

    const opacity = place === "card" ? 1 : 0.95;
    for (let y = 0; y < target; y += 1) {
      for (let x = 0; x < target; x += 1) {
        const sx = Math.min(logo.width - 1, Math.floor((x / target) * logo.width));
        const sy = Math.min(logo.height - 1, Math.floor((y / target) * logo.height));
        const si = (sy * logo.width + sx) * 4;
        const di = ((top + y) * card.width + left + x) * 4;
        const alpha = (logo.data[si + 3] / 255) * opacity;
        for (let c = 0; c < 3; c += 1) {
          card.data[di + c] = Math.round(
            logo.data[si + c] * alpha + card.data[di + c] * (1 - alpha),
          );
        }
        card.data[di + 3] = 255;
      }
    }
    return PNG.sync.write(card).toString("base64");
  } catch (error) {
    console.error("[cover] official logo compositing failed", error);
    return imageBase64;
  }
}

/** Top-right circular watermark for article preview images. */
export async function watermarkOfficialLogo(imageBase64: string): Promise<string> {
  return drawOfficialLogo(imageBase64, "article-watermark");
}

/**
 * Every save route runs covers through here so no article goes out without
 * the Mwenendo logo. Already-composed previews pass through untouched.
 * Returns null when a raw source could not be branded.
 */
export async function brandArticleCover(args: {
  url: string | null | undefined;
  ownerId: string;
  storyId?: string | null;
  headline: string;
  standfirst?: string | null;
  topic?: string | null;
  articleBody?: string | null;
}): Promise<string | null> {
  if (!args.url) return null;
  const { isComposedPreviewUrl } = await import("./media-url");
  if (isComposedPreviewUrl(args.url)) return args.url;
  if (/\/api\/public\/blog\/[^/]+\/poster/.test(args.url)) return args.url;
  const done = await finaliseArticlePreviewSource({
    ownerId: args.ownerId,
    // Stable id from the headline: retries must reuse one visual task, never mint a new one.
    storyId: args.storyId || (await stableStoryId(args.headline || args.url)),
    source: args.url,
    headline: args.headline || "Mwenendo report",
    standfirst: args.standfirst ?? null,
    topic: args.topic ?? null,
    articleBody: args.articleBody ?? null,
    variant: "saved-cover",
  });
  return done?.url ?? null;
}

/** Deterministic UUID-shaped id from text, so identical retries map to one task. */
export async function stableStoryId(text: string): Promise<string> {
  const norm = text.toLowerCase().replace(/\s+/g, " ").trim();
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  const h = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
