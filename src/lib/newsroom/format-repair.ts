// Mwenendo — deterministic link and markdown repair for article bodies.
//
// Fixes the mess that leaks in from roundups and pasted copy: raw URLs, signed
// storage links, URLs broken across lines, over-long anchor text, duplicated
// anchors and stray punctuation before images. No AI, no cost.

import { formatArticleBody } from "./format";
import { cleanNewsMediaUrl } from "./media-url";
import { isOwnLink } from "./own-links";

const STORAGE_HOST = /firebasestorage\.googleapis\.com\/v0\/b\//i;

/** Strip signing tokens and tracking noise from a URL. */
export function cleanUrl(url: string): string {
  let u = url.trim().replace(/^<|>$/g, "");
  u = u.replace(/[).,;]+$/, "");
  try {
    const parsed = new URL(u);
    for (const k of [...parsed.searchParams.keys()]) {
      if (/^(token|utm_[a-z]+|fbclid|gclid|ref|ref_src)$/i.test(k)) parsed.searchParams.delete(k);
    }
    if (STORAGE_HOST.test(parsed.href)) {
      parsed.search = "";
      return cleanNewsMediaUrl(parsed.toString());
    }
    return parsed.toString();
  } catch {
    return u;
  }
}

/** Publisher-ish label for a URL, used when anchor text is unusable. */
function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").split(".")[0];
  } catch {
    return "source";
  }
}

const SLUG_STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "in",
  "on",
  "to",
  "for",
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "what",
  "why",
  "how",
  "news",
]);

/**
 * A relevant anchor built from the destination: the meaningful words of the
 * final path segment, falling back to the publisher name.
 */
export function anchorFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const slug = u.pathname.split("/").filter(Boolean).pop() ?? "";
    const words = slug
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .split(/[-_]+/)
      .filter((w) => w.length > 1 && !SLUG_STOP.has(w.toLowerCase()) && !/^\d+$/.test(w));
    if (words.length) {
      const pick = words.slice(0, 3).join(" ");
      return pick.charAt(0).toUpperCase() + pick.slice(1);
    }
  } catch {
    /* fall through */
  }
  return hostLabel(url);
}

