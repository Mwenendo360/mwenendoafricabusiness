// Resolve Google News aggregator links to the publisher's real article URL.
//
// Google News RSS no longer exposes the destination URL: <link> is an opaque
// /rss/articles/<id> token and <source url="..."> only gives the publisher's
// homepage. Without resolution every harvested item looks like a homepage, so
// the roundup discarded all of it and reported "not enough live coverage".
//
// The article page carries a short-lived signature that Google's own
// "garturlreq" endpoint exchanges for the destination URL. Results are cached
// in memory for the life of the worker, and every failure degrades to null so
// callers simply skip the item.

const CACHE = new Map<string, string | null>();
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export function isGoogleNewsLink(url: string): boolean {
  return /^https?:\/\/news\.google\.com\/(rss\/)?articles\//i.test(url ?? "");
}

function articleId(url: string): string | null {
  const m = /\/articles\/([^?#/]+)/i.exec(url ?? "");
  return m ? m[1]! : null;
}

async function get(url: string, ms: number): Promise<Response | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Publisher URL behind a Google News link, or null when it cannot be resolved. */
export async function resolveGoogleNewsUrl(url: string, timeoutMs = 8_000): Promise<string | null> {
  if (!isGoogleNewsLink(url)) return url || null;
  const id = articleId(url);
  if (!id) return null;
  if (CACHE.has(id)) return CACHE.get(id) ?? null;

  let resolved: string | null = null;
  try {
    // The signature only appears on the /rss/articles/ page; the short
    // /articles/ path serves a shell without it, which broke every resolution.
    const page = await get(
      `https://news.google.com/rss/articles/${id}?hl=en-US&gl=US&ceid=US:en`,
      timeoutMs,
    );
    const html = page && page.ok ? await page.text() : "";
    const sig = /data-n-a-sg="([^"]+)"/.exec(html)?.[1];
    const ts = /data-n-a-ts="([^"]+)"/.exec(html)?.[1];
    if (sig && ts) {
      const inner = JSON.stringify([
        "garturlreq",
        [
          [
            "en-US",
            "US",
            ["FINANCE_TOP_INDICES", "WEB_TEST_1_0_0"],
            null,
            null,
            1,
            1,
            "US:en",
            null,
            180,
            null,
            null,
            null,
            null,
            null,
            0,
            null,
            null,
            [1608992183, 723341000],
          ],
          "en-US",
          "US",
          1,
          [2, 3, 4, 8],
          1,
          0,
          "655000234",
          0,
          0,
          null,
          0,
        ],
        id,
        Number(ts),
        sig,
      ]);
      const body = new URLSearchParams({
        "f.req": JSON.stringify([[["Fbv4je", inner, null, "generic"]]]),
      });
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await fetch(
          "https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je",
          {
            method: "POST",
            headers: {
              "User-Agent": UA,
              "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            },
            body,
            signal: ctrl.signal,
          },
        );
        const text = r.ok ? await r.text() : "";
        const hit = /https?:\/\/(?!news\.google\.com)[^\\"]+/.exec(text)?.[0];
        if (hit)
          resolved = hit
            .replace(/\\u003d/g, "=")
            .replace(/\\u0026/g, "&")
            .trim();
      } finally {
        clearTimeout(t);
      }
    }
  } catch {
    resolved = null;
  }

  CACHE.set(id, resolved);
  return resolved;
}

/** Resolve a batch of links with bounded concurrency; unresolved links stay null. */
export async function resolveGoogleNewsUrls(
  urls: string[],
  opts: { concurrency?: number; timeoutMs?: number; deadline?: number } = {},
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const queue = Array.from(new Set(urls.filter(Boolean)));
  const workers = Math.max(1, Math.min(opts.concurrency ?? 6, 10));
  let i = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (i < queue.length) {
        const url = queue[i++]!;
        if (opts.deadline && Date.now() > opts.deadline) {
          out.set(url, null);
          continue;
        }
        out.set(url, await resolveGoogleNewsUrl(url, opts.timeoutMs ?? 8_000));
      }
    }),
  );
  return out;
}
