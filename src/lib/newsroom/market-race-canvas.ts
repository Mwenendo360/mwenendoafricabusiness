import { marketFrame, marketValue, type MarketDataset } from "./market-race";
import { flagCode, flagUrl } from "./market-flags";

export const MARKET_DOMAIN = "mwenendoafrica.business";
export type MarketPaint = {
  paper: string;
  ink: string;
  muted: string;
  red: string;
  green: string;
  line: string;
};
/** Pictures drawn on the chart: the Mwenendo mark and one flag per country name. */
export type MarketArt = { logo: CanvasImageSource | null; flags: Map<string, CanvasImageSource> };
export function marketPaint(element: HTMLElement): MarketPaint {
  const css = getComputedStyle(element);
  const token = (name: string) => css.getPropertyValue(`--market-${name}`).trim();
  return {
    paper: token("paper"),
    ink: token("ink"),
    muted: token("muted"),
    red: token("red"),
    green: token("green"),
    line: token("line"),
  };
}

const picture = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/**
 * Loads the logo and the flag of every country in the dataset once, drawn to
 * small canvases so each video frame paints them without decoding again.
 * A name with no flag (a company, a region) is simply drawn without one.
 */
export async function loadMarketArt(data: MarketDataset, logoUrl: string): Promise<MarketArt> {
  const flags = new Map<string, CanvasImageSource>();
  const countries = [...new Set(data.rows.map((r) => r.country))];
  const [logo] = await Promise.all([
    picture(logoUrl),
    ...countries.map(async (country) => {
      const code = flagCode(country);
      if (!code) return;
      const img = await picture(flagUrl(code));
      if (!img) return;
      const tile = document.createElement("canvas");
      tile.width = 160;
      tile.height = 120;
      tile.getContext("2d")?.drawImage(img, 0, 0, tile.width, tile.height);
      flags.set(country, tile);
    }),
  ]);
  return { logo, flags };
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  size: number,
  weight = "600",
) {
  ctx.font = `${weight} ${size}px "Outfit", sans-serif`;
  while (ctx.measureText(text).width > width && size > 10) {
    size -= 1;
    ctx.font = `${weight} ${size}px "Outfit", sans-serif`;
  }
}
function rounded(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | number[],
) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, radii);
  else ctx.rect(x, y, w, h);
}

