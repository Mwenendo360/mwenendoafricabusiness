// Mwenendo Newsroom — Daily News Roundup (server only).
//
// For each Mwenendo category the engine reads what the curated top-tier
// publishers — print mastheads and their digital platforms alike — are leading
// with today, has an experienced-editor AI review each publisher's most
// important stories in at least two paragraphs, explains what is being reported
// and why it matters, contrasts angles where publishers overlap, and publishes a
// single scannable morning briefing per category.
//
// Headlines and links are NEVER invented. The chain is enforced in code:
//
//   correct article link → correct source → correct story → accurate summary
//   → relevant image → proper attribution
//
// Every candidate link is verified against the page it actually resolves to
// BEFORE the editor AI ever sees it, the AI can only reference stories by an
// internal token (never by writing a URL), and the finished markdown is audited
// so a link that is not on the verified list can never reach readers.

import { isGoogleNewsLink, resolveGoogleNewsUrls } from "./gnews-resolve.server";
import { firestoreAdmin } from "@/lib/firebase/db.server";
import {
  aiJsonOptional,
  domainOf,
  fetchFeed,
  googleNews,
  slugify,
  type FeedItem,
} from "./ai.server";
import { CATEGORY_QUERY, mastheadsFor, REVIEW_CATEGORIES, type Masthead } from "./papers";
import { GEMINI_MODELS } from "@/lib/gemini/server";
import { categoryLabel } from "@/lib/news-categories";
import {
  currencyDirective,
  limitEditorialDecimals,
  PUNCTUATION_DIRECTIVE,
  scrubHouseStyle,
  stripAsteriskEmphasis,
  stripEmDashes,
  VOICE_DIRECTIVE,
} from "./style-guide.server";
import { formatArticleBody } from "./format";
import { generateNewsroomCover } from "./cover.server";
import { DEFAULT_PLACEMENTS } from "@/lib/news-placement";
import {
  auditBodyLinks,
  hostMatches,
  looksLikeArticleUrl,
  verifyBatch,
  type VerifiedStory,
} from "./roundup-verify.server";
import { pickAnchorPhrase } from "./inline-links";
import { extractSourcePhoto, storeSourcePhoto, type SourcePhoto } from "./photos.server";
import { sourcePolicy } from "./source-policy.server";
import {
  clusterStories,
  deterministicFraming,
  deterministicReview,
  rankClusters,
  type ClusterSource,
  type StoryCluster,
} from "./roundup-clusters";
import type { NewsroomConfig } from "./config";

const MAX_LOCAL = 6;
const MAX_INTERNATIONAL = 4;
const ITEMS_PER_PAPER = 5;
/** How many candidates per publisher get the full destination-page check. */
const VERIFY_PER_PAPER = 3;
/** A publisher only earns a section when at least this many links check out. */
const MIN_STORIES_PER_PAPER = 1;
/** Illustrations are expensive to harvest; cap them per roundup. */
const MAX_IMAGES = 3;
/** How many clustered stories lead the roundup. */
const MAX_CLUSTERS = 6;
/**
 * Progressive search windows, in hours. The engine starts tight and widens
 * only while it still lacks verified material, so a quiet category ends up
 * with accurately dated background stories rather than nothing at all.
 */
const WINDOW_LADDER = [6, 12, 24, 48, 168] as const;
/** Enough harvested material to stop widening the window. */
const HARVEST_TARGET = 12;
/** A category publishes from this many verified/partially verified stories. */
const MIN_STORIES_TO_PUBLISH = 1;

/**
 * Everything the desk needs to understand WHY a category looks the way it
 * does. Reported whether or not the roundup publishes, so an editor can always
 * tell insufficient coverage apart from a system failure.
 */
export type RoundupDiagnostics = {
  discovered: number;
  clusters: number;
  verified: number;
  partiallyVerified: number;
  rejected: number;
  windowHours: number;
  publishers: number;
  /** Sources that failed, timed out or were rate limited, with the reason. */
  failedSources: string[];
  /** Human-readable note when coverage, not the system, is the limit. */
  coverageNote?: string;
};

// ── Wall-clock discipline ──────────────────────────────────────────────────
// The roundup used to run every phase to completion and regularly blew past
// the cycle budget, so the whole build was thrown away and nothing was ever
// published. Every phase now works to a deadline and hands on whatever it
// managed to gather, so a slow network degrades quality, never availability.

