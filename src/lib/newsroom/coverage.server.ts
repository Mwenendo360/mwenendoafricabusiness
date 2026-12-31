// ── Multi-Source Story Discovery ───────────────────────────────────────────
// Given one detected top story, sweep the wider information landscape for every
// credible report on the SAME story, cluster them, strip duplicates while
// keeping distinct outlets and perspectives, and hand the whole cluster to the
// Autonomous Command Centre as a single lead.
//
// The cluster never shortcuts editorial: the lead enters the normal
// Research → Verify → Write → Review/Score → Publish workflow.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { googleNews, googleWebSearch, clusterKeyFor, domainOf, type FeedItem } from "./ai.server";
import { fingerprint, similarity, tokenise } from "./dedupe";
import { independentCredibleSources, FAST_TRACK_MIN_SOURCES } from "./fasttrack";
import type { NewsroomConfig } from "./config";
import { harvestClusterPhoto, type SourcePhoto } from "./photos.server";
import { filterAllowed } from "./source-policy.server";

export type ClusterSource = {
  url: string;
  title: string;
  publisher: string;
  domain: string;
  published_at: string | null;
  snippet: string;
  tier: 1 | 2 | 3;
  primary_source: boolean;
  match: number;
  origin: "seed" | "google_news" | "google_search" | "provided";
};

export type StoryCluster = {
  cluster_key: string;
  title: string;
  topic: string | null;
  region: string;
  seed_url: string;
  sources: ClusterSource[];
  publishers: string[];
  earliest: string | null;
  latest: string | null;
  primary_sources: number;
  credible_sources: number;
  /**
   * Lead photograph recovered from the source coverage, with caption and
   * ownership. Null when no image could be attributed with reasonable
   * confidence, in which case the article uses an approved AI illustration.
   */
  photo: SourcePhoto | null;
};

/** Reputable publishers we trust for corroboration. */
const REPUTABLE: { domain: string; name: string }[] = [
  { domain: "reuters.com", name: "Reuters" },
  { domain: "apnews.com", name: "Associated Press" },
  { domain: "bbc.com", name: "BBC" },
  { domain: "bbc.co.uk", name: "BBC" },
  { domain: "bloomberg.com", name: "Bloomberg" },
  { domain: "ft.com", name: "Financial Times" },
  { domain: "nytimes.com", name: "The New York Times" },
  { domain: "wsj.com", name: "The Wall Street Journal" },
  { domain: "washingtonpost.com", name: "The Washington Post" },
  { domain: "theguardian.com", name: "The Guardian" },
  { domain: "aljazeera.com", name: "Al Jazeera" },
  { domain: "npr.org", name: "NPR" },
  { domain: "economist.com", name: "The Economist" },
  { domain: "cnbc.com", name: "CNBC" },
  { domain: "axios.com", name: "Axios" },
  { domain: "politico.com", name: "Politico" },
  { domain: "afp.com", name: "AFP" },
  { domain: "nation.africa", name: "Daily Nation" },
  { domain: "standardmedia.co.ke", name: "The Standard" },
  { domain: "the-star.co.ke", name: "The Star" },
  { domain: "citizen.digital", name: "Citizen Digital" },
  { domain: "capitalfm.co.ke", name: "Capital FM" },
  { domain: "businessdailyafrica.com", name: "Business Daily" },
  { domain: "businessdaily.co.ke", name: "Business Daily" },
  { domain: "theeastafrican.co.ke", name: "The East African" },
  { domain: "kbc.co.ke", name: "KBC" },
  { domain: "tuko.co.ke", name: "Tuko" },
  { domain: "africanews.com", name: "Africanews" },
];

const PRIMARY_HINTS = [
  ".go.ke",
  ".gov",
  ".gov.uk",
  ".int",
  ".edu",
  "parliament.",
  "statehouse",
  "who.int",
  "worldbank.org",
  "imf.org",
  "un.org",
  "centralbank",
];

function reputable(domain: string) {
  return REPUTABLE.find((r) => domain === r.domain || domain.endsWith(`.${r.domain}`));
}

function isPrimary(url: string) {
  const u = url.toLowerCase();
  return PRIMARY_HINTS.some((h) => u.includes(h));
}

