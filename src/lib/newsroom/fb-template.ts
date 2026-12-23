// Mwenendo — compact social picture-post template (1200 x 1416, 1:1.18).
//
// A single source of truth for the picture-post layout: zone geometry, type
// sizes, safe margins and footer. Pure functions only, so the editor preview,
// the renderer prompt and the post-render validator all agree on the exact
// same card. The canvas is a 1:1.18 portrait, only slightly taller than it is
// wide. Every card carries the official Mwenendo logo and the fixed branded
// crimson footer ribbon.

import {
  fitOverlayText,
  headlineTypePx,
  wrapOverlay,
  HEADLINE_LINE_HEIGHT,
  HEADLINE_TYPEFACE,
  OVERLAY_MAX_LINES,
} from "./overlay-fit";
import { RIBBON_WORDMARK } from "./card-canvas";
import { formatCardLabel, labelledFormat } from "./format-label";

/** Reference canvas. All zone numbers below are pixels on this canvas. */
export const CARD_W = 1200;
export const CARD_H = 1416;

/** Mwenendo brand green used as a deliberate, repeatable accent. */
export const CARD_GREEN = "#00843D";

export const CARD_ZONES = {
  /** Thin colour stripe at the very top of the card. */
  accent: { top: 0, bottom: 12 },
  /** Category band beneath the accent stripe: the category chip only. */
  brand: { top: 12, bottom: 132 },
  /** The photograph, shown complete, directly beneath the category band. */
  photo: { top: 132, bottom: 972 },
  /** Burned-in headline. */
  headline: { top: 972, bottom: 1248 },
  /** Optional one line of supporting context. */
  context: { top: 1248, bottom: 1328 },
  /** Thick crimson ribbon. */
  footer: { top: 1328, bottom: 1416 },
} as const;

/** Height of the signature crimson ribbon at the foot of every card. */
export const CARD_RIBBON_H = CARD_ZONES.footer.bottom - CARD_ZONES.footer.top;

/** Horizontal safe margin, left and right. */
export const CARD_SIDE_MARGIN = 64;

/** Right-hand safe margin; kept symmetrical with the left margin. */
export const CARD_RIGHT_MARGIN = CARD_SIDE_MARGIN;

/** Fixed branding printed in the ribbon on every social card. */
export const CARD_FOOTER_TEXT = RIBBON_WORDMARK;

/** Category labels that render as the strong-accent BREAKING treatment. */
const BREAKING = /^(breaking|breaking news|urgent|just in|developing)$/i;

/**
 * The chip in the masthead band carries the brand, not the article category.
 * House rule: every picture post identifies itself as Mwenendo first.
 */
export const CARD_BRAND_LABEL = "MWENENDO";

export function normaliseCategory(input?: string | null, breaking?: boolean): string {
  // Fact Check and Opinion always print their own name; breaking prints
  // BREAKING NEWS; every other card prints the brand.
  const format = formatCardLabel(input);
  if (format) return format;
  if (breaking) return "BREAKING NEWS";
  return CARD_BRAND_LABEL;
}

/** Background colour for the category chip in the masthead band. */
export function chipBackground(t: { breaking: boolean; category?: string }): string {
  if (labelledFormat(t.category) === "fact_check") return CARD_GREEN;
  return t.breaking || labelledFormat(t.category) === "opinion" ? "white" : CARD_GREEN;
}

/** Text colour for the category chip in the masthead band. */
export function chipText(t: { breaking: boolean; category?: string }): string {
  const format = labelledFormat(t.category);
  if (format === "fact_check") return "white";
  if (format === "opinion") return "near-black";
  return t.breaking ? "crimson-red" : "white";
}

export type CardTemplate = {
  /** The complete headline exactly as it must appear, word for word. */
  headline: string;
  /** Pre-computed line breaks (max 4). */
  lines: string[];
  /** Headline type size in px on the 1200 x 1380 canvas. */
  headlinePx: number;
  /** Vertical stack of the headline block. */
  headlineBlockH: number;
  /** Category chip printed at the top right of the masthead band. */
  category: string;

  breaking: boolean;
  /** Optional single supporting line, or null when the headline says enough. */
  context: string | null;
  footer: string;
  /** True when the whole headline fits the safe area without shortening. */
  fits: boolean;
};

