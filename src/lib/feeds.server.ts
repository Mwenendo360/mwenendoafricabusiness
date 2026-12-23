// RSS and Google News sitemap for news listing sites. Server-only.
// Rows come from the public API helpers, so only published, public,
// past-dated stories can ever appear in a feed.
import { NEWS_CATEGORIES } from "@/lib/news-categories";
import { listArticles, resolveCategory, SITE, type ListParams } from "@/lib/public-api.server";

export type FeedItem = {
  headline: string;
  url: string;
  summary: string | null;
  category_label: string;
  author: string;
  published_at: string | null;
  updated_at: string | null;
  image_url: string | null;
  tags: string[];
};

export const FEED_HEADERS = {
  "Cache-Control":
    "public, max-age=300, s-maxage=600, stale-while-revalidate=3600, stale-if-error=86400",
  "X-Robots-Tag": "noindex",
} as const;

export function xmlEscape(value: string): string {
  return (
    value
      // Characters XML 1.0 forbids would make the whole feed unreadable.
      .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

function imageMime(url: string): string {
  const ext = url.split("?")[0]?.split(".").pop()?.toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

export function buildRssXml(
  items: FeedItem[],
  opts: { title: string; description: string; selfUrl: string; link: string },
): string {
  const newest = items.find((i) => i.published_at)?.published_at;
  const entries = items.map((i) => {
    const lines = [
      "    <item>",
      `      <title>${xmlEscape(i.headline)}</title>`,
      `      <link>${xmlEscape(i.url)}</link>`,
      `      <guid isPermaLink="true">${xmlEscape(i.url)}</guid>`,
      i.published_at ? `      <pubDate>${new Date(i.published_at).toUTCString()}</pubDate>` : null,
      i.summary ? `      <description>${xmlEscape(i.summary)}</description>` : null,
      `      <dc:creator>${xmlEscape(i.author)}</dc:creator>`,
      `      <category>${xmlEscape(i.category_label)}</category>`,
      i.image_url && /^https:\/\//.test(i.image_url)
        ? `      <media:content url="${xmlEscape(i.image_url)}" medium="image" type="${imageMime(i.image_url)}" />`
        : null,
      "    </item>",
    ];
    return lines.filter(Boolean).join("\n");
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">`,
    "  <channel>",
    `    <title>${xmlEscape(opts.title)}</title>`,
    `    <link>${xmlEscape(opts.link)}</link>`,
    `    <description>${xmlEscape(opts.description)}</description>`,
    "    <language>en-GB</language>",
    `    <atom:link href="${xmlEscape(opts.selfUrl)}" rel="self" type="application/rss+xml" />`,
    newest ? `    <lastBuildDate>${new Date(newest).toUTCString()}</lastBuildDate>` : null,
    ...entries,
    "  </channel>",
    "</rss>",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Google News sitemap: stories from the last two days only, as Google requires. */
export function buildNewsSitemapXml(items: FeedItem[], now = Date.now()): string {
  const cutoff = now - 48 * 3600_000;
  const urls = items
    .filter((i) => i.published_at && new Date(i.published_at).getTime() >= cutoff)
    .map((i) =>
      [
        "  <url>",
        `    <loc>${xmlEscape(i.url)}</loc>`,
        "    <news:news>",
        "      <news:publication>",
        "        <news:name>Mwenendo</news:name>",
        "        <news:language>en</news:language>",
        "      </news:publication>",
        `      <news:publication_date>${new Date(i.published_at as string).toISOString()}</news:publication_date>`,
        `      <news:title>${xmlEscape(i.headline)}</news:title>`,
        "    </news:news>",
        "  </url>",
      ].join("\n"),
    );
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">`,
    ...urls,
    `</urlset>`,
  ].join("\n");
}

function xml(body: string, type: string): Response {
  return new Response(body, {
    headers: { "Content-Type": `${type}; charset=utf-8`, ...FEED_HEADERS },
  });
}

// A paused or failing database must not hand aggregators an empty feed to
// cache: ask them to come back instead.
function unavailable(): Response {
  return new Response("Feed temporarily unavailable.", {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": "600",
      "Cache-Control": "no-store",
    },
  });
}

export async function rssResponse(request: Request): Promise<Response> {
  const requested = new URL(request.url).searchParams.get("category")?.trim() ?? "";
  const category = requested ? resolveCategory(requested) : null;
  if (requested && !category)
    return new Response("Unknown category.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  try {
    const params: ListParams = { limit: 50, page: 1, ...(category ? { category } : {}) };
    const r = await listArticles(params);
    if ("error" in r && r.error) return unavailable();
    const label = category ? NEWS_CATEGORIES.find((c) => c.slug === category)?.label : null;
    return xml(
      buildRssXml((r.data?.articles ?? []) as FeedItem[], {
        title: label ? `Mwenendo: ${label}` : "Mwenendo: Kenya and Africa business news",
        description: label
          ? `Latest ${label} stories from Mwenendo.`
          : "Independent business, markets, economy and current affairs reporting from Kenya and across Africa.",
        selfUrl: category ? `${SITE}/rss.xml?category=${category}` : `${SITE}/rss.xml`,
        link: category ? `${SITE}/category/${category}` : `${SITE}/`,
      }),
      "application/rss+xml",
    );
  } catch (e) {
    console.error("rss feed", e instanceof Error ? e.message : e);
    return unavailable();
  }
}

export async function newsSitemapResponse(): Promise<Response> {
  try {
    const from = new Date(Date.now() - 48 * 3600_000).toISOString();
    const r = await listArticles({ limit: 500, page: 1, from });
    if ("error" in r && r.error) return unavailable();
    return xml(buildNewsSitemapXml((r.data?.articles ?? []) as FeedItem[]), "application/xml");
  } catch (e) {
    console.error("news sitemap", e instanceof Error ? e.message : e);
    return unavailable();
  }
}