function tierFor(url: string, domain: string): 1 | 2 | 3 {
  if (isPrimary(url)) return 1;
  if (reputable(domain)) return 2;
  return 3;
}

/** Distinctive search phrase from the seed headline (drops filler words). */
function coverageQuery(title: string): string {
  const words = tokenise(title);
  const ranked = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 6);
  return ranked.join(" ") || title.slice(0, 80);
}

function toItemSource(i: FeedItem, origin: ClusterSource["origin"]): ClusterSource | null {
  const url = String(
    (i as { url?: string; link?: string }).url ?? (i as { link?: string }).link ?? "",
  );
  const title = String((i as { title?: string }).title ?? "").trim();
  if (!url || !title) return null;
  const domain = domainOf(url) || "";
  if (!domain) return null;
  return {
    url,
    title: title.slice(0, 280),
    publisher: (i as { source?: string }).source || reputable(domain)?.name || domain,
    domain,
    published_at: ((i as { publishedAt?: string | null }).publishedAt ?? null) as string | null,
    snippet: String((i as { snippet?: string }).snippet ?? "").slice(0, 400),
    tier: tierFor(url, domain),
    primary_source: isPrimary(url),
    match: 1,
    origin,
  };
}

export type ClusterInput = {
  headline: string;
  url: string;
  source?: string;
  domain?: string;
  publishedAt?: string | null;
  snippet?: string;
  region?: string;
  topic?: string | null;
  /** Corroborating sources already known from the headline fetch. */
  related?: Array<{ url: string; title?: string; source?: string; domain?: string }>;
};

const MATCH_THRESHOLD = 0.34;
const MAX_PER_DOMAIN = 2;
const MAX_SOURCES = 18;

/**
 * Detect the full information landscape around one story: search every angle,
 * keep only reports that are genuinely the same story, then dedupe.
 */