/**
 * Build the measured card. The headline is fitted first, so it is complete,
 * finishes cleanly and never needs clipping; type size and line breaks are
 * then derived from the fitted text rather than guessed at render time.
 */
export function buildCardTemplate(args: {
  imageText: string;
  category?: string | null;
  breaking?: boolean;
  /** Supporting context; dropped unless it genuinely adds something. */
  context?: string | null;
}): CardTemplate {
  const fit = fitOverlayText(args.imageText ?? "");
  const lines = fit.lines.length ? fit.lines : wrapOverlay(fit.text);
  const headlinePx = headlineTypePx(lines);
  const breaking = !!args.breaking || BREAKING.test((args.category ?? "").trim());

  const rawContext = (args.context ?? "").replace(/\s+/g, " ").trim();
  const context =
    rawContext.length >= 24 &&
    rawContext.length <= 110 &&
    rawContext.toLowerCase() !== fit.text.toLowerCase()
      ? rawContext.replace(/[.\s]+$/, "")
      : null;

  return {
    headline: fit.text,
    lines: lines.slice(0, OVERLAY_MAX_LINES),
    headlinePx,
    headlineBlockH: Math.round(lines.length * headlinePx * 1.2),
    category: normaliseCategory(args.category, breaking),
    breaking,
    context,
    footer: CARD_FOOTER_TEXT,
    fits: fit.fits,
  };
}

/**
 * The layout half of the render prompt: exact zones and sizes for the compact
 * 1:1.18 card. Kept separate from the photographic direction so the two can be
 * tuned independently.
 */
