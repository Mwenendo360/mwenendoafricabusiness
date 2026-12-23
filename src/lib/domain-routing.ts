/**
 * Mwenendo domain handling.
 *   Canonical   -> https://mwenendo.news (clean URLs, no /news prefix)
 *   Legacy      -> mwenendo.today, www.mwenendo.today, www.mwenendo.news:
 *                  one 301 hop straight to the exact clean URL.
 *   Short links -> go.mwenendo.news/<code> (legacy go.mwenendo.today) and bare codes on the news host.
 *
 * Preview / Firebase App Hosting / localhost hosts are untouched (no redirects) so
 * development keeps working on a single origin.
 */
import { CANONICAL_ORIGIN, internalToPublic } from "./clean-urls";

export const NEWS_HOST = "mwenendoafrica.business";
export const ALT_NEWS_HOST = "mwenendo.news";
/** Dedicated short-link host: go.mwenendo.news/<code>. */
export const SHORT_HOST = "go.mwenendo.news";
/** Short-link hosts served: the current one plus legacy aliases so old links keep working. */
const SHORT_HOSTS = new Set([SHORT_HOST, "go.mwenendo.today", "go.mwenendoafrica.business"]);

const LEGACY_HOSTS = new Set([
  "mwenendo.today",
  "www.mwenendo.today",
  "www.mwenendo.news",
  "www.mwenendoafrica.business",
]);
const NEWS_HOSTS = new Set([NEWS_HOST, ALT_NEWS_HOST, ...LEGACY_HOSTS]);

/** Paths that must never be redirected: RPC, APIs, build assets. */
function isInfrastructurePath(pathname: string) {
  return (
    pathname.startsWith("/_serverFn") ||
    pathname.startsWith("/_build") ||
    pathname.startsWith("/@") ||
    pathname.startsWith("/node_modules") ||
    pathname.startsWith("/assets") ||
    pathname.startsWith("/api/")
  );
}

/** Map any legacy path to its final clean path (one step, no chains). */
export function cleanPathFor(pathname: string): string {
  let p = internalToPublic(pathname);
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

/** Rewrites any Mwenendo URL (old domain, /news prefix) to its canonical form. */
export function toCanonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (!NEWS_HOSTS.has(u.host.toLowerCase())) return raw;
    return `${CANONICAL_ORIGIN}${cleanPathFor(u.pathname)}${u.search}${u.hash}`;
  } catch {
    return raw;
  }
}

/** Returns the absolute URL to 301 to, or null to serve normally. */
export function resolveDomainRedirect(requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  const host = url.host.toLowerCase();
  const path = url.pathname;
  if (!NEWS_HOSTS.has(host)) return null;
  if (isInfrastructurePath(path)) return null;

  const clean = cleanPathFor(path);
  // Legacy and www hosts: one hop to the canonical domain.
  if (LEGACY_HOSTS.has(host)) {
    const targetOrigin = host.includes("mwenendoafrica.business")
      ? "https://mwenendoafrica.business"
      : CANONICAL_ORIGIN;
    return `${targetOrigin}${clean}${url.search}`;
  }
  // News host still carrying /news or a trailing slash: one hop to clean on the same origin.
  if (clean !== path) return `${url.origin}${clean}${url.search}`;
  return null;
}

/** Single-segment paths on the news domain that are real pages, never codes. */
const RESERVED_SEGMENTS = new Set([
  "news",
  "newsroom",
  "mcp",
  "about",
  "auth",
  "admin",
  "contact",
  "privacy",
  "terms",
  "editorial-policy",
  "corrections",
  "advertise",
  "tv",
  "category",
  "reset-password",
]);

/**
 * Short-link host handling. go.mwenendo.news/<code> is served internally by
 * the /api/public/s/<code> redirect endpoint; the bare host goes to Mwenendo.
 * On the news host, a bare single word may be a code OR an article slug, so
 * the caller must confirm the code exists before using this path.
 */
export function resolveShortLinkPath(requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  const host = url.host.toLowerCase();
  const isShortHost = SHORT_HOSTS.has(host);
  if (!isShortHost && host !== NEWS_HOST) return null;
  const code = url.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!code) return isShortHost ? "/news" : null;
  if (!/^[A-Za-z0-9]{3,16}$/.test(code)) return null;
  if (!isShortHost && RESERVED_SEGMENTS.has(code.toLowerCase())) return null;
  return `/api/public/s/${code}`;
}

export function isShortHostUrl(requestUrl: string) {
  try {
    return SHORT_HOSTS.has(new URL(requestUrl).host.toLowerCase());
  } catch {
    return false;
  }
}
