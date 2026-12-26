// Browser-safe TV-style template for story videos: logo and dateline at the
// top, and a broadcast lower third at the bottom (red kicker, white headline
// box with a red slice, a strap line that changes with each story beat, and
// the mwenendoafrica.business wordmark). Still Picture Posts keep their own card design.
import {
  CARD_CRIMSON,
  CARD_GREEN,
  CARD_INK,
  cardSize,
  drawLogoFitted,
  wrapText,
  type CardSpec,
} from "./card-canvas";

type Drawable = CanvasImageSource & { width: number; height: number };

/** The words on the lower third at one moment of the video. */
export type TvText = {
  kicker: string;
  headline: string;
  strap: string;
  /** The strap line it replaced, shown fading out while the new one arrives. */
  previousStrap?: string;
  /** How long the current strap has been up; leave out for a strap that is simply there. */
  strapAgeMs?: number;
};

/** How long a new strap line takes to arrive. */
export const STRAP_IN_MS = 350;
/** The video headline never runs past two lines in its box. */
export const TV_HEADLINE_MAX_LINES = 2;

// Video type: a clean geometric face for the title and labels, a quiet humanist one for the lines read under it.
const TITLE_STACK = `"Outfit", "Montserrat", "Inter", "Helvetica Neue", Arial, sans-serif`;
const TEXT_STACK = `"Figtree", "Inter", "Helvetica Neue", Arial, sans-serif`;
export const tvTitleFont = (weight: number, px: number) => `${weight} ${px}px ${TITLE_STACK}`;
export const tvTextFont = (weight: number, px: number) => `${weight} ${px}px ${TEXT_STACK}`;

/** Fetches the video typefaces before anything is drawn, so no frame falls back to a stand-in face. */
export async function loadTvFonts(): Promise<void> {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts?.load) return;
  await Promise.all(
    [
      tvTitleFont(700, 40),
      tvTitleFont(600, 40),
      tvTextFont(500, 40),
      tvTextFont(600, 40),
      tvTextFont(700, 40),
    ].map((font) => fonts.load(font).catch(() => undefined)),
  );
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

/** Sizes are drawn for a 1200px wide card and scaled down for smaller or shallower ones. */
export function tvScale(w: number, h: number): number {
  return Math.min(1, w / 1200, h / 1000);
}

/** The headline as it sits in the white box: capitals, two lines at most, shrunk until it fits. */
export function fitTvHeadline(
  ctx: CanvasRenderingContext2D,
  headline: string,
  room: number,
  k: number,
): { lines: string[]; size: number } {
  const text = headline.replace(/\s+/g, " ").trim().toUpperCase();
  let size = Math.round(54 * k);
  const floor = Math.round(26 * k);
  let lines = text ? wrapText(ctx, text, room, tvTitleFont(700, size)) : [];
  while (
    size > floor &&
    (lines.length > TV_HEADLINE_MAX_LINES ||
      lines.some((line) => ctx.measureText(line).width > room))
  ) {
    size -= 1;
    lines = wrapText(ctx, text, room, tvTitleFont(700, size));
  }
  return { lines, size };
}

function spaced(ctx: CanvasRenderingContext2D, px: number) {
  // Letter spacing is a newer canvas feature; without it the text is simply drawn tighter.
  try {
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
  } catch {
    /* unsupported */
  }
}

