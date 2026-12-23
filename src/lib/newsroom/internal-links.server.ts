// ── Internal linking ───────────────────────────────────────────────────────
// Connects a new article to previously published Mwenendo coverage. The AI
// only ever *chooses* anchors from a supplied candidate list; the linking
// itself is deterministic, so no invented URLs can ever reach the page.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJsonOptional, heuristicsFirst } from "./ai.server";
import { pickInternalAnchors } from "./heuristics";
import { linkNames, mediaNameRanges, type LinkDestination } from "./entity-links";

export type RelatedPost = {
  slug: string;
  title: string;
  category: string | null;
  tags: string[];
  published_at: string | null;
};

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
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "after",
  "over",
  "into",
  "new",
  "says",
  "said",
  "how",
  "why",
  "what",
  "amid",
  "its",
  "his",
  "her",
  "their",
  "this",
  "that",
]);

function keywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 3 && !STOP.has(w)),
    ),
  );
}

export type PublishedRow = RelatedPost & { excerpt?: string | null };

/** The newest published stories: the pool both topic links and name links draw on. */
export async function recentlyPublished(): Promise<PublishedRow[]> {
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("slug, title, category, tags, excerpt, published_at")
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(300);
  return (data ?? []) as PublishedRow[];
}

/** Recently published Mwenendo stories that overlap this article's subject. */
export async function findRelatedInternalArticles(
  article: { headline: string; body_md: string; tags?: string[] },
  opts: { excludeSlug?: string; limit?: number; published?: PublishedRow[] } = {},
): Promise<RelatedPost[]> {
  const rows = (opts.published ?? (await recentlyPublished())).filter(
    (r) => r.slug && r.slug !== opts.excludeSlug,
  );
  const subject = keywords(`${article.headline} ${(article.tags ?? []).join(" ")}`);
  const bodyLower = article.body_md.toLowerCase();

  const scored = rows
    .map((r) => {
      const words = keywords(`${r.title} ${(r.tags ?? []).join(" ")}`);
      let score = 0;
      for (const w of words) {
        if (subject.includes(w)) score += 3;
        else if (bodyLower.includes(w)) score += 1;
      }
      // Freshness nudge — recent coverage is usually the more useful link.
      const age = r.published_at ? Date.now() - Date.parse(r.published_at) : Infinity;
      if (age < 7 * 864e5) score += 2;
      return { r, score };
    })
    .filter((x) => x.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 8)
    .map((x) => x.r);

  // House rule: every story carries at least two internal links, so when the
  // strict overlap gate finds too little, widen to loosely related and then to
  // the most recent coverage in the same category.
  if (scored.length < 4) {
    const have = new Set(scored.map((r) => r.slug));
    const loose = rows
      .filter((r) => !have.has(r.slug))
      .map((r) => {
        const words = keywords(`${r.title} ${(r.tags ?? []).join(" ")}`);
        let score = 0;
        for (const w of words) {
          if (subject.includes(w)) score += 3;
          else if (bodyLower.includes(w)) score += 1;
        }
        return { r, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8 - scored.length)
      .map((x) => x.r);
    scored.push(...loose);
  }

  return scored;
}

function alreadyLinked(body: string, phrase: string): boolean {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\[[^\\]]*${esc}[^\\]]*\\]\\(`, "i").test(body);
}

/** Anchors that tell the reader (and a search engine) nothing at all. */
const GENERIC_ANCHOR =
  /^(click here|here|read more|more|this|this article|this story|that story|learn more|see more|find out more|full story|link|source|article|report|it|them|previously|earlier|recently|read|see)$/i;

const ANCHOR_EDGE_STOP = new Set([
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
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "that",
  "this",
  "its",
  "their",
]);

/**
 * SEO gate for an anchor: descriptive, two to six words, no generic filler,
 * reads as a noun phrase and genuinely overlaps the destination's subject.
 */
function anchorQuality(
  phrase: string,
  dest: { title: string; tags?: string[]; category?: string | null },
) {
  const clean = phrase
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9%'’)]+$/g, "");
  if (!clean || clean.length < 6) return null;
  if (GENERIC_ANCHOR.test(clean)) return null;
  const words = clean.split(" ").filter(Boolean);
  if (words.length > 6) return null;
  if (words.length < 2 && clean.length < 8) return null;
  if (ANCHOR_EDGE_STOP.has(words[0].toLowerCase())) return null;
  if (ANCHOR_EDGE_STOP.has(words[words.length - 1].toLowerCase())) return null;
  // Must describe the destination: share at least one meaningful word with the
  // linked article's headline, tags or category.
  const destWords = new Set(
    keywords(`${dest.title} ${(dest.tags ?? []).join(" ")} ${dest.category ?? ""}`),
  );
  const anchorWords = keywords(clean);
  const overlap = anchorWords.some(
    (w) => destWords.has(w) || [...destWords].some((d) => d.startsWith(w.slice(0, 5))),
  );
  if (!overlap) return null;
  return clean;
}

/** Link `phrase` (first unlinked occurrence only) to an internal article. */
function linkPhrase(body: string, phrase: string, href: string): string | null {
  if (!phrase || phrase.length < 4 || alreadyLinked(body, phrase)) return null;
  // House rule: a descriptive internal anchor, never a whole sentence.
  if (phrase.split(/\s+/).filter(Boolean).length > 6) return null;
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^\\[\\w])(${esc})(?![^\\[]*\\]\\()`, "i");
  const m = re.exec(body);
  if (!m) return null;
  // House rule: a media outlet is named, never linked, in whole or in part.
  const at = m.index + m[1].length;
  if (mediaNameRanges(body).some((r) => at < r.end && r.start < at + m[2].length)) return null;
  // Never link inside a heading line.
  const lineStart = body.lastIndexOf("\n", m.index) + 1;
  if (/^\s{0,3}#{1,6}\s/.test(body.slice(lineStart, body.indexOf("\n", m.index) + 1 || undefined)))
    return null;
  return body.slice(0, m.index) + m[1] + `[${m[2]}](${href})` + body.slice(m.index + m[0].length);
}

/**
 * Anchor text already used to point at these slugs in recent coverage, so a
 * new article can vary its wording instead of repeating the same phrase.
 */
async function anchorsAlreadyUsed(slugs: string[]): Promise<Map<string, Set<string>>> {
  const map = new Map<string, Set<string>>();
  if (!slugs.length) return map;
  try {
    const { data } = await firestoreAdmin
      .from("news_posts")
      .select("body")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(80);
    const wanted = new Set(slugs);
    for (const row of (data ?? []) as Array<{ body: string | null }>) {
      const re = /\[([^\]]{2,80})\]\(\/news\/([a-z0-9-]+)\)/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(row.body ?? ""))) {
        if (!wanted.has(m[2])) continue;
        const set = map.get(m[2]) ?? new Set<string>();
        set.add(m[1].trim().toLowerCase());
        map.set(m[2], set);
      }
    }
  } catch {
    /* variation is a nicety, never a blocker */
  }
  return map;
}

