// Data Focus card artwork.
//
// The SVG is composed here (server side, deterministic, no AI). Turning it
// into a PNG happens in the newsroom browser: the published runtime does not
// allow the rasteriser to run on the server.
import { MWENENDO_LOGO_PNG_BASE64 } from "./brand-logo-data";
import { CARD_CRIMSON, CARD_GREEN, CARD_INK } from "./card-canvas";
import {
  DATA_CARD_GENERIC_UNIT,
  isReportedDataCardValue,
  tidyDataCardText,
  validateDataCardSpec,
  type DataCardSpec,
} from "./data-card";

export const DATA_CARD_W = 1200;
export const DATA_CARD_H = 1416;
const W = DATA_CARD_W;
const H = DATA_CARD_H;
const MAX_BG_BYTES = 8 * 1024 * 1024;

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const CURRENCY_PREFIX =
  "(?:KSh|Ksh|KES|KSH|US\\$|U\\.S\\.\\s?\\$|\\$|€|£|₦|R|ZAR|TZSh|TSh|UGX|USh|GHS|GH₵|CFA|FCFA|E£|EGP|NGN|XOF|XAF|ETB|MZN|BWP|ZMW|RWF|AED|SAR)";
const CURRENCY_WORDS: Record<string, string> = { million: "M", billion: "B", trillion: "T" };

// Currency amounts only: "KSh 250 million" -> "KSh 250M", "$12 trillion" -> "$12T".
// Never abbreviate non-currency measurements.
export function abbreviateCurrency(value: string): string {
  const pattern = new RegExp(
    `(${CURRENCY_PREFIX})\\s?([\\d][\\d,.]*)\\s*(million|billion|trillion)s?\\b`,
    "gi",
  );
  return value.replace(pattern, (_match, prefix: string, amount: string, word: string) => {
    const gap = /[A-Za-z₵]$/.test(prefix) ? " " : "";
    return `${prefix}${gap}${amount}${CURRENCY_WORDS[word.toLowerCase()] ?? ""}`;
  });
}

function wrap(value: string, maxChars: number): string[] {
  const words = abbreviateCurrency(tidyDataCardText(value, 1000)).split(" ").filter(Boolean);
  const out: string[] = [];
  for (const word of words) {
    const last = out[out.length - 1];
    if (!last || `${last} ${word}`.length > maxChars) out.push(word);
    else out[out.length - 1] = `${last} ${word}`;
  }
  return out;
}

/**
 * Fit the whole text into a box by shrinking the type, never by dropping
 * words. `charWidth` is the average glyph width as a share of font size.
 */
function fit(
  value: string,
  opts: {
    width: number;
    height: number;
    size: number;
    min: number;
    charWidth: number;
    leading: number;
  },
) {
  let size = opts.size;
  for (; size >= opts.min; size -= 1) {
    const rows = wrap(value, Math.floor(opts.width / (size * opts.charWidth)));
    const step = Math.round(size * opts.leading);
    if ((rows.length - 1) * step + size <= opts.height) return { rows, size, step };
  }
  size = opts.min;
  return {
    rows: wrap(value, Math.floor(opts.width / (size * opts.charWidth))),
    size,
    step: Math.round(size * opts.leading),
  };
}

function textRows(
  rows: string[],
  x: number,
  y: number,
  size: number,
  step: number,
  klass: string,
  fill: string,
): string {
  return rows
    .map(
      (row, i) =>
        `<text x="${x}" y="${y + i * step}" class="${klass}" font-size="${size}" fill="${fill}">${xml(row)}</text>`,
    )
    .join("");
}

