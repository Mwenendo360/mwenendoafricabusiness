import { internalToPublic, isPassthroughPath } from "../clean-urls";

export const PUBLIC_CACHE_CONTROL =
  "public, max-age=60, s-maxage=300, stale-while-revalidate=86400, stale-if-error=604800";
export const FRESH_MS = 300_000;
export const RETAIN_MS = 604_800_000;
export const LIVE_TIMEOUT_MS = 3_000;
export const RETRY_MS = 30_000;

/** Never cache application screens, RPC, authenticated requests or previews. */
export function publicPageRequest(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (request.headers.has("authorization") || request.headers.has("cookie")) return false;
  if (!request.headers.get("accept")?.includes("text/html")) return false;
  const url = new URL(request.url);
  const path = internalToPublic(url.pathname);
  if (path === "/tv" || isPassthroughPath(path)) return false;
  if (url.searchParams.has("preview") || url.searchParams.has("token")) return false;
  return path === "/" || /^\/(?:category\/)?[a-z0-9-]+(?:\/[a-z0-9-]+)?\/?$/.test(path);
}

export function publicPageHeaders(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  const eligible =
    publicPageRequest(request) &&
    response.status === 200 &&
    headers.get("content-type")?.includes("text/html") &&
    !headers.has("set-cookie") &&
    !headers.has("x-mwenendo-fallback");
  if (eligible) {
    headers.set("cache-control", PUBLIC_CACHE_CONTROL);
    // A personalised request must never receive an anonymous shared variant.
    headers.set(
      "vary",
      [
        ...new Set([
          ...(headers.get("vary") ?? "")
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          "Cookie",
          "Authorization",
          "Accept",
        ]),
      ].join(", "),
    );
  } else if (
    headers.has("x-mwenendo-fallback") ||
    request.headers.has("authorization") ||
    request.headers.has("cookie")
  ) {
    headers.set("cache-control", "private, no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
