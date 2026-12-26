// Draws the Quote Card artwork in the browser (no AI, no credits).
// Two adaptive layouts: quote + attribution, or speaker portrait + quote + attribution.
import { MWENENDO_LOGO_URL } from "@/components/brand/MwenendoLogo";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

export const QUOTE_W = 1200;
export const QUOTE_H = 1416;
const INK = "#0B0B0C";
const RED = "#C8102E";
const GREEN = "#00843D";
const WHITE = "#FFFFFF";

async function loadImg(src: string): Promise<HTMLImageElement | null> {
  const url = displayNewsMediaUrl(src) ?? src;
  const tryLoad = (href: string) =>
    new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = href;
    });
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("/"))
    return tryLoad(url).catch(() => null);
  try {
    const r = await fetch(`/api/public/img-proxy?url=${encodeURIComponent(url)}`);
    if (r.ok) {
      const o = URL.createObjectURL(await r.blob());
      const img = await tryLoad(o);
      return img;
    }
  } catch {
    /* fall through */
  }
  return null;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const rows: string[] = [];
  for (const w of words) {
    const last = rows[rows.length - 1];
    if (last && ctx.measureText(`${last} ${w}`).width <= width)
      rows[rows.length - 1] = `${last} ${w}`;
    else rows.push(w);
  }
  return rows;
}

function cover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  bias = 0.25,
) {
  const s = Math.max(w / img.width, h / img.height);
  const sw = w / s;
  const sh = h / s;
  // bias 0.25 favours faces; 0.5 crops dead-centre.
  ctx.drawImage(
    img,
    (img.width - sw) / 2,
    Math.max(0, (img.height - sh) * bias),
    sw,
    sh,
    x,
    y,
    w,
    h,
  );
}

export type QuoteDraw = {
  quote: string;
  speaker_name: string;
  organisation: string;
  speaker_image_url?: string | null;
  source_name?: string | null;
  reference_date?: string | null;
};

export async function drawQuoteCard(card: QuoteDraw): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = QUOTE_W;
  canvas.height = QUOTE_H;
  const ctx = canvas.getContext("2d")!;
  await document.fonts?.ready;
  const portrait = card.speaker_image_url ? await loadImg(card.speaker_image_url) : null;

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, QUOTE_W, QUOTE_H);
  // Kenyan-flag accent strip.
  ctx.fillStyle = RED;
  ctx.fillRect(0, 0, QUOTE_W, 14);
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 14, QUOTE_W, 4);
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, 18, QUOTE_W, 10);

  const M = 90;
  let textTop = 170;
  let textBottom = 1080;
  let textWidth = QUOTE_W - M * 2;
  if (portrait) {
    // Circular portrait frame: the full likeness presented in a crafted ring.
    const cx = 900;
    const cy = 590;
    const r = 250;
    // Soft echo halo behind the frame for depth.
    ctx.save();
    ctx.filter = "blur(26px)";
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 26, 0, Math.PI * 2);
    ctx.clip();
    cover(ctx, portrait, cx - r - 26, cy - r - 26, (r + 26) * 2, (r + 26) * 2);
    ctx.restore();
    // Portrait, cropped to a circle.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
    ctx.clip();
    cover(ctx, portrait, cx - r, cy - r, r * 2, r * 2, 0.5);
    ctx.restore();
    // Branded ring work: red inner ring, fine green outer ring.
    ctx.lineWidth = 7;
    ctx.strokeStyle = RED;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = GREEN;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 16, 0, Math.PI * 2);
    ctx.stroke();
    // Green accent arc at the lower left of the ring.
    ctx.lineWidth = 5;
    ctx.strokeStyle = GREEN;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 34, Math.PI * 0.75, Math.PI * 1.05);
    ctx.stroke();
    const split = cx - r - 34;
    textWidth = split - M - 26;
    textBottom = 940;
  }

  // Large opening quotation mark.
  ctx.fillStyle = RED;
  ctx.font = "bold 250px Georgia, 'Times New Roman', serif";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("“", M - 12, textTop + 160);
  textTop += 178;

  const quote = card.quote.trim().replace(/^["“]|["”]$/g, "");
  let size = 84;
  let rows: string[] = [];
  let step = 0;
  for (; size >= 44; size -= 2) {
    ctx.font = `600 ${size}px Georgia, 'Times New Roman', serif`;
    rows = wrap(ctx, quote, textWidth);
    step = Math.round(size * 1.22);
    if (rows.length * step <= textBottom - textTop) break;
  }
  ctx.fillStyle = WHITE;
  rows.forEach((row, i) => {
    const t = i === rows.length - 1 ? `${row}”` : row;
    ctx.fillText(t, M, textTop + size + i * step);
  });
  ctx.shadowBlur = 0;

  // Attribution.
  const ay = Math.min(textTop + rows.length * step + 88, portrait ? 1080 : 1170);
  ctx.fillStyle = GREEN;
  ctx.fillRect(M, ay - 34, 70, 6);
  ctx.fillStyle = WHITE;
  ctx.font = "bold 46px 'Helvetica Neue', Arial, sans-serif";
  ctx.fillText(card.speaker_name.trim(), M, ay + 30);
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.font = "400 32px 'Helvetica Neue', Arial, sans-serif";
  const org = wrap(ctx, card.organisation.trim(), portrait ? textWidth : QUOTE_W - M * 2).slice(
    0,
    2,
  );
  org.forEach((r, i) => ctx.fillText(r, M, ay + 80 + i * 40));

  // Footer: source credit (optional) or the date the quote was said or published.
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(M, QUOTE_H - 176, QUOTE_W - M * 2, 2);
  const source = (card.source_name ?? "").trim();
  const credit = source ? `Source: ${source}`.slice(0, 60) : (card.reference_date ?? "").trim();
  if (credit) {
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "400 24px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(credit, QUOTE_W - M, QUOTE_H - 100);
    ctx.textAlign = "left";
  }
  // Bottom red ribbon: logo + domain.
  ctx.fillStyle = GREEN;
  ctx.fillRect(0, QUOTE_H - 82, QUOTE_W, 4);
  ctx.fillStyle = RED;
  ctx.fillRect(0, QUOTE_H - 78, QUOTE_W, 78);
  const logo = await loadImg(MWENENDO_LOGO_URL);
  const rMid = QUOTE_H - 39;
  if (logo) {
    const lh = 48;
    const lw = (logo.width / logo.height) * lh;
    // Circular white chip matches the round mark; keeps contrast on the red band.
    const chipR = (lh + 26) / 2;
    ctx.fillStyle = WHITE;
    ctx.beginPath();
    ctx.arc(M + chipR, rMid, chipR, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(logo, M + chipR - lw / 2, rMid - lh / 2, lw, lh);
  } else {
    ctx.fillStyle = WHITE;
    ctx.font = "bold 34px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("MWENENDO", M, rMid + 12);
  }
  ctx.fillStyle = WHITE;
  ctx.font = "bold 30px 'Helvetica Neue', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("mwenendoafrica.business", QUOTE_W / 2, rMid);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  return canvas;
}
