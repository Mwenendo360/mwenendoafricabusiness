// Editorial preview composition. Data stories use a 75/25 image-and-data split;
// every other story uses one full-frame photograph.

import {
  compactInfographicDisplay,
  fallbackGraphicTitle,
  infographicCopyIsOriginal,
  type Infographic,
} from "./infographics";
import {
  isPunchyPanelLabel,
  isPunchyPanelTitle,
  tidyPanelFigure,
  tidyPanelLabel,
  tidyPanelText,
} from "./panel-text";
import { collageTemplate, type CollageTemplateId } from "./collage-templates";
import { DATA_PANEL_LAYOUT, fitCompleteText } from "./collage-fit";

type Rgba = { width: number; height: number; data: Uint8Array };

function sample(src: Rgba, sx: number, sy: number, dst: Rgba, dx: number, dy: number) {
  const si = (sy * src.width + sx) * 4;
  const di = (dy * dst.width + dx) * 4;
  dst.data[di] = src.data[si];
  dst.data[di + 1] = src.data[si + 1];
  dst.data[di + 2] = src.data[si + 2];
  dst.data[di + 3] = 255;
}

/** Draw a source image into a rectangle of the canvas, cropped to fill (no stretching). */
function drawCover(src: Rgba, dst: Rgba, x0: number, y0: number, w: number, h: number) {
  const scale = Math.max(w / src.width, h / src.height);
  const cropW = w / scale;
  const cropH = h / scale;
  const offX = (src.width - cropW) / 2;
  const offY = (src.height - cropH) / 2;
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(src.height - 1, Math.max(0, Math.round(offY + (y / h) * cropH)));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(src.width - 1, Math.max(0, Math.round(offX + (x / w) * cropW)));
      const dx = x0 + x;
      const dy = y0 + y;
      if (dx < 0 || dy < 0 || dx >= dst.width || dy >= dst.height) continue;
      sample(src, sx, sy, dst, dx, dy);
    }
  }
}

function fillRect(
  dst: Rgba,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: [number, number, number],
) {
  for (let y = y0; y < y0 + h; y += 1) {
    if (y < 0 || y >= dst.height) continue;
    for (let x = x0; x < x0 + w; x += 1) {
      if (x < 0 || x >= dst.width) continue;
      const di = (y * dst.width + x) * 4;
      dst.data[di] = rgb[0];
      dst.data[di + 1] = rgb[1];
      dst.data[di + 2] = rgb[2];
      dst.data[di + 3] = 255;
    }
  }
}

export type CollageLayout = "split";

async function decodeRaster(base64: string): Promise<Rgba> {
  const bytes = Buffer.from(base64.replace(/^data:[^;]+;base64,/, ""), "base64");
  // PNG and JPEG are decoded separately so ordinary camera uploads work.
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const { decode } = await import("fast-png");
    const decoded = decode(bytes);
    if (decoded.depth !== 8 || decoded.channels !== 4)
      throw new Error("Expected an 8-bit RGBA PNG.");
    return { width: decoded.width, height: decoded.height, data: decoded.data as Uint8Array };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const { decode } = await import("jpeg-js");
    const decoded = decode(bytes, { useTArray: true, formatAsRGBA: true });
    return { width: decoded.width, height: decoded.height, data: Buffer.from(decoded.data) };
  }
  throw new Error("Unsupported collage image format. Use PNG or JPEG photographs.");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function imageMime(base64: string): string {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  if (clean.startsWith("iVBOR")) return "image/png";
  if (clean.startsWith("R0lGOD")) return "image/gif";
  if (clean.startsWith("UklGR")) return "image/webp";
  if (clean.startsWith("PHN2Zy") || clean.startsWith("PD94bW")) return "image/svg+xml";
  return "image/jpeg";
}