export function cardLayoutPrompt(t: CardTemplate): string {
  const pct = (px: number) => `${Math.round((px / CARD_H) * 1000) / 10}%`;
  const wpct = (px: number) => `${Math.round((px / CARD_W) * 1000) / 10}%`;
  const chipBg = chipBackground(t);
  const chipFg = chipText(t);
  return `LAYOUT (a compact, designed portrait news card, ${CARD_W} x ${CARD_H} pixels, 1:1.18 portrait aspect ratio, only slightly taller than it is wide, understood in two seconds on a phone). Work to these zones exactly, measured from the top of the frame. Keep every element at least ${CARD_SIDE_MARGIN} px (${wpct(CARD_SIDE_MARGIN)} of the width) in from the left edge and at least ${CARD_RIGHT_MARGIN} px in from the right edge:

0. ACCENT STRIPE, ${CARD_ZONES.accent.top} to ${CARD_ZONES.accent.bottom} px: a thin, solid green stripe (${CARD_GREEN}) running the full width across the very top of the card. No text, no icons, no gradients: a clean horizontal band of green.

1. CATEGORY BAND, ${CARD_ZONES.brand.top} to ${CARD_ZONES.brand.bottom} px, directly beneath the green accent stripe: a solid ${t.breaking ? "crimson-red" : "near-black"} bar running the full width. Leave a clean square space on the left, aligned to the ${CARD_SIDE_MARGIN} px safe margin, for the official Mwenendo circular logo, which is composited after generation. Do not print a brand name or invent a logo. On the right, aligned ${CARD_RIGHT_MARGIN} px from the edge and vertically centred, place a small ${chipBg} chip with rounded corners carrying the words "${t.category}" in bold ${chipFg} capitals about 30 px tall, flat, with no dimensional treatment. A FACT CHECK chip is green with white text and an OPINION chip is white with near-black text, each printed in full and never replaced by another word; for breaking stories the chip is white with crimson text; for every other story the chip is green (${CARD_GREEN}) with white text. No monogram, date, handle or URL belongs in this band.

2. PHOTOGRAPH, ${CARD_ZONES.photo.top} to ${CARD_ZONES.photo.bottom} px (${pct(CARD_ZONES.photo.bottom - CARD_ZONES.photo.top)} of the frame), from the left edge across to the right edge: one editorial news photograph shown COMPLETE inside this zone. Compose and scale the picture so the whole scene fits the taller zone naturally: no face, head, hand, or key object is cut by any edge, nothing important is cropped away, and the subject keeps comfortable margins. Adjust the framing and the subject distance to fit the zone rather than cropping into a taller composition. The subject sits centred in the zone, clear of the lower edge, and is never covered by type. A subtle dark gradient fades in over the bottom sixth of the photograph so the card reads as one designed object.

3. HEADLINE, ${CARD_ZONES.headline.top} to ${CARD_ZONES.headline.bottom} px, on a solid near-black panel: print this text and nothing else, complete, word for word, correctly spelled with correct punctuation including apostrophes in possessives such as "Kenya's", in the house Mwenendo headline face, ${HEADLINE_TYPEFACE} (or the closest available geometric sans at extra-bold weight), flat white, Headline Case (every significant word capitalised) exactly as supplied, left aligned to the ${CARD_SIDE_MARGIN} px margin, cap height exactly ${t.headlinePx} px on every post without exception, line spacing ${HEADLINE_LINE_HEIGHT}, normal letter spacing, set on exactly ${t.lines.length} line${t.lines.length === 1 ? "" : "s"} broken exactly as shown:
${t.lines.map((l) => `   ${l}`).join("\n")}
Full text for verification: "${t.headline}" (${t.headline.split(" ").filter(Boolean).length} words, ${t.headline.length} characters). The first line is deliberately the longest and each following line is shorter, giving the block a clear stepped hierarchy: keep the breaks exactly as given so that shape is preserved. The type size is fixed house style and identical from post to post, never enlarged for short headlines and never shrunk for long ones. The headline never exceeds three lines. Never truncate, abbreviate, hyphenate across lines, add an ellipsis or drop a word. EVERY word of the headline is pure white: no coloured, highlighted, bold or accented words anywhere in the overlay text.

3b. ${
    t.context
      ? `SUPPORTING LINE, ${CARD_ZONES.context.top} to ${CARD_ZONES.context.bottom} px: "${t.context}" on one line, regular weight, about 32 px, muted light grey, same left margin, clearly subordinate to the headline.`
      : `No supporting line: leave ${CARD_ZONES.context.top} to ${CARD_ZONES.context.bottom} px as clean empty space. Do not invent a subheading, kicker, quote, date or byline.`
  }

4. FOOT RIBBON, the bottom ${CARD_RIBBON_H} px of the card: a THICK solid crimson-red ribbon running the full width, edge to edge. Centred inside it, print exactly "${CARD_FOOTER_TEXT}" in bold white sans-serif type, complete and comfortably inside the safe margins. The ribbon is a flat block of crimson with no gradient, texture or rounded corners, always reaching the very bottom edge of the card.

TYPOGRAPHIC CONSISTENCY (single house system, non-negotiable): every picture post uses the SAME typography, on Facebook and on X alike. Headline: ${HEADLINE_TYPEFACE}, extra-bold weight, flat white, cap height exactly ${t.headlinePx} px, line spacing ${HEADLINE_LINE_HEIGHT}, normal letter spacing, left aligned to the ${CARD_SIDE_MARGIN} px margin, never more than three lines. Supporting line: same family, semibold weight, 32 px, pure white. Category chip: same family, bold capitals, 30 px. Nothing scales with headline length, nothing scales with the picture, and no zone moves from post to post. Do not restyle, do not switch faces, do not add italics, script, condensed or decorative type.

COLOUR SYSTEM (applied with restraint): near-black panels and category band for authority; pure white for every word of overlay text; crimson-red for the footer ribbon and the breaking-news band; green (${CARD_GREEN}) for the top accent stripe and the non-breaking category chip. No other colours, no gradients inside panels, no rainbow accents, no coloured text on the photograph or headline panels.

CONTRAST AND ACCESSIBILITY: white type on the dark panels and the green chip must reach at least 7:1 contrast. No text sits on busy photography, no drop shadows on individual letters, no outlines, no italics, no gradients inside letters, and no colour on any overlay word: all overlay type is a single flat white.
ABSOLUTE TEXT RULE: the only words anywhere in the frame are the "${t.category}" chip, the headline above${t.context ? " plus the supporting line" : ""}, and the footer line "${CARD_FOOTER_TEXT}". The official circular Mwenendo logo will be added to the reserved top-left space after generation. No other logo, brand name, captions, subtitles, URLs, hashtags, handles, timestamps, watermarks or other outlets' logos, and no lettering inside the photograph.`;
}