/** House rule: an inline anchor is never longer than three words. */
export function shortAnchor(text: string, url: string): string {
  const clean = normaliseAnchorText(text);
  if (!clean || /^https?:\/\//i.test(clean)) return hostLabel(url);
  return clean.split(" ").filter(Boolean).slice(0, 3).join(" ");
}

function normaliseAnchorText(text: string): string {
  return text
    .replace(/^\s*(EXCLUSIVE|BREAKING|UPDATE|ANALYSIS|OPINION|LIVE)\s*[:\-]\s*/i, "")
    .replace(/[#*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Internal Mwenendo links may carry a longer, more descriptive anchor. */
function anchorWordLimit(url: string): number {
  return isOwnLink(url) ? 6 : 3;
}

/**
 * House rule: outbound anchors stay short (three words); internal Mwenendo
 * anchors may run to six words so they can describe the destination. Extra
 * words are never deleted, they stay in the sentence as plain text.
 */
export function shortLink(text: string, url: string): string {
  const clean = normaliseAnchorText(text);
  if (!clean || /^https?:\/\//i.test(clean)) return `[${hostLabel(url)}](${url})`;
  const limit = anchorWordLimit(url);
  const words = clean.split(" ").filter(Boolean);
  // An anchor never ends on dangling punctuation such as ":" or ",".
  const anchor = words
    .slice(0, limit)
    .join(" ")
    .replace(/[\s:;,.\-]+$/, "");
  if (!anchor) return `[${hostLabel(url)}](${url})`;
  if (words.length <= limit) return `[${anchor}](${url})`;
  return `[${anchor}](${url}) ${words.slice(limit).join(" ")}`;
}

/**
 * Repair broken markdown links and media in an article body.
 * Idempotent and safe to run on already clean copy.
 */
export function repairArticleLinks(input: string): string {
  if (!input) return "";
  let out = input.replace(/\r\n?/g, "\n");

  // A link target that got broken across a line or paragraph break leaks half
  // a raw URL into the copy. Stitch the address back together first.
  out = out.replace(
    /\]\(\s*(https?:[^)]*?)\s*\)/g,
    (_m, url: string) => `](${url.replace(/\s+/g, "")})`,
  );

  // Internal Mwenendo links are always site-relative, so they stay clean and
  // are recognised as internal coverage links.
  out = out.replace(
    /\]\(\s*https?:\/\/(?:www\.)?mwenendo\.today(\/[^)\s]*)\)/gi,
    (_m, path: string) => `](${path})`,
  );

  // Truncated-anchor artefacts from source copy: "[Central Bank/](url)" or a
  // bare "Central Bank/)" leak the slash and bracket into prose. Restore the
  // clean words and keep the link where a real URL follows.
  out = out
    .replace(
      /\[([^\]()/]*?)\s*\/+\s*\]\((https?:[^)\s]+)\)/g,
      (_m, t: string, u: string) => `[${t.trim()}](${u})`,
    )
    .replace(/\[([^\]()/]*?)\s*\/+\s*\]/g, "$1")
    .replace(/\[([^\]()/]*?)\s*\/+\s*\)/g, "$1")
    .replace(/(?<![/:.])\b([A-Za-z][A-Za-z .&'-]*?)\s*\/+\)(?=[\s,.;:]|$)/g, "$1")
    .replace(/\s+\/\)(?=[\s,.;:]|$)/g, "");

  // A URL that got wrapped across a line break inside a markdown target. A URL
  // never contains raw spaces, so stop there and let the truncated-link repair
  // below handle genuinely broken targets.
  out = out.replace(
    /\(\s*<?\s*(https?:[^ \t)]*?)\s*>?\s*\)/g,
    (_m, url: string) => `(${cleanUrl(url.replace(/\s*\n\s*/g, ""))})`,
  );

  // "!\n\n[caption](image-url)" -> a proper image block.
  out = out.replace(
    /!\s*\n+\s*\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_m, alt: string, url: string) =>
      `\n\n![${alt.replace(/\s*\([^)]*\)\s*$/, "").trim() || "Article image"}](${cleanUrl(url)})\n\n`,
  );

  // Image markdown: clean the URL, keep the alt text.
  out = out.replace(
    /!\[([^\]]*)\]\(\s*<?([^)<>\s]+)>?\s*\)/g,
    (_m, alt: string, url: string) => `![${alt.trim() || "Article image"}](${cleanUrl(url)})`,
  );

  // A storage/media URL sitting in a text link becomes an image, never a link.
  out = out.replace(
    /(?<!!)\[([^\]]*)\]\(\s*<?([^)<>\s]+)>?\s*\)/g,
    (_m, text: string, url: string) => {
      const href = cleanUrl(url);
      if (STORAGE_HOST.test(href) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(href)) {
        return `\n\n![${shortAnchor(text, href)}](${href})\n\n`;
      }
      return shortLink(text, href);
    },
  );

  // Truncated or unclosed markdown links "[text](https://...broken" (URL ends
  // at whitespace or end of input, with no closing paren) must never render as
  // raw markdown. Close and clean them. A URL only counts as truncated when it
  // is genuinely cut off, so well-formed links are never touched.
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^\s)<>"']+)(?=\s|$)/g,
    (m, text: string, url: string) => {
      const href = cleanUrl(url);
      try {
        new URL(href);
        return shortLink(text, href);
      } catch {
        return text; // unusable URL: keep the words, drop the link
      }
    },
  );

  // Reference-style raw links: a quoted headline (or plain sentence) followed by
  // a bare URL in square brackets, e.g. "Some Story Title" [https://...].
  // The quoted words become the anchor; the raw URL never reaches the reader.
  out = out.replace(
    /(["“”'])([^"“”']{4,160})(["“”'])\s*\[\s*(https?:[^\]\s]+)\s*\]/g,
    (_m, q1: string, title: string, q2: string, url: string) =>
      `${q1}${shortLink(title, cleanUrl(url))}${q2}`,
  );

  // Any other bare URL wrapped in square brackets gets a meaningful anchor
  // derived from the destination itself.
  out = out.replace(/\[\s*(https?:[^\]\s]+)\s*\]/g, (_m, url: string) => {
    const href = cleanUrl(url);
    return `[${anchorFromUrl(href)}](${href})`;
  });

  // Bare URLs in prose become a short publisher anchor. A URL that already
  // sits inside a markdown target "](...)" is left alone.
  out = out.replace(
    /(^|[\s(])((?:https?:\/\/)[^\s)<>\]]+)/g,
    (m, pre: string, url: string, at: number) => {
      if (pre === "(" && at > 0 && out[at - 1] === "]") return m;

      const href = cleanUrl(url);
      if (STORAGE_HOST.test(href) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(href)) {
        return `${pre}\n\n![Article image](${href})\n\n`;
      }
      return `${pre}[${hostLabel(href)}](${href})`;
    },
  );

  // Never link the same destination twice inside one paragraph.
  out = out
    .split(/\n{2,}/)
    .map((block) => {
      if (/^\s*#/.test(block)) return block;
      const seen = new Set<string>();
      return block.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (m, text: string, url: string) => {
        if (seen.has(url)) return text;
        seen.add(url);
        return m;
      });
    })
    .join("\n\n");

  // Tidy stray artefacts left behind.
  out = out
    .replace(/\u2014/g, ", ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n");

  return formatArticleBody(out);
}

/** True when the body still shows raw links, tokens or wall-of-text copy. */
export function needsDeepRewrite(body: string): boolean {
  if (!body.trim()) return false;
  if (/token=/i.test(body)) return true;
  if (/(^|[\s[(<])https?:\/\//.test(body.replace(/\]\((https?:[^)]*)\)/g, ""))) return true;
  if (/\[[^\]]{40,}\]\(/.test(body)) return true;
  const paras = body.split(/\n{2,}/);
  if (paras.some((p) => !/^\s*[#>\-*!|]/.test(p) && p.length > 700)) return true;
  if (paras.length <= 2 && body.length > 900) return true;
  return false;
}
