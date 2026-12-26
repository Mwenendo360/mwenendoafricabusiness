import { fixInstitutionNames, toHeadlineCase } from "./institution-names";
// Browser-safe picture-post card renderer.
//
// The same function drives the live editor preview and the final PNG that is
// uploaded and published, so what an admin sees is exactly what Facebook / X
// receives. Deterministic drawing (no AI) means text is never mis-spelled,
// never truncated and never re-interpreted by an image model.

import { FORMAT_CARD_LABEL, labelledFormat } from "./format-label";
export type CardAspect = "1200x1416" | "1080x1350" | "1080x1080" | "1200x630";

export const CARD_ASPECTS: { value: CardAspect; label: string }[] = [
  { value: "1200x1416", label: "Picture post 1:1.18 (default)" },
  { value: "1080x1350", label: "Portrait 4:5" },
  { value: "1080x1080", label: "Square 1:1" },
  { value: "1200x630", label: "Landscape 1.91:1" },
];

/** One beat of a story video: the words read (`explainer`), its subtitle (`headline`) and, optionally, a title of its own for the headline box and a brief (`visual`) for the picture that goes with it. */
export type ReelSlide = {
  headline: string;
  explainer: string;
  title?: string | undefined;
  visual?: string | undefined;
};

/** The explainer under the headline never runs past two lines. */
export const EXPLAINER_MAX_LINES = 2;
export const EXPLAINER_SIZE = 36;
export const EXPLAINER_LINE_HEIGHT = 46;

export type CardSpec = {
  aspect: CardAspect;
  /** Raw photograph used inside the card (not the composed card itself). */
  photoUrl: string | null;
  /** Gallery provenance belongs to this post, not necessarily its article cover. */
  imageType?: "ai" | "photo" | "collage";
  photoCredit?: string | null;
  photoCaption?: string | null;
  photoAlt?: string | null;
  /** Category chip text, e.g. "BUSINESS NEWS". */
  category: string;
  breaking: boolean;
  /** Headline exactly as it should be burned in. */
  headline: string;
  /** Manual line breaks. Empty = auto-wrap. */
  headlineLines: string[];
  headlineSize: number;
  /** Reel-only title fitting; still Picture Posts keep their existing layout. */
  headlineMaxLines?: number;
  headlineAlign: "left" | "center";
  /** Optional explainer sentence printed immediately below the headline (two lines at most). */
  context: string | null;
  /** False on video slides, which carry no brand strap above the title. Still cards keep it. */
  brandStrap?: boolean;
  /** The story video's script, one beat per entry: `explainer` is the sentence the narrator reads, `headline` the strap line shown while it is read. */
  reelSlides?: ReelSlide[];
  /** The story video's short headline, shown in the white box for the whole video. */
  reelHeadline?: string;
  /** The small red label above the video headline, such as the topic or country. */
  reelKicker?: string;
  /** Saved pictures for slides two onwards, so they are still there when the editor reopens. */
  reelPhotos?: Array<string | null>;
  /** Saved video clips, one place per slide from slide one; a clip plays on its slide instead of the still. */
  reelClips?: Array<string | null>;
  videoUrl?: string;
  /** Still cover from the video's opening frame, showing slide 1's title before playback. */
  videoPosterUrl?: string;
  /** How long the saved video runs, in seconds; decides whether YouTube takes it as a Short. */
  videoSeconds?: number;
  videoAssetId?: string;
  sourceQueueIds?: string[];
  /** Country and publication date printed immediately above the headline. */
  country?: string | null;
  publishedDate?: string | null;
  /** Photo framing inside its zone: offsets in px on the card, plus zoom. */
  photo: { offsetX: number; offsetY: number; zoom: number };
  ribbon: { enabled: boolean; color: string; height: number };
  accentColor: string;
  margin: number;
  /**
   * True when photoUrl is an already-composed card (headline, chip and ribbon
   * are burned in). It is then drawn full bleed and the template is not
   * re-applied, so the headline is never printed twice.
   */
  composed?: boolean;
  /** Template version the finished card was drawn with. */
  templateVersion?: number;
};

/** Bump whenever the Picture Post design changes; older cards are redrawn. */
// v3: stale chopped headline lines are discarded; full headline always drawn.
// v5: Version 6 design: red/green/black footer bands, red-accented country | date line.
export const CARD_TEMPLATE_VERSION = 5;

/** True when the card is finished AND was drawn with the current template. */
export function isCurrentComposedCard(
  spec: { composed?: unknown; templateVersion?: unknown } | null | undefined,
): boolean {
  return (
    Boolean(spec) &&
    spec!.composed === true &&
    Number(spec!.templateVersion) === CARD_TEMPLATE_VERSION
  );
}