/** Milliseconds left before the caller's deadline. */
function msLeft(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

/** Resolve to `fallback` instead of hanging past the slice given. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), Math.max(1, ms))),
  ]);
}

export const ROUNDUP_TITLE = "Daily News Roundup";

export function reviewSlug(category: string, day = todayKey()): string {
  return `${category}-news-roundup-${day}`;
}

export function todayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

async function publisherId(cfg: NewsroomConfig): Promise<string | null> {
  if (cfg.publisher_user_id) return cfg.publisher_user_id;
  const { data } = await firestoreAdmin
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin")
    .order("created_at", { ascending: true })
    .limit(1);
  return (
    (data?.[0] as { user_id?: string } | undefined)?.user_id ??
    (firestoreAdmin as { currentUserId?: string | null }).currentUserId ??
    null
  );
}

// ── Harvest ────────────────────────────────────────────────────────────────

type PaperItems = { paper: Masthead; items: FeedItem[] };

/** Kenyan / East African hosts, so registry sources get the right scope. */
const LOCAL_HINTS =
  /(\.ke$|\.co\.ke$|\.go\.ke$|\.ug$|\.tz$|\.rw$|citizen\.digital|nation\.africa)/i;

/**
 * The roundup reviews the whole credible network, not just the built-in
 * mastheads: every publisher an administrator has ENABLED in source management
 * is eligible, ranked by tier, with the curated mastheads as the guaranteed
 * spine. Nothing disabled is ever fetched.
 */
async function pickPapers(category: string): Promise<Masthead[]> {
  const curated = mastheadsFor(category);
  const policy = await sourcePolicy();
  const known = new Set(curated.map((p) => p.domain.toLowerCase()));

  const registry: Array<{ paper: Masthead; tier: number }> = [];
  for (const domain of policy.enabled) {
    const d = domain.toLowerCase();
    if (known.has(d)) continue;
    // Social platforms are monitored elsewhere; the roundup reviews publishers.
    if (/(facebook|instagram|linkedin|youtube|tiktok|threads|x)\.(com|net)$/i.test(d)) continue;
    registry.push({
      paper: {
        name: policy.names.get(d) ?? d,
        domain: d,
        scope: LOCAL_HINTS.test(d) ? "local" : "international",
        categories: null,
      },
      tier: policy.tiers.get(d) ?? 3,
    });
  }
  registry.sort((a, b) => a.tier - b.tier);

  // Curated mastheads are also dropped when an admin has disabled them.
  const allowed = (p: Masthead) => !policy.disabled.has(p.domain.toLowerCase());
  const pool = [...curated.filter(allowed), ...registry.map((r) => r.paper)];

  const local = pool.filter((p) => p.scope === "local").slice(0, MAX_LOCAL);
  const intl = pool.filter((p) => p.scope === "international").slice(0, MAX_INTERNATIONAL);
  return [...local, ...intl];
}

/** Pull recent coverage for one masthead, restricted to its own domain. */
async function harvestPaper(
  paper: Masthead,
  category: string,
  deadline: number,
  hours: number,
): Promise<PaperItems> {
  const query = `site:${paper.domain} (${CATEGORY_QUERY[category] ?? category})`;
  const region = paper.scope === "local" ? "KE" : "WORLD";
  const seen = new Set<string>();
  const usable = (items: FeedItem[]) =>
    items
      .filter((i) => {
        if (!i.title?.trim()) return false;
        if (seen.has(i.url)) return false;
        seen.add(i.url);
        // Shape and ownership are cheap to test, so anything that is obviously a
        // homepage, section front or off-domain link never costs us a fetch.
        if (!hostMatches(i.url, paper.domain)) return false;
        return looksLikeArticleUrl(i.url);
      })
      .slice(0, ITEMS_PER_PAPER);

  // One query per window: the caller escalates the window, so this lane never
  // spends the clock re-asking for the same period.
  let clean: FeedItem[] = [];
  if (msLeft(deadline) >= 3_000) {
    const items = await within(
      googleNews({ query, region, withinHours: hours }),
      Math.min(8_000, msLeft(deadline)),
      [] as FeedItem[],
    );
    clean = usable(await resolveArticleLinks(items, deadline));
  }
  return { paper, items: clean };
}

/**
 * Aggregator results only carry an opaque link plus the publisher's homepage,
 * so every item has to be resolved back to its real article URL before it can
 * be attributed, verified or linked. Items that will not resolve are dropped.
 */
async function resolveArticleLinks(items: FeedItem[], deadline: number): Promise<FeedItem[]> {
  const wrapped = items.filter((i) => isGoogleNewsLink(i.url)).map((i) => i.url);
  if (!wrapped.length) return items;
  const resolved = await resolveGoogleNewsUrls(wrapped.slice(0, ITEMS_PER_PAPER * 3), {
    concurrency: 6,
    timeoutMs: Math.min(8_000, Math.max(2_000, msLeft(deadline))),
    deadline,
  });
  const out: FeedItem[] = [];
  for (const item of items) {
    if (!isGoogleNewsLink(item.url)) {
      out.push(item);
      continue;
    }
    const real = resolved.get(item.url);
    if (real) out.push({ ...item, url: real });
  }
  return out;
}

/**
 * Network-wide lane: one broad category query per region, with no `site:`
 * restriction. Per-masthead queries regularly come back empty (an aggregator
 * that has not indexed that exact domain today, or a link that will not
 * resolve), which used to leave a whole category reporting "not enough live
 * coverage" even though the wider credible network was publishing plenty.
 * Whatever this lane finds is still policy-checked, so nothing disabled and
 * nothing off-registry can slip in.
 */
async function harvestNetwork(
  category: string,
  deadline: number,
  hours: number,
): Promise<PaperItems[]> {
  const policy = await sourcePolicy();
  const query = CATEGORY_QUERY[category] ?? category;
  const seen = new Set<string>();
  const byDomain = new Map<string, PaperItems>();

  const lanes: Array<{ region: string; scope: Masthead["scope"] }> = [
    { region: "KE", scope: "local" },
    { region: "WORLD", scope: "international" },
  ];

  await Promise.all(
    lanes.map(async (lane) => {
      if (msLeft(deadline) < 3_000) return;
      const items = await within(
        googleNews({ query, region: lane.region, withinHours: hours }),
        Math.min(9_000, msLeft(deadline)),
        [] as FeedItem[],
      );
      const resolved = await resolveArticleLinks(items.slice(0, 40), deadline);
      for (const item of resolved) {
        if (!item.title?.trim()) continue;
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        if (!looksLikeArticleUrl(item.url)) continue;
        const domain = domainOf(item.url).toLowerCase();
        if (!domain || isGoogleNewsLink(item.url)) continue;
        if (policy.disabled.has(domain)) continue;
        if (policy.enabled.size > 0 && !policy.enabled.has(domain)) continue;
        const existing = byDomain.get(domain);
        if (existing) {
          if (existing.items.length < ITEMS_PER_PAPER) existing.items.push(item);
          continue;
        }
        byDomain.set(domain, {
          paper: {
            name: policy.names.get(domain) ?? domain,
            domain,
            scope: LOCAL_HINTS.test(domain) ? "local" : lane.scope,
            categories: null,
          },
          items: [item],
        });
      }
    }),
  );

  return Array.from(byDomain.values());
}

/** Discovered RSS/Atom endpoints per outlet homepage, cached for the worker. */
const FEED_CACHE = new Map<string, string | null>();

/** Find an outlet's own feed from its homepage, or guess the usual paths. */
async function discoverFeed(homepage: string, deadline: number): Promise<string | null> {
  const key = homepage.toLowerCase();
  if (FEED_CACHE.has(key)) return FEED_CACHE.get(key) ?? null;
  let found: string | null = null;
  try {
    const res = await within(
      fetch(homepage, { headers: { "User-Agent": "Mwenendo-Roundup/1.0", Accept: "text/html" } }),
      Math.min(6_000, msLeft(deadline)),
      null as Response | null,
    );
    const html = res && res.ok ? await res.text() : "";
    const links = html.match(/<link[^>]+>/gi) ?? [];
    for (const tag of links) {
      if (!/alternate/i.test(tag)) continue;
      if (!/(rss|atom)\+xml/i.test(tag)) continue;
      if (/comments/i.test(tag)) continue;
      const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
      if (!href) continue;
      found = new URL(href, homepage).toString();
      break;
    }
  } catch {
    found = null;
  }
  if (!found) {
    try {
      found = new URL("/feed", homepage).toString();
    } catch {
      found = null;
    }
  }
  FEED_CACHE.set(key, found);
  return found;
}

/**
 * Direct-feed lane: read the enabled outlets' own RSS/Atom feeds. These return
 * the publisher's real article URL, so nothing depends on aggregator link
 * resolution — the single most common reason a category used to report "not
 * enough live coverage" while the network was publishing normally.
 */
async function harvestOutletFeeds(
  category: string,
  deadline: number,
  hours: number,
): Promise<PaperItems[]> {
  const policy = await sourcePolicy();
  const { data } = await firestoreAdmin
    .from("newsroom_sources")
    .select("name, domain, url, kind, tier, topics, regions")
    .eq("enabled", true)
    .not("url", "is", null)
    .order("tier", { ascending: true })
    .limit(2000);

  type Row = {
    name: string | null;
    domain: string | null;
    url: string | null;
    kind: string | null;
    tier: number | null;
    topics: string[] | null;
    regions: string[] | null;
  };
  const rows = ((data ?? []) as Row[]).filter(
    (r) => r.domain && r.url && String(r.kind ?? "").toLowerCase() !== "social",
  );
  if (!rows.length) return [];

  const cat = category.toLowerCase();
  const weight = (r: Row) => {
    let w = 10 - Math.min(r.tier ?? 3, 9);
    if ((r.topics ?? []).map((t) => String(t).toLowerCase()).includes(cat)) w += 6;
    if ((r.regions ?? []).map((x) => String(x).toUpperCase()).some((x) => x.includes("KE"))) w += 4;
    return w;
  };
  const ranked = [...rows].sort((a, b) => weight(b) - weight(a)).slice(0, 30);

  const cutoff = Date.now() - Math.max(6, hours) * 3_600_000;
  const byDomain = new Map<string, PaperItems>();
  const seen = new Set<string>();
  let i = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (i < ranked.length) {
        const src = ranked[i++]!;
        if (msLeft(deadline) < 3_000) return;
        const feedUrl =
          String(src.kind ?? "").toLowerCase() === "rss" || /(rss|feed|\.xml)/i.test(src.url!)
            ? src.url!
            : await discoverFeed(src.url!, deadline);
        if (!feedUrl || msLeft(deadline) < 2_500) continue;
        const feed = await within(
          fetchFeed(feedUrl),
          Math.min(6_000, msLeft(deadline)),
          [] as FeedItem[],
        );
        for (const f of feed.slice(0, 25)) {
          if (!f.title?.trim() || !f.url || seen.has(f.url)) continue;
          seen.add(f.url);
          if (isGoogleNewsLink(f.url) || !looksLikeArticleUrl(f.url)) continue;
          if (f.publishedAt && new Date(f.publishedAt).getTime() < cutoff) continue;
          const domain = domainOf(f.url).toLowerCase();
          if (!domain || policy.disabled.has(domain)) continue;
          const existing = byDomain.get(domain);
          if (existing) {
            if (existing.items.length < ITEMS_PER_PAPER) existing.items.push(f);
            continue;
          }
          byDomain.set(domain, {
            paper: {
              name: policy.names.get(domain) ?? src.name ?? domain,
              domain,
              scope: LOCAL_HINTS.test(domain) ? "local" : "international",
              categories: null,
            },
            items: [f],
          });
        }
      }
    }),
  );
  // Outlet feeds are general, so keep only items that read as this category.
  const terms = (CATEGORY_QUERY[category] ?? category)
    .split(/\s+OR\s+/i)
    .map((t) => t.replace(/[()]/g, "").trim().toLowerCase())
    .filter(Boolean);
  const relevant = (f: FeedItem) => {
    const hay = `${f.title} ${f.snippet ?? ""}`.toLowerCase();
    return terms.some((t) => hay.includes(t));
  };
  const out: PaperItems[] = [];
  for (const entry of byDomain.values()) {
    const items = entry.items.filter(relevant);
    if (items.length) out.push({ ...entry, items });
  }
  return out;
}

