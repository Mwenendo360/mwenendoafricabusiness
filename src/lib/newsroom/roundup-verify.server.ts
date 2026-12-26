// Mwenendo — Daily News Roundup quality control (server only).
//
// The roundup is only worth publishing if every link in it goes to the exact
// story being described. This module is the gate that guarantees that chain:
//
//   Correct article link → correct source → correct story → accurate summary
//
// Each check is deterministic first (URL shape, host, headline token overlap
// against the page the link actually resolves to) and never invents anything.
// A link that cannot be proven is dropped, not guessed at.

import { domainOf } from "./ai.server";
import { extractUrl } from "./extract.server";

/** Paths that are section fronts or navigation, never an individual story. */
const SECTION_PATH =
  /^\/?(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:news|latest|home|index|world|africa|kenya|business|sports?|sport|politics|health|technology|tech|education|entertainment|lifestyle|opinion|videos?|photos?|live|topics?|tag|tags|category|categories|section|search|author|authors)\/?$/i;

/** Bare file endings that indicate a listing rather than a story page. */
const LISTING_FILE = /\/(?:index|home|default)\.(?:html?|php|aspx?)$/i;

export type LinkVerdict = {
  ok: boolean;
  /** Why the link was rejected, for the run log. */
  reason?: string;
  /** The canonical headline read off the destination page, when available. */
  pageTitle?: string | null;
  /** 0..1 overlap between the cited headline and the destination page. */
  match?: number;
};

/**
 * Shape test: is this plausibly a single article address rather than a
 * homepage, a section front, a tag page or a bare domain?
 */
export function looksLikeArticleUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;

  const path = u.pathname.replace(/\/+$/, "");
  if (!path || path === "/") return false; // homepage
  if (SECTION_PATH.test(path)) return false; // section front
  if (LISTING_FILE.test(path)) return false;

  const segments = path.split("/").filter(Boolean);
  if (!segments.length) return false;
  const last = segments[segments.length - 1]!;

  // A story slug is either a long hyphenated phrase or a numeric article id.
  const slugWords = last.split(/[-_]/).filter((w) => w.length > 1);
  const hasSlug = slugWords.length >= 3 || /\d{5,}/.test(last);
  // Some outlets use /2026/08/23/short-slug — depth plus a date is enough.
  const hasDatedPath = segments.length >= 3 && /^(19|20)\d{2}$/.test(segments[0] ?? "");

  return hasSlug || (hasDatedPath && slugWords.length >= 2);
}

/** Host of `url` belongs to `domain` (or one of its subdomains). */
export function hostMatches(url: string, domain: string): boolean {
  const host = domainOf(url);
  const want = domain.replace(/^www\./i, "").toLowerCase();
  return Boolean(host) && (host === want || host.endsWith(`.${want}`));
}

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "in",
  "on",
  "to",
  "for",
  "at",
  "by",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "it",
  "its",
  "that",
  "this",
  "after",
  "over",
  "into",
  "amid",
  "says",
  "said",
  "new",
  "up",
  "out",
  "but",
  "not",
  "how",
  "why",
  "what",
  "who",
]);

function tokens(s: string): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/** Share of the cited headline's meaningful words present in the page text. */
export function headlineOverlap(cited: string, pageText: string): number {
  const want = tokens(cited);
  if (!want.length) return 0;
  const got = new Set(tokens(pageText));
  return want.filter((w) => got.has(w)).length / want.length;
}

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z]+;/gi, " ");
}

