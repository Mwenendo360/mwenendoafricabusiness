import { createPublicCache, edgeStore } from "./cache.server";
import { publicPageRequest, publicPageHeaders, RETAIN_MS } from "./cache-policy";

type HtmlCopy = { body: string; headers: [string, string][] };
const pages = createPublicCache({ store: edgeStore(), timeoutMs: 10_000, maxEntries: 100 });

/** Explicit cache lookup: HTTP stale-if-error headers alone cannot protect SSR. */
export async function servePublicPage(
  request: Request,
  render: () => Promise<Response>,
): Promise<Response> {
  if (!publicPageRequest(request)) return publicPageHeaders(request, await render());
  let liveResponse: Response | undefined;
  const result = await pages.read<HtmlCopy | undefined>(
    `html:${request.url}`,
    async () => {
      const response = publicPageHeaders(request, await render());
      liveResponse = response;
      if (
        response.status !== 200 ||
        !response.headers.get("content-type")?.includes("text/html") ||
        response.headers.has("set-cookie") ||
        response.headers.has("x-mwenendo-fallback")
      ) {
        throw new Error("Do not overwrite the last-good page with an error or partial page");
      }
      const body = await response.clone().text();
      return { body, headers: [...response.headers.entries()] };
    },
    () => undefined,
    () => undefined,
  );
  if (!result.value) return liveResponse ?? (await render());
  const headers = new Headers(result.value.headers);
  headers.set("x-mwenendo-page-cache", result.source);
  if (result.source === "stale") {
    headers.set("cache-control", "public, max-age=0, must-revalidate");
    headers.set("warning", '110 - "Serving a saved public page"');
  }
  // Never extend retention by rewriting saved pages after an origin failure.
  headers.set("x-mwenendo-cache-retention", String(RETAIN_MS / 1000));
  return new Response(request.method === "HEAD" ? null : result.value.body, {
    status: 200,
    headers,
  });
}

export function clearPublicPagesCache(): void {
  pages.clear();
}