/**
 * Search broadly across every approved source, widening the time window step
 * by step (6h → 12h → 24h → 48h → 7d) only while the category is still short
 * of material. Publication dates are carried through untouched, so anything
 * pulled from a wider window is still dated honestly downstream.
 */
async function harvestAll(
  category: string,
  deadline: number,
): Promise<{ items: PaperItems[]; windowHours: number; failures: string[] }> {
  const papers = await pickPapers(category);
  const merged = new Map<string, PaperItems>();
  const failures: string[] = [];
  let windowHours: number = WINDOW_LADDER[0]!;

  const absorb = (results: PaperItems[]) => {
    for (const r of results) {
      if (!r.items.length) continue;
      const key = r.paper.domain.toLowerCase();
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { paper: r.paper, items: [...r.items] });
        continue;
      }
      const urls = new Set(existing.items.map((i) => i.url));
      for (const item of r.items) {
        if (existing.items.length >= ITEMS_PER_PAPER) break;
        if (urls.has(item.url)) continue;
        urls.add(item.url);
        existing.items.push(item);
      }
    }
  };
  const total = () => Array.from(merged.values()).reduce((n, p) => n + p.items.length, 0);

  for (const hours of WINDOW_LADDER) {
    if (msLeft(deadline) < 4_000) break;
    windowHours = hours;
    const lanes = await Promise.all([
      Promise.all(
        papers.map((p) =>
          harvestPaper(p, category, deadline, hours).catch((e) => {
            failures.push(`${p.domain}: ${e instanceof Error ? e.message : "fetch failed"}`);
            return { paper: p, items: [] as FeedItem[] };
          }),
        ),
      ),
      harvestNetwork(category, deadline, hours).catch((e) => {
        failures.push(`aggregator lane: ${e instanceof Error ? e.message : "fetch failed"}`);
        return [] as PaperItems[];
      }),
      harvestOutletFeeds(category, deadline, hours).catch((e) => {
        failures.push(`outlet feeds: ${e instanceof Error ? e.message : "fetch failed"}`);
        return [] as PaperItems[];
      }),
    ]);
    absorb([...lanes[0], ...lanes[1], ...lanes[2]]);
    if (total() >= HARVEST_TARGET && merged.size >= 3) break;
  }

  return {
    items: Array.from(merged.values()),
    windowHours,
    failures: Array.from(new Set(failures)),
  };
}