/** Preview and export both draw this exact, stateless frame. */
export function drawMarketRace(
  canvas: HTMLCanvasElement,
  data: MarketDataset,
  years: number[],
  progress: number,
  top: number,
  paint: MarketPaint,
  art?: MarketArt,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  const vertical = h > w * 1.25;
  const unit = w / (vertical ? 720 : 1280);
  const pad = (vertical ? 28 : 48) * unit;
  const frame = marketFrame(data, years, progress);
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";
  ctx.fillStyle = paint.paper;
  ctx.fillRect(0, 0, w, h);
  // A faint red glow behind the masthead, then the red, white and green house strip.
  const glow = ctx.createRadialGradient(w, 0, 0, w, 0, Math.max(w, h) * 0.75);
  glow.addColorStop(0, paint.red);
  glow.addColorStop(1, paint.paper);
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  [paint.red, paint.ink, paint.green].forEach((colour, i) => {
    ctx.fillStyle = colour;
    ctx.fillRect((w * i) / 3, 0, w / 3 + 1, 5 * unit);
  });

  // Masthead: the mark alone, and the kind of post.
  const mark = 46 * unit;
  const headY = pad + 4 * unit;
  if (art?.logo) {
    const src = art.logo as HTMLImageElement;
    const side = src.naturalWidth || 1;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pad + mark / 2, headY + mark / 2, mark / 2, 0, Math.PI * 2);
    ctx.clip();
    // The mark sits inside a white square: only its circle is drawn.
    ctx.drawImage(
      src,
      side * 0.081,
      side * 0.068,
      side * 0.832,
      side * 0.832,
      pad,
      headY,
      mark,
      mark,
    );
    ctx.restore();
  } else {
    ctx.fillStyle = paint.red;
    ctx.fillRect(pad, headY + 8 * unit, 6 * unit, 30 * unit);
  }
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = paint.muted;
  ctx.font = `600 ${15 * unit}px "Outfit", sans-serif`;
  ctx.fillText("DATA FOCUS", w - pad, headY + mark / 2);
  ctx.textAlign = "left";

  ctx.textBaseline = "top";
  const titleY = pad + 66 * unit;
  ctx.fillStyle = paint.ink;
  fitText(ctx, data.title, w - 2 * pad, 47 * unit, "700");
  ctx.fillText(data.title, pad, titleY);
  ctx.fillStyle = paint.muted;
  fitText(ctx, data.metric, w - 2 * pad, 21 * unit, "400");
  ctx.fillText(data.metric, pad, titleY + 58 * unit);

  // The chart fills whatever the title block and the foot leave, in every shape.
  const ribbonH = (vertical ? 58 : 46) * unit;
  const ribbonY = h - ribbonH;
  const sourceY = ribbonY - 40 * unit;
  const chartTop = titleY + 112 * unit;
  const chartBottom = sourceY - 22 * unit;
  const rowH = (chartBottom - chartTop) / top;
  const rankW = 32 * unit;
  const labelW = (vertical ? w * 0.36 : w * 0.22) + rankW;
  const valueW = w * 0.15;
  const barX = pad + labelW;
  const chartW = w - pad * 2 - labelW - valueW;
  const max = Math.max(1, ...frame.bars.map((r) => r.value));
  // Grid begins at zero; dollar values are not a measure of real growth.
  ctx.strokeStyle = paint.line;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const x = barX + (chartW * i) / 4;
    ctx.beginPath();
    ctx.moveTo(x, chartTop - 8 * unit);
    ctx.lineTo(x, chartBottom);
    ctx.stroke();
  }
  // The year sits behind the bars, where the shortest ones leave room.
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = paint.muted;
  ctx.globalAlpha = 0.32;
  ctx.font = `700 ${(vertical ? 86 : 120) * unit}px "Outfit", sans-serif`;
  ctx.fillText(String(frame.year), w - pad, chartBottom + 8 * unit);
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";

  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, chartTop, w - 2 * pad, chartBottom - chartTop);
  ctx.clip();
  const entities = [...new Set(data.rows.map((r) => r.country))].sort();
  const barH = rowH * 0.72;
  const flagH = Math.min(barH * 0.74, 30 * unit);
  const flagW = (flagH * 4) / 3;
  // The rank axis is independent of how many observations are available.
  ctx.fillStyle = paint.muted;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.font = `700 ${Math.min(20 * unit, rowH * 0.42)}px "Outfit", sans-serif`;
  for (let rank = 0; rank < top; rank++) {
    ctx.fillText(String(rank + 1), pad + rankW - 10 * unit, chartTop + rowH * rank + barH / 2);
  }
  ctx.textAlign = "left";
  const flagX = pad + rankW;
  // Rank the interpolated figures, not interpolated ordinal positions. Moving
  // two old ranks across each other could overlap rows and leave vacant slots.
  // Values still animate smoothly; each visible rank always has one contender.
  const visible = [...frame.bars]
    .sort((a, b) => b.value - a.value || a.country.localeCompare(b.country))
    .slice(0, top);
  for (const [rank, bar] of visible.entries()) {
    const y = chartTop + rowH * rank;
    const mid = y + barH / 2;
    const identity = entities.indexOf(bar.country);
    const colour =
      bar.country === "Kenya" ? paint.red : identity % 3 === 0 ? paint.ink : paint.green;
    const flag = art?.flags.get(bar.country);
    let nameX2 = flagX;
    if (flag) {
      ctx.save();
      rounded(ctx, flagX, mid - flagH / 2, flagW, flagH, 3 * unit);
      ctx.clip();
      ctx.drawImage(flag, flagX, mid - flagH / 2, flagW, flagH);
      ctx.restore();
      ctx.strokeStyle = paint.line;
      ctx.lineWidth = Math.max(1, unit);
      rounded(ctx, flagX, mid - flagH / 2, flagW, flagH, 3 * unit);
      ctx.stroke();
      nameX2 = flagX + flagW + 10 * unit;
    }
    ctx.fillStyle = paint.ink;
    ctx.textBaseline = "middle";
    fitText(ctx, bar.country, barX - nameX2 - 12 * unit, Math.min(21 * unit, rowH * 0.42));
    ctx.fillText(bar.country, nameX2, mid);
    ctx.fillStyle = colour;
    ctx.globalAlpha = bar.country === "Kenya" ? 1 : identity % 2 === 0 ? 0.95 : 0.68;
    const length = (chartW * bar.value) / max;
    rounded(ctx, barX, y, length, barH, [0, 5 * unit, 5 * unit, 0]);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = paint.ink;
    fitText(
      ctx,
      marketValue(bar.value, data.unit),
      valueW - 8 * unit,
      Math.min(22 * unit, rowH * 0.42),
      "700",
    );
    ctx.fillText(marketValue(bar.value, data.unit), barX + length + 10 * unit, mid);
  }
  ctx.restore();
  ctx.textBaseline = "top";

  // Foot: one line saying where the figures come from, then the ribbon with where to read more.
  const source = `Source: ${data.sourceName} · ${years[0]}–${years.at(-1)}`;
  ctx.fillStyle = paint.muted;
  fitText(ctx, source, w - 2 * pad, 17 * unit, "400");
  ctx.fillText(source, pad, sourceY);
  ctx.fillStyle = paint.red;
  ctx.fillRect(0, ribbonY, w, ribbonH);
  ctx.fillStyle = paint.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${(vertical ? 24 : 21) * unit}px "Outfit", sans-serif`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${1.5 * unit}px`;
  ctx.fillText(MARKET_DOMAIN, w / 2, ribbonY + ribbonH / 2 + unit);
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  // How far the chart has run, along the ribbon's top edge.
  const barH2 = 4 * unit;
  ctx.fillStyle = paint.line;
  ctx.fillRect(0, ribbonY - barH2, w, barH2);
  ctx.fillStyle = paint.ink;
  ctx.fillRect(0, ribbonY - barH2, w * Math.max(0, Math.min(1, progress)), barH2);
}