/**
 * Injects natural internal links to previous Mwenendo coverage.
 * Returns the body unchanged when nothing genuinely relevant is found.
 */
export async function injectInternalLinks(
  body: string,
  related: RelatedPost[],
  opts: {
    max?: number;
    min?: number;
    /** Earlier stories a person, company or organisation named in the draft may link to. */
    pool?: LinkDestination[];
    /** false keeps the whole pass free: no model is asked for anchors. */
    ai?: boolean;
    /** false never appends a "Related coverage" line when the quota is unmet. */
    lastResort?: boolean;
  } = {},
): Promise<{ body: string; links: Array<{ phrase: string; slug: string }> }> {
  const max = Math.max(0, opts.max ?? 3);
  const min = Math.min(max, Math.max(0, opts.min ?? 2));
  const pool = opts.pool ?? [];
  if ((!related.length && !pool.length) || max === 0) return { body, links: [] };

  // Free path: a descriptive phrase from a related headline that already
  // appears in this body is a better anchor than anything the model would
  // invent, and it costs nothing. The AI only fills the gap when no clean
  // anchor exists.
  // A single word lifted from a headline ("regulator", "Business") describes
  // nothing: one-word links are left to the name pass, which checks the word is a name.
  const picks: Array<{ phrase: string; slug: string }> = heuristicsFirst()
    ? pickInternalAnchors(body, related, max * 2)
        .filter((p) => p.phrase.trim().split(/\s+/).length >= 2)
        .slice(0, max)
    : [];

  if (picks.length < max && related.length && opts.ai !== false) {
    const res = await aiJsonOptional<{
      links: Array<{ phrase: string; slug: string; why: string }>;
    }>({
      tier: "lite",
      maxTokens: 600,
      name: "emit_internal_links",
      system: `You are an Mwenendo sub-editor adding internal links to a draft, optimising anchor text for readers and for search.
Rules:
- Choose at most ${max} links, fewer (or none) if nothing is genuinely relevant.
- "phrase" MUST be copied verbatim from the article body: an exact substring of 2 to 6 words.
- The anchor must be DESCRIPTIVE and describe what the reader will find on the linked page, for example "Kenya's latest inflation figures", "NSE market performance", "Safaricom's financial results".
- Never use generic anchors: click here, read more, this article, learn more, here, source, link.
- The anchor must accurately match the destination article's subject. Never mislead, never use a broad or vague phrase, never link a phrase about a different subject.
- Read the surrounding sentence: the link must read naturally in the copy, not inserted for search engines. No keyword stuffing, no awkward wording.
- Prefer close topical relevance: the same company, person, market, sector, policy or running story.
- Vary the wording when the same article is linked in different stories; do not repeat one stock phrase.
- "slug" MUST be one of the supplied candidate slugs. Never link the same phrase twice, never link inside headings, never force a link.`,
      user: `CANDIDATE ARTICLES:\n${related
        .map(
          (r) =>
            `- slug: ${r.slug}\n  title: ${r.title}\n  category: ${r.category ?? ""}\n  tags: ${(r.tags ?? []).join(", ")}`,
        )
        .join("\n")}\n\nARTICLE BODY:\n${body.slice(0, 9000)}`,
      schema: {
        type: "object",
        properties: {
          links: {
            type: "array",
            items: {
              type: "object",
              properties: {
                phrase: { type: "string" },
                slug: { type: "string" },
                why: { type: "string" },
              },
              required: ["phrase", "slug", "why"],
              additionalProperties: false,
            },
          },
        },
        required: ["links"],
        additionalProperties: false,
      },
    });
    const known = new Set(picks.map((p) => p.slug));
    for (const l of res?.links ?? []) {
      const slug = String(l.slug ?? "");
      if (!slug || known.has(slug)) continue;
      picks.push({ phrase: String(l.phrase ?? ""), slug });
    }
  }

  const bySlug = new Map(related.map((r) => [r.slug, r]));
  const priorAnchors = await anchorsAlreadyUsed(picks.map((p) => p.slug));
  const used = new Set<string>();
  const usedPhrases = new Set<string>();
  const applied: Array<{ phrase: string; slug: string }> = [];
  let out = body;

  // Two passes: first only anchors whose wording has not been used for that
  // article before, then, if the quota is unfilled, the remainder.
  for (const pass of [0, 1]) {
    for (const p of picks) {
      if (applied.length >= max) break;
      const dest = bySlug.get(p.slug);
      if (!dest || used.has(p.slug)) continue;
      const phrase = anchorQuality(p.phrase ?? "", dest);
      if (!phrase || usedPhrases.has(phrase.toLowerCase())) continue;
      const repeat = priorAnchors.get(p.slug)?.has(phrase.toLowerCase()) ?? false;
      if (pass === 0 && repeat) continue;
      const next = linkPhrase(out, phrase, `/news/${p.slug}`);
      if (!next) continue;
      out = next;
      used.add(p.slug);
      usedPhrases.add(phrase.toLowerCase());
      applied.push({ phrase, slug: p.slug });
    }
  }

  // Names: a person, company or organisation named in the draft links to an
  // earlier story that mentions it. Free, and it counts towards the quota.
  if (applied.length < max && pool.length) {
    const named = linkNames(out, pool, { max: max - applied.length, skipSlugs: used });
    out = named.body;
    for (const l of named.links) {
      used.add(l.slug);
      usedPhrases.add(l.phrase.toLowerCase());
      applied.push(l);
    }
  }

  // Minimum quota: derive a descriptive anchor straight from the destination
  // headline when the earlier passes came up short.
  if (applied.length < min) {
    for (const dest of related) {
      if (applied.length >= min) break;
      if (used.has(dest.slug)) continue;
      for (const phrase of titleAnchorCandidates(dest, out)) {
        if (usedPhrases.has(phrase.toLowerCase())) continue;
        const next = linkPhrase(out, phrase, `/news/${dest.slug}`);
        if (!next) continue;
        out = next;
        used.add(dest.slug);
        usedPhrases.add(phrase.toLowerCase());
        applied.push({ phrase, slug: dest.slug });
        break;
      }
    }
  }

  // Last resort: a clearly labelled related-coverage line, with the destination
  // headline itself as the anchor. Never generic, never a bare URL.
  if (applied.length < min && opts.lastResort !== false) {
    const extras: string[] = [];
    for (const dest of related) {
      if (applied.length + extras.length >= min) break;
      if (used.has(dest.slug) || !dest.title) continue;
      used.add(dest.slug);
      extras.push(`Related coverage: [${dest.title.trim()}](/news/${dest.slug})`);
      applied.push({ phrase: dest.title.trim(), slug: dest.slug });
    }
    if (extras.length) out = `${out.replace(/\s+$/, "")}\n\n${extras.join("\n\n")}\n`;
  }

  return { body: out, links: applied };
}