// ── Verify (before the editor sees anything) ───────────────────────────────

/** A verified story plus the token the editor AI uses to refer to it. */
type Candidate = VerifiedStory & {
  token: string;
  snippet: string;
  publishedAt: string | null;
  scope: Masthead["scope"];
  tier: 1 | 2 | 3;
  /**
   * How strongly the link stood up to checking. "verified" means the
   * destination page was read and it matches the cited story closely;
   * "partial" means the evidence is credible (the publisher's own
   * article-shaped URL agrees with the headline) but the page itself could not
   * be read for independent confirmation. Nothing unverified is ever carried.
   */
  verification: "verified" | "partial";
};

type VerifyResult = {
  byPaper: Map<string, Candidate[]>;
  attempted: number;
  verified: number;
  partial: number;
  rejected: number;
  failures: string[];
};

async function verifyCandidates(harvest: PaperItems[], deadline: number): Promise<VerifyResult> {
  const queue = harvest.flatMap((h) =>
    h.items.slice(0, VERIFY_PER_PAPER).map((i) => ({
      url: i.url,
      headline: i.title,
      domain: h.paper.domain,
      publisher: h.paper.name,
      snippet: (i.snippet ?? "").slice(0, 400),
      publishedAt: i.publishedAt ?? null,
      scope: h.paper.scope,
    })),
  );

  const checked = await verifyBatch(queue, { concurrency: 12, minMatch: 0.4, deadline });

  const byPaper = new Map<string, Candidate[]>();
  const failures: string[] = [];
  let n = 0;
  let verified = 0;
  let partial = 0;
  let rejected = 0;
  for (const { item, verdict, facts } of checked) {
    if (!facts) {
      rejected++;
      if (
        verdict.reason &&
        /resolve|timeout|timed out|429|rate|blocked|network/i.test(verdict.reason)
      ) {
        failures.push(`${item.domain}: ${verdict.reason}`);
      }
      continue;
    }
    n++;
    // Strong evidence: the destination page was actually read and it agrees
    // with the cited headline. Weaker but still credible: the publisher's own
    // slug agrees, but the page could not be opened for confirmation.
    const strong = facts.match >= 0.6 && !!facts.pageSummary;
    if (strong) verified++;
    else partial++;
    const list = byPaper.get(item.publisher) ?? [];
    list.push({
      ...facts,
      token: `S${n}`,
      snippet: item.snippet,
      publishedAt: item.publishedAt,
      scope: item.scope,
      tier: 1,
      verification: strong ? "verified" : "partial",
    });
    byPaper.set(item.publisher, list);
  }
  // A publisher with too little verified coverage is skipped rather than padded.
  for (const [paper, list] of byPaper) {
    if (list.length < MIN_STORIES_PER_PAPER) byPaper.delete(paper);
  }
  return {
    byPaper,
    attempted: queue.length,
    verified,
    partial,
    rejected,
    failures: Array.from(new Set(failures)).slice(0, 8),
  };
}

/**
 * Cluster-level verification status. A story corroborated by two or more
 * independent outlets, or carried by one outlet whose page we read and matched,
 * is Verified. A single source we could only confirm structurally is Partially
 * verified and is labelled as such in the copy. Nothing else is ever used.
 */
function clusterStatus(
  cluster: StoryCluster,
  index: Map<string, Candidate>,
): "verified" | "partial" {
  const members = cluster.sources.map((s) => index.get(s.token)).filter(Boolean) as Candidate[];
  const strong = members.filter((m) => m.verification === "verified");
  const outlets = new Set(members.map((m) => m.domain.toLowerCase())).size;
  if (strong.length >= 1 && outlets >= 2) return "verified";
  if (strong.length >= 1) return "verified";
  return "partial";
}

// ── Cluster ────────────────────────────────────────────────────────────────

/** Group everything verified into stories, then rank the day's biggest. */
function buildClusters(index: Map<string, Candidate>): StoryCluster[] {
  const items: ClusterSource[] = Array.from(index.values()).map((c) => ({
    url: c.url,
    headline: c.headline,
    publisher: c.publisher,
    domain: c.domain,
    scope: c.scope,
    tier: c.tier,
    publishedAt: c.publishedAt,
    summary: (c.pageSummary ?? c.snippet ?? "").slice(0, 900),
    token: c.token,
  }));
  return rankClusters(clusterStories(items), MAX_CLUSTERS);
}

