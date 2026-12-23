// Shared text-fitting maths for the data panel.
//
// The composer and the manual infographic editor must agree on what fits, so
// the editor can warn before anything is built instead of the newsroom
// discovering truncated or rejected copy afterwards. Browser safe: pure maths,
// no Node APIs.

import { collageTemplate } from "./collage-templates";
import { compactInfographicDisplay } from "./infographics";

export function estimatedTextWidth(value: string, fontSize: number): number {
  let em = 0;
  for (const char of value) {
    if (/\s/.test(char)) em += 0.32;
    else if (/[MW@%]/.test(char)) em += 0.86;
    else if (/[A-Z0-9]/.test(char)) em += 0.65;
    else if (/[ilI1.,:;'|]/.test(char)) em += 0.3;
    else em += 0.54;
  }
  return em * fontSize;
}

/** Wrap by rendered width rather than character count, without cutting words. */
export function wrapToWidth(value: string, availableWidth: number, fontSize: number): string[] {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (!current || estimatedTextWidth(next, fontSize) <= availableWidth) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Fit text completely inside a box, shrinking the font without removing any
 * supplied words. Returns null when complete copy cannot fit, so an incomplete
 * graphic is never rendered.
 */
export function fitCompleteText(
  value: string,
  availableWidth: number,
  availableHeight: number,
  startingFont: number,
  minimumFont = 14,
  maxLines = 4,
  allowWordByWordFallback = false,
): { fontSize: number; lines: string[] } | null {
  let fontSize = startingFont;
  let lines = wrapToWidth(value, availableWidth, fontSize);
  let allowedLines = maxLines;
  const fits = () =>
    lines.length <= allowedLines &&
    lines.length * fontSize * 1.18 <= availableHeight &&
    lines.every((line) => estimatedTextWidth(line, fontSize) <= availableWidth);
  while (!fits() && fontSize > minimumFont) {
    fontSize -= 1;
    lines = wrapToWidth(value, availableWidth, fontSize);
  }
  if (!fits() && allowWordByWordFallback) {
    const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    const wordLinesFit =
      words.length > 0 &&
      words.length * minimumFont * 1.18 <= availableHeight &&
      words.every((word) => estimatedTextWidth(word, minimumFont) <= availableWidth);
    if (wordLinesFit) {
      fontSize = minimumFont;
      lines = words;
      allowedLines = words.length;
    }
  }
  if (!fits()) return null;
  return { fontSize, lines };
}

// ─────────────────────────── Editor-facing fit report

export type PanelFitField =
  "title" | "source" | "topic" | `figure-${number}` | `caption-${number}` | `source-${number}`;

export type PanelFitIssue = { field: PanelFitField; message: string };

export type PanelFitReport = {
  ok: boolean;
  issues: PanelFitIssue[];
  /** Room left per field, as a share of the space it may use (0 to 1). */
  headroom: Partial<Record<PanelFitField, number>>;
};

/** Shared 1600 × 900 panel geometry used by both the editor and compositor. */
export const DATA_PANEL_LAYOUT = {
  topicY: 50,
  titleY: 91,
  titleHeight: 108,
  titleStartFont: 32,
  titleMinFont: 25,
  titleMaxLines: 3,
  heroTopGap: 30,
  heroHeightOne: 510,
  heroHeightTwo: 350,
  secondaryGap: 20,
  secondaryHeight: 174,
  footerTop: 858,
} as const;

/**
 * Ask, without composing anything, whether every supplied line will print in
 * full inside the data panel at the given canvas size. Geometry mirrors
 * composeDataCollage exactly.
 */
export function checkDataPanelFit(args: {
  title: string;
  rows: Array<{ display: string; label: string; source?: string | null }>;
  source?: string | null;
  topic?: string | null;
  templateId?: string | null;
  width?: number;
  height?: number;
}): PanelFitReport {
  const width = args.width ?? 1600;
  const height = args.height ?? 900;
  const issues: PanelFitIssue[] = [];
  const headroom: PanelFitReport["headroom"] = {};

  const template = collageTemplate(args.templateId);
  const imageWidth = Math.round(width * 0.75);
  const dataWidth = width - imageWidth;
  const panelPad = Math.round(dataWidth * template.panelPaddingRatio);
  const textWidth = dataWidth - panelPad * 2;

  const rows = args.rows.filter((r) => r.display.trim() && r.label.trim()).slice(0, 2);
  if (rows.length === 0) {
    issues.push({
      field: "title",
      message: "Add at least one verified number with its explanation.",
    });
    return { ok: false, issues, headroom };
  }

  const title = args.title.replace(/\s+/g, " ").trim();
  const fittedTitle = title
    ? fitCompleteText(
        title,
        textWidth,
        DATA_PANEL_LAYOUT.titleHeight,
        DATA_PANEL_LAYOUT.titleStartFont,
        DATA_PANEL_LAYOUT.titleMinFont,
        DATA_PANEL_LAYOUT.titleMaxLines,
      )
    : null;
  if (!fittedTitle) {
    issues.push({ field: "title", message: "The insight is too long. Keep it to nine words." });
  } else {
    headroom["title"] = 1 - fittedTitle.lines.length / DATA_PANEL_LAYOUT.titleMaxLines;
  }

  if (title.split(/\s+/).filter(Boolean).length > 9) {
    issues.push({ field: "title", message: "Use one concise insight of nine words or fewer." });
  }

  const topicLines = wrapToWidth(
    (args.topic || "Mwenendo data").toUpperCase(),
    textWidth,
    Math.round(width * 0.013),
  );
  if (topicLines.length > 2)
    issues.push({
      field: "topic",
      message: "The kicker is too long. Keep it to a couple of words.",
    });

  const titleFont = fittedTitle?.fontSize ?? DATA_PANEL_LAYOUT.titleStartFont;
  const titleLines = fittedTitle?.lines.length ?? 2;
  const titleBottom = DATA_PANEL_LAYOUT.titleY + (titleLines - 1) * Math.round(titleFont * 1.12);
  const dataTop = titleBottom + DATA_PANEL_LAYOUT.heroTopGap;
  const heroHeight =
    rows.length === 1 ? DATA_PANEL_LAYOUT.heroHeightOne : DATA_PANEL_LAYOUT.heroHeightTwo;
  const secondaryTop = dataTop + heroHeight + DATA_PANEL_LAYOUT.secondaryGap;

  rows.forEach((row, index) => {
    const figureText = compactInfographicDisplay(row.display.trim());
    const dominant = index === 0;
    const contentWidth = dominant ? textWidth - 36 : textWidth - 28;
    const figureFit = fitCompleteText(
      figureText,
      contentWidth,
      dominant ? 118 : 62,
      dominant ? 88 : 48,
      dominant ? 58 : 34,
      1,
    );
    if (!figureFit) {
      issues.push({
        field: `figure-${index}`,
        message: "This figure is too wide. Use a short form such as 4.8%, KSh 281.5B or 1.2M.",
      });
      return;
    }
    headroom[`figure-${index}`] = Math.max(
      0,
      1 - estimatedTextWidth(figureText, figureFit.fontSize) / textWidth,
    );

    const captionHeight = dominant ? 58 : 42;
    const captionFit = fitCompleteText(
      row.label.replace(/\s+/g, " ").trim(),
      contentWidth,
      captionHeight,
      dominant ? 21 : 17,
      15,
      2,
    );
    if (!captionFit) {
      issues.push({
        field: `caption-${index}`,
        message: "This label is too long. Keep it to six words or fewer.",
      });
      return;
    }
    headroom[`caption-${index}`] = Math.max(
      0,
      1 - (captionFit.lines.length * captionFit.fontSize * 1.18) / captionHeight,
    );
    if (row.label.split(/\s+/).filter(Boolean).length > 6) {
      issues.push({
        field: `caption-${index}`,
        message: "Use six words or fewer so the number remains dominant.",
      });
    }
    const rowSource = (row.source || args.source || "").trim();
    if (rowSource) {
      const rowSourceFit = fitCompleteText(
        `Source: ${rowSource}`,
        contentWidth,
        dominant ? 34 : 30,
        13,
        11,
        2,
      );
      if (!rowSourceFit) {
        issues.push({
          field: `source-${index}`,
          message: "Use the source's short name so it remains readable.",
        });
      }
    }
  });

  const panelBottom =
    rows.length === 1 ? dataTop + heroHeight : secondaryTop + DATA_PANEL_LAYOUT.secondaryHeight;
  if (panelBottom > Math.min(height - 42, DATA_PANEL_LAYOUT.footerTop)) {
    issues.push({
      field: "title",
      message: "The complete hierarchy does not fit. Shorten the insight or labels.",
    });
  }

  const sourceLabel = (args.source || "").trim();
  if (sourceLabel) {
    const sourceFit = fitCompleteText(`Source: ${sourceLabel}`, textWidth, 34, 14, 12, 2);
    if (!sourceFit)
      issues.push({
        field: "source",
        message: "The source line is too long. Use the short name of the source.",
      });
  }

  return { ok: issues.length === 0, issues, headroom };
}