export const CARD_GREEN = "#00843D";
export const CARD_CRIMSON = "#C8102E";
/** Masthead line printed inside the red foot ribbon. */
export const RIBBON_WORDMARK = "mwenendoafrica.business";
export const CARD_INK = "#0B0B0C";

/**
 * The slanted strap above a picture post's headline. Fact Check and Opinion
 * print their own name in their own colours, breaking or not, so neither can
 * be mistaken for straight reporting; every other card carries the brand.
 */
export function cardStrap(spec: Pick<CardSpec, "category" | "breaking">): {
  label: string;
  fill: string;
  tail: string;
  text: string;
} {
  const format = labelledFormat(spec.category);
  if (format === "fact_check")
    return {
      label: FORMAT_CARD_LABEL.fact_check,
      fill: CARD_GREEN,
      tail: "#FFFFFF",
      text: "#FFFFFF",
    };
  if (format === "opinion")
    return {
      label: FORMAT_CARD_LABEL.opinion,
      fill: "#FFFFFF",
      tail: CARD_CRIMSON,
      text: CARD_INK,
    };
  return {
    label: spec.breaking ? "BREAKING NEWS" : "MWENENDO",
    fill: CARD_CRIMSON,
    tail: CARD_GREEN,
    text: "#FFFFFF",
  };
}
/** Fixed official-logo slot on the 1200 × 1416 picture-post canvas. */
export const CARD_LOGO_SIZE = 94;
export const CARD_LOGO_X = 64;
export const CARD_LOGO_Y = 25;

export const DEFAULT_CARD_SPEC: CardSpec = {
  aspect: "1200x1416",
  photoUrl: null,
  category: "NEWS",
  breaking: false,
  headline: "",
  headlineLines: [],
  headlineSize: 64,
  headlineAlign: "left",
  context: null,
  country: null,
  publishedDate: null,
  photo: { offsetX: 0, offsetY: 0, zoom: 1 },
  ribbon: { enabled: true, color: CARD_CRIMSON, height: 88 },
  accentColor: CARD_GREEN,
  margin: 64,
  composed: false,
};

export function cardSize(aspect: CardAspect): { w: number; h: number } {
  const [w, h] = aspect.split("x").map((n) => Number(n));
  return { w: w || 1200, h: h || 1416 };
}

/** Headline-case manual line breaks as one sentence, then re-split on the same breaks. */
function headlineCaseLines(lines: string[]): string[] {
  const cased = toHeadlineCase(lines.join(" ")).split(/\s+/).filter(Boolean);
  let at = 0;
  return lines.map((l) => {
    const n = l.split(/\s+/).filter(Boolean).length;
    const part = cased.slice(at, at + n).join(" ");
    at += n;
    return part;
  });
}

const wordKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** True when manual line breaks contain exactly the headline's words. */
export function linesMatchHeadline(lines: string[], headline: string): boolean {
  if (!lines.length) return false;
  return wordKey(lines.join(" ")) === wordKey(headline);
}

export function mergeCardSpec(raw: unknown): CardSpec {
  const s = (raw ?? {}) as Partial<CardSpec>;
  const headline = toHeadlineCase(
    fixInstitutionNames(String(s.headline ?? DEFAULT_CARD_SPEC.headline ?? "")),
  );
  const manualLines = Array.isArray(s.headlineLines)
    ? headlineCaseLines(s.headlineLines.map((l) => fixInstitutionNames(String(l))))
    : [];
  return {
    ...DEFAULT_CARD_SPEC,
    ...s,
    // House invariant: card headlines always render at the fixed 64px size.
    headlineSize: DEFAULT_CARD_SPEC.headlineSize,
    photo: { ...DEFAULT_CARD_SPEC.photo, ...(s.photo ?? {}) },
    // Branding is a house invariant, not an editor preference. Normalising old
    // saved specs here also restores the ribbon on cards created before it was
    // made mandatory.
    ribbon: {
      ...DEFAULT_CARD_SPEC.ribbon,
      ...(s.ribbon ?? {}),
      enabled: true,
      color: CARD_CRIMSON,
    },
    // Every picture post headline starts with a capital and uses official
    // institution spellings (EPRA, SHA), however it was typed.
    headline,
    // Manual line breaks are only honoured when they carry the headline word
    // for word. Stale or chopped lines are discarded so the full headline is
    // always drawn, never a truncated earlier version.
    headlineLines: linesMatchHeadline(manualLines, headline) ? manualLines : [],
  };
}