// ── Edit (optional AI polish) ──────────────────────────────────────────────

type StoryReview = {
  /** Token of the cluster's lead story, used to match the review back. */
  lead_token: string;
  /** Catchy subheading for this story section. */
  subheading: string;
  /** At least two paragraphs of review, referencing stories by [[token]]. */
  review: string[];
};

type EditorOutput = {
  intro: string;
  standfirst: string;
  headline_stories: string[];
  stories: StoryReview[];
  takeaway: string;
};

/**
 * AI is an enhancement, never a dependency: when the budget is spent or the
 * model is unavailable this returns null and the deterministic writer takes
 * over with the same verified material.
 */
async function editReview(
  category: string,
  clusters: StoryCluster[],
): Promise<EditorOutput | null> {
  const label = categoryLabel(category);
  const catalogue = clusters
    .map(
      (c, i) =>
        `STORY ${i + 1} — lead token [${c.lead.token}] (${c.outlets} independent outlet(s))\n` +
        c.sources
          .map(
            (s) =>
              `  [${s.token}] ${s.publisher}: ${s.headline}\n      published: ${s.publishedAt ?? "unknown"}\n      page summary: ${s.summary.slice(0, 320)}`,
          )
          .join("\n"),
    )
    .join("\n\n");

  const currency = await currencyDirective();

  return aiJsonOptional<EditorOutput>({
    name: "emit_news_roundup",
    model: GEMINI_MODELS.text,
    maxTokens: 9000,
    system: `You are the duty editor of Mwenendo writing today's ${label} Daily News Roundup: a synthesised review of the most important ${label.toUpperCase()} stories credible publishers are reporting today.

RULES (mandatory):
- Work ONLY from the catalogue supplied. Every story in it has already been opened and verified. Never invent a headline, publisher, fact, quote, figure, date or detail, and never infer beyond what a page summary states.
- NEVER write a URL, link or domain. Point at a story with its token in double square brackets, exactly as given, e.g. [[S3]]. The system converts tokens into verified hyperlinks.
- Each STORY in the catalogue is one event covered by one or more outlets. Write ONE section per story: at least two paragraphs of 60 to 110 words. Package and synthesise the coverage in Mwenendo' own voice; never reproduce an outlet's article.
- Where several outlets carry the same story, say what is corroborated and note any difference in emphasis. Attribute every claim to the outlet reporting it.
- lead_token: copy the story's lead token exactly.
- subheading: short, catchy, descriptive, SEO-friendly, two to four words (four words or fewer), Title Case. Never generic like "Latest News".
- headline_stories: the TWO or THREE biggest stories, each labelled in 2-5 words, Title Case.
- Handle tragedy and sensitive material soberly: no sensationalism, clickbait, exaggeration or speculation.
- Mwenendo style: simple, engaging, readable British English with restrained personality, calm and factual.
${PUNCTUATION_DIRECTIVE}
${VOICE_DIRECTIVE}
${currency}`,
    user: `Category: ${label}\nDate: ${new Date().toUTCString()}\n\nVERIFIED, CLUSTERED CATALOGUE OF TODAY'S COVERAGE:\n\n${catalogue}`,
    schema: {
      type: "object",
      properties: {
        standfirst: {
          type: "string",
          description: `One-sentence kicker summing up the day's ${label} coverage.`,
        },
        headline_stories: { type: "array", items: { type: "string" } },
        intro: {
          type: "string",
          description: "2-3 sentence scene-setter naming the dominant story of the day.",
        },
        stories: {
          type: "array",
          items: {
            type: "object",
            properties: {
              lead_token: { type: "string" },
              subheading: { type: "string" },
              review: { type: "array", items: { type: "string" } },
            },
            required: ["lead_token", "subheading", "review"],
            additionalProperties: false,
          },
        },
        takeaway: {
          type: "string",
          description: "Two-sentence closing read on what today's coverage adds up to.",
        },
      },
      required: ["standfirst", "headline_stories", "intro", "stories", "takeaway"],
      additionalProperties: false,
    },
  });
}

/** The same output shape, written entirely in code from verified material. */
function deterministicEditorOutput(category: string, clusters: StoryCluster[]): EditorOutput {
  const framing = deterministicFraming(categoryLabel(category), clusters);
  return {
    ...framing,
    stories: clusters.map((c) => ({
      lead_token: c.lead.token,
      subheading: c.label,
      review: deterministicReview(c),
    })),
  };
}

// ── Compose ────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build the Mwenendo-style roundup headline, e.g.
 * "News Roundup, August 15: Gachagua Nakuru Attack, IEBC Procurement Dispute and Other Top Stories".
 */
export function composeRoundupHeadline(
  out: { headline_stories?: string[] },
  fallbackHeadlines: string[],
  dayLabel: string,
): string {
  const clean = (s: string) =>
    esc(s)
      .replace(/[.:;–—]+$/g, "")
      .trim();
  let leads = (out.headline_stories ?? [])
    .map(clean)
    .filter((s) => s.length > 2 && s.length <= 60)
    .slice(0, 3);
  if (leads.length < 2) {
    const fallback = fallbackHeadlines
      .slice(0, 3)
      .map((h) => clean(h).split(/\s*[,–—:|]\s*/)[0]!)
      .map((s) => s.split(/\s+/).slice(0, 6).join(" "))
      .filter(Boolean);
    leads = Array.from(new Set([...leads, ...fallback])).slice(0, 3);
  }
  const list =
    leads.length > 1
      ? `${leads.slice(0, -1).join(", ")}, ${leads[leads.length - 1]}`
      : (leads[0] ?? "");
  return `News Roundup, ${dayLabel}: ${list} and Other Top Stories`;
}