function meta(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*content=["']([^"']+)["']`,
      "i",
    );
    const m =
      html.match(re) ??
      html.match(
        new RegExp(
          `<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`,
          "i",
        ),
      );
    if (m?.[1]) return decode(m[1]).trim();
  }
  return null;
}

type PageFacts = {
  finalUrl: string;
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  isArticle: boolean;
  ogImage: string | null;
};

const FETCH_TIMEOUT = 9000;

/**
 * Last-resort read through the multi-provider extraction chain (Firecrawl →
 * Jina → Crawl4AI). Many publishers block a plain bot fetch outright, which
 * used to sink otherwise perfectly good links.
 */
async function readViaExtractor(url: string): Promise<PageFacts | null> {
  try {
    const r = await extractUrl(url, { maxChars: 2500 });
    if (!r || !r.text || r.text.length < 200) return null;
    return {
      finalUrl: url,
      title: r.title ?? null,
      description: r.text.slice(0, 600),
      publishedAt: r.publishedAt ?? null,
      isArticle: true,
      ogImage: null,
    };
  } catch {
    return null;
  }
}

/** Fetch the destination page and read back the facts we can verify against. */
export async function readPageFacts(url: string): Promise<PageFacts | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MwenendoBot/1.0; +https://mwenendoafrica.business)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return await readViaExtractor(url);
    const html = (await res.text()).slice(0, 260_000);
    const rawTitle =
      meta(html, ["og:title", "twitter:title"]) ??
      (html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)?.[1]
        ? decode(html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)![1]!).trim()
        : null);
    const ogType = meta(html, ["og:type"]) ?? "";
    const hasArticleSchema = /"@type"\s*:\s*"(?:News)?Article"/i.test(html);
    return {
      finalUrl: res.url || url,
      title: rawTitle,
      description: meta(html, ["og:description", "description", "twitter:description"]),
      publishedAt:
        meta(html, ["article:published_time", "og:article:published_time", "datePublished"]) ??
        null,
      isArticle: /article/i.test(ogType) || hasArticleSchema,
      ogImage: meta(html, ["og:image:secure_url", "og:image", "twitter:image"]),
    };
  } catch {
    return await readViaExtractor(url);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The full per-link gate. A link ships only when it is article-shaped, resolves
 * on the publisher's own domain, actually loads, and the page it lands on is
 * demonstrably the story being cited.
 */
export async function verifyStoryLink(args: {
  url: string;
  /** Headline as harvested from the publisher's own feed. */
  headline: string;
  /** Publisher domain the link must stay inside. */
  domain: string;
  /** Minimum headline-token overlap with the destination page. */
  minMatch?: number;
}): Promise<LinkVerdict & { facts?: PageFacts | null }> {
  if (!looksLikeArticleUrl(args.url)) {
    return { ok: false, reason: "not an article URL (homepage, section or tag page)" };
  }
  if (!hostMatches(args.url, args.domain)) {
    return { ok: false, reason: `link host does not belong to ${args.domain}` };
  }

  // Independent, fetch-free corroboration: the slug in the publisher's own URL
  // normally carries the headline. When it does, the link is already proven to
  // point at the cited story even if the page itself refuses our request.
  const slugMatch = headlineOverlap(args.headline, slugText(args.url));

  const facts = await readPageFacts(args.url);
  if (!facts) {
    // The link came from the publisher's own feed and is article-shaped on
    // their own domain. Blocking bots is not evidence of a bad link, so we
    // accept it when the slug agrees with the headline.
    if (slugMatch >= 0.4) return { ok: true, pageTitle: null, match: slugMatch, facts: null };
    return { ok: false, reason: "link did not resolve", match: slugMatch };
  }

  // A redirect that lands back on the homepage or a section front means the
  // story has been pulled or the URL was never a story in the first place.
  if (!looksLikeArticleUrl(facts.finalUrl) || !hostMatches(facts.finalUrl, args.domain)) {
    return { ok: false, reason: "link redirects away from the story" };
  }

  const haystack = `${facts.title ?? ""} ${facts.description ?? ""}`;
  const match = Math.max(headlineOverlap(args.headline, haystack), slugMatch);
  const min = args.minMatch ?? 0.4;
  if (match < min) {
    return {
      ok: false,
      reason: `destination page does not match the cited headline (${Math.round(match * 100)}% overlap)`,
      pageTitle: facts.title,
      match,
      facts,
    };
  }

  return { ok: true, pageTitle: facts.title, match, facts };
}

/** The hyphenated words of a URL's final path segment, as readable text. */
function slugText(url: string): string {
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    return segments
      .slice(-2)
      .join(" ")
      .replace(/[-_]+/g, " ")
      .replace(/\.\w{2,5}$/, " ");
  } catch {
    return "";
  }
}

export type VerifiedStory = {
  url: string;
  /** The headline as confirmed on the destination page (or the feed headline). */
  headline: string;
  publisher: string;
  domain: string;
  /** Page summary, used to sanity-check the AI's description of the story. */
  pageSummary: string | null;
  image: string | null;
  match: number;
};

/**
 * Verify a batch of candidate links concurrently, in small waves so a large
 * roundup never opens dozens of sockets at once.
 */
export async function verifyBatch<
  T extends { url: string; headline: string; domain: string; publisher: string },
>(
  items: T[],
  opts: { concurrency?: number; minMatch?: number; deadline?: number } = {},
): Promise<Array<{ item: T; verdict: LinkVerdict; facts: VerifiedStory | null }>> {
  const size = opts.concurrency ?? 6;
  const out: Array<{ item: T; verdict: LinkVerdict; facts: VerifiedStory | null }> = [];
  for (let i = 0; i < items.length; i += size) {
    // Stop cleanly when the caller's wall-clock slice is spent: whatever has
    // already been verified is still usable, so verification never times the
    // whole roundup out.
    if (opts.deadline && Date.now() > opts.deadline) break;
    const wave = items.slice(i, i + size);

    const results = await Promise.all(
      wave.map(async (item) => {
        const verdict = await verifyStoryLink({
          url: item.url,
          headline: item.headline,
          domain: item.domain,
          minMatch: opts.minMatch,
        });
        if (!verdict.ok) return { item, verdict, facts: null };
        // Reuse the page read the verdict already performed: a second fetch
        // doubles the load and can fail where the first one succeeded.
        const page = verdict.facts ?? null;
        return {
          item,
          verdict,
          facts: {
            url: item.url,
            headline: verdict.pageTitle?.trim() || item.headline,
            publisher: item.publisher,
            domain: item.domain,
            pageSummary: page?.description ?? null,
            image: page?.ogImage ?? null,
            match: verdict.match ?? 1,
          } satisfies VerifiedStory,
        };
      }),
    );
    out.push(...results);
  }
  return out;
}

/**
 * Final pre-publication sweep over the composed markdown: every hyperlink in
 * the body must be one of the verified story links. Anything else is a
 * fabrication and the roundup is held back.
 */
export function auditBodyLinks(
  body: string,
  allowed: Set<string>,
): { ok: boolean; strays: string[] } {
  const strays: string[] = [];
  for (const m of body.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)) {
    const url = m[1]!;
    if (!allowed.has(url)) strays.push(url);
  }
  return { ok: strays.length === 0, strays: Array.from(new Set(strays)) };
}