const FONT_STACK = `"Montserrat", "Inter", "Helvetica Neue", Arial, sans-serif`;

export function cardFont(weight: number, px: number) {
  return `${weight} ${px}px ${FONT_STACK}`;
}

/** Word-wrap the headline to the safe width when no manual breaks are set. */
export function wrapHeadline(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  size: number,
): string[] {
  ctx.font = cardFont(700, size);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Word-wrap any text to a width in the given font. */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string,
): string[] {
  ctx.font = font;
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Explainer lines as drawn on the card: wrapped, never more than two. */
export function explainerLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const all = wrapText(ctx, text.trim(), maxWidth, cardFont(500, EXPLAINER_SIZE));
  if (all.length <= EXPLAINER_MAX_LINES) return all;
  const kept = all.slice(0, EXPLAINER_MAX_LINES);
  const last = EXPLAINER_MAX_LINES - 1;
  kept[last] = `${(kept[last] ?? "").replace(/[\s,;:.]+$/, "")}…`;
  return kept;
}

export type CardLayout = {
  w: number;
  h: number;
  accent: { top: number; height: number };
  band: { top: number; height: number };
  photo: { top: number; height: number };
  metadata: { top: number; height: number } | null;
  headline: { top: number; height: number };
  context: { top: number; height: number } | null;
  ribbon: { top: number; height: number } | null;
  lines: string[];
};

export function layoutCard(ctx: CanvasRenderingContext2D, spec: CardSpec): CardLayout {
  const { w, h } = cardSize(spec.aspect);
  const accentH = 12;
  const bandH = 120;
  // Every exported card carries the red Mwenendo ribbon, including old specs
  // that may still contain enabled:false.
  const ribbonH = Math.max(64, spec.ribbon.height || DEFAULT_CARD_SPEC.ribbon.height);
  const safe = w - spec.margin * 2;
  const lines = (
    spec.headlineLines.length
      ? spec.headlineLines
      : wrapHeadline(ctx, spec.headline, safe, spec.headlineSize)
  ).filter((l) => l.trim().length > 0);
  const headlineH = lines.length ? Math.round(lines.length * spec.headlineSize * 1.22) + 72 : 0;
  const contextH = spec.context && spec.context.trim() ? 80 : 0;
  const hasMetadata = Boolean(spec.country?.trim() || spec.publishedDate?.trim());
  const metadataH = hasMetadata ? 54 : 0;
  const photoTop = accentH + bandH;
  const photoH = Math.max(120, h - photoTop - metadataH - headlineH - contextH - ribbonH);
  const metadataTop = photoTop + photoH;
  const headlineTop = metadataTop + metadataH;
  return {
    w,
    h,
    accent: { top: 0, height: accentH },
    band: { top: accentH, height: bandH },
    photo: { top: photoTop, height: photoH },
    metadata: metadataH ? { top: metadataTop, height: metadataH } : null,
    headline: { top: headlineTop, height: headlineH },
    context: contextH ? { top: headlineTop + headlineH, height: contextH } : null,
    ribbon: ribbonH ? { top: h - ribbonH, height: ribbonH } : null,
    lines,
  };
}

type DrawableImage = CanvasImageSource & { width: number; height: number };

/**
 * Draws the complete card on a 2D context sized to the spec's canvas.
 * The photo is cover-fitted into its zone and then nudged / zoomed by the
 * admin's framing controls.
 */
/**
 * Draw the official logo inside a square box without ever stretching it: the
 * mark is scaled to fit its natural proportions and centred in the box.
 */