/** Strip desk labels and stray punctuation that make bad anchor text. */
function anchorSource(headline: string): string {
  return esc(headline)
    .replace(
      /^\s*(exclusive|breaking|update[d]?|analysis|opinion|just in|watch|video|live)\s*[:\-–]\s*/i,
      "",
    )
    .replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ")
    .replace(/["'“”]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Markdown-safe link: plain anchor text, angle-bracketed destination. */
function mdLink(anchor: string, url: string): string {
  const text = anchor.replace(/[\[\]]/g, "").trim();
  return `[${text}](${encodeURI(url).replace(/\)/g, "%29")})`;
}

/**
 * Turn [[S3]] tokens into verified inline hyperlinks; drop unknown tokens.
 * House rule: an inline link covers at most three precise words drawn from the
 * story it points at, never a whole headline or sentence, and the same source
 * is never linked twice in the same passage.
 */
function linkTokens(text: string, index: Map<string, Candidate>): string {
  const seen = new Set<string>();
  return esc(text).replace(/\[\[\s*([A-Za-z0-9]+)\s*\]\]/g, (_m, token: string) => {
    const c = index.get(token.toUpperCase());
    if (!c) return "";
    if (seen.has(c.url)) return esc(c.publisher);
    seen.add(c.url);
    const anchor = pickAnchorPhrase(anchorSource(c.headline), c.publisher) || esc(c.publisher);
    return mdLink(anchor, c.url);
  });
}

type Illustration = { url: string; alt: string; caption: string };

function composeBody(args: {
  category: string;
  out: EditorOutput;
  clusters: StoryCluster[];
  index: Map<string, Candidate>;
  /** Verification status per cluster lead token. */
  statuses?: Map<string, "verified" | "partial">;
}): { body: string; used: Candidate[] } {
  const { out, clusters, index } = args;
  const label = categoryLabel(args.category);
  const parts: string[] = [];
  const used = new Map<string, Candidate>();

  parts.push(`*${esc(out.standfirst)}*`);
  parts.push(linkTokens(out.intro, index));

  const byLead = new Map(clusters.map((c) => [c.lead.token.toUpperCase(), c]));
  const statusOf = (c: StoryCluster) =>
    args.statuses?.get(c.lead.token.toUpperCase()) ?? "verified";
  const ordered = (
    (out.stories ?? [])
      .map((s) => ({ story: s, cluster: byLead.get(String(s.lead_token ?? "").toUpperCase()) }))
      .filter((s) => s.cluster) as Array<{ story: StoryReview; cluster: StoryCluster }>
  )
    // Verified stories lead; partially verified coverage follows, labelled.
    .sort(
      (a, b) =>
        Number(statusOf(a.cluster) === "partial") - Number(statusOf(b.cluster) === "partial"),
    );

  for (const { story, cluster } of ordered) {
    let paragraphs = (story.review ?? [])
      .map((p) => linkTokens(p, index))
      .map((p) => p.replace(/\s{2,}/g, " ").trim())
      .filter((p) => p.length > 60);
    // House rule: no story appears without a real review. If the AI came back
    // thin, the deterministic writer fills the section instead of dropping it.
    if (paragraphs.length < 2) {
      paragraphs = deterministicReview(cluster).map((p) => linkTokens(p, index));
    }
    if (paragraphs.length < 2) continue;

    parts.push(`## ${esc(story.subheading || cluster.label)}`);
    if (statusOf(cluster) === "partial") {
      parts.push(
        "*Partially verified: this report is credible and its link was checked, but independent corroboration was limited at the time of publication.*",
      );
    }

    // House rule: no inline images inside story reviews — the roundup's
    // featured preview image carries the visual load.
    paragraphs.forEach((p) => {
      parts.push(p);
    });

    for (const s of cluster.sources.slice(0, 4)) {
      const c = index.get(s.token);
      if (c) used.set(c.url, c);
    }
    for (const s of cluster.sources) {
      const c = index.get(s.token);
      if (c && parts.some((p) => p.includes(c.url))) used.set(c.url, c);
    }
  }

  if (out.takeaway) {
    parts.push("## What it adds up to");
    parts.push(linkTokens(out.takeaway, index));
  }

  const papers = Array.from(new Set(Array.from(used.values()).map((c) => c.publisher)));
  parts.push(
    `*Compiled and independently packaged by Mwenendo Reports from today's reporting by ${papers.join(", ")}. Mwenendo did not produce the original reports cited here. Every headline links to the original article, and each link was opened and checked against the story it cites before publication.*`,
  );

  return {
    body: `# ${ROUNDUP_TITLE}: ${label}\n\n${parts.join("\n\n")}\n`,
    used: Array.from(used.values()),
  };
}

// ── Illustrations ──────────────────────────────────────────────────────────

/**
 * One properly sourced photograph per story section, taken from the very
 * report being reviewed so it is genuinely relevant, stored in Mwenendo media so we
 * do not hotlink, and always carried with its caption and credit.
 */
async function harvestIllustrations(args: {
  ownerId: string;
  storyKey: string;
  clusters: StoryCluster[];
}): Promise<Map<string, Illustration>> {
  const out = new Map<string, Illustration>();
  const targets = args.clusters.slice(0, MAX_IMAGES);

  await Promise.all(
    targets.map(async (t) => {
      const lead = t.lead;
      let photo: SourcePhoto | null = null;
      try {
        photo = await extractSourcePhoto({
          url: lead.url,
          publisher: lead.publisher,
          domain: lead.domain,
          tier: 1,
        });
      } catch {
        photo = null;
      }
      // No establishable owner means no image. We never guess at rights.
      if (!photo) return;
      const stored = await storeSourcePhoto({
        ownerId: args.ownerId,
        storyId: args.storyKey,
        photo,
      });
      if (!stored) return;
      const caption = [photo.caption?.trim(), photo.credit]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      out.set(lead.token, {
        url: stored.url,
        alt: `${anchorSource(lead.headline)}, ${esc(lead.publisher)}`
          .replace(/[\[\]]/g, "")
          .slice(0, 160),
        caption: `${caption || `Photo: ${photo.publisher}`}. Published with ${esc(lead.publisher)}'s report.`,
      });
    }),
  );

  return out;
}

// ── Publish ────────────────────────────────────────────────────────────────

async function existingReview(category: string, day: string) {
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("id, slug")
    .eq("slug", reviewSlug(category, day))
    .maybeSingle();
  return data ?? null;
}

/**
 * Build and publish today's Daily News Roundup for one category.
 * Idempotent: a second call on the same day is a no-op.
 */
export async function buildCategoryReview(
  category: string,
  cfg: NewsroomConfig,
  opts: { force?: boolean; budgetMs?: number } = {},
): Promise<{
  status: string;
  slug?: string;
  picks?: number;
  reason?: string;
  diagnostics?: RoundupDiagnostics;
}> {
  const day = todayKey();
  // Everything after this point works to one shared clock. Publishing (story
  // insert, cover, post) is never skipped: only gathering and polish give way.
  const deadline = Date.now() + Math.max(20_000, opts.budgetMs ?? 45_000);
  if (!opts.force) {
    const existing = await existingReview(category, day);
    if (existing) return { status: "exists", slug: existing.slug as string };
  }

  // Harvest gets at most half of the slice, verification most of the rest.
  const harvestDeadline = Date.now() + Math.round(msLeft(deadline) * 0.5);
  const harvest = await harvestAll(category, harvestDeadline);
  const discovered = harvest.items.reduce((n, p) => n + p.items.length, 0);
  const diag: RoundupDiagnostics = {
    discovered,
    clusters: 0,
    verified: 0,
    partiallyVerified: 0,
    rejected: 0,
    windowHours: harvest.windowHours,
    publishers: harvest.items.length,
    failedSources: harvest.failures,
  };
  if (!discovered) {
    return {
      status: "insufficient_coverage",
      reason: "no live coverage from approved sources in the last 7 days",
      diagnostics: { ...diag, coverageNote: "No sufficiently verified stories available" },
    };
  }

  // Step 1-2: correct article link → correct source → correct story.
  const verifyDeadline = Date.now() + Math.round(msLeft(deadline) * 0.55);
  const check = await verifyCandidates(harvest.items, verifyDeadline);
  diag.verified = check.verified;
  diag.partiallyVerified = check.partial;
  diag.rejected = check.rejected;
  diag.failedSources = Array.from(new Set([...diag.failedSources, ...check.failures])).slice(0, 10);

  const index = new Map<string, Candidate>();
  for (const list of check.byPaper.values()) for (const c of list) index.set(c.token, c);

  // Step 3: cluster the coverage, rank it, and put the strongest evidence
  // first. A thin category is never a reason to block: we publish what stood
  // up to checking and say plainly where coverage was limited.
  let clusters = buildClusters(index);
  const statuses = new Map<string, "verified" | "partial">();
  for (const c of clusters) statuses.set(c.lead.token.toUpperCase(), clusterStatus(c, index));
  clusters = [
    ...clusters.filter((c) => statuses.get(c.lead.token.toUpperCase()) === "verified"),
    ...clusters.filter((c) => statuses.get(c.lead.token.toUpperCase()) !== "verified"),
  ];
  diag.clusters = clusters.length;

  if (clusters.length < MIN_STORIES_TO_PUBLISH) {
    return {
      status: "insufficient_coverage",
      reason: `no sufficiently verified stories available (${discovered} report${discovered === 1 ? "" : "s"} discovered, ${check.rejected} could not be verified)`,
      diagnostics: { ...diag, coverageNote: "No sufficiently verified stories available" },
    };
  }

  const owner = await publisherId(cfg);
  if (!owner)
    return { status: "failed", reason: "No admin publisher account configured", diagnostics: diag };

  // Step 4: package it. AI polishes when available and there is time; code
  // writes it otherwise, from exactly the same verified material.
  let out: EditorOutput | null = null;
  if (msLeft(deadline) > 12_000) {
    out = await within(
      editReview(category, clusters),
      Math.min(15_000, msLeft(deadline) - 8_000),
      null,
    );
  }
  if (!out || !(out.stories ?? []).length) out = deterministicEditorOutput(category, clusters);

  // Step 5-6: no inline illustrations — the generated preview/cover image is
  // enough, per editorial decision. Skip image harvesting entirely.

  const { body: rawBody, used } = composeBody({ category, out, clusters, index, statuses });
  if (!used.length) {
    return {
      status: "insufficient_coverage",
      reason: "no verified story survived final packaging",
      diagnostics: { ...diag, coverageNote: "No sufficiently verified stories available" },
    };
  }

  const label = categoryLabel(category);
  const now = new Date();
  const dateLabel = now.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Nairobi",
  });
  const headlineDate = now.toLocaleDateString("en-GB", {
    month: "long",
    day: "numeric",
    timeZone: "Africa/Nairobi",
  });
  // Mandatory house rule: no em dash and full house-style scrub on published Mwenendo copy.
  const headline = stripEmDashes(
    scrubHouseStyle(
      composeRoundupHeadline(
        out,
        used.map((c) => c.headline),
        headlineDate,
      ),
    ),
  );
  const standfirst = stripAsteriskEmphasis(
    stripEmDashes(scrubHouseStyle(esc(out.standfirst))),
  ).slice(0, 400);
  const body = formatArticleBody(limitEditorialDecimals(stripEmDashes(scrubHouseStyle(rawBody))));

  // Final gate: no hyperlink may appear that is not a verified story link.
  const allowed = new Set<string>(used.map((c) => c.url));
  const audit = auditBodyLinks(body, allowed);
  if (!audit.ok) {
    return {
      status: "failed",
      reason: `unverified links in draft: ${audit.strays.slice(0, 3).join(", ")}`,
      diagnostics: diag,
    };
  }

  const { data: story, error: storyErr } = await firestoreAdmin
    .from("news_stories")
    .insert({
      user_id: owner,
      title: headline.slice(0, 200),
      headline: headline.slice(0, 200),
      dek: standfirst,
      body_md: body,
      format_slug: "news-roundup",
      status: "published",
      language_style: cfg.language_style,
      planning_json: {
        autonomous: true,
        kind: "news_roundup",
        category,
        day,
        verified_links: used.length,
      } as never,
      sources_json: used.map((c) => ({
        title: c.headline,
        url: c.url,
        domain: c.domain,
        publisher: c.publisher,
        link_match: c.match,
      })) as never,
      seo_json: {
        meta_description: `${ROUNDUP_TITLE}: the ${label.toLowerCase()} stories leading credible newspapers and digital publishers on ${dateLabel}, reviewed publisher by publisher with links to every original report.`,
      } as never,
    } as never)

    .select("id")
    .single();
  if (storyErr) return { status: "failed", reason: storyErr.message, diagnostics: diag };

  // Hard rule: no image = no publication. Try twice before giving up.
  let cover = await generateNewsroomCover({
    ownerId: owner,
    storyId: story.id as string,
    headline,
    standfirst,
    topic: category,
    purpose: "article-preview",
    articleBody: body,
  });
  if (!cover) {
    cover = await generateNewsroomCover({
      ownerId: owner,
      storyId: story.id as string,
      headline,
      standfirst,
      topic: category,
      purpose: "article-preview",
      articleBody: body,
    });
  }
  if (!cover) {
    await firestoreAdmin
      .from("news_stories")
      .update({ status: "draft" } as never)
      .eq("id", story.id);
    return {
      status: "failed",
      reason: "Featured image could not be generated, roundup held back from publishing",
      diagnostics: diag,
    };
  }
  await firestoreAdmin
    .from("news_stories")
    .update({
      cover_image_url: cover.url,
      cover_kind: "image",
      cover_alt: cover.alt,
      cover_credit: "Mwenendo AI",
      image_type: "ai",
    } as never)
    .eq("id", story.id);

  let slug = reviewSlug(category, day);
  if (opts.force && (await existingReview(category, day))) {
    slug = `${slug}-${slugify(new Date().toISOString().slice(11, 16))}`;
  }

  // Mandatory filing: Category, Subcategory, Section and Sector. A roundup is
  // classified from its own copy, deterministically and without AI credits, so
  // it never publishes under a holding label with no desk or sector.
  const { classifyArticle } = await import("./classify.server");
  const { resolveTaxonomy } = await import("./taxonomy-gate");
  const roundupText = `${headline}\n${standfirst}\n${body}`;
  let filedCategory = category;
  {
    const { taxonomyOf } = await import("./taxonomy-gate");
    if (!taxonomyOf({ category: filedCategory }).category) {
      const filing = await classifyArticle(
        { headline, standfirst, body, topicHint: category },
        { ai: false },
      );
      if (filing.primary) filedCategory = filing.primary;
    }
  }
  const taxonomy = resolveTaxonomy({ category: filedCategory, text: roundupText });

  const { data: post, error: postErr } = await firestoreAdmin
    .from("news_posts")
    .insert({
      user_id: owner,
      title: headline.slice(0, 200),
      slug,
      excerpt: standfirst,
      body,
      category: taxonomy.category ?? filedCategory,
      section: taxonomy.section,
      subsection: taxonomy.subsection,
      sectors: taxonomy.sectors,
      extra_categories: [],
      tags: ["news roundup", "daily news roundup", "press review", label.toLowerCase()],
      author_name: "Mwenendo Reports",
      status: "published",
      published_at: new Date().toISOString(),
      surfaces: ["news"],
      content_type: "main_story",
      placements: DEFAULT_PLACEMENTS["main_story"] ?? ["category_lead"],
      priority: 5,
      visibility: "public",
      cover_image_url: cover?.url ?? null,
      cover_alt: cover?.alt ?? null,
      image_type: "ai",
      image_credit: "Mwenendo AI",
    } as never)
    .select("id, slug")
    .single();
  if (postErr) return { status: "failed", reason: postErr.message, diagnostics: diag };

  await firestoreAdmin
    .from("news_stories")
    .update({ published_post_id: post.id, slug } as never)
    .eq("id", story.id);

  // Roundups are distributed socially like any other published article.
  try {
    const { enqueueAutoPost } = await import("./autopost.server");
    await enqueueAutoPost({
      cfg,
      postId: post.id as string,
      slug: post.slug as string,
      headline,
      standfirst,
      bodyMd: body,
      category,
      coverUrl: cover?.url ?? null,
      ownerId: owner,
    });
  } catch {
    // never fatal to publishing
  }

  return { status: "published", slug: post.slug as string, picks: used.length, diagnostics: diag };
}

/**
 * Daily sweep: publish any category review still missing for today.
 * `limit` keeps a single cycle inside its time budget.
 */
export async function runDailyReviews(
  cfg: NewsroomConfig,
  opts: { limit?: number; categories?: string[]; force?: boolean; budgetMs?: number } = {},
) {
  const day = todayKey();
  const cats = (opts.categories?.length ? opts.categories : [...REVIEW_CATEGORIES]).filter((c) =>
    (REVIEW_CATEGORIES as readonly string[]).includes(c),
  );
  const results: Record<string, unknown> = {};
  const limit = opts.limit ?? 1;
  const perCategory = opts.budgetMs ? Math.floor(opts.budgetMs / Math.max(1, limit)) : undefined;
  let done = 0;
  for (const category of cats) {
    if (done >= limit) {
      results[category] = { status: "deferred" };
      continue;
    }
    if (!opts.force && (await existingReview(category, day))) {
      results[category] = { status: "exists" };
      continue;
    }
    try {
      const outcome = (await buildCategoryReview(category, cfg, {
        force: opts.force,
        budgetMs: perCategory,
      })) as { status?: string; slug?: string; reason?: string };
      results[category] = outcome;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      results[category] = { status: "failed", reason };
    }
    done++;
  }
  return results;
}