/**
 * Two to six word noun phrases taken from a destination headline that already
 * appear verbatim in the draft, best (longest, most specific) first.
 */
function titleAnchorCandidates(dest: RelatedPost, body: string): string[] {
  const lower = body.toLowerCase();
  const words = dest.title
    .replace(/[^A-Za-z0-9%'’\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (let len = 5; len >= 2; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(" ");
      if (phrase.length < 8) continue;
      if (!lower.includes(phrase.toLowerCase())) continue;
      if (!anchorQuality(phrase, dest)) continue;
      out.push(phrase);
    }
  }
  return out.slice(0, 6);
}

/** Convenience: find + inject in one call. Never throws. */
export async function addInternalLinks(
  body: string,
  article: { headline: string; body_md: string; tags?: string[] },
  max = 3,
  min = 2,
  opts: { ai?: boolean; lastResort?: boolean; excludeSlug?: string } = {},
) {
  try {
    const published = (await recentlyPublished()).filter(
      (r) => r.slug && r.slug !== opts.excludeSlug,
    );
    // Stories this draft already links to are not linked a second time.
    const linked = new Set(
      Array.from(
        body.matchAll(
          /\]\(\s*(?:https?:\/\/(?:www\.)?mwenendo\.(?:news|today))?\/(?:news\/)?([a-z0-9-]+)/gi,
        ),
      ).map((m) => (m[1] ?? "").toLowerCase()),
    );
    const pool = published.filter((r) => !linked.has(r.slug.toLowerCase()));
    const have = published.length - pool.length;
    const room = Math.max(0, max - have);
    if (!room) return { body, links: [] as Array<{ phrase: string; slug: string }> };
    const related = await findRelatedInternalArticles(article, { published: pool });
    return await injectInternalLinks(body, related, {
      max: room,
      min: Math.max(0, Math.min(room, min - have)),
      pool,
      ai: opts.ai,
      lastResort: opts.lastResort,
    });
  } catch {
    return { body, links: [] as Array<{ phrase: string; slug: string }> };
  }
}