export function drawLogoFitted(
  ctx: CanvasRenderingContext2D,
  logo: DrawableImage,
  boxX: number,
  boxY: number,
  box: number,
) {
  const iw = logo.width || box;
  const ih = logo.height || box;
  const scale = Math.min(box / iw, box / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(logo, boxX + (box - dw) / 2, boxY + (box - dh) / 2, dw, dh);
}

/** Draws the photograph full bleed with the editor's framing; tall pictures keep their upper part in view. */
export function drawCardPhoto(
  ctx: CanvasRenderingContext2D,
  spec: Pick<CardSpec, "photo">,
  image: DrawableImage | null,
  w: number,
  h: number,
) {
  if (!image || !image.width || !image.height) return;
  const scale = Math.max(w / image.width, h / image.height) * Math.max(0.2, spec.photo.zoom);
  const dw = image.width * scale;
  const dh = image.height * scale;
  const overflow = dh - h;
  const anchor = overflow > 0 && image.height >= image.width * 0.75 ? 0.15 : 0.5;
  ctx.drawImage(
    image,
    (w - dw) / 2 + spec.photo.offsetX,
    -overflow * anchor + spec.photo.offsetY,
    dw,
    dh,
  );
}

export function drawCard(
  ctx: CanvasRenderingContext2D,
  rawSpec: CardSpec,
  image: DrawableImage | null,
  logo: DrawableImage | null = null,
): CardLayout {
  // Never draw stale or chopped line breaks: the full headline always wins.
  const spec =
    rawSpec.headlineLines.length && !linesMatchHeadline(rawSpec.headlineLines, rawSpec.headline)
      ? { ...rawSpec, headlineLines: [] }
      : rawSpec;
  const layout = layoutCard(ctx, spec);
  const { w, h } = layout;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, 0, w, h);

  // Finished card: show it exactly as it is, never re-print the headline.
  if (spec.composed) {
    if (image && image.width && image.height) {
      const scale = Math.max(w / image.width, h / image.height) * Math.max(0.2, spec.photo.zoom);
      const dw = image.width * scale;
      const dh = image.height * scale;
      ctx.drawImage(
        image,
        (w - dw) / 2 + spec.photo.offsetX,
        (h - dh) / 2 + spec.photo.offsetY,
        dw,
        dh,
      );
    }
    // The official logo is mandatory on every card, finished ones included.
    // Drawn straight onto the top band: no panel, no box, no backing fill.
    // It sits in the exact band slot (64/1200, 25/1416, 94px on the reference
    // canvas) so it lands precisely on the mark already composited into the
    // generated card: one logo, never a doubled shadow.
    if (logo?.width && logo.height) {
      const box = Math.round(w * (CARD_LOGO_SIZE / 1200));
      const x = Math.round(w * (CARD_LOGO_X / 1200));
      const y = Math.round(h * (CARD_LOGO_Y / 1416));
      drawLogoFitted(ctx, logo, x, y, box);
    }
    return layout;
  }

  // Photo-led template: full-bleed photograph, logo top-left, slanted
  // MWENENDO strap, then country/date and a large white headline over a dark
  // lower gradient. A slim crimson footer carries the masthead line.
  // Footer: red masthead band, green stripe, black base (Version 6).
  const redH = 60;
  const greenH = 18;
  const baseH = 20;
  const ribbonH = redH + greenH + baseH;
  const margin = spec.margin;
  let headlineSize = 72;
  const safeHeadlineW = Math.max(1, w - margin * 2);
  let lines = (
    spec.headlineLines.length
      ? spec.headlineLines
      : wrapText(ctx, spec.headline, safeHeadlineW, cardFont(800, headlineSize))
  ).filter((l) => l.trim().length > 0);
  if (!spec.headlineLines.length) {
    const targetMaxLines = spec.headlineMaxLines ?? 4;
    while (
      headlineSize > 30 &&
      (lines.length > targetMaxLines ||
        lines.some((line) => ctx.measureText(line).width > safeHeadlineW))
    ) {
      headlineSize -= 2;
      lines = wrapText(ctx, spec.headline, safeHeadlineW, cardFont(800, headlineSize));
    }
  } else if (spec.headlineMaxLines) {
    while (
      headlineSize > 30 &&
      (lines.length > spec.headlineMaxLines ||
        lines.some((line) => ctx.measureText(line).width > safeHeadlineW))
    ) {
      headlineSize -= 2;
    }
  }
  const lineH = Math.round(headlineSize * 1.12);

  drawCardPhoto(ctx, spec, image, w, h);

  // Explainer sentence: sits immediately below the headline, two lines at most.
  let explainerSize = EXPLAINER_SIZE;
  let explainer = spec.context?.trim() ? explainerLines(ctx, spec.context, w - margin * 2) : [];
  if (spec.headlineMaxLines && spec.context?.trim()) {
    explainer = wrapText(ctx, spec.context, w - margin * 2, cardFont(500, explainerSize));
    while (explainer.length > EXPLAINER_MAX_LINES && explainerSize > 24) {
      explainerSize -= 1;
      explainer = wrapText(ctx, spec.context, w - margin * 2, cardFont(500, explainerSize));
    }
    if (explainer.length > EXPLAINER_MAX_LINES)
      throw new Error("Shorten the slide explainer to fit two lines.");
  }
  const explainerH = explainer.length ? explainer.length * EXPLAINER_LINE_HEIGHT + 28 : 0;
  const metaParts = [spec.country?.trim(), spec.publishedDate?.trim()].filter(Boolean);
  // Country and date sit beneath the headline and explainer with breathing room.
  const metaBlock = metaParts.length ? 72 : 0;
  const headlineBottom = h - ribbonH - 48 - metaBlock - explainerH;
  const headlineTop = headlineBottom - lines.length * lineH;
  const metaY = headlineBottom + explainerH + 44;
  const strapH = 74;
  const strapY = headlineTop - 24 - strapH;

  // Dark lower gradient for headline contrast; light top shade for the logo.
  const gradTop = Math.max(0, strapY - 220);
  const grad = ctx.createLinearGradient(0, gradTop, 0, h);
  grad.addColorStop(0, "rgba(11,11,12,0)");
  grad.addColorStop(0.35, "rgba(11,11,12,0.72)");
  grad.addColorStop(1, "rgba(11,11,12,0.96)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, gradTop, w, h - gradTop);
  const top = ctx.createLinearGradient(0, 0, 0, 220);
  top.addColorStop(0, "rgba(11,11,12,0.35)");
  top.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, 220);

  // Logo sits directly on the image, top-left (no container).
  const logoBox = 128;
  const lx = margin - 8;
  const ly = 40;
  if (logo?.width && logo.height) drawLogoFitted(ctx, logo, lx, ly, logoBox);

  // Slanted strap with a tail: MWENENDO, BREAKING NEWS, FACT CHECK or OPINION. Video slides leave it out.
  if (spec.brandStrap !== false) {
    const strap = cardStrap(spec);
    const label = strap.label;
    ctx.font = `italic ${cardFont(900, 46)}`;
    const textW = ctx.measureText(label).width;
    const slant = 22;
    const redW = textW + 76;
    const sx = margin;
    ctx.fillStyle = strap.fill;
    ctx.beginPath();
    ctx.moveTo(sx + slant, strapY);
    ctx.lineTo(sx + redW + slant, strapY);
    ctx.lineTo(sx + redW, strapY + strapH);
    ctx.lineTo(sx, strapY + strapH);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = strap.tail;
    ctx.beginPath();
    ctx.moveTo(sx + redW + slant + 6, strapY);
    ctx.lineTo(sx + redW + slant + 58, strapY);
    ctx.lineTo(sx + redW + 52, strapY + strapH);
    ctx.lineTo(sx + redW, strapY + strapH);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = strap.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, sx + 36, strapY + strapH / 2 + 2);
  }
  ctx.textAlign = "left";

  // Headline.
  ctx.font = cardFont(800, headlineSize);
  ctx.fillStyle = "#FFFFFF";
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 12;
  let y = headlineTop + headlineSize;
  for (const line of lines) {
    ctx.fillText(line, margin, y, w - margin * 2);
    y += lineH;
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";

  if (explainer.length) {
    ctx.font = cardFont(500, explainerSize);
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 8;
    explainer.forEach((line, i) => {
      ctx.fillText(
        line,
        margin,
        headlineBottom + 20 + EXPLAINER_LINE_HEIGHT / 2 + i * EXPLAINER_LINE_HEIGHT,
        w - margin * 2,
      );
    });
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
  }

  // Country and date line, below the headline and explainer.
  if (metaParts.length) {
    // Red accent bar, COUNTRY, slim red divider, DATE.
    const barW = 11;
    const barH = 34;
    ctx.fillStyle = CARD_CRIMSON;
    ctx.fillRect(margin, metaY - barH / 2, barW, barH);
    ctx.font = cardFont(600, 30);
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    let mx = margin + barW + 24;
    metaParts.forEach((part, i) => {
      if (i > 0) {
        ctx.fillStyle = CARD_CRIMSON;
        ctx.fillRect(mx + 8, metaY - 16, 3, 32);
        ctx.fillStyle = "#FFFFFF";
        mx += 44;
      }
      const t = String(part).toUpperCase();
      ctx.fillText(t, mx, metaY, w - margin - mx);
      mx += ctx.measureText(t).width + 24;
    });
  }

  // Slim crimson footer.
  const footTop = h - ribbonH;
  ctx.fillStyle = CARD_CRIMSON;
  ctx.fillRect(0, footTop, w, redH);
  ctx.fillStyle = CARD_GREEN;
  ctx.fillRect(0, footTop + redH, w, greenH);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, footTop + redH + greenH, w, baseH);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = cardFont(700, 34);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(RIBBON_WORDMARK, w / 2, footTop + redH / 2 + 1, w - margin * 2);
  ctx.textAlign = "left";

  return layout;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
