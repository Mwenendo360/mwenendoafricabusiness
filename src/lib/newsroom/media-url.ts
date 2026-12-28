// Mwenendo, clean public URLs for newsroom media.
//
// The news-media bucket is private, so raw storage links carry a signing
// token. A token has no business inside an article body: it is ugly, it
// leaks internals and it expires. Every image we publish is addressed
// through a stable proxy path instead, and the signature is minted
// server-side at request time.

import { NEWS_SITE_ORIGIN } from "@/lib/social-url";

export const NEWS_MEDIA_BUCKET = "news-media";
const PROXY_PREFIX = "/api/public/news-image/";
/** owner-uid / one or more folders / file-name */
const PATH_RE = /^(?:[A-Za-z0-9_-]{6,128})(?:\/[A-Za-z0-9._-]+){1,3}\/[A-Za-z0-9._-]+$/;

function toBase64Url(input: string): string {
  const b64 = typeof btoa === "function" ? btoa(input) : Buffer.from(input).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeNewsMediaKey(raw: string): string | null {
  try {
    const clean = raw.replace(/\.(png|jpe?g|webp|gif|svg)$/i, "");
    const b64 = clean.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const path =
      typeof atob === "function"
        ? atob(b64 + pad)
        : Buffer.from(b64 + pad, "base64").toString("utf8");
    return PATH_RE.test(path) ? path : null;
  } catch {
    return null;
  }
}

/**
 * True when a URL points at an already-composed Mwenendo preview (a finished
 * collage or card). These must never be reused as the photograph inside a new
 * collage: the old headline panel would be baked into the new picture side.
 */
export function isComposedPreviewUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, "http://local");
    const path = parsed.pathname.startsWith(PROXY_PREFIX)
      ? (decodeNewsMediaKey(decodeURIComponent(parsed.pathname.slice(PROXY_PREFIX.length))) ??
        parsed.pathname)
      : parsed.pathname;
    return /(collage|card)-\d+\.svg$/i.test(path) || /\.svg$/i.test(path);
  } catch {
    return /(collage|card)-\d+\.svg$/i.test(url);
  }
}

/** Stable, token-free public URL for a file inside the news-media bucket. */
export function newsMediaUrl(path: string): string {
  return `${NEWS_SITE_ORIGIN}${PROXY_PREFIX}${toBase64Url(path)}`;
}

/**
 * Render our proxy images through the app's current origin. This keeps newsroom
 * previews working before the public domain is deployed, without changing the
 * canonical URL stored on the article.
 */
export function displayNewsMediaUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname.startsWith(PROXY_PREFIX) ? `${parsed.pathname}${parsed.search}` : url;
  } catch {
    return url;
  }
}

/**
 * Address that saves a stored file to the editor's machine under a readable
 * name. The proxy answers it with a "save this file" instruction; a plain
 * download link cannot, because the file itself is served from another address.
 */
export function newsMediaDownloadUrl(url: string, title: string, fallback = "mwenendo"): string {
  const shown = displayNewsMediaUrl(url);
  const bare = shown.split(/[?#]/)[0] ?? shown;
  if (!bare.startsWith(PROXY_PREFIX)) return shown;
  const path = decodeNewsMediaKey(decodeURIComponent(bare.slice(PROXY_PREFIX.length)));
  if (!path) return shown;
  const ext = path.match(/\.([A-Za-z0-9]{2,5})$/)?.[1]?.toLowerCase();
  const stem =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || fallback;
  return `${bare}?download=${stem}${ext ? `.${ext}` : ""}`;
}

/**
 * Rewrite a raw Firebase Storage object URL for the news-media bucket into
 * the clean proxy URL. Anything else is returned untouched.
 */
export function cleanNewsMediaUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed.startsWith(PROXY_PREFIX)) {
    return `${NEWS_SITE_ORIGIN}${trimmed}`;
  }
  try {
    const u = new URL(trimmed);
    const fbMatch = u.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/);
    if (!fbMatch) return trimmed;
    const path = decodeURIComponent(fbMatch[1]!).replace(/^\/+/, "");
    return PATH_RE.test(path) ? newsMediaUrl(path) : trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * The picture link previews should use for a story: our own covers go through
 * the share-image address, which serves a 1200x630 JPEG (the stored cover is an
 * SVG that social networks do not draw). Any other https picture is used as is.
 */
export function shareImageUrl(
  cover: string | null | undefined,
): { url: string; sized: boolean } | null {
  if (!cover) return null;
  try {
    const parsed = new URL(cover);
    if (parsed.protocol !== "https:") return null;
    if (parsed.pathname.startsWith(PROXY_PREFIX)) {
      const key = parsed.pathname
        .slice(PROXY_PREFIX.length)
        .replace(/\.(png|jpe?g|webp|gif|svg)$/i, "");
      if (!decodeNewsMediaKey(key)) return null;
      return { url: `${NEWS_SITE_ORIGIN}/api/public/share-image/${key}.jpg`, sized: true };
    }
    return /\.svg(\?|#|$)/i.test(parsed.pathname) ? null : { url: cover, sized: false };
  } catch {
    return null;
  }
}
