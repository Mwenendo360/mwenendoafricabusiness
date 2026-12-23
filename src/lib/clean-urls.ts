/**
 * Clean public URLs for Mwenendo (browser-safe).
 *
 * Route files still live under the internal /news subtree. Readers and
 * crawlers only ever see the clean form:
 *   internal /news            <-> public /
 *   internal /news/{rest}     <-> public /{rest}
 * Everything else (newsroom, admin, auth, APIs, files) is the same in both.
 */
export const CANONICAL_ORIGIN =
  (typeof process !== "undefined" && process.env?.["CANONICAL_ORIGIN"]) ||
  (typeof window !== "undefined" && window.location.hostname.includes("mwenendoafrica.business")
    ? "https://mwenendoafrica.business"
    : "https://mwenendo.news");

/** First path segments that are never article slugs. */
const PASSTHROUGH = new Set([
  "news",
  "newsroom",
  "admin",
  "auth",
  "reset-password",
  "api",
  "mcp",
  "mcp-public",
  "_serverFn",
  "_build",
  "assets",
  "src",
  "node_modules",
  ".well-known",
]);

function firstSegment(pathname: string) {
  return pathname.replace(/^\/+/, "").split("/")[0] ?? "";
}

/** True when a public path must be served exactly as-is. */
export function isPassthroughPath(pathname: string) {
  const seg = firstSegment(pathname);
  if (!seg) return false;
  if (seg.startsWith("@") || seg.startsWith("~")) return true;
  if (/\.[a-z0-9]+$/i.test(pathname)) return true; // files: sitemap.xml, robots.txt, images
  return PASSTHROUGH.has(seg);
}

/** Public clean path -> internal route path. */
export function publicToInternal(pathname: string): string {
  if (pathname === "/" || pathname === "") return "/news";
  if (isPassthroughPath(pathname)) return pathname;
  return `/news${pathname}`;
}

/** Internal route path -> public clean path. */
export function internalToPublic(pathname: string): string {
  if (pathname === "/news" || pathname === "/news/") return "/";
  if (pathname.startsWith("/news/")) return pathname.slice(5);
  return pathname;
}