function wrapLabel(value: string, max = 28): string[] {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= max || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// Text measurement and complete-copy fitting live in collage-fit.ts so the
// manual infographic editor can warn about overflow before anything is built.

function textLines(
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  attrs: string,
): string {
  return `<text x="${x}" y="${y}" ${attrs}>${lines
    .map(
      (line, index) =>
        `<tspan x="${x}" dy="${index === 0 ? 0 : lineHeight}">${escapeXml(line)}</tspan>`,
    )
    .join("")}</text>`;
}

function linkedTextLines(
  lines: string[],
  url: string | null | undefined,
  x: number,
  y: number,
  lineHeight: number,
  attrs: string,
): string {
  const text = textLines(lines, x, y, lineHeight, attrs);
  if (!url || !/^https?:\/\//i.test(url)) return text;
  return `<a href="${escapeXml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
}

/**
 * Build a zero-credit, responsive editorial preview from one photograph and
 * one already-verified article graphic. The graphic is rendered as SVG so its
 * figures and labels stay exact instead of being reinterpreted by an image AI.
 */
/** Normalise a photo credit to one clean "Photo: …" line, or null. */
function photoCreditLine(credit: string | null | undefined): string | null {
  const cleaned = (credit ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return /^photo\b/i.test(cleaned) ? cleaned : `Photo: ${cleaned}`;
}

export function composeDataCollage(args: {
  imageBase64: string;
  infographic: Infographic;
  logoBase64: string;
  width: number;
  height: number;
  imageSide?: "left" | "right";
  topic?: string | null;
  templateId?: CollageTemplateId;
  /** Credit for an uploaded or licensed photograph on the picture side. */
  photoCredit?: string | null;
  /** Article headline and In Brief text: panel copy must never repeat them. */
  headline?: string | null;
  standfirst?: string | null;
}): string | null {
  // Every line the caller supplies must reach the canvas. The automatic
  // pipeline dedupes upstream, so here we only drop exact repeats of the
  // same figure and label; nothing is discarded for being "too similar".
  const seen = new Set<string>();
  const items = args.infographic.items
    .map((item) => ({
      ...item,
      // Nothing reaches the canvas unpolished: stray punctuation, markdown and
      // orphan joining words are cleaned off before the line is measured.
      label: tidyPanelLabel(item.label),
      display: tidyPanelFigure(item.display),
    }))
    .filter((item) => item.label && item.display && Number.isFinite(item.value))
    // A row must read as a written label, not a clause pasted out of the copy.
    .filter((item) => isPunchyPanelLabel(item.label))
    // A row that simply repeats the headline or In Brief text adds nothing:
    // the panel must carry its own fresh, distinct lines.
    .filter((item) => infographicCopyIsOriginal(item.label, [args.headline, args.standfirst]))
    .filter((item) => {
      const key = `${item.label.toLowerCase()}|${item.display.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 2);
  if (items.length === 0) return null;

  // The panel title is written for the visual. If it is unpolished, generic or
  // copies the headline or In Brief text, build a fresh one from the figures.
  const proposedTitle = tidyPanelText(args.infographic.title);
  const title =
    isPunchyPanelTitle(proposedTitle) &&
    infographicCopyIsOriginal(proposedTitle, [args.headline, args.standfirst])
      ? proposedTitle
      : fallbackGraphicTitle(items);
  if (!title) return null;

  const { width, height } = args;
  const template = collageTemplate(args.templateId);
  const imageWidth = Math.round(width * 0.75);
  const dataWidth = width - imageWidth;
  const imageOnLeft = args.imageSide !== "right";
  const imageX = imageOnLeft ? 0 : dataWidth;
  const dataX = imageOnLeft ? imageWidth : 0;
  const pad = Math.round(width * 0.035);
  const panelPad = Math.round(dataWidth * template.panelPaddingRatio);
  const image = args.imageBase64.replace(/^data:[^;]+;base64,/, "");
  const logo = args.logoBase64.replace(/^data:[^;]+;base64,/, "");
  const textWidth = dataWidth - panelPad * 2;
  const fittedTitle = fitCompleteText(
    title,
    textWidth,
    DATA_PANEL_LAYOUT.titleHeight,
    DATA_PANEL_LAYOUT.titleStartFont,
    DATA_PANEL_LAYOUT.titleMinFont,
    DATA_PANEL_LAYOUT.titleMaxLines,
  );
  if (!fittedTitle) return null;
  const titleFont = fittedTitle.fontSize;
  const titleLines = fittedTitle.lines;
  const titleBottom =
    DATA_PANEL_LAYOUT.titleY + (titleLines.length - 1) * Math.round(titleFont * 1.12);
  const dataTop = titleBottom + DATA_PANEL_LAYOUT.heroTopGap;
  const heroHeight =
    items.length === 1 ? DATA_PANEL_LAYOUT.heroHeightOne : DATA_PANEL_LAYOUT.heroHeightTwo;
  const secondaryTop = dataTop + heroHeight + DATA_PANEL_LAYOUT.secondaryGap;

  const unitFamily = (display: string) => {
    if (/%|per cent|percent/i.test(display)) return "percent";
    if (/KSh|Ksh|KES/i.test(display)) return "kes";
    if (/USD|\$/i.test(display)) return "usd";
    return "number";
  };
  const chartable =
    items.length === 2 &&
    ["bar", "column", "comparison", "ranking"].includes(args.infographic.kind) &&
    unitFamily(items[0]?.display ?? "") === unitFamily(items[1]?.display ?? "") &&
    items.every((item) => item.value >= 0);
  const chartMax = Math.max(...items.map((item) => Math.abs(item.value)), 1);

  // A narrow vertical report: one signal-like hero module, followed by one
  // restrained supporting module. The outlined geometry is informational,
  // never a decorative or mathematically unsupported chart.
  const rows = items.map((item, index) => {
    const y = index === 0 ? dataTop : secondaryTop;
    const figureText = compactInfographicDisplay(item.display);
    const dominant = index === 0;
    const inset = dominant ? 18 : 14;
    const contentX = dataX + panelPad + inset;
    const contentWidth = textWidth - inset * 2;
    const figureFit = fitCompleteText(
      figureText,
      contentWidth,
      dominant ? 118 : 62,
      dominant ? 88 : 48,
      dominant ? 58 : 34,
      1,
    );
    if (!figureFit) return "";
    const figureFont = figureFit.fontSize;
    const fitted = fitCompleteText(
      item.label.replace(/[.!?]+$/, ""),
      contentWidth,
      dominant ? 58 : 42,
      dominant ? 21 : 17,
      15,
      2,
    );
    if (!fitted) return "";
    const lineHeight = Math.round(fitted.fontSize * 1.24);
    const moduleHeight = dominant ? heroHeight : DATA_PANEL_LAYOUT.secondaryHeight;
    const eyebrowY = y + 31;
    const figureY = dominant ? y + 132 : y + 72;
    const captionY = figureY + Math.round(figureFont * 0.4) + fitted.fontSize;
    const itemSource =
      item.source?.label || args.infographic.sources[0]?.label || "Figures reported in this story";
    const sourceFit = fitCompleteText(
      `Source: ${itemSource}`,
      contentWidth,
      dominant ? 34 : 30,
      13,
      11,
      2,
    );
    if (!sourceFit) return "";
    const sourceY = y + moduleHeight - 24 - (sourceFit.lines.length - 1) * 14;
    const barWidth = chartable
      ? Math.max(24, Math.round((Math.abs(item.value) / chartMax) * textWidth))
      : 0;
    return `<g>
      <rect x="${dataX + panelPad}" y="${y}" width="${textWidth}" height="${moduleHeight}" rx="6" fill="${dominant ? "#151517" : "#111113"}" stroke="${dominant ? "#343438" : "#29292D"}"/>
      <rect x="${dataX + panelPad}" y="${y}" width="4" height="${moduleHeight}" fill="${dominant ? "#C8102E" : "#00843D"}"/>
      <text x="${contentX}" y="${eyebrowY}" fill="${dominant ? "#EF667B" : "#57B879"}" font-size="11" font-family="Figtree, Arial, sans-serif" font-weight="700">${dominant ? "KEY FIGURE" : "SUPPORTING FIGURE"}</text>
      <line x1="${contentX}" y1="${eyebrowY + 12}" x2="${dataX + panelPad + textWidth - inset}" y2="${eyebrowY + 12}" stroke="#2D2D31"/>
      <text x="${contentX}" y="${figureY}" fill="#F4F4F2" font-family="Outfit, Arial, sans-serif" font-size="${figureFont}" font-weight="700">${escapeXml(figureText)}</text>
      ${textLines(fitted.lines, contentX, captionY, lineHeight, `fill="#F4F4F2" font-family="Figtree, Arial, sans-serif" font-size="${fitted.fontSize}" font-weight="600"`)}
      ${chartable ? `<rect x="${contentX}" y="${sourceY - 31}" width="${contentWidth}" height="5" rx="2.5" fill="#29292D"/><rect x="${contentX}" y="${sourceY - 31}" width="${Math.max(20, Math.round((barWidth / textWidth) * contentWidth))}" height="5" rx="2.5" fill="${index === 0 ? "#C8102E" : "#00843D"}"/>` : ""}
      ${linkedTextLines(sourceFit.lines, item.source?.url || args.infographic.sources[0]?.url, contentX, sourceY, 14, `fill="#A9A9AA" font-family="Figtree, Arial, sans-serif" font-size="${sourceFit.fontSize}" font-weight="500" text-decoration="underline"`)}
    </g>`;
  });
  if (rows.some((row) => !row)) return null;

  const topic = wrapLabel((args.topic || "Mwenendo data").toUpperCase(), 38);
  if (topic.length > 2) return null;
  const seamX = imageOnLeft ? imageWidth - 5 : dataWidth;
  const logoSize = Math.round(width * 0.09);
  const logoX = imageOnLeft
    ? imageX + imageWidth - pad - logoSize
    : imageX + imageWidth - pad - logoSize;

  // Uploaded or licensed photographs carry their credit at the bottom of the
  // picture side, mirroring the data source line at the bottom of the panel.
  const credit = photoCreditLine(args.photoCredit);
  const creditFit = credit
    ? fitCompleteText(credit, imageWidth - pad * 2, 30, Math.round(width * 0.0085), 10, 1)
    : null;
  const creditSvg =
    credit && creditFit
      ? `<text x="${imageX + pad}" y="${height - 18}" fill="#E8E8E6" font-size="${creditFit.fontSize}" font-weight="600">${escapeXml(creditFit.lines[0])}</text>`
      : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-mwenendo-preview="data-collage" data-mwenendo-template="${template.id}" data-mwenendo-photo-ratio=".75" data-mwenendo-logo-count="1">
    <defs>
      <clipPath id="photo"><rect x="${imageX}" y="0" width="${imageWidth}" height="${height}"/></clipPath>
      <clipPath id="data-panel"><rect x="${dataX}" y="0" width="${dataWidth}" height="${height}"/></clipPath>
      <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".12"/><stop offset="1" stop-color="#000" stop-opacity=".48"/></linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="#0B0B0C"/>
    <image href="data:${imageMime(image)};base64,${image}" x="${imageX}" y="0" width="${imageWidth}" height="${height}" preserveAspectRatio="xMidYMid slice" clip-path="url(#photo)"/>
    <rect x="${imageX}" y="0" width="${imageWidth}" height="${height}" fill="url(#shade)" clip-path="url(#photo)"/>
    ${creditSvg}
    <rect x="${seamX}" y="0" width="5" height="${height}" fill="#00843D"/>
    <rect x="${dataX}" y="0" width="${dataWidth}" height="10" fill="#C8102E"/>
    <g font-family="Figtree, Arial, sans-serif" clip-path="url(#data-panel)">
      <circle cx="${dataX + dataWidth - panelPad - 5}" cy="43" r="4" fill="#00843D"/>
      ${textLines(topic, dataX + panelPad, DATA_PANEL_LAYOUT.topicY, 17, `fill="#57B879" font-size="13" font-weight="700"`)}
      ${textLines(titleLines, dataX + panelPad, DATA_PANEL_LAYOUT.titleY, Math.round(titleFont * 1.12), `fill="#F4F4F2" font-family="Outfit, Arial, sans-serif" font-size="${titleFont}" font-weight="700"`)}
      ${rows.join("")}
      <line x1="${dataX + panelPad}" y1="${height - 37}" x2="${dataX + dataWidth - panelPad}" y2="${height - 37}" stroke="#29292D"/>
      <text x="${dataX + dataWidth - panelPad}" y="${height - 17}" text-anchor="end" fill="#777779" font-size="11">Graphic by Mwenendo</text>
    </g>
    <image href="data:image/png;base64,${logo}" x="${logoX}" y="${pad}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
  </svg>`;
  return Buffer.from(svg).toString("base64");
}

/** One sharp, full-bleed photograph for stories with no useful data panel. */
export function composeFullFramePreview(args: {
  imageBase64: string;
  logoBase64: string;
  width: number;
  height: number;
  photoCredit?: string | null;
}): string | null {
  const image = args.imageBase64.replace(/^data:[^;]+;base64,/, "");
  const logo = args.logoBase64.replace(/^data:[^;]+;base64,/, "");
  if (!image || !logo) return null;
  const margin = Math.round(args.width * 0.035);
  const logoSize = Math.round(args.width * 0.09);
  const credit = photoCreditLine(args.photoCredit);
  const creditFit = credit ? fitCompleteText(credit, args.width - margin * 2, 34, 16, 12, 1) : null;
  const creditLine = creditFit?.lines[0];
  const creditSvg =
    creditFit && creditLine
      ? `<g><rect x="${margin - 12}" y="${args.height - 57}" width="${Math.min(args.width - margin * 2 + 24, creditLine.length * creditFit.fontSize * 0.58 + 24)}" height="35" rx="4" fill="#000" fill-opacity=".62"/><text x="${margin}" y="${args.height - 33}" fill="#FFF" font-family="Montserrat, Arial, sans-serif" font-size="${creditFit.fontSize}" font-weight="600">${escapeXml(creditLine)}</text></g>`
      : "";
  const logoX = args.width - margin - logoSize;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${args.width}" height="${args.height}" viewBox="0 0 ${args.width} ${args.height}" data-mwenendo-preview="full-image" data-mwenendo-photo-ratio="1" data-mwenendo-logo-count="1">
    <image href="data:${imageMime(image)};base64,${image}" x="0" y="0" width="${args.width}" height="${args.height}" preserveAspectRatio="xMidYMid slice"/>
    ${creditSvg}
    <image href="data:image/png;base64,${logo}" x="${logoX}" y="${margin}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
  </svg>`;
  return Buffer.from(svg).toString("base64");
}

/**
 * Full-frame non-numeric fallback for stories without defensible figures.
 * It remains a real two-part editorial composition, but never invents data.
 */
export function composeContextCollage(args: {
  imageBase64: string;
  logoBase64: string;
  width: number;
  height: number;
  headline: string;
  standfirst?: string | null;
  topic?: string | null;
  imageSide?: "left" | "right";
  templateId?: CollageTemplateId;
  /** Credit for an uploaded or licensed photograph on the picture side. */
  photoCredit?: string | null;
  /** Article copy used only to prove the visual wording is independent. */
  articleHeadline?: string | null;
  articleStandfirst?: string | null;
  /** Three short, story-specific stages for the explanatory visual. */
  points?: string[];
}): string | null {
  const image = args.imageBase64.replace(/^data:[^;]+;base64,/, "");
  if (!image) return null;
  const { width, height } = args;
  const template = collageTemplate(args.templateId);
  const photoW = Math.round(width * template.photoRatio);
  const panelW = width - photoW;
  const photoLeft = args.imageSide === "right" ? panelW : 0;
  const panelLeft = args.imageSide === "right" ? 0 : photoW;
  const panelPad = Math.round(panelW * template.panelPaddingRatio);
  const logoSize = Math.round(width * 0.09);
  const logoX = photoLeft + photoW - panelPad - logoSize;
  const logoY = panelPad;
  // Long roundup-style headlines must still set completely: the panel takes as
  // many lines as the safe area allows rather than rejecting the composition.
  if (!infographicCopyIsOriginal(args.headline, [args.articleHeadline, args.articleStandfirst]))
    return null;
  const summaryText = (args.standfirst ?? "").replace(/\s+/g, " ").trim();
  if (
    summaryText &&
    !infographicCopyIsOriginal(summaryText, [
      args.articleHeadline,
      args.articleStandfirst,
      args.headline,
    ])
  )
    return null;
  const fittedHeadline = fitCompleteText(args.headline, panelW - panelPad * 2, 180, 52, 24, 2);
  if (!fittedHeadline) return null;
  const headlineSize = fittedHeadline.fontSize;
  const headlineLines = fittedHeadline.lines;
  const topic = wrapLabel((args.topic || "Mwenendo report").toUpperCase(), 34);
  if (topic.length > 2) return null;
  const headlineY = 210;
  const headlineBottom =
    headlineY + Math.max(0, headlineLines.length - 1) * Math.round(headlineSize * 1.12);
  const summaryY = Math.min(height - 170, headlineBottom + 72);
  const summarySpace = height - summaryY - 115;
  // A long headline may claim the whole panel. The summary is supporting copy,
  // so it is dropped whole rather than cut short, and the preview still builds.
  const summaryFit =
    summaryText && summarySpace >= 60
      ? (fitCompleteText(summaryText, panelW - panelPad * 2, summarySpace, 26, 19, 3) ?? {
          fontSize: 26,
          lines: [],
        })
      : { fontSize: 26, lines: [] };
  const points = (args.points ?? [])
    .map((point) => point.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 3);
  const pointStartY = 570;
  const pointGap = Math.floor((panelW - panelPad * 2 - 24) / 3);
  const pointSvg = points.map((point, index) => {
    const x = panelLeft + panelPad + index * (pointGap + 12);
    const fitted = fitCompleteText(point.toUpperCase(), pointGap - 18, 54, 16, 13, 2);
    if (!fitted) return "";
    const accent = index === 1 ? "#00843D" : "#C8102E";
    return `<g>
      <circle cx="${x + 13}" cy="${pointStartY}" r="13" fill="${accent}"/>
      <text x="${x + 13}" y="${pointStartY + 5}" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="800">${index + 1}</text>
      ${textLines(fitted.lines, x, pointStartY + 48, Math.round(fitted.fontSize * 1.2), `fill="#F4F4F2" font-size="${fitted.fontSize}" font-weight="700"`)}
    </g>`;
  });
  const credit = photoCreditLine(args.photoCredit);
  const creditFit = credit
    ? fitCompleteText(credit, photoW - 84, 30, Math.round(width * 0.0085), 10, 1)
    : null;
  const creditSvg =
    credit && creditFit
      ? `<text x="${photoLeft + 42}" y="${height - 18}" fill="#E8E8E6" font-size="${creditFit.fontSize}" font-weight="600">${escapeXml(creditFit.lines[0])}</text>`
      : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-mwenendo-preview="context-collage" data-mwenendo-template="${template.id}" data-mwenendo-logo-count="1">
    <defs><clipPath id="photo"><rect x="${photoLeft}" y="0" width="${photoW}" height="${height}"/></clipPath><filter id="soft"><feGaussianBlur stdDeviation="24"/></filter><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".08"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></linearGradient></defs>
    <rect width="${width}" height="${height}" fill="#0B0B0C"/>
    <image href="data:${imageMime(image)};base64,${image}" x="${photoLeft}" y="0" width="${photoW}" height="${height}" preserveAspectRatio="xMidYMid slice" filter="url(#soft)" opacity=".6" clip-path="url(#photo)"/>
    <image href="data:${imageMime(image)};base64,${image}" x="${photoLeft + 42}" y="42" width="${photoW - 84}" height="${height - 84}" preserveAspectRatio="xMidYMid meet" clip-path="url(#photo)"/>
    <rect x="${photoLeft}" y="0" width="${photoW}" height="${height}" fill="url(#shade)" clip-path="url(#photo)"/>
    ${creditSvg}
    <rect x="${panelLeft}" y="0" width="${panelW}" height="${height}" fill="#0B0B0C"/>
    <rect x="${panelLeft}" y="0" width="12" height="${height}" fill="#00843D"/>
    <rect x="${panelLeft}" y="0" width="${panelW}" height="12" fill="#C8102E"/>
    <g font-family="Montserrat, Arial, sans-serif">
      ${textLines(topic, panelLeft + panelPad, 92, 24, `fill="#56B979" font-size="21" font-weight="800"`)}
      ${textLines(headlineLines, panelLeft + panelPad, headlineY, Math.round(headlineSize * 1.12), `fill="#F4F4F2" font-size="${headlineSize}" font-weight="800"`)}
      ${summaryFit.lines.length ? textLines(summaryFit.lines, panelLeft + panelPad, summaryY, Math.round(summaryFit.fontSize * 1.3), `fill="#C9C9C9" font-size="${summaryFit.fontSize}" font-weight="500"`) : ""}
      ${points.length === 3 ? `<line x1="${panelLeft + panelPad + 13}" y1="${pointStartY}" x2="${panelLeft + panelW - panelPad - pointGap + 13}" y2="${pointStartY}" stroke="#4B4B4D" stroke-width="3"/>${pointSvg.join("")}` : ""}
      <text x="${panelLeft + panelW - panelPad}" y="${height - 52}" text-anchor="end" fill="#A9A9AA" font-size="15">Mwenendo editorial visual</text>
    </g>
    <image href="data:image/png;base64,${args.logoBase64.replace(/^data:[^;]+;base64,/, "")}" x="${logoX}" y="${logoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
  </svg>`;
  return Buffer.from(svg).toString("base64");
}

/**
 * Compose exactly two existing images into one split editorial collage. The
 * caller supplies a human/context image first and an infographic/visual second.
 * Returns base64 PNG, or null when the sources cannot be read.
 */
export async function composeCollage(
  imagesBase64: string[],
  opts?: { width?: number; height?: number; layout?: CollageLayout },
): Promise<string | null> {
  try {
    if (imagesBase64.length !== 2) return null;
    const { encode } = await import("fast-png");
    const sources = await Promise.all(imagesBase64.map(decodeRaster));
    const a = sources[0];
    const b = sources[1];
    if (!a || !b) return null;

    const width = opts?.width ?? a.width;
    const height = opts?.height ?? a.height;
    const canvas: Rgba = { width, height, data: new Uint8Array(width * height * 4) };
    fillRect(canvas, 0, 0, width, height, [12, 12, 12]);

    const seam = Math.max(4, Math.round(width * 0.006));
    const leftWidth = Math.floor((width - seam) / 2);
    drawCover(a, canvas, 0, 0, leftWidth, height);
    fillRect(canvas, leftWidth, 0, seam, height, [0, 132, 61]);
    drawCover(b, canvas, leftWidth + seam, 0, width - leftWidth - seam, height);

    return Buffer.from(
      encode({ width, height, data: canvas.data, depth: 8, channels: 4 }),
    ).toString("base64");
  } catch (error) {
    console.error("[collage] composition failed", error);
    return null;
  }
}