export async function buildStoryCluster(input: ClusterInput): Promise<StoryCluster> {
  const title = input.headline.trim();
  const region = (input.region || "Global").trim();
  const gnRegion = /kenya/i.test(region) ? "KE" : /africa/i.test(region) ? "AF" : "WORLD";
  const query = coverageQuery(title);

  const seed: ClusterSource = {
    url: input.url,
    title: title.slice(0, 280),
    publisher: input.source || input.domain || domainOf(input.url) || "Source",
    domain: input.domain || domainOf(input.url) || "",
    published_at: input.publishedAt ?? null,
    snippet: (input.snippet ?? "").slice(0, 400),
    tier: tierFor(input.url, input.domain || domainOf(input.url) || ""),
    primary_source: isPrimary(input.url),
    match: 1,
    origin: "seed",
  };

  const provided: ClusterSource[] = (input.related ?? []).flatMap((r) => {
    if (!r.url) return [];
    const domain = r.domain || domainOf(r.url) || "";
    if (!domain) return [];
    return [
      {
        url: r.url,
        title: (r.title ?? title).slice(0, 280),
        publisher: r.source || reputable(domain)?.name || domain,
        domain,
        published_at: null,
        snippet: "",
        tier: tierFor(r.url, domain),
        primary_source: isPrimary(r.url),
        match: 1,
        origin: "provided" as const,
      },
    ];
  });

  const [gnMain, gnQuoted, gnOfficial, gWeb] = await Promise.all([
    googleNews({ query, region: gnRegion, withinHours: 72 }).catch(() => []),
    googleNews({ query: `"${title.slice(0, 90)}"`, region: gnRegion, withinHours: 168 }).catch(
      () => [],
    ),
    googleNews({
      query: `${query} statement OR official OR government`,
      region: gnRegion,
      withinHours: 168,
    }).catch(() => []),
    googleWebSearch(`${query} ${title.slice(0, 80)}`, 6).catch(() => ({
      results: [],
      summary: "",
    })),
  ]);

  const harvested: ClusterSource[] = [
    ...gnMain.map((i) => toItemSource(i, "google_news")),
    ...gnQuoted.map((i) => toItemSource(i, "google_news")),
    ...gnOfficial.map((i) => toItemSource(i, "google_news")),
    ...gWeb.results.map((r) =>
      toItemSource(
        {
          title: r.title,
          url: r.url,
          snippet: r.snippet,
          source: r.domain,
          publishedAt: r.publishedAt,
        },
        "google_search",
      ),
    ),
  ].filter(Boolean) as ClusterSource[];

  // Source control: a disabled or unregistered publisher never enters a
  // cluster, so it can never be scraped, quoted or attributed downstream.
  const rawPool = [seed, ...provided, ...harvested];
  const pool = (await filterAllowed(rawPool, (s) => s.url)).kept;

  // Same-story filter + duplicate removal (distinct outlets and angles kept).
  const seenUrl = new Set<string>();
  const seenPrint = new Set<string>();
  const perDomain = new Map<string, number>();
  const kept: ClusterSource[] = [];

  for (const s of pool) {
    if (!s.url || seenUrl.has(s.url)) continue;
    const match = s.origin === "seed" || s.origin === "provided" ? 1 : similarity(title, s.title);
    if (match < MATCH_THRESHOLD) continue;
    const print = fingerprint(s.title);
    // Same publisher republishing the identical headline is a duplicate.
    const dupKey = `${s.domain}|${print}`;
    if (seenPrint.has(dupKey)) continue;
    const count = perDomain.get(s.domain) ?? 0;
    if (count >= MAX_PER_DOMAIN) continue;
    seenUrl.add(s.url);
    seenPrint.add(dupKey);
    perDomain.set(s.domain, count + 1);
    kept.push({ ...s, match: Math.round(match * 100) / 100 });
  }

  // Credibility-first ordering: primary sources, then reputable outlets, then
  // closeness of match, then recency.
  kept.sort((a, b) => {
    if (a.origin === "seed") return -1;
    if (b.origin === "seed") return 1;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.match !== a.match) return b.match - a.match;
    return (b.published_at ?? "").localeCompare(a.published_at ?? "");
  });

  const sources = kept.slice(0, MAX_SOURCES);
  const dates = sources.map((s) => s.published_at).filter(Boolean) as string[];
  dates.sort();

  // Fetch the photograph the outlets published with the story, together with
  // its caption and credit. Rights are checked inside the harvester.
  const photo = await harvestClusterPhoto(sources).catch(() => null);

  return {
    cluster_key: clusterKeyFor(title),
    title: title.slice(0, 220),
    topic: input.topic ?? null,
    region: gnRegion,
    seed_url: input.url,
    sources,
    publishers: [...new Set(sources.map((s) => s.publisher))],
    earliest: dates[0] ?? null,
    latest: dates[dates.length - 1] ?? null,
    primary_sources: sources.filter((s) => s.tier === 1).length,
    credible_sources: sources.filter((s) => s.tier <= 2).length,
    photo,
  };
}

/**
 * Hand a cluster to the Autonomous Command Centre as one lead. The lead carries
 * every source URL, publisher, timestamp and tier so research, verification and
 * inline attribution all work from the full landscape. It enters the normal
 * workflow: nothing publishes just because several outlets ran the story.
 */