/** Draws the template over a photograph or clip that is already on the canvas. */
export function drawTvOverlay(
  ctx: CanvasRenderingContext2D,
  spec: CardSpec,
  logo: Drawable | null,
  text: TvText,
) {
  const { w, h } = cardSize(spec.aspect);
  const k = tvScale(w, h);
  const m = Math.round(spec.margin * k);
  const px = (n: number) => Math.round(n * k);

  // Top: a light shade so the logo and dateline read on any picture.
  const topH = px(240);
  const top = ctx.createLinearGradient(0, 0, 0, topH);
  top.addColorStop(0, "rgba(11,11,12,0.5)");
  top.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, topH);
  const logoBox = px(120);
  const logoY = px(36);
  if (logo?.width && logo.height) drawLogoFitted(ctx, logo, m - px(8), logoY, logoBox);

  // Dateline, top right: COUNTRY | DATE.
  const meta = [spec.country?.trim(), spec.publishedDate?.trim()]
    .filter((p): p is string => Boolean(p))
    .map((p) => p.toUpperCase());
  if (meta.length) {
    ctx.save();
    ctx.font = tvTextFont(600, px(27));
    spaced(ctx, px(1.6));
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = px(10);
    const gap = px(34);
    const widths = meta.map((part) => ctx.measureText(part).width);
    let x = w - m - widths.reduce((a, b) => a + b, 0) - gap * (meta.length - 1);
    const y = logoY + logoBox / 2;
    meta.forEach((part, i) => {
      if (i > 0) {
        ctx.fillStyle = CARD_CRIMSON;
        ctx.fillRect(x - gap / 2 - px(2), y - px(15), px(4), px(30));
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(part, x, y);
      x += (widths[i] ?? 0) + gap;
    });
    ctx.restore();
  }

  // Lower third, measured up from the bottom edge.
  const baseH = px(148);
  const boxX = m;
  const boxW = w - m * 2;
  const sliceW = px(92);
  // Generous padding, so the capitals have air on the white banner.
  const padX = px(38);
  const padY = px(30);
  // The title is tracked out a touch; the spacing is on while it is measured and drawn.
  spaced(ctx, px(0.8));
  const fit = fitTvHeadline(ctx, text.headline, boxW - padX - sliceW - px(20), k);
  const lineH = Math.round(fit.size * 1.16);
  const boxH = Math.max(1, fit.lines.length) * lineH + padY * 2;
  const boxBottom = h - baseH;
  const boxTop = boxBottom - boxH;
  const kickerH = px(46);
  const kickerTop = boxTop - kickerH;

  // The picture fades into a black base that carries the strap line and wordmark.
  const fadeTop = Math.max(0, kickerTop - px(170));
  const fade = ctx.createLinearGradient(0, fadeTop, 0, boxTop + boxH / 2);
  fade.addColorStop(0, "rgba(11,11,12,0)");
  fade.addColorStop(1, "rgba(11,11,12,1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, fadeTop, w, boxTop + boxH / 2 - fadeTop);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, boxTop + boxH / 2 - 1, w, h - (boxTop + boxH / 2) + 1);

  // Kicker: a small red label sitting on the headline box.
  const kicker = text.kicker.replace(/\s+/g, " ").trim().toUpperCase();
  if (kicker) {
    ctx.save();
    ctx.font = tvTextFont(700, px(21));
    spaced(ctx, px(2.6));
    const kickerW = Math.min(boxW, ctx.measureText(kicker).width + px(44));
    ctx.fillStyle = CARD_CRIMSON;
    ctx.fillRect(boxX, kickerTop, kickerW, kickerH);
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(kicker, boxX + px(22), kickerTop + kickerH / 2 + 1, kickerW - px(40));
    ctx.restore();
  }

  // Headline box: white, black capitals, a red slice on the right.
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(boxX, boxTop, boxW, boxH);
  const right = boxX + boxW;
  ctx.fillStyle = CARD_CRIMSON;
  ctx.beginPath();
  ctx.moveTo(right - sliceW + px(34), boxTop);
  ctx.lineTo(right, boxTop);
  ctx.lineTo(right, boxBottom);
  ctx.lineTo(right - sliceW, boxBottom);
  ctx.closePath();
  ctx.fill();
  ctx.font = tvTitleFont(700, fit.size);
  ctx.fillStyle = CARD_INK;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  fit.lines.forEach((line, i) =>
    ctx.fillText(line, boxX + padX, boxTop + padY + lineH * i + Math.round(fit.size * 0.93)),
  );
  spaced(ctx, 0);

  // Strap line: changes with each story beat, the new one rising in as the old one leaves.
  const strapY = boxBottom + px(46);
  const strapX = boxX + px(22);
  const strapRoom = boxW - px(22);
  const arrive = text.strapAgeMs === undefined ? 1 : ease(text.strapAgeMs / STRAP_IN_MS);
  const drawStrap = (line: string, alpha: number, lift: number) => {
    const clean = line.replace(/\s+/g, " ").trim();
    if (!clean || alpha <= 0) return;
    let size = px(31);
    ctx.font = tvTextFont(500, size);
    while (size > px(20) && ctx.measureText(clean).width > strapRoom) {
      size -= 1;
      ctx.font = tvTextFont(500, size);
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(clean, strapX, strapY + lift, strapRoom);
    ctx.restore();
  };
  ctx.fillStyle = CARD_GREEN;
  ctx.fillRect(boxX, strapY - px(17), px(7), px(34));
  // The old line is gone by the time the new one is half way in, so the two are never read together.
  if (arrive < 0.5 && text.previousStrap)
    drawStrap(text.previousStrap, 1 - arrive * 2, -px(22) * arrive * 2);
  drawStrap(text.strap, arrive, px(16) * (1 - arrive));

  // Wordmark, bottom right.
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = tvTitleFont(600, px(27));
  const name = "mwenendo";
  const tail = ".news";
  const nameW = ctx.measureText(name).width;
  const tailW = ctx.measureText(tail).width;
  const markY = h - px(40);
  const markX = w - m - nameW - tailW;
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fillRect(boxX, markY - px(30), boxW, Math.max(1, px(2)));
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(name, markX, markY);
  ctx.fillStyle = CARD_CRIMSON;
  ctx.fillText(tail, markX + nameW, markY);
  ctx.restore();
}