async function backgroundDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith("data:image/")) return url;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const mime = (response.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(mime)) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_BG_BYTES) return null;
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk)
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    return `data:${mime.toLowerCase()};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

/** Composes the finished Data Focus artwork as an SVG document. */
export async function buildDataCardSvg(spec: DataCardSpec): Promise<string> {
  const issues = validateDataCardSpec(spec);
  if (issues.length) throw new Error(issues.join(" "));
  const background = await backgroundDataUrl(spec.backgroundImageUrl ?? null);

  // Every word is kept: long copy shrinks to fit its box instead of being cut.
  const head = fit(spec.headline, {
    width: 1064,
    height: 220,
    size: 54,
    min: 30,
    charWidth: 0.6,
    leading: 1.18,
  });
  const headline = head.rows;
  const headTop = 270 + head.size;
  const hasComparison =
    isReportedDataCardValue(spec.comparisonValue) && isReportedDataCardValue(spec.comparisonLabel);
  const expl = fit(spec.explanation, {
    width: 1064,
    height: hasComparison ? 150 : 160,
    size: 29,
    min: 23,
    charWidth: 0.56,
    leading: 1.32,
  });
  const explanation = expl.rows;
  const explTop = hasComparison ? 1030 : 880;
  const src = fit(`Source: ${spec.sourceName}`, {
    width: 1064,
    height: 60,
    size: 24,
    min: 16,
    charWidth: 0.62,
    leading: 1.3,
  });
  const source = src.rows;
  const location = xml((spec.geography ?? "AFRICA").toUpperCase());
  const rawValue = abbreviateCurrency(spec.primaryValue);
  const value = xml(rawValue);
  const heroSize = Math.min(186, Math.floor(1064 / Math.max(1, rawValue.length * 0.64)));
  const unit =
    spec.unit && spec.unit !== DATA_CARD_GENERIC_UNIT ? xml(abbreviateCurrency(spec.unit)) : "";
  const comparisonValue = spec.comparisonValue ? abbreviateCurrency(spec.comparisonValue) : null;
  const compLabel = spec.comparisonLabel ? abbreviateCurrency(spec.comparisonLabel) : "";
  // Comparison sits directly under the dominant figure: a dark panel with a
  // direction badge (green up, red down), the earlier figure and its period.
  const num = (v: string) => {
    const m = v.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  };
  const now = num(rawValue);
  const before = num(comparisonValue ?? "");
  const dir =
    Number.isFinite(now) && Number.isFinite(before) && before > 0
      ? now > before
        ? "up"
        : now < before
          ? "down"
          : "flat"
      : "flat";
  const badgeFill = dir === "up" ? CARD_GREEN : dir === "down" ? CARD_CRIMSON : "#3a3a3d";
  const badgeText = dir === "up" ? "▲ UP FROM" : dir === "down" ? "▼ DOWN FROM" : "COMPARED WITH";
  const compValueSize = comparisonValue
    ? Math.min(54, Math.floor(560 / Math.max(1, comparisonValue.length * 0.64)))
    : 54;
  const compLabelSize = Math.min(26, Math.floor(1000 / Math.max(1, compLabel.length * 0.6)));
  const comparison = hasComparison
    ? `<g filter="url(#blur18)" opacity="0.4"><rect x="62" y="876" width="1064" height="118" rx="14" fill="#000"/></g>
       <rect x="68" y="866" width="1064" height="118" rx="14" fill="rgba(11,11,12,0.82)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
       <rect x="96" y="886" width="${badgeText.length * 15 + 36}" height="38" rx="19" fill="${badgeFill}"/>
       <text x="${96 + 18}" y="913" class="label" font-size="21" fill="#fff">${badgeText}</text>
       <text x="${96 + badgeText.length * 15 + 60}" y="922" class="heavy" font-size="${compValueSize}" fill="#fff">${xml(comparisonValue ?? "")}</text>
       <text x="98" y="966" class="body" font-size="${compLabelSize}" fill="#fff" opacity="0.8">${xml(compLabel)}</text>`
    : "";

  // Soft depth: a dark offset copy behind hero text lifts it off any image.
  const heroShadow = `<text x="73" y="707" class="heavy" font-size="${heroSize}" fill="#000" opacity="0.45">${value}</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-mwenendo-data-card="v2">
  <defs>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0B0B0C" stop-opacity="0.72"/>
      <stop offset="0.42" stop-color="#0B0B0C" stop-opacity="0.62"/>
      <stop offset="0.75" stop-color="#0B0B0C" stop-opacity="0.78"/>
      <stop offset="1" stop-color="#0B0B0C" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="fallback" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#101013"/>
      <stop offset="0.6" stop-color="${CARD_INK}"/>
      <stop offset="1" stop-color="#141a16"/>
    </linearGradient>
    <filter id="blur18" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="18"/></filter>
    <clipPath id="frame"><rect width="${W}" height="${H}"/></clipPath>
  </defs>
  <style>.heavy{font-family:Montserrat,sans-serif;font-weight:800;letter-spacing:0}.label{font-family:Montserrat,sans-serif;font-weight:800;letter-spacing:0}.body{font-family:Montserrat,sans-serif;font-weight:600;letter-spacing:0}</style>
  <g clip-path="url(#frame)">
    ${
      background
        ? `<image href="${background}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect width="${W}" height="${H}" fill="url(#fallback)"/>`
    }
    <rect width="${W}" height="${H}" fill="url(#shade)"/>
  </g>
  <rect width="${W}" height="14" fill="${CARD_GREEN}"/>
  <g filter="url(#blur18)" opacity="0.35"><rect x="56" y="20" width="110" height="110" rx="16" fill="#000"/></g>
  <image href="data:image/png;base64,${MWENENDO_LOGO_PNG_BASE64}" x="64" y="28" width="94" height="94"/>
  <text x="1132" y="80" text-anchor="end" dominant-baseline="middle" class="label" font-size="30" fill="#fff" opacity="0.92">DATA FOCUS</text>
  <g filter="url(#blur18)" opacity="0.3"><rect x="66" y="184" width="${Math.max(150, location.length * 17 + 52)}" height="52" rx="8" fill="#000"/></g>
  <rect x="68" y="182" width="${Math.max(148, location.length * 17 + 48)}" height="52" rx="8" fill="${CARD_GREEN}"/>
  <text x="94" y="218" class="label" font-size="25" fill="#fff">${location}</text>
  ${headline.map((row: string, i: number) => `<text x="70" y="${headTop + 2}" dy="${i * head.step}" class="heavy" font-size="${head.size}" fill="#000" opacity="0.4">${xml(row)}</text>`).join("")}
  ${textRows(headline, 68, headTop, head.size, head.step, "heavy", "#fff")}
  <line x1="68" y1="512" x2="1132" y2="512" stroke="${CARD_CRIMSON}" stroke-width="8"/>
  ${heroShadow}
  <text x="68" y="700" class="heavy" font-size="${heroSize}" fill="#fff">${value}</text>
  ${unit ? `<text x="74" y="778" class="label" font-size="${Math.min(40, Math.floor(1058 / Math.max(1, unit.length * 0.62)))}" fill="${CARD_GREEN}">${unit}</text>` : ""}
  <text x="74" y="842" class="label" font-size="${Math.min(30, Math.floor(1058 / Math.max(1, spec.period.length * 0.62)))}" fill="#fff" opacity="0.85">${xml(abbreviateCurrency(spec.period))}</text>
  ${comparison}
  ${textRows(explanation, 68, explTop + expl.size, expl.size, expl.step, "body", "#F2F3F2")}
  <line x1="68" y1="1216" x2="1132" y2="1216" stroke="#fff" stroke-opacity="0.25" stroke-width="2"/>
  ${textRows(source, 68, 1240 + src.size, src.size, src.step, "label", "#fff")}
  <text x="68" y="1340" class="body" font-size="21" fill="#fff" opacity="0.75">${xml(new Date(spec.eventAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }))}</text>
  <rect y="1370" width="${W}" height="46" fill="${CARD_CRIMSON}"/><text x="600" y="1399" text-anchor="middle" class="label" font-size="22" fill="#fff">Mwenendo  |  mwenendoafrica.business</text>
  </svg>`;
  return svg;
}

/**
 * Data Cards are standalone, but when the filed intelligence also produced a
 * published article we attach the usual short link so the detail is one tap
 * away. Mapping: card → intelligence → lead → published post → short URL.
 * Returns null when there is no corresponding article (card stays standalone).
 */
export async function resolveDataCardArticleLink(
  db: { from: (table: string) => any },
  dataCardId: string,
): Promise<{ url: string; slug: string; postId: string } | null> {
  const { data: card } = await db
    .from("newsroom_data_cards")
    .select("intelligence_id")
    .eq("id", dataCardId)
    .maybeSingle();
  const intelligenceId = card?.intelligence_id as string | null | undefined;
  if (!intelligenceId) return null;
  const { data: intel } = await db
    .from("newsroom_intelligence")
    .select("lead_id")
    .eq("id", intelligenceId)
    .maybeSingle();
  const leadId = intel?.lead_id as string | null | undefined;
  if (!leadId) return null;
  const { data: lead } = await db
    .from("newsroom_leads")
    .select("post_id")
    .eq("id", leadId)
    .maybeSingle();
  const postId = lead?.post_id as string | null | undefined;
  if (!postId) return null;
  const { data: post } = await db
    .from("news_posts")
    .select("id, slug")
    .eq("id", postId)
    .eq("status", "published")
    .maybeSingle();
  const slug = post?.slug as string | null | undefined;
  if (!post?.id || !slug) return null;
  const { articleUrlForSlug } = await import("./publish-guard.server");
  const destination = articleUrlForSlug(slug);
  if (!destination) return null;
  const { distributionUrlFor } = await import("@/lib/shortlink.server");
  const url = await distributionUrlFor({
    destinationUrl: destination,
    articleId: String(post.id),
    slug,
    platform: null,
  });
  return { url, slug, postId: String(post.id) };
}