export async function exportClusterAsLead(
  cluster: StoryCluster,
  cfg: NewsroomConfig,
  opts?: { note?: string; topic?: string; direct?: boolean },
) {
  const title = cluster.title;
  const print = fingerprint(title);
  const clusterKey = cluster.cluster_key;

  // 1. Check whether Mwenendo actually has a published or scheduled article on this story.
  const postSince = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data: recentPosts } = await firestoreAdmin
    .from("news_posts")
    .select("id, slug, title, status, published_at, created_at")
    .in("status", ["published", "scheduled"])
    .gte("created_at", postSince)
    .limit(300);

  const livePost = (
    (recentPosts ?? []) as Array<{
      id: string;
      slug: string | null;
      title: string | null;
      status: string | null;
    }>
  ).find((p) => {
    const pTitle = String(p.title ?? "").trim();
    if (!pTitle) return false;
    return (
      (print && fingerprint(pTitle) === print) ||
      (clusterKey && clusterKeyFor(pTitle) === clusterKey) ||
      similarity(title, pTitle) >= 0.72
    );
  });

  if (livePost) {
    return {
      lead_id: null as string | null,
      duplicate: true as const,
      duplicate_kind: "published" as const,
      slug: livePost.slug ?? null,
      post_title: livePost.title ?? null,
      lead_status: null as string | null,
      sources: cluster.sources.length,
    };
  }

  // 2. Check recent newsroom_leads for matching fingerprint / cluster key.
  // An un-published lead (discovered, shortlisted, stalled, failed, rejected, etc.)
  // does NOT mean Mwenendo carries the story.
  const since = new Date(Date.now() - 10 * 864e5).toISOString();
  const { data: recentLeads } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, title, title_fingerprint, cluster_key, status, post_id, updated_at, discovered_at")
    .gte("discovered_at", since)
    .limit(400);

  const matchingLead = (
    (recentLeads ?? []) as Array<{
      id: string;
      title: string | null;
      title_fingerprint: string | null;
      cluster_key: string | null;
      status: string | null;
      post_id: string | null;
      updated_at: string | null;
    }>
  ).find(
    (row) =>
      (print && row.title_fingerprint === print) ||
      (clusterKey && row.cluster_key === clusterKey),
  );

  let reuseLeadId: string | null = null;
  if (matchingLead) {
    if (matchingLead.post_id) {
      const { data: linkedPost } = await firestoreAdmin
        .from("news_posts")
        .select("id, slug, title, status")
        .eq("id", matchingLead.post_id)
        .maybeSingle();
      const post = linkedPost as {
        id?: string;
        slug?: string | null;
        title?: string | null;
        status?: string | null;
      } | null;
      if (post && (post.status === "published" || post.status === "scheduled")) {
        return {
          lead_id: matchingLead.id,
          duplicate: true as const,
          duplicate_kind: "published" as const,
          slug: post.slug ?? null,
          post_title: post.title ?? null,
          lead_status: matchingLead.status ?? null,
          sources: cluster.sources.length,
        };
      }
    }

    const leadStatus = String(matchingLead.status ?? "");
    const updatedMs = matchingLead.updated_at ? Date.parse(matchingLead.updated_at) : 0;
    const activelyWriting =
      (leadStatus === "writing" || leadStatus === "publishing") &&
      Number.isFinite(updatedMs) &&
      Date.now() - updatedMs < 15 * 60_000;

    if (opts?.direct) {
      if (activelyWriting) {
        return {
          lead_id: matchingLead.id,
          duplicate: true as const,
          duplicate_kind: "in_progress" as const,
          slug: null as string | null,
          post_title: null as string | null,
          lead_status: leadStatus,
          sources: cluster.sources.length,
        };
      }
      // Unpublished or stalled/closed lead: promote in place for direct writing.
      reuseLeadId = matchingLead.id;
    } else {
      const terminalOrFailed = new Set(["rejected", "dismissed", "archived", "failed"]);
      if (!terminalOrFailed.has(leadStatus)) {
        return {
          lead_id: matchingLead.id,
          duplicate: true as const,
          duplicate_kind: "queued" as const,
          slug: null as string | null,
          post_title: null as string | null,
          lead_status: leadStatus,
          sources: cluster.sources.length,
        };
      }
      reuseLeadId = matchingLead.id;
    }
  }

  // Direct Top Stories processing never enters the review queue: the story is
  // written, verified and published in one pass, and only a failed quality or
  // verification check sends it to a human.
  const holdSeconds = opts?.direct ? 0 : (cfg.review_hold_seconds ?? 0);
  const best = cluster.sources[0];
  const tier = Math.min(...cluster.sources.map((s) => s.tier)) as 1 | 2 | 3;

  // Fast-track gate: count only genuinely independent credible reports (no
  // duplicates, no syndicated copies, no sibling titles under one owner).
  const independence = independentCredibleSources(cluster.sources);

  const leadRecord = {
    cluster_key: cluster.cluster_key,
    title_fingerprint: print,
    title,
    url: cluster.seed_url,
    domain: best?.domain ?? domainOf(cluster.seed_url),
    source_tier: tier,
    topic: opts?.topic || cluster.topic || "general",
    region: cluster.region,
    format_slug: cfg.default_format,
    content_type: "standard",
    summary:
      `${cluster.sources.length} sources across ${cluster.publishers.length} publishers covering this story.${
        best?.snippet ? ` ${best.snippet}` : ""
      }`.slice(0, 1200),
    angle: opts?.note?.trim()
      ? opts.note.trim().slice(0, 500)
      : "Report the original news story straight: rewrite and synthesise the retrieved coverage into an original Mwenendo version, preserving the core angle, key facts, context and news value, with inline attribution and hyperlinks to each outlet. No new angle or analysis at this stage.",
    status: "shortlisted",
    attempts: 0,
    priority: cluster.credible_sources >= 3 ? 5 : 4,
    confidence: Math.min(95, 50 + cluster.credible_sources * 8 + cluster.primary_sources * 10),
    needs_review: holdSeconds !== 0,
    review_hold_until:
      holdSeconds > 0 ? new Date(Date.now() + holdSeconds * 1000).toISOString() : null,
    review_reason:
      holdSeconds === 0
        ? null
        : `Multi-source cluster: ${cluster.sources.length} reports, ${cluster.primary_sources} primary, ${cluster.credible_sources} reputable.`.slice(
            0,
            300,
          ),
    last_error: null,
    risk_flags: (cluster.sources.length < 2 ? ["single_source"] : []) as never,
    origin: "cluster",
    signals: [
      ...cluster.sources.map((s) => ({
        kind: "cluster_source",
        title: s.title,
        url: s.url,
        source: s.publisher,
        domain: s.domain,
        published_at: s.published_at,
        snippet: s.snippet,
        tier: s.tier,
        primary_source: s.primary_source,
        match: s.match,
        discovered_via: s.origin,
        independent: independence.independent.some((i) => i.url === s.url),
      })),
      ...(cluster.photo
        ? [
            {
              kind: "source_photo",
              image_url: cluster.photo.source_url,
              page_url: cluster.photo.page_url,
              publisher: cluster.photo.publisher,
              domain: cluster.photo.domain,
              caption: cluster.photo.caption,
              owner: cluster.photo.owner,
              credit: cluster.photo.credit,
              rights_basis: cluster.photo.rights_basis,
            },
          ]
        : []),
      {
        kind: "fast_track",
        // Top Stories exports always skip the research desk: the coverage
        // below was retrieved at export time.
        direct_to_writing: true,
        eligible: true,
        multi_source_eligible: independence.fastTrack,
        independent_sources: independence.count,
        threshold: FAST_TRACK_MIN_SOURCES,
        excluded: independence.dropped.slice(0, 12),
      },
    ] as never,
  };

  const leadWrite = reuseLeadId
    ? await firestoreAdmin
        .from("newsroom_leads")
        .update(leadRecord as never)
        .eq("id", reuseLeadId)
        .select("*")
        .maybeSingle()
    : await firestoreAdmin
        .from("newsroom_leads")
        .insert(leadRecord as never)
        .select("*")
        .maybeSingle();

  const { data: lead, error } = leadWrite;

  if (error || !lead) throw new Error(error?.message ?? "Could not create lead");
  const leadId = (lead as { id: string }).id;

  await firestoreAdmin.from("newsroom_events").insert({
    lead_id: leadId,
    stage: "discover",
    level: "info",
    message:
      `Multi-source cluster exported from Top Stories: ${cluster.sources.length} reports from ${cluster.publishers
        .slice(0, 6)
        .join(
          ", ",
        )}${cluster.publishers.length > 6 ? " and others" : ""}. ${`Sent straight to writing on the original news angle (${independence.count} independent credible source${
        independence.count === 1 ? "" : "s"
      } of ${cluster.sources.length} retrieved). Research desk skipped; fact-check, verification and review still run.`}`.slice(
        0,
        400,
      ),
    payload: {
      cluster_key: cluster.cluster_key,
      publishers: cluster.publishers,
      earliest: cluster.earliest,
      latest: cluster.latest,
      fast_track: true,
      direct_to_writing: true,
      independent_sources: independence.count,
      excluded: independence.dropped.slice(0, 12),
      sources: cluster.sources.map((s) => ({
        url: s.url,
        publisher: s.publisher,
        published_at: s.published_at,
        tier: s.tier,
      })),
    } as never,
  } as never);

  return {
    lead_id: leadId,
    lead: lead as Record<string, unknown>,
    duplicate: false,
    sources: cluster.sources.length,
    independent_sources: independence.count,
    fast_track: true,
  };
}
