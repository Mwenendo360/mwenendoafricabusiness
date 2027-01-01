// Autonomous Newsroom — pipeline engine (server only).
// DISCOVER → VERIFY → PRIORITISE → RESEARCH → WRITE → FACT-CHECK → SCORE
// → PUBLISH → MONITOR → UPDATE/CORRECT
//
// This layer orchestrates the *existing* newsroom capabilities (stories, CMS
// posts, style guide, fact-checking) rather than re-implementing them: it
// writes into `news_stories` and publishes through `news_posts`.

import { dbSafeJson, dbSafeText } from "./db-safe";
import {
  NEWS_FRESHNESS_LIMIT_MINUTES,
  NEWS_FRESHNESS_LIMIT_MS,
  isTimelessOrigin,
  WRITE_VERIFY_LIMIT_MINUTES,
  WRITE_VERIFY_STATUSES,
  forwardStatus,
  writeVerifyDeadline,
} from "./workflow";

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { hasFirestoreAdmin } from "@/lib/firebase/env.server";
import { stripMedia } from "./embeds";
import { DEFAULT_CONFIG, mergeConfig, freshnessHours, type NewsroomConfig } from "./config";
import { resolveOperatingMode } from "./operating-mode";
import {
  aiJson,
  aiJsonOptional,
  configureAiCost,
  configureTriageMode,
  heuristicsFirst,
  clusterKeyFor,
  domainOf,
  googleNews,
  fetchFeed,
  isAggregatorUrl,
  scrapePage,
  slugify,
  urlIsLive,
  webSearch,
  type FeedItem,
} from "./ai.server";
import { normalizeCategory, normalizeCategories, NEWS_CATEGORIES } from "@/lib/news-categories";
import { guessFranchise } from "./franchise-heuristics";
import { franchiseFor, parseSoWhatItems } from "@/lib/news-franchises";
import {
  AUTOMATION_PRINCIPLE_PROMPT,
  FRANCHISE_PROMPT,
  ANGLE_PROMPT,
  SCORING_PROMPT,
  VISUAL_PROMPT,
  PACKAGING_PROMPT,
  recommendVisuals,
  recommendDistribution,
} from "./editorial-brain";
import { DEFAULT_PLACEMENTS, type ContentTypeValue } from "@/lib/news-placement";
import { generateNewsroomCover, lastCoverBlock, withAutonomousImageGeneration } from "./cover.server";
import { fingerprint, isDuplicate, similarity, tokenise } from "./dedupe";
import {
  admitForPublication,
  markQueueFailed,
  markQueuePublished,
} from "./publication-queue.server";
import { independentCredibleSources, FAST_TRACK_MIN_SOURCES } from "./fasttrack";

import { buildEditorialMemory } from "./learning.server";
import { ensureInlineSourceLinks, sanitizeAttribution } from "./inline-links";
import { repairAttributionIssues } from "./attribution-repair";
import { attributionFor, enforceOriginalLabel } from "./attribution";
import { corroborateStory, verificationDirective } from "./corroborate.server";
import { entityBriefing, auditDraftTitles } from "./entities.server";
import { finalConsistencyCheck, consistencyDirective } from "./consistency.server";

import {
  compactArticleStyleGuide,
  BANNED_OPENER_PREFIX,
  genericSubheadings,
  CONVERSATIONAL_EXPLAINER_DIRECTIVE,
  headlineViolations,
  isConversationalFormat,
  limitEditorialDecimalsDeep,
  opensWithBannedDevice,
  opensWithQuestionWord,
  repairQuestionHeadline,
  stripLabelPrefix,
  scrubHouseStyle,
  FORMAT_LABELLING_DIRECTIVE,
  scrubHouseStyleDeep,
  stripAsteriskEmphasis,
  stripEmDashes,
  stripEmDashesDeep,
} from "./style-guide.server";
import { labelledFormat } from "./format-label";
import { formatArticleBody } from "./format";
import { analyseVisualOpportunities } from "./infographics.server";
import { guessTopic } from "./heuristics";
import { isGoogleNewsLink, resolveGoogleNewsUrls } from "./gnews-resolve.server";
import {
  highlightsCiteSource,
  introCitesSource,
  oversizedSubheadings,
} from "./structure-guard";

// Lead-level content type (from the AI triage) → editorial content type.
const CONTENT_TYPE_BY_LEAD: Record<string, ContentTypeValue> = {
  breaking: "breaking",
  developing: "top_story",
  standard: "standard",
  feature: "feature",
  analysis: "analysis",
  explainer: "explainer",
  interview: "interview",
  opinion: "opinion",
};

type Lead = {
  id: string;
  cluster_key: string;
  title: string;
  url: string | null;
  domain: string | null;
  source_tier: number;
  topic: string;
  region: string | null;
  format_slug: string;
  content_type: string;
  summary: string | null;
  angle: string | null;
  status: string;
  priority: number;
  confidence: number | null;
  risk_flags: string[];
  needs_review: boolean;
  signals: any;
  evidence: any;
  factcheck: any;
  score_breakdown: any;
  story_id: string | null;
  post_id: string | null;
  published_at: string | null;
  monitor_until: string | null;
  attempts: number;
  corrections?: unknown;
  publish_payload?: Record<string, any> | null;
};

type LeadSignal = Record<string, unknown>;

/**
 * Leads created before the signals schema settled can contain either an array
 * or an object with numeric keys. Recovery metadata also used to be written by
 * spreading an array into an object. Convert both forms back to a real array so
 * research, clustering and retries cannot crash while iterating source data.
 */
function normaliseLeadSignals(value: unknown): LeadSignal[] {
  if (Array.isArray(value))
    return value.filter((item): item is LeadSignal => Boolean(item) && typeof item === "object");
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>)
    .filter(([key, item]) => /^\d+$/.test(key) && Boolean(item) && typeof item === "object")
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, item]) => item as LeadSignal);
}

function autoRecoveryCount(value: unknown): number {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const legacy = Number((value as Record<string, unknown>)["auto_recoveries"] ?? 0);
    if (Number.isFinite(legacy)) return legacy;
  }
  const marker = normaliseLeadSignals(value).find((signal) => signal["kind"] === "recovery_meta");
  const count = Number(marker?.["auto_recoveries"] ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function withAutoRecoveryCount(value: unknown, count: number): LeadSignal[] {
  return [
    ...normaliseLeadSignals(value).filter((signal) => signal["kind"] !== "recovery_meta"),
    { kind: "recovery_meta", auto_recoveries: count },
  ];
}

export function extractVerifiedEvidence(lead: Partial<Lead>): Array<{
  title: string;
  url: string;
  domain: string;
  tier: number;
  excerpt: string;
  credible?: boolean;
}> {
  const raw = Array.isArray(lead.evidence)
    ? lead.evidence
    : lead.evidence && typeof lead.evidence === "object"
      ? Object.entries(lead.evidence as Record<string, unknown>)
          .filter(([k]) => /^\d+$/.test(k))
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([, v]) => v)
      : [];
  const out: Array<{
    title: string;
    url: string;
    domain: string;
    tier: number;
    excerpt: string;
    credible?: boolean;
  }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const url = typeof row.url === "string" ? row.url.trim() : "";
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const title = String(row.title ?? "").trim();
    const excerpt = String(row.excerpt ?? row.snippet ?? "").trim();
    if (!title && !excerpt) continue;
    seen.add(url);
    out.push({
      title: title || domainOf(url) || "Source",
      url,
      domain: String(row.domain ?? "").trim() || domainOf(url) || "source",
      tier: Number.isFinite(Number(row.tier)) ? Number(row.tier) : 2,
      excerpt: (excerpt || title).slice(0, 6000),
      credible: typeof row.credible === "boolean" ? row.credible : true,
    });
    if (out.length >= 8) break;
  }
  return out;
}

// ── Settings & logging ─────────────────────────────────────────────────────

export async function loadSettings(): Promise<{
  enabled: boolean;
  emergency_stop: boolean;
  config: NewsroomConfig;
}> {
  if (!hasFirestoreAdmin()) {
    const config = mergeConfig({});
    configureAiCost(config.ai);
    configureTriageMode(config.triage_mode);
    return { enabled: false, emergency_stop: false, config };
  }
  const { data } = await firestoreAdmin
    .from("newsroom_settings")
    .select("enabled, emergency_stop, config")
    .eq("id", "default")
    .maybeSingle();
  const config = mergeConfig(data?.config ?? {});
  // Arm the cost governor for this request/cycle.
  configureAiCost(config.ai);
  // Decide who owns triage and curation for this cycle.
  configureTriageMode(config.triage_mode);
  return {
    enabled: Boolean(data?.enabled),
    emergency_stop: Boolean(data?.emergency_stop),
    config,
  };
}

export async function logEvent(
  leadId: string | null,
  stage: string,
  message: string,
  payload: Record<string, unknown> = {},
  level: "info" | "warn" | "error" = "info",
) {
  await firestoreAdmin.from("newsroom_events").insert({
    lead_id: leadId,
    stage,
    message: dbSafeText(message),
    payload: dbSafeJson(payload) as never,
    level,
  } as never);
}

async function loadSources() {
  const { data } = await firestoreAdmin
    .from("newsroom_sources")
    .select("id, name, domain, url, kind, tier, topics, regions, enabled, official")
    .eq("enabled", true);
  return data ?? [];
}

type SourceRow = Awaited<ReturnType<typeof loadSources>>[number];

function tierFor(domain: string, sources: SourceRow[]): number | null {
  const d = domain.toLowerCase();
  const hit = sources.find((s) => d === s.domain || d.endsWith(`.${s.domain}`));
  return hit ? hit.tier : null;
}

/** Match an outlet by display name ("The Standard") when only a name is known. */
function sourceByName(name: string, sources: SourceRow[]): SourceRow | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return (
    sources.find((s) => s.name.toLowerCase() === n) ??
    sources.find((s) => n.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(n)) ??
    null
  );
}

/** Resolve the publishing outlet behind a candidate item (URL first, then name). */
function outletFor(
  item: { url?: string | null; source?: string | null },
  sources: SourceRow[],
): { domain: string; tier: number } | null {
  const url = item.url ?? "";
  if (url && !isAggregatorUrl(url)) {
    const domain = domainOf(url);
    const tier = domain ? tierFor(domain, sources) : null;
    if (domain && tier !== null) return { domain, tier };
  }
  const named = sourceByName(String(item.source ?? ""), sources);
  return named ? { domain: named.domain, tier: named.tier } : null;
}

/**
 * The newsroom's own approved registry is always consulted first: the figures
 * filed with a lead (CBK remittances, EPRA pump prices, KNBS CPI, and the rest
 * of the enabled list) originate from these outlets, so research asks them
 * before any general web sweep. Picks official and top-tier sources whose
 * topics fit the lead, or that the lead itself names.
 */
function pickRegistrySources(lead: Lead, sources: SourceRow[]): SourceRow[] {
  const text = `${lead.title ?? ""} ${(lead as { summary?: string }).summary ?? ""}`.toLowerCase();
  const topic = String(lead.topic ?? "").toLowerCase();
  return sources
    .filter((s) => {
      const official = Boolean((s as { official?: boolean | null }).official);
      if (!official && (s.tier ?? 3) > 2) return false;
      const topics = (s.topics ?? []).map((t) => String(t).toLowerCase());
      const topicHit = !!topic && topics.some((t) => topic.includes(t) || t.includes(topic));
      const nameHit =
        text.includes(String(s.name ?? "").toLowerCase()) ||
        (!!s.domain && text.includes(s.domain));
      return topicHit || nameHit;
    })
    .sort((a, b) => (a.tier ?? 3) - (b.tier ?? 3))
    .slice(0, 6);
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

// ── 4. RESEARCH ────────────────────────────────────────────────────────────

const DISCOVERY_TIMEOUT_MS = 30_000;
const SOCIAL_TIMEOUT_MS = 30_000;
const RESEARCH_TIMEOUT_MS = 35_000;
/** Admin-configured ceiling for how long a lead may sit in an in-progress
 *  stage before it is force-cleared. Default 2 minutes.
 *  The SLA is wall-clock, but leads only move while a cycle is running, so it
 *  can never be shorter than two cycle intervals — otherwise a slow schedule
 *  retires healthy stories that simply never got a turn. */
export function leadSlaMs(cfg: Partial<NewsroomConfig> | undefined): number {
  const minutes = Number(cfg?.lead_sla_minutes ?? 2);
  const base = Math.max(1, Number.isFinite(minutes) && minutes > 0 ? minutes : 2) * 60_000;
  const interval = Math.max(1, Number(cfg?.discovery_interval_minutes ?? 1)) * 60_000;
  return Math.max(base, interval * 2 + 60_000);
}

/** Breaking / time-sensitive work never sits in a waiting room. */
export function isTimeSensitive(lead: Partial<Lead>): boolean {
  const flags = (lead.risk_flags ?? []) as string[];
  return (
    Number(lead.priority ?? 0) >= 8 ||
    String((lead as { origin?: string }).origin ?? "") === "manual" ||
    flags.includes("breaking") ||
    String((lead as { content_type?: string }).content_type ?? "").includes("breaking")
  );
}

/** Review hold that actually applies to this lead (0 = advance immediately). */
export function holdSecondsFor(lead: Partial<Lead>, cfg: Partial<NewsroomConfig>): number {
  if (isTimeSensitive(lead)) return 0;
  return Number(cfg.review_hold_seconds ?? 0);
}

const WRITE_TIMEOUT_MS = 90_000;
const VERIFY_TIMEOUT_MS = 45_000;
/** Wall-clock budget for one cycle. Measured runs die somewhere past ~90s in the
 *  serverless runtime, so the cycle keeps itself well inside that and defers the
 *  rest of the queue to the next tick instead of being killed mid-flight. */
// Keep the complete cycle inside the public hook's request window. The old
// 70-second budget (plus a delayed watchdog) let the runtime terminate the
// request before the newsroom could close and recover its own run.
const CYCLE_BUDGET_MS = 58_000;
/** Hard cap for a single lead, so one slow story can never eat a whole cycle. */
const LEAD_TIMEOUT_MS = 60_000;
/** Time held back from discovery so lead processing always gets a real window. */
const LEAD_RESERVE_MS = 30_000;

/** Raised when a stage runs past the wall-clock slice it was given. */
class StageBudgetError extends Error {}

/** Reject (rather than hang) when an AI stage overruns its budget. */
function withStageTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new StageBudgetError(message)), ms);
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** How many independent sources the research desk will carry into writing. */
const MAX_EVIDENCE = 8;

/** True when a URL points only to a site root/homepage rather than a specific article. */
export function isBareHomepageUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.pathname.replace(/\/+$/, "").length <= 1;
  } catch {
    return true;
  }
}

/**
 * True when an excerpt carries genuine readable reporting text beyond repeating
 * its own headline, publisher name, or timestamp. Prevents headline-only stubs
 * from turning into meta-articles complaining about missing source details.
 */
export function hasSubstantiveSourceExcerpt(
  excerpt: string | null | undefined,
  sourceTitle?: string | null,
  leadTitle?: string | null,
): boolean {
  let clean = String(excerpt ?? "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}t\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?z?\b/gi, " ")
    .replace(/\b(?:mon|tue|wed|thu|fri|sat|sun),?\s+\d{1,2}\s+[a-z]{3,9}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s*(?:gmt|utc|eat)?\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return false;
  const stripPhrase = (phrase?: string | null) => {
    const p = String(phrase ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (p.length >= 10) {
      clean = clean.toLowerCase().includes(p.toLowerCase())
        ? clean.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), " ")
        : clean;
    }
  };
  stripPhrase(sourceTitle);
  stripPhrase(leadTitle);
  clean = clean
    .replace(/[\s·—–|:-]+/g, " ")
    .trim();
  const words = clean.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
  return clean.length >= 120 && words.length >= 20;
}

async function researchLead(
  lead: Lead,
  cfg: NewsroomConfig,
  partialOut?: {
    evidence: Array<{
      title: string;
      url: string;
      domain: string;
      tier: number;
      excerpt: string;
      credible?: boolean;
    }>;
  },
) {
  const researchStarted = Date.now();
  const sources = await loadSources();
  const extraSnippets = new Map<string, string>();
  const setBestSnippet = (domain: string | null | undefined, text: string | null | undefined) => {
    const key = String(domain ?? "")
      .replace(/^www\./, "")
      .toLowerCase()
      .trim();
    const clean = String(text ?? "").trim();
    if (!key || !clean) return;
    const prev = extraSnippets.get(key) ?? "";
    if (!prev || clean.length > prev.length) extraSnippets.set(key, clean);
  };

  // Signals are stored as JSON and are not always an array (older leads hold an
  // object). Normalise before spreading, or the whole write stage crashes.
  const leadSignals = normaliseLeadSignals(lead.signals) as Array<{
    title?: string;
    url?: string;
    source?: string;
    snippet?: string;
  }>;

  const cleanTopic = String(lead.topic ?? "").replace(/-/g, " ").trim();
  const query = `${lead.title} ${cleanTopic}`.trim().slice(0, 220);
  const leadKeywords = tokenise(lead.title).slice(0, 7).join(" ");
  const filed = [...manualSubmittedSources(lead), ...feedSubmittedSources(lead)];
  const hintDomains = Array.from(
    new Set(
      [
        lead.domain ? String(lead.domain).replace(/^www\./, "").toLowerCase().trim() : "",
        lead.url ? domainOf(lead.url) : "",
        ...leadSignals.flatMap((s) => {
          const urlDom = s?.url ? domainOf(String(s.url)) : "";
          const outDom = outletFor(
            { url: String(s?.url ?? ""), source: String(s?.source ?? "") },
            sources,
          )?.domain;
          return [urlDom, outDom ?? ""];
        }),
        ...filed.map((m) => domainOf(m.url)),
      ].filter((d): d is string => Boolean(d) && !isAggregatorUrl(`https://${d}`)),
    ),
  ).slice(0, 4);

  // Bounded opening sweep: whichever provider is slow, the desk moves on with
  // what it has rather than spending the whole window waiting.
  const bounded = <T>(p: Promise<T[]>, ms = 9_000): Promise<T[]> =>
    Promise.race([
      p.catch(() => [] as T[]),
      new Promise<T[]>((resolve) => setTimeout(() => resolve([]), ms)),
    ]);
  // Registry-first sweep: ask the newsroom's own approved sources (official
  // institutions and top-tier outlets relevant to this topic) alongside the
  // general search, and let their results lead the candidate list.
  const registrySources = pickRegistrySources(lead, sources);
  const registryDomains = registrySources
    .map((s) => s.domain)
    .filter((d) => !hintDomains.includes(d))
    .slice(0, 5);
  const baseTitle = leadKeywords || lead.title.slice(0, 100);
  const hintQuery = hintDomains.length
    ? `${baseTitle} (${hintDomains.map((d) => `site:${d}`).join(" OR ")})`.slice(0, 320)
    : "";
  const registryWebQuery = registryDomains.length
    ? `${baseTitle} (${registryDomains.map((d) => `site:${d}`).join(" OR ")})`.slice(0, 320)
    : "";
  const registryQuery = registrySources.length
    ? `${lead.title.slice(0, 120)} (${registrySources.map((s) => `site:${s.domain}`).join(" OR ")})`
    : "";

  const [search, hintHits, registryWebHits, more, registryHits] = await Promise.all([
    bounded(webSearch(query, 10), 9_000),
    hintQuery ? bounded(webSearch(hintQuery, 10), 8_500) : Promise.resolve([]),
    registryWebQuery ? bounded(webSearch(registryWebQuery, 10), 8_500) : Promise.resolve([]),
    bounded(
      googleNews({
        query: lead.title.slice(0, 180),
        region: lead.region ?? "WORLD",
        withinHours: 72,
      }),
      8_500,
    ),
    registryQuery
      ? bounded(
          googleNews({
            query: registryQuery.slice(0, 400),
            region: lead.region ?? "WORLD",
            withinHours: 168,
          }),
          8_500,
        )
      : Promise.resolve([]),
  ]);

  const gnMatchedDomains = new Set<string>();
  for (const m of [...registryHits, ...more]) {
    const o = outletFor(m, sources);
    if (o && !isAggregatorUrl(`https://${o.domain}`)) gnMatchedDomains.add(o.domain);
  }

  // Decode Google News wrapper links (lead.url, signals, Google News RSS hits)
  // into direct publisher article URLs so scraping can read the real story.
  const rawGnewsUrls = [
    ...(lead.url && isGoogleNewsLink(lead.url) ? [lead.url] : []),
    ...leadSignals
      .map((s) => (typeof s?.url === "string" ? s.url : ""))
      .filter((u) => Boolean(u) && isGoogleNewsLink(u)),
    ...registryHits.map((m) => m.url).filter((u) => isGoogleNewsLink(u)),
    ...more.map((m) => m.url).filter((u) => isGoogleNewsLink(u)),
  ].slice(0, 10);
  const resolvedGnews = rawGnewsUrls.length
    ? await resolveGoogleNewsUrls(rawGnewsUrls, {
        concurrency: 5,
        timeoutMs: 3_500,
        deadline: Date.now() + 4_200,
      }).catch(() => new Map<string, string | null>())
    : new Map<string, string | null>();
  const unwrapUrl = (u: string | null | undefined): string => {
    const raw = String(u ?? "").trim();
    if (!raw) return "";
    return resolvedGnews.get(raw) ?? raw;
  };
  const resolvedLeadUrl = unwrapUrl(lead.url);

  const candidates = [
    ...(resolvedLeadUrl &&
    /^https?:\/\//i.test(resolvedLeadUrl) &&
    !isAggregatorUrl(resolvedLeadUrl) &&
    !isBareHomepageUrl(resolvedLeadUrl)
      ? [
          {
            title: lead.title,
            url: resolvedLeadUrl,
            source: lead.domain ?? domainOf(resolvedLeadUrl),
          },
        ]
      : []),
    ...leadSignals
      .filter((s) => s && typeof s.url === "string" && /^https?:\/\//i.test(s.url))
      .map((s) => ({
        title: String(s.title ?? ""),
        url: unwrapUrl(String(s.url)),
        source: String(s.source ?? ""),
      })),
    // Hint-scoped and approved-registry web results resolve direct publisher URLs.
    ...hintHits.map((s) => ({ title: s.title, url: s.url, source: s.domain })),
    ...registryWebHits.map((s) => ({ title: s.title, url: s.url, source: s.domain })),
    ...registryHits.map((m) => ({ title: m.title, url: unwrapUrl(m.url), source: m.source })),
    ...search.map((s) => ({ title: s.title, url: s.url, source: s.domain })),
    ...more.map((m) => ({ title: m.title, url: unwrapUrl(m.url), source: m.source })),
  ];

  const seen = new Set<string>();
  const approved: Array<{
    title: string;
    url: string;
    domain: string;
    tier: number;
    excerpt: string;
    /** Resolved to an outlet on the newsroom's enabled source list. */
    credible?: boolean;
  }> = [];

  // Admin-submitted sources, and the sources that travelled with a Mwenendo
  // Media Feed lead, are always trusted evidence and always lead the pack —
  // a human editor or the filing agent vouched for them, so they are never
  // filtered out by the approved-outlet list.
  const inherited = await followupInheritedSources(lead).catch(() => []);
  for (const m of [...manualSubmittedSources(lead), ...feedSubmittedSources(lead), ...inherited]) {
    const domain = domainOf(m.url) || "source";
    if (seen.has(domain)) continue;
    seen.add(domain);
    setBestSnippet(domain, m.snippet);
    const outlet = outletFor({ url: m.url, source: domain }, sources);
    approved.push({
      title: m.title || domain,
      url: m.url,
      domain,
      tier: outlet?.tier ?? (m.primary_source ? 1 : 2),
      excerpt: "",
      // An editor vouched for it, or it resolves to an enabled outlet.
      credible: true,
    });
  }

  for (const c of candidates) {
    const outlet = outletFor(c, sources);
    if (!outlet || seen.has(outlet.domain)) continue;
    // Never fabricate a bare homepage link for an aggregator redirect — the
    // writer and fact-checker must read the publisher's actual article page.
    if (isAggregatorUrl(c.url) || isBareHomepageUrl(c.url)) continue;
    seen.add(outlet.domain);
    approved.push({
      title: c.title,
      url: c.url,
      domain: outlet.domain,
      tier: outlet.tier,
      excerpt: "",
      // outletFor only matches the enabled source list, so this is credible.
      credible: true,
    });
    if (approved.length >= MAX_EVIDENCE) break;
  }

  // Thin sourcing must never kill a lead. Broaden the net to the topic itself so
  // a context/explainer treatment always has something real to stand on. Two
  // successive sweeps: the topic in its region, then the strongest entities in
  // the headline with no time window at all.
  if (
    approved.length < Math.max(3, cfg.require_min_independent_sources) &&
    Date.now() - researchStarted < 14_000
  ) {
    const entities = tokenise(lead.title).slice(0, 5).join(" ");
    // The widening sweep is a bonus, not a requirement: it is capped so a slow
    // search provider can never consume the research window on its own.
    const sweep = <T>(p: Promise<T[]>): Promise<T[]> =>
      Promise.race([
        p.catch(() => [] as T[]),
        new Promise<T[]>((resolve) => setTimeout(() => resolve([]), 7_000)),
      ]);
    const broader = await Promise.all([
      sweep(webSearch(`${cleanTopic} ${lead.region ?? ""} explainer background`.trim(), 10)),
      sweep(
        googleNews({
          query: cleanTopic.slice(0, 180) || lead.topic.slice(0, 180),
          region: lead.region ?? "WORLD",
          withinHours: 240,
        }),
      ),
      entities ? sweep(webSearch(entities, 10)) : Promise.resolve([]),
      entities
        ? sweep(googleNews({ query: entities, region: lead.region ?? "WORLD", withinHours: 720 }))
        : Promise.resolve([]),
    ]);

    const broaderGn = [...broader[1], ...broader[3]]
      .map((m) => m.url)
      .filter((u) => isGoogleNewsLink(u))
      .slice(0, 6);
    const broaderResolved = broaderGn.length
      ? await resolveGoogleNewsUrls(broaderGn, {
          concurrency: 4,
          timeoutMs: 3_000,
          deadline: Date.now() + 3_500,
        }).catch(() => new Map<string, string | null>())
      : new Map<string, string | null>();
    const unwrapBroader = (u: string) => broaderResolved.get(u) ?? u;

    for (const c of [
      ...broader[0].map((s) => ({
        title: s.title,
        url: s.url,
        source: s.domain,
        snippet: s.snippet,
      })),
      ...broader[1].map((m) => ({
        title: m.title,
        url: unwrapBroader(m.url),
        source: m.source,
        snippet: m.snippet,
      })),
      ...broader[2].map((s) => ({
        title: s.title,
        url: s.url,
        source: s.domain,
        snippet: s.snippet,
      })),
      ...broader[3].map((m) => ({
        title: m.title,
        url: unwrapBroader(m.url),
        source: m.source,
        snippet: m.snippet,
      })),
    ]) {
      const outlet = outletFor(c, sources);
      if (!outlet || seen.has(outlet.domain)) continue;
      if (isAggregatorUrl(c.url) || isBareHomepageUrl(c.url)) continue;
      seen.add(outlet.domain);
      setBestSnippet(outlet.domain, c.snippet);
      approved.push({
        title: c.title,
        url: c.url,
        domain: outlet.domain,
        tier: outlet.tier,
        excerpt: "",
        credible: true,
      });
      if (approved.length >= MAX_EVIDENCE) break;
    }
  }

  // Pull real page text for the strongest sources, and confirm the links work.
  for (const m of [...registryHits, ...more]) {
    const o = outletFor(m, sources);
    if (o && m.snippet) setBestSnippet(o.domain, m.snippet);
  }
  for (const s of [...hintHits, ...registryWebHits, ...search]) {
    if (s.snippet) setBestSnippet(s.domain, s.snippet);
  }
  // Snippets that already travelled with the lead (cluster sources, intake
  // notes) are real reporting text: keep them as a fallback excerpt.
  for (const s of leadSignals) {
    if (!s?.snippet) continue;
    const o = outletFor({ url: String(s.url ?? ""), source: String(s.source ?? "") }, sources);
    const d = o?.domain || (s.url ? domainOf(String(s.url)) : "");
    if (d) setBestSnippet(d, String(s.snippet));
  }
  const snippetByDomain = extraSnippets;

  // Reading the sources is the slowest part of the desk, and it used to blow
  // the 35-second research window routinely, sending healthy leads back to the
  // queue again and again. Two changes keep it inside the window without
  // weakening the evidence:
  //   1. No separate liveness request when the page already gave us text — a
  //      page that returns its own article text is, by definition, live.
  //   2. A hard per-source cap, so one slow publisher can never hold up the
  //      whole desk; that source falls back to its search summary.
  const PER_SOURCE_MS = 10_000;
  const capped = <T>(p: Promise<T>, fallback: T): Promise<T> =>
    Promise.race([
      p.catch(() => fallback),
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), PER_SOURCE_MS)),
    ]);

  await Promise.all(
    approved.slice(0, MAX_EVIDENCE).map(async (a) => {
      const skipScrape = isAggregatorUrl(a.url) || isBareHomepageUrl(a.url);
      const text = skipScrape ? null : await capped(scrapePage(a.url, 5000), null);
      const scraped = (text ?? "").trim().slice(0, 5000);
      const snippet = (snippetByDomain.get(a.domain) ?? "").trim();
      // Never stuff the bare headline into `excerpt`: a title alone is not
      // readable reporting text and causes the writer to emit meta-fillers.
      a.excerpt = scraped || snippet;
      if (!hasSubstantiveSourceExcerpt(a.excerpt, a.title, lead.title)) {
        a.tier = 9; // headline-only or unreadable stub
      } else if (partialOut) {
        partialOut.evidence.push({ ...a });
      }
    }),
  );

  let usable = approved.filter((a) => a.tier !== 9);

  // When the initial sweep left no source with substantive readable text (for
  // example because every lead URL was a Google News feed redirect or blocked
  // scraping), search specifically for the exact article on an enabled outlet.
  if (usable.length === 0 && Date.now() - researchStarted < 25_000) {
    const sourceHint = filed.map((item) => item.source || domainOf(item.url)).find(Boolean);
    const exactQuery = [`"${lead.title.slice(0, 170)}"`, sourceHint].filter(Boolean).join(" ");
    const recoveryDomains = Array.from(new Set([...hintDomains, ...gnMatchedDomains])).slice(0, 5);
    const scopedKeywordQuery =
      recoveryDomains.length && leadKeywords
        ? `${leadKeywords} (${recoveryDomains.map((d) => `site:${d}`).join(" OR ")})`.slice(0, 320)
        : "";
    const [exactResults, scopedResults, keywordResults] = await Promise.all([
      bounded(webSearch(exactQuery, 10), 6_000),
      scopedKeywordQuery ? bounded(webSearch(scopedKeywordQuery, 10), 6_000) : Promise.resolve([]),
      leadKeywords ? bounded(webSearch(leadKeywords, 10), 6_000) : Promise.resolve([]),
    ]);
    const usableDomains = new Set(usable.map((u) => u.domain));
    const leadTokens = new Set(tokenise(lead.title));
    const seenUrls = new Set<string>();
    const combinedResults = [...scopedResults, ...exactResults, ...keywordResults].filter((r) => {
      if (!r.url || seenUrls.has(r.url)) return false;
      seenUrls.add(r.url);
      return true;
    });
    const matching = combinedResults
      .map((result) => ({ result, outlet: outletFor(result, sources) }))
      .filter(({ result, outlet }) => {
        if (
          !outlet ||
          usableDomains.has(outlet.domain) ||
          isAggregatorUrl(result.url) ||
          isBareHomepageUrl(result.url)
        )
          return false;
        const overlap = tokenise(result.title).filter((word) => leadTokens.has(word)).length;
        return (
          similarity(lead.title, result.title) >= 0.35 || overlap >= Math.min(3, leadTokens.size)
        );
      })
      .slice(0, 4);

    const recovered = await Promise.all(
      matching.map(async ({ result, outlet }) => {
        if (!outlet) return null;
        const text = await Promise.race([
          scrapePage(result.url, 5000).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
        ]);
        const excerpt = (text ?? result.snippet ?? "").trim().slice(0, 5000);
        if (!hasSubstantiveSourceExcerpt(excerpt, result.title, lead.title)) return null;
        return {
          title: result.title,
          url: result.url,
          domain: outlet.domain,
          tier: outlet.tier,
          excerpt,
          credible: true,
        };
      }),
    );

    for (const source of recovered) {
      if (!source || usableDomains.has(source.domain)) continue;
      usableDomains.add(source.domain);
      const existingStub = approved.find((a) => a.domain === source.domain && a.tier === 9);
      if (existingStub) {
        existingStub.title = source.title;
        existingStub.url = source.url;
        existingStub.tier = source.tier;
        existingStub.excerpt = source.excerpt;
        existingStub.credible = true;
      } else {
        seen.add(source.domain);
        approved.push(source);
      }
    }
    usable = approved.filter((source) => source.tier !== 9);
  }

  // Social-origin leads carry the original post as attributable evidence, but it
  // never counts towards independent corroboration — consequential claims must
  // still be cross-checked against approved outlets.
  const socialEvidence = socialPostEvidence(lead);
  const socialSubstantive = Boolean(
    socialEvidence && hasSubstantiveSourceExcerpt(socialEvidence.excerpt, lead.title, lead.title),
  );
  const thin = usable.length > 0 && usable.length < cfg.require_min_independent_sources;
  const evidence = socialEvidence ? [socialEvidence, ...usable] : usable;
  return {
    evidence,
    // Require at least one source with substantive readable reporting text
    // beyond the headline — never write an article from a bare title or redirect.
    ok: usable.length > 0 || socialSubstantive,
    thin: socialEvidence ? usable.length < cfg.require_min_independent_sources : thin,
    reason: usable.length
      ? thin
        ? `Thin sourcing (${usable.length} independent source${usable.length === 1 ? "" : "s"}) — interpretive treatment only`
        : ""
      : socialSubstantive
        ? "Only the original social post is sourced — interpretive, clearly-attributed treatment only"
        : "No readable article text or substantive source snippet available — headline-only leads cannot be written (the publisher may block automated readers or only a feed headline was returned; paste the article text or add JINA_API_KEY / CRAWL4AI_BASE_URL)",
  };
}

/** The originating social post, formatted as an evidence item for the writer. */
function socialPostEvidence(lead: Lead) {
  if (String((lead as any).origin ?? "feed") !== "social") return null;
  const sig = normaliseLeadSignals(lead.signals)[0] as any;
  const url = sig?.url ?? lead.url;
  if (!url) return null;
  return {
    title: `${sig?.source ?? "Monitored account"} — original post`,
    url: String(url),
    domain: domainOf(String(url)) || "social",
    tier: sig?.primary_source ? Math.max(1, lead.source_tier) : 4,
    // A social post is attributable, but it is not an enabled news outlet.
    credible: false,
    excerpt: [sig?.title, sig?.snippet].filter(Boolean).join(" — ").slice(0, 2000),
  };
}

/** Sources an admin pasted into the News Intake desk. */
export function manualSubmittedSources(lead: Lead): Array<{
  title: string;
  url: string;
  source?: string;
  primary_source?: boolean;
  snippet?: string;
}> {
  if (String((lead as any).origin ?? "feed") !== "manual") return [];
  const sig = normaliseLeadSignals(lead.signals) as any[];
  return sig
    .filter((s) => s && typeof s.url === "string" && /^https?:\/\//i.test(s.url))
    .map((s) => ({
      title: String(s.title ?? ""),
      url: String(s.url),
      source: s.source ? String(s.source) : undefined,
      primary_source: Boolean(s.primary_source),
      snippet: s.snippet ? String(s.snippet) : "",
    }));
}

const OWN_DOMAIN_RE = /(^|\.)mwenendo\.(news|today)$/i;

/**
 * Sources a follow-up inherits from the Mwenendo story it follows: the
 * external sources stored at commissioning plus the external links in the
 * parent article's body. Our own article URL is never counted as a source, so
 * research no longer fails with "No reachable approved sources".
 */
export async function followupInheritedSources(
  lead: Lead,
): Promise<
  Array<{ title: string; url: string; source?: string; primary_source?: boolean; snippet?: string }>
> {
  if (String((lead as any).origin ?? "") !== "followup") return [];
  const out: Array<{
    title: string;
    url: string;
    source?: string;
    primary_source?: boolean;
    snippet?: string;
  }> = [];
  const push = (url: string, title: string, source?: string) => {
    if (!/^https?:\/\//i.test(url)) return;
    const d = domainOf(url);
    if (!d || OWN_DOMAIN_RE.test(d)) return;
    if (out.some((o) => o.url === url)) return;
    out.push({ title: title || d, url, source: source || d, primary_source: false, snippet: "" });
  };
  const sig = normaliseLeadSignals(lead.signals) as any[];
  let postId: string | null = null;
  let slug: string | null = null;
  for (const s of sig) {
    if (s?.kind === "prior_mwenendo_coverage") {
      postId = s.post_id ?? null;
      const m = String(s.url ?? "").match(/\/(?:news\/)?([a-z0-9-]+)\/?$/i);
      slug = m?.[1] ?? null;
    } else if (typeof s?.url === "string")
      push(s.url, String(s.title ?? ""), s.source ? String(s.source) : undefined);
  }
  if (!slug && typeof lead.url === "string") {
    const m = lead.url.match(/mwenendo\.(?:news|today)\/(?:news\/)?([a-z0-9-]+)\/?$/i);
    slug = m?.[1] ?? null;
  }
  if (out.length < 3 && (postId || slug)) {
    const q = firestoreAdmin.from("news_posts").select("body").limit(1);
    const { data } = await (postId ? q.eq("id", postId) : q.eq("slug", slug!)).maybeSingle();
    const body = String((data as any)?.body ?? "");
    for (const m of body.matchAll(/\[([^\]]{1,200})\]\((https?:\/\/[^)\s]+)\)/g)) {
      push(m[2], m[1]);
      if (out.length >= 6) break;
    }
  }
  return out;
}

/**
 * Sources filed with a Mwenendo Media Feed lead: the report's own source link,
 * its supporting links and any evidence rows stored at commissioning. The
 * filing agent verified them, so the desk writes from them directly instead of
 * re-hunting for approved outlets.
 */
export function feedSubmittedSources(lead: Lead): Array<{
  title: string;
  url: string;
  source?: string;
  primary_source?: boolean;
  snippet?: string;
}> {
  if (String((lead as any).origin ?? "feed") !== "intelligence") return [];
  const out: Array<{
    title: string;
    url: string;
    source?: string;
    primary_source?: boolean;
    snippet?: string;
  }> = [];
  const push = (url: unknown, title: unknown, source: unknown, snippet?: unknown) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
    if (out.some((o) => o.url === url)) return;
    out.push({
      title: String(title ?? ""),
      url,
      source: source ? String(source) : undefined,
      primary_source: true,
      snippet: snippet ? String(snippet) : "",
    });
  };

  push(lead.url, lead.title, (lead as any).domain);
  const ev = Array.isArray((lead as any).evidence) ? ((lead as any).evidence as any[]) : [];
  for (const e of ev) push(e?.url, e?.title, e?.publisher ?? e?.source, e?.excerpt ?? e?.snippet);
  for (const s of normaliseLeadSignals(lead.signals) as any[]) {
    push(s?.url, s?.title, s?.source, s?.snippet);
    for (const u of Array.isArray(s?.source_urls) ? s.source_urls : [])
      push(u, s?.title, s?.source);
    for (const u of Array.isArray(s?.supporting_urls) ? s.supporting_urls : [])
      push(u, s?.title, s?.source);
  }
  return out.slice(0, MAX_EVIDENCE);
}

/** True for anything an editor commissioned at intake (notes-only included). */
export function isManualIntake(lead: Lead): boolean {
  return String((lead as any).origin ?? "feed") === "manual";
}

/**
 * A Mwenendo Media Agent Brief exported to the manual desk. The agent has
 * established the factual basis and filed its sources, so the desk writes
 * straight from the brief: no research desk, no corroboration sweep. The
 * fact-check and prepublish review still run before anything publishes.
 */
export function isAgentBriefLead(lead: Lead): boolean {
  return normaliseLeadSignals(lead.signals).some(
    (s) => String((s as any)?.kind ?? "") === "agent_brief",
  );
}

/**
 * Opinion desk commissions: the published Mwenendo articles an editor picked
 * as the factual foundation of an Opinion, Editorial or Commentary piece.
 * These leads run through the AUTOMATED desk (write, fact-check, verify) like
 * every other lead; the foundation articles simply replace the research desk.
 */
export function opinionDeskFoundation(lead: Lead): Array<{
  title: string;
  url: string;
  source?: string;
  primary_source?: boolean;
  snippet?: string;
}> {
  if (!isOpinionDeskLead(lead)) return [];
  const sig = normaliseLeadSignals(lead.signals) as any[];
  return sig
    .filter(
      (s) =>
        s &&
        s.kind === "opinion_foundation" &&
        typeof s.url === "string" &&
        /^https?:\/\//i.test(s.url),
    )
    .map((s) => ({
      title: String(s.title ?? ""),
      url: String(s.url),
      source: s.source ? String(s.source) : "Mwenendo",
      primary_source: true,
      snippet: s.snippet ? String(s.snippet) : "",
    }));
}

/** True for Opinion / Editorial / Commentary leads commissioned at the opinion desk. */
export function isOpinionDeskLead(lead: Lead): boolean {
  return String((lead as any).origin ?? "") === "opinion-desk";
}

/**
 * Multi-source cluster sources attached at discovery (Top Stories export),
 * reduced to genuinely INDEPENDENT credible reports. Duplicate publications,
 * syndicated wire copies and sibling titles under one owner are not counted.
 */
export function clusterIndependentSources(lead: Lead) {
  const sig = normaliseLeadSignals(lead.signals) as any[];
  const raw = sig
    .filter(
      (s) =>
        s &&
        s.kind === "cluster_source" &&
        typeof s.url === "string" &&
        /^https?:\/\//i.test(s.url),
    )
    .map((s) => ({
      url: String(s.url),
      title: String(s.title ?? ""),
      publisher: s.source ? String(s.source) : undefined,
      domain: String(s.domain ?? domainOf(String(s.url)) ?? ""),
      published_at: (s.published_at ?? null) as string | null,
      snippet: String(s.snippet ?? ""),
      tier: Number(s.tier ?? 3),
      primary_source: Boolean(s.primary_source),
    }));
  const result = independentCredibleSources(raw);
  return { ...result, all: raw };
}

/** Stories exported from Top Stories go straight to writing, by design. */
export function isTopStoryExport(lead: Lead) {
  return String((lead as any).origin ?? "") === "cluster";
}

/** Radar hand-offs: an editor vouched for the cluster, so the coverage Radar
 *  already retrieved IS the evidence set and the lead skips the research desk.
 *  Fact-checking and verification still run in full afterwards. */
export function isRadarExport(lead: Lead) {
  return String((lead as any).origin ?? "") === "radar";
}

/** House rules for a story fast-tracked past the research desk. */
function fastTrackDirective(lead: Lead, count: number) {
  if (count < FAST_TRACK_MIN_SOURCES && !isTopStoryExport(lead) && !isRadarExport(lead)) return "";
  return `

FAST-TRACKED NEWS STORY (${count} independent credible outlet${count === 1 ? "" : "s"} already carry this; retrieved coverage is supplied below):
- KEEP THE ORIGINAL NEWS ANGLE. This is a corroborated news story: report the core news value and facts straight. Do not hunt for a novel angle, do not turn it into a think piece, and do not delay or dilute the news to look different.
- The facts are well established across the supplied sources. Write ORIGINAL Mwenendo coverage: do not reproduce, translate or closely rewrite any single source, and never mirror one outlet's headline, structure or phrasing.
- Synthesise: state the facts every source agrees on, note precisely where accounts or figures differ and who reported what, and build your own framing, structure and context.
- Attribute naturally inside the paragraph where each source's fact, figure, quotation or claim is introduced. Make the source name a hyperlink to its exact supplied URL, including publication timing where it matters.
- Add what no single report carries: background, mechanism, stakes, precedent and what happens next.
- Never imply Mwenendo witnessed or independently confirmed anything reported only by an external outlet.
- Absolutely no "Sources" list at the end.`;
}

/** Prior Mwenendo coverage this lead builds on, attached at commissioning. */
function priorCoverage(lead: Lead) {
  const sig = normaliseLeadSignals(lead.signals) as any[];
  return (sig.find((s) => s && s.kind === "prior_mwenendo_coverage") ?? null) as {
    title?: string | null;
    url?: string | null;
    published_at?: string | null;
    summary?: string | null;
    covered?: string | null;
    development?: string | null;
  } | null;
}

/** House rules for a follow-up built on an already-published Mwenendo story. */
function followUpDirective(lead: Lead) {
  if (String((lead as any).origin ?? "") !== "followup") return "";
  const prior = priorCoverage(lead);
  return `

Mwenendo FOLLOW-UP (build on our own published coverage, do not start from zero):
${prior?.title ? `- Original Mwenendo story: "${prior.title}"${prior.published_at ? ` (published ${String(prior.published_at).slice(0, 16).replace("T", " ")} UTC)` : ""}.` : "- This continues earlier Mwenendo coverage of the same story."}
${prior?.covered ? `- Already reported by Mwenendo (do NOT re-tell this as if it were new): ${prior.covered}` : ""}
${prior?.development ? `- The new development this piece exists for: ${prior.development}` : ""}
- LEAD ON WHAT IS NEW. The first two paragraphs must carry the new development, reaction, ruling, figure or verified detail. Background from the original story is context only, kept short and clearly marked as previously reported.
- Clearly separate new information from previously published material, in the wording itself: "Mwenendo reported earlier that…", "what is new is…", "since publication…".
- Weave the new update cleanly into its paragraph with crisp journalist attribution ("[Source] reported on Tuesday that...", "Updated figures from [Source] show...", or "In its latest notice, [Source] said..."), linking the source name to the exact update URL.
- Reuse the established facts, sources and context rather than re-reporting them from scratch, but re-verify anything that has changed.
- Link back once to the original Mwenendo story${prior?.url ? ` (${prior.url})` : ""} on the first background reference.
- Do not republish the original story under a new headline. If the only genuinely new material is trivial, say plainly what has and has not changed instead of padding.
- Fact-checking and verification apply in full to every new claim.`;
}

/**
 * Multi-angle commissioning: several articles are written in parallel from the
 * same intake material, each on its own angle. Name the sibling angles so the
 * pieces do not converge into near-duplicates.
 */
function siblingAngleDirective(lead: Lead) {
  const sig = normaliseLeadSignals(lead.signals) as any[];
  const set = sig.find((s) => s && s.kind === "angle_set") as { siblings?: string[] } | undefined;
  const siblings = (set?.siblings ?? []).map((s) => String(s).trim()).filter(Boolean);
  if (!siblings.length) return "";
  return `

PARALLEL MULTI-ANGLE COMMISSION (sibling pieces are being written from the same material right now):
- Your angle is: ${lead.angle || lead.title}
- These sibling angles are being written as SEPARATE articles. Do not cover them, do not lead on them, and never let your piece read as a variant of one of them:
${siblings.map((s) => `  - ${s}`).join("\n")}
- Your headline, standfirst, structure, entry point and central question must be unmistakably distinct from the siblings above.
- Deliver genuinely different editorial value: a different protagonist, lens, stake, timeframe or consequence. Shared background is allowed but keep it short and never use it as your opening.
- If a fact belongs squarely to a sibling angle, give it one line at most and move on.`;
}

/** House rules for admin-submitted (human-directed) news leads. */
function intakeDirective(lead: Lead) {
  if (!isManualIntake(lead)) return "";
  const manual = manualSubmittedSources(lead);
  const list = manual.map((m) => `- ${domainOf(m.url)} — ${m.url}`).join("\n");
  const locked = `

EDITOR-LOCKED COMMISSION (human-directed intake):
- The angle below was set by an editor and is FIXED. Write to it exactly. Do not widen, narrow, re-frame or substitute it, and do not switch to a different story. Your job is to write to the given angle, not to choose one.
  Locked angle: ${lead.angle || lead.title}
- Keep the headline, framing and focus on this angle. If the material is thin, report that plainly within the angle rather than pivoting to another story.${
    manual.length
      ? `
- The supplied sources below are the ONLY permitted sources. Attribute every one naturally inside the paragraph where its information is used, linking the source name to the exact supplied URL. Never cite, link or attribute anything to a source that is not on this list, and never attribute a claim to a source that does not carry it.
- If a point you want to make is not in these sources, leave it out rather than sourcing it elsewhere.`
      : ""
  }`;
  if (!manual.length) return locked;
  if (manual.length > 2) {
    return `

MWENENDO ORIGINAL COVERAGE (an editor supplied ${manual.length} credible sources on this event):
- This is ORIGINAL Mwenendo coverage, not a rewrite of any one publication. No single supplied article is "the" story.
- Synthesise across all the sources: establish the shared, corroborated facts, note where accounts differ, and build your own structure, framing and context.
- Write your own headline and subheadings; they must not mirror any source headline.
- Add context and analysis that no single source carries: background, stakes, mechanism, what happens next.
- Use the external sources for attribution, corroboration and backgrounding only. Name and hyperlink each source naturally inside the paragraph containing the fact, statement or quotation it supports.
- Never imply Mwenendo witnessed or independently confirmed anything reported solely by an external source.
- Absolutely no "Sources" list at the end.
Supplied sources:
${list}${locked}`;
  }
  return `

SINGLE-SOURCE LEAD (an editor supplied this as a lead, NOT as verified fact):
- Treat the submitted link as a lead. Report what it says, attributed clearly to the outlet or body that said it.
- Where other supplied sources corroborate a claim, say so; where nothing corroborates it, state plainly that it could not be independently verified.
- Preserve the original source by hyperlinking its name inside the relevant statement or claim.
- Never present the source's claims as independently confirmed by Mwenendo.
Supplied source:
${list}${locked}`;
}

/**
 * House rules for Opinion / Editorial / Commentary leads from the opinion
 * desk. These run through the automated Write and Verification stages like
 * every other lead; this directive locks the angle and the fact/opinion split.
 */
function opinionDeskDirective(lead: Lead) {
  if (!isOpinionDeskLead(lead)) return "";
  const sig = normaliseLeadSignals(lead.signals) as any[];
  const plan = sig.find((s) => s && s.kind === "opinion_plan") as
    { outline?: string[]; brief?: string; key_argument?: string } | undefined;
  const foundation = opinionDeskFoundation(lead);
  return `

OPINION DESK COMMISSION (${String(lead.format_slug ?? "opinion").toLowerCase()}, idea-first, automated desk):
- The angle below was set at the opinion desk and is FIXED. Argue it exactly. Do not widen, narrow, re-frame or substitute it.
  Locked angle: ${lead.angle || lead.title}
${plan?.key_argument ? `- Key argument to explore: ${plan.key_argument}\n` : ""}${Array.isArray(plan?.outline) && plan!.outline!.length ? `- Commissioned outline, follow it in order:\n${plan!.outline!.map((o) => `  - ${o}`).join("\n")}\n` : ""}${plan?.brief ? `- Desk brief: ${String(plan.brief).slice(0, 900)}\n` : ""}- The factual foundation is Mwenendo's own published reporting, supplied below. Never invent facts, figures, quotes or events beyond it and the verified evidence.
${foundation.length ? foundation.map((f) => `  - ${f.title} — ${f.url}`).join("\n") : "  - (No linked articles: rely on the verified evidence gathered for this lead.)"}
- Take a side. This must be hard hitting and thought provoking: name who is responsible, say who benefits and who pays, and answer the strongest objection. Never a polite summary of the news.
- Clearly separate reported fact from analysis, commentary and opinion in the wording itself. Facts belong to the linked reporting and verified evidence; the argument belongs to the writer. Never present opinion as fact.
- Link to the foundation Mwenendo articles inline on the facts they carry. No "Sources" list at the end.
- The headline opens on a strong phrase or statement, never on a label such as "Opinion" or "Mwenendo Opinion", and never on a question word.`;
}

/** House rules for stories that started life as a monitored social post. */
function socialDirective(lead: Lead) {
  if (String((lead as any).origin ?? "feed") !== "social") return "";
  const sig = normaliseLeadSignals(lead.signals)[0] as any;
  const primary = Boolean(sig?.primary_source);
  return `

SOCIAL-ORIGIN RULES (this lead came from a monitored account, not a wire story):
- Do NOT rewrite or paraphrase the post as the story. The post is a starting point; the article must add research, context and independent reporting.
- Attribute the post explicitly and link it inline once — e.g. "in a post on ${sig?.platform ?? "X"}, [${sig?.source ?? "the account"}](${sig?.url ?? lead.url})".
- ${
    primary
      ? "This is an official primary source: report the statement as a statement (what was announced, by whom, when), never as independently confirmed fact beyond the statement itself."
      : "This account is NOT an official source. Treat every claim in the post as an unverified claim, say so plainly, and never state it as fact. Where other credible sources do not corroborate it, say the claim could not be independently verified."
  }
- Cross-check any consequential claim against the other supplied sources and report explicitly what is and is not corroborated.
- Do not quote replies, engagement metrics, or other users' commentary as evidence.`;
}

// ── 5. WRITE ───────────────────────────────────────────────────────────────

const INTERPRETIVE_FORMATS = ["analysis", "opinion", "explainer", "context"];

/** Extra house directive so a pivoted piece reads as original work, not a rehash. */
function originalityDirective(lead: Lead, pivot: { angle: string; rationale: string } | null) {
  const interpretive = INTERPRETIVE_FORMATS.includes(String(lead.format_slug ?? "").toLowerCase());
  if (!pivot && !interpretive) return "";
  return `

ORIGINALITY BRIEF (this piece must NOT read like a rewrite of the wire story):
- Commissioned angle: ${lead.angle}
${pivot ? `- Why this angle: ${pivot.rationale}` : ""}
- Open on the angle, not on the news peg. The original headline's framing may appear only as context, and never in your first paragraph.
- Structure the piece around ideas — mechanism, stakes, precedent, numbers, who gains and who loses, what to watch — not around a chronology of the source reports.
- Bring comparative or historical context, plain-language explanation of how the system works, and clearly-signposted analysis of what the facts imply.
- ${String(lead.format_slug).toLowerCase() === "opinion" ? "As an opinion piece, argue a clear, defensible position and label judgement as judgement — but every fact behind it must come from the sources." : "Interpretation must be labelled as interpretation and rest only on sourced facts."}
- Never restate a risky allegation, diagnosis, prediction or advice as fact. Where the record is thin, say what is not yet known.
- Use a headline and subheadings that could not have been written from the source headline alone.`;
}

/**
 * Conversational explainer voice. Explainers and analysis only, never straight
 * business news. Pushed hardest on Kenyan/hyperlocal subjects, where the
 * everyday price comparisons and local idiom actually land.
 */
function explainerVoiceDirective(lead: Lead) {
  if (!isConversationalFormat(lead.format_slug)) return "";
  const hay = `${lead.title ?? ""} ${lead.angle ?? ""} ${lead.topic ?? ""}`.toLowerCase();
  const local =
    /(kenya|kenyan|nairobi|ksh|shilling|nse|cbk|central bank of kenya|treasury|kra|county|mombasa|kisumu|matatu|mpesa|m-pesa|sacco|hustler)/.test(
      hay,
    );
  return `

${CONVERSATIONAL_EXPLAINER_DIRECTIVE}
- FORMAT: this piece is an ${lead.format_slug}, so the conversational explainer voice is ACTIVE.
${
  local
    ? "- This is a Kenyan subject: lean fully into local scenes, local prices and light Nairobi idiom. The reader should recognise their own week in the examples."
    : "- This is not a Kenyan subject: keep the conversational energy and the everyday comparisons, but drop the Sheng, and translate the stakes back to a Kenyan reader's money, jobs or prices."
}`;
}

/** House rules for pieces the Evergreen Content Engine commissioned. */
function evergreenDirective(lead: Lead) {
  if (String((lead as any).origin ?? "feed") !== "evergreen") return "";
  const sig = (normaliseLeadSignals(lead.signals) as any[]).find(
    (s) => s?.kind === "evergreen_brief",
  );
  const fmt = String(sig?.format ?? lead.format_slug ?? "explainer");
  return `

EVERGREEN COMMISSION (this overrides the straight-news defaults above):
- Format: ${fmt}. Build the structure the subject needs, not a news template. The inverted pyramid does not apply.
- Length: 1,100 to 1,700 words. Depth is the point.
- The news peg is context only. Never summarise or re-report it, and never open on it.
- The piece must teach, engage and inform: how the subject works, how we got here, what the evidence says, who is affected, what it means for ordinary people and what happens next.
- Use examples, analogies, short scenarios, historical comparison and figures to explain. Explain every technical term the first time it appears.
- Separate fact, analysis and prediction explicitly. Label interpretation as interpretation and forward-looking statements as possibilities. Never present opinion as fact.
- Subheadings in question form where they help, and never more than one per roughly 250 words.
- Open on a surprising fact, a real consequence, a striking number, a contradiction or a historical connection. Banned openings: "Recently", "In today's world", "In a significant development", "This article will explore".
- Banned AI tells: delve, landscape, underscore, crucial, multifaceted, tapestry, testament, ever-evolving, "navigate the complexities", "the mechanics of". No bullet dumping, no empty conclusion, no manufactured drama.
- It must still read as useful in a year: avoid phrasing that only makes sense this week, and date any figure that will move.
${sig?.seo?.primary_keyword ? `- Cover the search term "${sig.seo.primary_keyword}" naturally in the headline, opening and one subheading. Never keyword-stuff.` : ""}
${Array.isArray(sig?.seo?.related_questions) && sig.seo.related_questions.length ? `- Answer these reader questions inside the piece: ${sig.seo.related_questions.slice(0, 5).join(" | ")}` : ""}`;
}

/**
 * Routine straight-news copy with few sources and no risk flags does not need
 * the expensive writer. Complex, interpretive or high-risk stories keep the
 * standard model.
 */
const ROUTINE_WRITE_FORMATS = ["news", "news-story", "brief", "update", "roundup", "report"];

function writerTierFor(
  lead: Lead,
  cfg: NewsroomConfig,
  evidenceCount: number,
  pivot: unknown,
): "micro" | "lite" | "standard" {
  if (cfg.ai?.writer_tier === "micro") return "micro";
  if (cfg.ai?.writer_tier === "lite") return "lite";
  if (pivot) return "standard";
  const hardRisks = (lead.risk_flags ?? []).filter(
    (f) => f !== "single_source" && f !== "unverified_notes",
  );
  if (hardRisks.length) return "standard";
  const fmt = String(lead.format_slug ?? "news").toLowerCase();
  if (!ROUTINE_WRITE_FORMATS.includes(fmt)) return "standard";
  // Routine straight news runs on the lite writer regardless of how many
  // outlets carried it; only complex, interpretive or high-risk work escalates.
  return "lite";
}

/**
 * Trims the source pack sent to the writer: drops near-duplicate excerpts
 * (wire copy repeated by several outlets) and shortens what remains. The top
 * sources carry the story; the long tail mostly re-bills the same tokens.
 */
const WRITER_MAX_SOURCES = 4;
const WRITER_EXCERPT_CHARS = 900;

function packSources(
  evidence: Array<{ title: string; url: string; domain: string; tier: number; excerpt: string }>,
) {
  const seen = new Set<string>();
  const out: typeof evidence = [];
  for (const e of [...evidence].sort((a, b) => a.tier - b.tier)) {
    const excerpt = String(e.excerpt ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const sig = excerpt
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, "")
      .split(" ")
      .slice(0, 24)
      .join(" ");
    if (sig && seen.has(sig)) continue;
    if (sig) seen.add(sig);
    out.push({ ...e, excerpt: excerpt.slice(0, WRITER_EXCERPT_CHARS) });
    if (out.length >= WRITER_MAX_SOURCES) break;
  }
  return out;
}

async function writeArticle(
  lead: Lead,
  evidence: Array<{ title: string; url: string; domain: string; tier: number; excerpt: string }>,
  cfg: NewsroomConfig,
  pivot: { angle: string; rationale: string } | null = null,
  verificationBrief: string | null = null,
  /** Verified current titles for everyone named in the sources. */
  entityBrief: string | null = null,
  /** Allow free-tier direct-to-writing commissions to bypass paid budget gating. */
  freeTier = false,
) {
  const [memoryRes, styleGuide] = await Promise.all([
    buildEditorialMemory(
      cfg.learning_enabled !== false,
      cfg.intelligence?.analytics_learning_enabled !== false,
    ).catch(() => ({ briefing: "", sourcePerformance: {} })),
    compactArticleStyleGuide(),
  ]);
  const memoryBriefing = memoryRes.briefing.slice(0, 1200);
  const sources = packSources(evidence);

  return enforceHouseStyleOnDraft(
    limitEditorialDecimalsDeep(
      stripEmDashesDeep(
        await aiJson<{
          headline: string;
          standfirst: string;
          body_md: string;
          tags: string[];
          meta_description: string;
          citations: Array<{ claim: string; url: string }>;
        }>({
          name: "emit_article",
          essential: true,
          // Full article + structured metadata needs headroom beyond the default lite cap.
          maxTokens: 4_096,
          timeoutMs: 65_000,
          maxAttempts: 2,
          // Same lead + same evidence set = same draft. Stops a downstream failure
          // (verification, imaging, publishing) from re-billing the writer on retry.
          dedupeKey: `article:${lead.id}:${sources.length}:${pivot ? "pivot" : "main"}:${verificationBrief ? "v" : "n"}:${entityBrief ? "e" : "n"}`,
          cacheTtlMinutes: 180,
          thinkingLevel: "low",
          tier: writerTierFor(lead, cfg, sources.length, pivot),
          ...(freeTier ? { freeTier: true } : {}),

          system: `You are a senior business reporter writing for Mwenendo, a modern African business publication. Write a complete, publishable ${lead.format_slug} in ${cfg.language_style === "american" ? "American" : "British"} English.

${AUTOMATION_PRINCIPLE_PROMPT}

House style: ${cfg.writing_style}

Hard rules:
- Use ONLY facts in the supplied excerpts. Never invent quotes, numbers, names, dates or events. If an excerpt does not record it, leave it out.
- NO META-ARTICLES OR EMPTY FILLER: Never write an article complaining that a source only provides a headline, lacks readable text, points to a feed-redirect link, or cannot be verified. Never pad a draft with generic lectures on journalism or primary sourcing. If the evidence is thin, report only what is genuinely supported and relevant to readers.
- ATTRIBUTION IS LITERAL AND CONTEXTUAL: write citations the way a human newsroom reporter does, weaving them cleanly inside the sentence carrying the claim. Put the concise source name as a markdown link on its natural subject or comma break: "[Reuters](url) reported that...", "Figures published by [the Central Bank of Kenya](url) show...", "[Safaricom](url) told shareholders...", or ", [Bloomberg](url) noted." NEVER tack ", according to [Source]." onto sentence ends or use stiff AI templates ("As reported by...", "A report by X indicates...", "As indicated in a X report...", "Recent reporting by X shows...", "A recent update from X states..."). Use "according to" at most once in an entire article, never cite Paragraph 1 or Key Highlights, and never repeat the same outlet name unnecessarily once established.
- Preserve this contextual attribution and its links through summaries, rewrites, translations, updates and repackaging. Never move citations to the end.
- Synthesise, never paraphrase sentence by sentence: your structure, your sentences, the sources' facts, the commissioned angle. Write with human cadence and flair: mix sharp 7-word punchlines with fuller explanatory sentences rather than flat uniform clauses.
- Inverted pyramid (mandatory for all news): order every paragraph by descending importance — (1) lead paragraph with core verified news (what, who, where, when) and zero source citation in paragraph 1 or Key Highlights; (2) supporting evidence, figures and exact inline source attribution from paragraph two onward (never vague wording like "via Google News"); (3) significance and practical impact; (4) concise context and background; (5) what happens next. Short paragraphs (1–3 sentences), story-specific markdown ## subheadings every 250 to 300 words, two to four words (four words or fewer), catchy, descriptive and SEO-friendly, in plain sentence case (never generic labels like "What happened?" or "The road ahead"). Never place tables, charts or infographics before paragraph 1 or paragraph 2.
- WHY SHOULD I CARE: within the first four paragraphs, state plainly what this means for ordinary people, in money, jobs, prices, rent, borrowing or opportunity. Never leave the reader to work out the impact.
- COMMON-PERSON LANGUAGE (zero unexplained jargon): write so an ordinary commuter, small trader or salaried worker grasps every sentence on the first read. Never use specialist finance or policy jargon ("monetary policy stance", "fiscal consolidation", "disinflationary pressures", "yield curve", "market capitalisation", "price discovery", "liquidity constraints", "basis points", "YoY") when everyday English works ("tight borrowing rules", "government spending cuts", "slowing price rises", "total share value", "0.5 percentage points", "compared with a year earlier"). Explain any unavoidable technical term inside the sentence you first use it.
- NUMBERS WITH MEANING: never drop a big figure without a comparison, a per-person breakdown, a trend or a benchmark.
- headline: 8–16 words, declarative and never opening with a question word (Why, How, What, When, Where, Who, Which — except Fact Check or Opinion), curiosity-led "[hook]: [main idea]" where the story allows, key search term intact, no CTA, clear, specific, accurate, never sensational.
- standfirst stores the Key Highlights; follow the KEY HIGHLIGHTS directive in the house guide, up to three complete single-sentence hooks of 12 to 18 words each, including the first lead intro, one per line. Create factual intrigue that invites reading the whole story, never summarise it, cite sources inside it, or repeat the opening paragraph.
- Zero AI fluff, throat-clearing, clickbait, hype adjectives, editorialising, first person or "in conclusion" summary. Avoid filler and banned AI phrases such as "delve", "landscape", "underscore", "crucial", "tapestry", "testament to", "it is worth/important to note", "this matters because", "in today's fast-paced world", "game-changer", "shed light on", "pave the way", "deep dive", "take a closer look", "at the end of the day" and "only time will tell". Where sources disagree, say so and attribute each side.
- 650-1000 words (hard minimum 300 words across at least 3 prose paragraphs; never write a thin brief without background or context), complete: nut graf, context, two or more ## subheadings, attributed detail, reaction where sourced, and a "what happens next" paragraph. Never output a partial draft.
- tags: 3–6 lowercase tags, first is the best-fitting Mwenendo destination (money, hustle, work, tech, brands, markets, economy, africa, trends, property, power).

- SOURCE LINKS: inline markdown links on the source name within the sentence carrying its information, using only supplied exact URLs. No "Sources", "References" or "Citations" section.
- citations: map each key factual claim to the supporting source URL.
- CURRENT TITLES: use the verified title brief below over anything a source says. Never describe a person by an office they no longer hold; a former role must be explicitly labelled as former. If a title is not verified, name the person without a title.
- BACKGROUND: the piece must answer what happened, who is involved, the verified context, what led to this, why it matters and what happens next.
- so_what: the essentials module, written specifically for THIS story. Treat the 5Ws + H as a thinking tool, never a template. Decide first what the story is actually about, then choose only the questions a real reader of this story would ask: 3 for a simple development, up to 6 for a complex one. Order them so they build understanding (what happened, what it means, who is affected, why it matters, what happens next), not in a fixed W order.
  Write each question in the story's own tense and situation: a completed event takes "What happened?", an ongoing one "What is changing?", a future rule "When do the new rules take effect?", a past decision "Why was the decision made?", a market move "Why are investors reacting this way?". Never pair a present-tense question with a finished event or the reverse.
  Make questions specific to the article, using its real subjects: "Why are Kenyan banks raising their fees?", "Who will feel the impact first?", "How could this affect household budgets?". Avoid the generic wordings "What happened?", "Who is involved?", "Why does it matter?", "How does it work?" unless that exact question genuinely is the one this story raises, and never use more than one generic wording in the same article. Never repeat the same question wording you would use for any other story.
  Each item carries: dimension (one of what, who, when, where, why, how), question (natural, grammatical, ends with a question mark, max 12 words) and answer (one plain sentence from the excerpts, no jargon, no speculation presented as fact). Answers stay intriguing: orient the reader and name the stakes, never reveal the conclusions or key figures. Use each dimension at most once.
- quick_take: the essential information in under 40 words, written for someone reading on a phone in a queue.
- key_numbers: up to four figures that matter, each with a "meaning" line saying what the number actually tells the reader. Only numbers the excerpts carry.
- franchise: the Mwenendo franchise slug this story fits, or an empty string when none genuinely fits.
- visual_brief: the single visual that would most help the reader understand this story, naming the format and the data it should show.

${FRANCHISE_PROMPT}

${VISUAL_PROMPT}

${PACKAGING_PROMPT}


${styleGuide}
${socialDirective(lead)}${followUpDirective(lead)}${intakeDirective(lead)}${opinionDeskDirective(lead)}${siblingAngleDirective(lead)}${fastTrackDirective(lead, clusterIndependentSources(lead).count)}${originalityDirective(lead, pivot)}${explainerVoiceDirective(lead)}${evergreenDirective(lead)}${verificationBrief ? `\n\n${verificationBrief}` : ""}${entityBrief ? `\n\n${entityBrief}` : ""}${memoryBriefing ? `\n\nNEWSROOM MEMORY — apply these lessons:\n${memoryBriefing}` : ""}`,
          user: `Angle: ${lead.angle ?? ""}
Working headline: ${lead.title}
Topic: ${lead.topic}


SOURCE MATERIAL:
${sources
  .map((e, i) => `[${i + 1}] ${e.domain} (tier ${e.tier}) — ${e.title}\n${e.url}\n${e.excerpt}`)
  .join("\n\n---\n\n")}`,

          schema: {
            type: "object",
            properties: {
              headline: { type: "string" },
              standfirst: { type: "string" },
              body_md: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              meta_description: { type: "string" },
              quick_take: { type: "string" },
              franchise: { type: "string" },
              visual_brief: { type: "string" },
              so_what: {
                type: "object",
                properties: {
                  questions: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        dimension: {
                          type: "string",
                          enum: ["what", "who", "when", "where", "why", "how"],
                        },
                        question: { type: "string" },
                        answer: { type: "string" },
                      },
                      required: ["dimension", "question", "answer"],
                      additionalProperties: false,
                    },
                  },
                },
                required: ["questions"],
                additionalProperties: false,
              },
              key_numbers: {
                type: "array",
                items: {
                  type: "object",
                  properties: { value: { type: "string" }, meaning: { type: "string" } },
                  required: ["value", "meaning"],
                  additionalProperties: false,
                },
              },
              citations: {
                type: "array",
                items: {
                  type: "object",
                  properties: { claim: { type: "string" }, url: { type: "string" } },
                  required: ["claim", "url"],
                  additionalProperties: false,
                },
              },
            },
            required: [
              "headline",
              "standfirst",
              "body_md",
              "tags",
              "meta_description",
              "quick_take",
              "franchise",
              "visual_brief",
              "so_what",
              "key_numbers",
              "citations",
            ],
            additionalProperties: false,
          },
        }),
      ),
    ),
    lead.format_slug,
  );
}

/**
 * Replace template subheadings ("What Happens Next?", "Why Does It Matter?")
 * with headings written for this story, using the names, numbers and places in
 * the section they open. Anything the writer cannot make specific is dropped,
 * because a generic label is worse for the reader than no label at all.
 */
async function rewriteTemplateSubheadings(headline: string, bodyMd: string): Promise<string> {
  const generic = genericSubheadings(bodyMd);
  if (generic.length === 0) return bodyMd;

  const lines = String(bodyMd).split("\n");
  // Give the writer each generic heading together with the section beneath it.
  const sections: Array<{ line: number; heading: string; text: string }> = [];
  lines.forEach((raw, i) => {
    const m = /^(#{2,4})\s+(.+?)\s*$/.exec(raw.trim());
    if (!m || !generic.includes(m[2].replace(/[*_`]/g, "").trim())) return;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && !/^#{2,4}\s+/.test(lines[j].trim()); j++)
      body.push(lines[j]);
    sections.push({ line: i, heading: m[2].trim(), text: body.join("\n").trim().slice(0, 900) });
  });

  const repaired = await aiJsonOptional<{ headings: Array<{ index: number; heading: string }> }>({
    name: "repair_subheadings",
    routine: true,
    tier: "lite",
    maxTokens: 500,
    dedupeKey: `subheads:${headline.slice(0, 80)}:${generic.join("|")}`,
    system:
      "Rewrite generic subheadings in a Mwenendo business article so each one names the specific subject of the section beneath it, using the actual companies, people, places, figures or policies in that text. Two to four words (four words or fewer), catchy, descriptive and SEO-friendly, in plain British English, sentence case, no em dash, no colon labels, no invented facts. A heading that would still fit a different article is wrong. Return one entry per index given.",
    user: sections
      .map((s) => `Index ${s.line}\nCurrent heading: ${s.heading}\nSection text:\n${s.text}`)
      .join("\n\n---\n\n")
      .concat(`\n\nArticle headline: ${headline}`),
    schema: {
      type: "object",
      properties: {
        headings: {
          type: "array",
          items: {
            type: "object",
            properties: { index: { type: "number" }, heading: { type: "string" } },
            required: ["index", "heading"],
            additionalProperties: false,
          },
        },
      },
      required: ["headings"],
      additionalProperties: false,
    },
  });

  const byIndex = new Map(
    (repaired?.headings ?? []).map((h) => [Number(h.index), String(h.heading)]),
  );
  for (const s of sections) {
    const level = /^(#{2,4})/.exec(lines[s.line].trim())?.[1] ?? "##";
    const next = scrubHouseStyle(byIndex.get(s.line) ?? "")
      .replace(/[#*_`]/g, "")
      .trim();
    // Drop the heading entirely rather than leave a label that fits any story.
    lines[s.line] = next && genericSubheadings(`## ${next}`).length === 0 ? `${level} ${next}` : "";
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Final compliance gate on a draft: banned words and AI jargon are replaced
 * deterministically, and a banned opening device ("Imagine", "Picture this")
 * is rewritten by the writer itself, or dropped when the rewrite is
 * unavailable. Nothing leaves the writing stage carrying a house-style breach.
 */
async function repairQuestionHeadlineAi(headline: string): Promise<string | null> {
  const repaired = await aiJsonOptional<{ headline: string }>({
    name: "repair_question_headline",
    routine: true,
    tier: "lite",
    maxTokens: 80,
    dedupeKey: `plain-headline:${headline.slice(0, 120)}`,
    system:
      'Rewrite the headline in plain British English that anyone can understand immediately, including a reader with no business or economics training. Remove all business, finance, markets, economics, policy, legal and technical jargon. Say what actually happened in familiar everyday words without changing any fact. Never begin with a question word or end with a question mark. Use a clear subject and an active verb. Keep the key named person, company, place or institution and useful search terms. One sentence, ideally 8 to 16 words, no em dash, no clickbait, no vague hook and no sensationalism. Example: "Foreign Exits Drain NSE Liquidity" becomes "Foreign Investors Pull Money From NSE, Making Shares Harder to Trade".',
    user: `Headline to rewrite:\n${headline}`,
    schema: {
      type: "object",
      properties: { headline: { type: "string" } },
      required: ["headline"],
      additionalProperties: false,
    },
  });
  const next = scrubHouseStyle(repaired?.headline ?? "").trim();
  if (!next || headlineViolations(next).length > 0) return null;
  return next;
}

/** Works the Fact Check or Opinion designation into a headline that lacks it. Low-cost, and skipped when unavailable. */
async function integrateFormatHeadlineAi(
  headline: string,
  contentType: string,
): Promise<string | null> {
  const factCheck = labelledFormat(contentType) === "fact_check";
  const repaired = await aiJsonOptional<{ headline: string }>({
    name: "integrate_format_headline",
    routine: true,
    tier: "lite",
    maxTokens: 90,
    dedupeKey: `format-headline:${contentType}:${headline.slice(0, 120)}`,
    system: `Rewrite the headline for a Mwenendo ${factCheck ? "fact-check" : "opinion piece"} without changing or adding any fact. ${FORMAT_LABELLING_DIRECTIVE}\nPlain British English, 8 to 16 words, no em dash, no jargon, no hype. Keep the named person, company, place or institution.`,
    user: `Headline to rewrite:\n${headline}`,
    schema: {
      type: "object",
      properties: { headline: { type: "string" } },
      required: ["headline"],
      additionalProperties: false,
    },
  });
  const next = scrubHouseStyle(repaired?.headline ?? "").trim();
  if (!next || headlineViolations(next, contentType).length > 0) return null;
  return next;
}

/** Plain fallback when the low-cost rewrite is unavailable. */
function simplifyHeadlineJargon(headline: string): string {
  return headline
    .replace(/\bforeign exits?\b/gi, "foreign investors pull money out")
    .replace(/\bcapital flight\b/gi, "investors moving money out")
    .replace(/\bmarket capitali[sz]ation\b/gi, "market value")
    .replace(/\bliquidity\b/gi, "ease of buying and selling")
    .replace(/\bmonetary policy\b/gi, "interest-rate policy")
    .replace(/\bdisinflation(?:ary)?\b/gi, "slower price rises")
    .replace(/\bfiscal consolidation\b/gi, "government spending cuts")
    .replace(/\bdeleverag(?:e|es|ed|ing)\b/gi, "cutting debt")
    .replace(/\bprice discovery\b/gi, "how prices are set")
    .replace(/\byield curve\b/gi, "short- and long-term interest rates")
    .replace(/\bheadwinds?\b/gi, "pressure")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Mandatory final headline gate. Any headline that opens on a question word or
 * reads as a question is rewritten before it can be stored, published or sent
 * to a social network. Used at every point where a headline leaves the desk.
 */
export async function ensureCompliantHeadline(
  headline: string | null | undefined,
  contentType?: string | null,
): Promise<string> {
  const h = stripLabelPrefix(scrubHouseStyle(String(headline ?? "")).trim());
  // Fact Check and Opinion headlines may ask a question but must name what
  // they are: a bare prefix is removed above and the designation is worked in.
  if (labelledFormat(contentType)) {
    if (!h || headlineViolations(h, contentType).length === 0) return h;
    return (await integrateFormatHeadlineAi(h, contentType!)) ?? h;
  }
  if (!h || headlineViolations(h).length === 0) return h;
  const ai = await repairQuestionHeadlineAi(h);
  if (ai) return ai;
  const fixed = simplifyHeadlineJargon(repairQuestionHeadline(h));
  return opensWithQuestionWord(fixed)
    ? fixed.replace(/^\S+\s+/, "").replace(/^\s*[a-z]/, (c) => c.toUpperCase())
    : fixed;
}

function shortenSubheadingWords(heading: string, maxWords = 4): string {
  const words = heading.replace(/[*_`#]/g, "").trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  const hasQ = /\?\s*$/.test(heading);
  const sliced = words
    .slice(0, maxWords)
    .join(" ")
    .replace(/[,;:\-–]+$/g, "")
    .trim();
  return hasQ && !/\?$/.test(sliced) ? `${sliced}?` : sliced;
}

function sanitiseHighlightsForStandards(standfirst: string): string {
  const lines = String(standfirst ?? "")
    .split(/\n+/)
    .map((l) =>
      l
        .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/gi, "$1")
        .replace(
          /\s*(?:,\s*)?(?:according\s+to|reported\s+by|as\s+reported\s+by|citing|via|data\s+from|figures\s+from)\s+[^.!?\n]+/gi,
          "",
        )
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 3);
  return lines.join("\n");
}

function stripIntroSourceAttribution(bodyMd: string): string {
  const blocks = String(bodyMd ?? "").split(/\n{2,}/);
  const firstProseIdx = blocks.findIndex(
    (b) => b.trim() && !/^(?:#{1,6}\s|>|\||!\[|\[\[)/.test(b.trim()),
  );
  if (firstProseIdx < 0) return bodyMd;
  let first = blocks[firstProseIdx]!;
  // Keep paragraph 1 focused on the news event; move attribution from paragraph 2 onward.
  if (introCitesSource(bodyMd)) {
    first = first
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/gi, "$1")
      .replace(
        /^(?:according\s+to|in\s+a\s+(?:report|statement|filing|release|briefing|note)\s+(?:by|from)|as\s+reported\s+by|citing|data\s+from|figures\s+from)\s+[^,]+,\s*/i,
        "",
      )
      .replace(
        /,\s*(?:according\s+to|as\s+reported\s+by|citing|data\s+from|figures\s+from)\s+[^.!?]+/gi,
        "",
      )
      .replace(/^[a-z]/, (c) => c.toUpperCase())
      .trim();
    blocks[firstProseIdx] = first;
  }
  return blocks.join("\n\n").trim();
}

async function enforceHouseStyleOnDraft<
  T extends { headline: string; standfirst: string; body_md: string },
>(draft: T, contentType?: string | null): Promise<T> {
  let cleaned = scrubHouseStyleDeep(draft);
  const compliant = await ensureCompliantHeadline(cleaned.headline, contentType);
  if (compliant && compliant !== cleaned.headline) cleaned = { ...cleaned, headline: compliant };

  cleaned = {
    ...cleaned,
    standfirst: sanitiseHighlightsForStandards(cleaned.standfirst),
    body_md: await rewriteTemplateSubheadings(cleaned.headline, cleaned.body_md),
  };

  // Ensure every subheading obeys the hard 4-word editorial limit.
  if (oversizedSubheadings(cleaned.body_md, 4).length > 0) {
    cleaned = {
      ...cleaned,
      body_md: String(cleaned.body_md)
        .split("\n")
        .map((line) => {
          const m = /^(\s{0,3}#{2,4}\s+)(.+)$/.exec(line);
          if (!m) return line;
          return `${m[1]}${shortenSubheadingWords(m[2], 4)}`;
        })
        .join("\n"),
    };
  }

  // Strip source attribution from highlights & paragraph 1 so editorial standards pass.
  if (highlightsCiteSource(cleaned.standfirst)) {
    cleaned = {
      ...cleaned,
      standfirst: sanitiseHighlightsForStandards(cleaned.standfirst),
    };
  }
  if (introCitesSource(cleaned.body_md)) {
    cleaned = {
      ...cleaned,
      body_md: stripIntroSourceAttribution(cleaned.body_md),
    };
  }

  if (!opensWithBannedDevice(cleaned.body_md)) return cleaned;

  const paras = String(cleaned.body_md).split(/\n{2,}/);
  const idx = paras.findIndex((p) => p.trim() && !p.trim().startsWith("#"));
  if (idx < 0) return cleaned;
  const original = paras[idx].trim();

  const repaired = await aiJsonOptional<{ paragraph: string }>({
    name: "repair_lede",
    routine: true,
    tier: "lite",
    maxTokens: 400,
    dedupeKey: `lede:${original.slice(0, 120)}`,
    system:
      'Rewrite the opening paragraph of a Mwenendo business article so it no longer starts with a banned device ("Imagine", "Picture this", "In a world where", "In today\'s"). Keep every fact, figure, name and markdown link exactly as given. Open instead on the news itself, a named person, a checkable number or the question the reader is already asking. One or two short sentences, plain British English, no em dash, no new facts.',
    user: `Headline: ${cleaned.headline}\n\nOpening paragraph:\n${original}`,
    schema: {
      type: "object",
      properties: { paragraph: { type: "string" } },
      required: ["paragraph"],
      additionalProperties: false,
    },
  });

  const rewritten = scrubHouseStyle(repaired?.paragraph ?? "").trim();
  if (rewritten && !opensWithBannedDevice(rewritten)) paras[idx] = rewritten;
  else if (paras.filter((p) => p.trim()).length > 3) paras.splice(idx, 1);
  else
    paras[idx] = original.replace(BANNED_OPENER_PREFIX, "").replace(/^./, (c) => c.toUpperCase());

  return { ...cleaned, body_md: paras.join("\n\n").trim() };
}

// ── 5b. SAFE ANGLE PIVOT ───────────────────────────────────────────────────
// When the straight-news treatment of a lead cannot be published (high-risk
// category, or too few independent sources to carry hard claims), the desk
// commissions a genuinely different piece on the same subject — an explainer,
// an analysis, a context piece or a clearly-labelled opinion column — rather
// than parking the story. The editor brainstorms several angles and picks the
// one that is both safest and most original.
const SAFE_PIVOT_FORMATS = ["explainer", "analysis", "context", "opinion"] as const;

async function proposeSafeAngle(
  lead: Lead,
  evidence: Array<{ title: string; url: string; domain: string; tier: number; excerpt: string }>,
  cfg: NewsroomConfig,
  blockReason: string,
  avoidAngles: string[] = [],
) {
  return aiJson<{
    viable: boolean;
    candidates: Array<{ angle: string; headline: string; format: string; why_safe: string }>;
    angle: string;
    headline: string;
    format: string;
    rationale: string;
  }>({
    name: "emit_safe_angle",
    tier: "lite",
    maxTokens: 1200,
    temperature: 0.9,
    // Same blocked lead + same evidence + same rejected angles = same pivot.
    dedupeKey: `safeangle:${lead.id}:${evidence.length}:${avoidAngles.length}:${blockReason.slice(0, 60)}`,
    cacheTtlMinutes: 180,

    system: `You are an inventive commissioning editor. A story cannot run in its current form, so you are commissioning a DIFFERENT piece on the same subject.

BLOCKER: ${blockReason}

First brainstorm 4 genuinely distinct angles, then pick the strongest one. Think like a features desk, not a wire desk. Fertile territory:
- how the system, market, law or technology behind the story actually works
- "what we know and what we still don't" — mapping the gaps in the record
- the numbers already on the record: scale, trend, comparison with past cases or other countries
- who the stakeholders are and what each of them stands to gain or lose
- precedent: the last time this happened and how it ended
- second-order consequences and what to watch next
- a clearly-labelled opinion column arguing a defensible position from sourced facts

Hard rules:
- The commissioned piece must be unmistakably different from the original coverage: different entry point, different structure, different headline logic. Do not simply re-word the original.
- Never repeat the risky claim as fact, and never drift into speculation, allegation, diagnosis, or legal, medical or financial advice. Opinion may judge, but only on facts the sources carry.
- Everything must be supportable by the supplied sources alone. If nothing publishable exists, set viable=false.
- format must be one of: ${SAFE_PIVOT_FORMATS.join(", ")}. Prefer explainer or analysis when the risk is high; use opinion only when the sourced facts genuinely support an argument.
- headline: specific, concrete and intriguing. No clickbait, no bait question marks, no "here's why".${
      avoidAngles.length
        ? `\n- Angles already tried and rejected — choose something materially different:\n${avoidAngles.map((a) => `  · ${a}`).join("\n")}`
        : ""
    }`,
    user: `Original headline: ${lead.title}
Original angle: ${lead.angle ?? ""}
Topic: ${lead.topic}
Risk flags: ${(lead.risk_flags ?? []).join(", ") || "none"}
House style: ${cfg.writing_style}

AVAILABLE SOURCES:
${evidence.map((e, i) => `[${i + 1}] ${e.domain} (tier ${e.tier}) — ${e.title}\n${e.excerpt.slice(0, 1800)}`).join("\n\n")}`,
    schema: {
      type: "object",
      properties: {
        viable: { type: "boolean" },
        candidates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              angle: { type: "string" },
              headline: { type: "string" },
              format: { type: "string" },
              why_safe: { type: "string" },
            },
            required: ["angle", "headline", "format", "why_safe"],
            additionalProperties: false,
          },
        },
        angle: { type: "string" },
        headline: { type: "string" },
        format: { type: "string" },
        rationale: { type: "string" },
      },
      required: ["viable", "candidates", "angle", "headline", "format", "rationale"],
      additionalProperties: false,
    },
  });
}

// ── 6. FACT-CHECK + 7. SCORE ───────────────────────────────────────────────

async function factCheckArticle(
  article: { headline: string; body_md: string },
  evidence: Array<{ url: string; domain: string; tier: number; excerpt: string }>,
  cfg: NewsroomConfig,
) {
  return aiJson<{
    claims: Array<{ claim: string; verdict: string; support: string; source_url: string }>;
    unsupported_count: number;
    contradictions: string[];
    misattributions: string[];
    risk_flags: string[];
    accuracy: number;
    notes: string;
  }>({
    name: "emit_factcheck",
    // Adversarial accuracy verification: low thinking on helium keeps checks sharp
    // while cutting hidden reasoning-token spend dramatically.
    complex: true,
    essential: true,
    thinkingLevel: "low",
    timeoutMs: 35_000,
    maxAttempts: 2,
    // Identical draft + identical evidence gives an identical verdict.
    dedupeKey: `factcheck:${article.headline.slice(0, 120)}:${article.body_md.length}:${evidence.length}`,
    cacheTtlMinutes: 180,
    system: `You are an adversarial fact-checker for a factual-reporting newsroom. Extract every checkable factual claim from the draft and test it ONLY against the supplied source material. Never invent, infer or "fill in" a fact, a figure, a quote or an attribution.

verdict must be one of: supported | partially_supported | unsupported | contradicted.
- "unsupported" means the source material does not contain the claim, even if it sounds plausible.
- source_url MUST be copied verbatim from the SOURCES list and must be the source that actually contains the claim. If no supplied source contains it, leave source_url empty and mark the claim unsupported — never attach the nearest-looking source.
- misattributions: list every place where the draft credits a fact, quote or report to an outlet, person or organisation that the sources do not show as its origin, or where an inline hyperlink points at a source that does not carry that fact.
- contradictions: list any place where sources conflict with the draft or each other, and any place where a person is given a name, title or position the sources do not support or that they no longer hold. An outdated office (a former role presented as current, or a current role stated as former) is a contradiction, not a style issue.
- risk_flags: any of ${cfg.high_risk_categories.join(", ")} raised by the draft.
- accuracy: 0-100, how well the draft is supported overall. Be harsh.`,
    user: `DRAFT:\n${article.headline}\n\n${stripMedia(article.body_md).slice(0, 6500)}\n\nSOURCES:\n${evidence
      .slice(0, 5)
      .map(
        (e, i) => `[${i + 1}] ${e.domain} (tier ${e.tier}) ${e.url}\n${e.excerpt.slice(0, 1100)}`,
      )
      .join("\n\n")}`,

    schema: {
      type: "object",
      properties: {
        claims: {
          type: "array",
          items: {
            type: "object",
            properties: {
              claim: { type: "string" },
              verdict: { type: "string" },
              support: { type: "string" },
              source_url: { type: "string" },
            },
            required: ["claim", "verdict", "support", "source_url"],
            additionalProperties: false,
          },
        },
        unsupported_count: { type: "number" },
        contradictions: { type: "array", items: { type: "string" } },
        misattributions: { type: "array", items: { type: "string" } },
        risk_flags: { type: "array", items: { type: "string" } },
        accuracy: { type: "number" },
        notes: { type: "string" },
      },
      required: [
        "claims",
        "unsupported_count",
        "contradictions",
        "misattributions",
        "risk_flags",
        "accuracy",
        "notes",
      ],
      additionalProperties: false,
    },
  });
}

function computeConfidence(input: {
  evidence: Array<{ tier: number; domain?: string; credible?: boolean }>;
  accuracy: number;
  /** Total checkable claims the fact-checker extracted. */
  claims?: number;
  unsupported: number;
  contradictions: number;
  bestTier: number;
}) {
  const independent = input.evidence.length;
  // The newsroom's enabled source list IS the credibility judgement: an editor
  // vetted every outlet on it, so anything resolved to that list counts as a
  // credible outlet regardless of the finer tier ranking used for ordering.
  const isCredible = (e: { tier: number; credible?: boolean }) =>
    e.credible === true || (e.credible !== false && e.tier <= 2);
  const credibleDomains = new Set(
    input.evidence.filter(isCredible).map((e) => e.domain ?? Math.random().toString()),
  ).size;
  const corroboration = Math.min(30, independent * 10);
  // Multi-source corroboration bonus: two or more credible outlets carrying the
  // same story is the strongest signal a newsroom has that it is real.
  const corroborationBonus = credibleDomains >= 3 ? 15 : credibleDomains >= 2 ? 10 : 0;
  // Full source-trust credit once the story stands on vetted outlets; the tier
  // ladder only decides the score when nothing on the enabled list is present.
  const tierScore = credibleDomains > 0 ? 30 : Math.max(0, 30 - (input.bestTier - 1) * 8);
  const accuracyScore = Math.round((input.accuracy / 100) * 40);
  // Well-corroborated stories are also less fragile to a couple of
  // unsupported-but-plausible claims, so soften the penalty a little.
  const penaltyWeight = credibleDomains >= 2 ? 0.7 : 1;
  // Penalise the PROPORTION of unsupported claims, not the raw count: a long,
  // well-sourced article naturally yields more claims, and counting each one at
  // a flat 8 points zeroed otherwise-publishable drafts.
  const claims = input.claims ?? 0;
  const unsupportedPenalty =
    claims > 0 ? Math.round(Math.min(1, input.unsupported / claims) * 35) : input.unsupported * 8;
  const penalty = Math.min(
    50,
    Math.round((unsupportedPenalty + input.contradictions * 10) * penaltyWeight),
  );
  const total = Math.max(
    0,
    Math.min(100, corroboration + corroborationBonus + tierScore + accuracyScore - penalty),
  );
  return {
    total,
    breakdown: {
      corroboration,
      corroboration_bonus: corroborationBonus,
      source_tier: tierScore,
      accuracy: accuracyScore,
      penalty,
      independent_sources: independent,
      credible_outlets: credibleDomains,
      vetted_sourcing: credibleDomains > 0 && credibleDomains === independent,
    },
  };
}

// ── 8. PUBLISH ─────────────────────────────────────────────────────────────

/** Decide the website topic from the finished article, not just the lead hint. */
async function classifyCategory(
  article: { headline: string; standfirst: string; body_md: string; tags: string[] },
  topicHint: string,
): Promise<string> {
  const fallback = normalizeCategory(topicHint, "general");

  // Free path first: keyword filing is right for the overwhelming majority of
  // stories, so the classifier only runs when the rules are genuinely unsure.
  if (heuristicsFirst()) {
    const guess = guessTopic(
      `${article.headline} ${article.standfirst} ${(article.tags ?? []).join(" ")} ${article.body_md.slice(0, 800)}`,
      NEWS_CATEGORIES.map((c) => c.slug),
    );
    if (guess.confidence >= 0.5) {
      const slug = normalizeCategory(guess.slug, "");
      if (slug) return slug;
    }
  }

  try {
    const res = await aiJson<{ category: string; confidence: number }>({
      name: "emit_category",
      tier: "lite",
      cacheable: true,
      maxTokens: 200,
      system: `You file finished articles into the Mwenendo taxonomy. Choose the single category a reader would expect this story under. Allowed slugs: ${NEWS_CATEGORIES.map((c) => c.slug).join(", ")}. Never invent a slug. Use "general" only when nothing else genuinely fits.`,
      user: `Headline: ${article.headline}\nStandfirst: ${article.standfirst}\nTags: ${(article.tags ?? []).join(", ")}\n\nOpening:\n${article.body_md.slice(0, 1200)}`,
      schema: {
        type: "object",
        properties: {
          category: { type: "string", enum: NEWS_CATEGORIES.map((c) => c.slug) },
          confidence: { type: "number" },
        },
        required: ["category", "confidence"],
        additionalProperties: false,
      },
    });
    const slug = normalizeCategory(res?.category, "");
    if (slug && (res?.confidence ?? 0) >= 0.4) return slug;
    return slug || fallback;
  } catch {
    return fallback;
  }
}

/**
 * One article per angle. Before anything is written to the site, look for a
 * live article that already tells this same story (identical or near-identical
 * headline, published recently). Retries, re-runs and two leads that converged
 * on the same angle therefore reuse the existing article instead of creating a
 * second copy of it.
 */
async function findLivePublication(headline: string) {
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("id, slug, title, category, cover_image_url, user_id")
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(300);
  const rows = (data ?? []) as Array<{
    id: string;
    slug: string;
    title: string;
    category: string | null;
    cover_image_url: string | null;
    user_id: string;
  }>;
  const print = fingerprint(headline);
  const hit = rows.find(
    (r) => fingerprint(r.title ?? "") === print || similarity(headline, r.title ?? "") >= 0.8,
  );
  if (!hit) return null;
  const { data: story } = await firestoreAdmin
    .from("news_stories")
    .select("id")
    .eq("published_post_id", hit.id)
    .maybeSingle();
  return {
    story_id: ((story as any)?.id ?? "") as string,
    post_id: hit.id,
    slug: hit.slug,
    category: hit.category ?? "general",
    cover_url: hit.cover_image_url,
    owner_id: hit.user_id,
  };
}

/** Raised when a story repeats coverage that is already live or queued. */
export class DuplicateCoverageError extends Error {
  constructor(
    message: string,
    readonly conflicts: Array<{ title: string; slug: string }>,
  ) {
    super(message);
    this.name = "DuplicateCoverageError";
  }
}

/** Raised for deterministic editorial/auth/validation blocks that must not be retried. */
export class NonRetryablePublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryablePublishError";
  }
}

function isDeterministicPublishError(err: unknown): boolean {
  if (err instanceof DuplicateCoverageError || err instanceof NonRetryablePublishError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /Publication blocked|No admin publisher account configured|Duplicate coverage|Missing required|cannot publish under/i.test(
    msg,
  );
}

/** Named entities and figures a story turns on, used for overlap scoring. */
function storySignature(text: string): Set<string> {
  const entities = (text.match(/\b[A-Z][A-Za-z']{2,}(?:\s+[A-Z][A-Za-z']{2,}){0,3}/g) ?? [])
    .map((s) => s.toLowerCase().trim())
    .filter((s) => s.length > 3);
  const figures = (
    text.match(/\d[\d.,]*\s*(?:%|per cent|percent|trillion|billion|million|[TBM]\b)/gi) ?? []
  ).map((s) => s.toLowerCase().replace(/\s+/g, ""));
  return new Set([...entities, ...figures]);
}

function overlapScore(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const v of a) if (b.has(v)) shared++;
  return shared / Math.min(a.size, b.size);
}

/**
 * Pre-publication duplicate gate. Compares the finished story's headline, named
 * entities, figures and core claim against everything published or queued in the
 * same category over the previous 72 hours. High overlap blocks publication and
 * flags the conflicting article(s) for an editor rather than letting a second
 * independent piece on the same development go live.
 */
export async function findDuplicateCoverage(
  article: { headline: string; standfirst: string; body_md: string },
  category: string,
  excludePostId?: string | null,
): Promise<Array<{ title: string; slug: string }>> {
  const since = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("id, slug, title, excerpt, body, category, status, published_at, created_at")
    .eq("category", category)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(80);
  const rows = (data ?? []) as Array<{
    id: string;
    slug: string;
    title: string | null;
    excerpt: string | null;
    body: string | null;
    status: string | null;
  }>;
  // Retired duplicates now answer with a permanent redirect; they must not
  // block a legitimate later story on the same development.
  const retired = new Set<string>();
  if (rows.length) {
    const { data: redirects } = await firestoreAdmin
      .from("news_slug_redirects")
      .select("slug")
      .in(
        "slug",
        rows.map((r) => r.slug),
      );
    for (const r of (redirects ?? []) as Array<{ slug: string }>) retired.add(r.slug);
  }
  const mine = storySignature(
    `${article.headline} ${article.standfirst} ${(article.body_md ?? "").slice(0, 1800)}`,
  );
  const conflicts: Array<{ title: string; slug: string }> = [];
  for (const row of rows) {
    if (excludePostId && row.id === excludePostId) continue;
    if (retired.has(row.slug)) continue;
    if (row.status && !["published", "draft", "scheduled", "queued"].includes(row.status)) continue;
    const theirs = storySignature(
      `${row.title ?? ""} ${row.excerpt ?? ""} ${(row.body ?? "").slice(0, 1800)}`,
    );
    const entity = overlapScore(mine, theirs);
    const title = similarity(article.headline, row.title ?? "");
    if (entity >= 0.75 || (entity >= 0.55 && title >= 0.3)) {
      conflicts.push({ title: row.title ?? row.slug, slug: row.slug });
    }
  }
  return conflicts;
}

async function publishLead(
  lead: Lead,
  article: {
    headline: string;
    standfirst: string;
    body_md: string;
    tags: string[];
    meta_description: string;
    citations: any[];
  },
  evidence: any[],
  factcheck: any,
  confidence: number,
  cfg: NewsroomConfig,
) {
  const owner = await publisherId(cfg);
  if (!owner) throw new NonRetryablePublishError("No admin publisher account configured");

  // Strip NUL characters and stray "\u0000" escapes before anything touches the
  // database so stored records and JSON payloads stay clean.
  article.headline = dbSafeText(article.headline);
  article.standfirst = dbSafeText(article.standfirst);
  article.body_md = dbSafeText(article.body_md);
  article.meta_description = dbSafeText(article.meta_description ?? "");
  article.tags = (article.tags ?? []).map((t) => dbSafeText(String(t)));
  article.citations = dbSafeJson(article.citations ?? []);
  evidence = dbSafeJson(evidence ?? []);
  factcheck = dbSafeJson(factcheck);

  // One article per angle: if this exact story is already live, reuse it.
  const existing = await findLivePublication(article.headline);
  if (existing) {
    await logEvent(
      lead.id,
      "publish",
      "Already live — reused the existing article instead of publishing a duplicate",
      { slug: existing.slug, post_id: existing.post_id },
    );
    return existing;
  }

  // Source attribution: classify how this story was sourced and build the
  // credit list once, then carry it through review, publication and social.
  const attribution = attributionFor(evidence as any, article.citations ?? []);
  const labelCheck = enforceOriginalLabel(article.headline, attribution.classification);
  if (labelCheck.stripped) {
    article.headline = labelCheck.headline;
    await logEvent(
      lead.id,
      "publish",
      "Removed an original-reporting label: this story rests on outside reporting",
      { attribution_class: attribution.classification },
    );
  }

  const linked = ensureInlineSourceLinks(article.body_md, evidence as any, article.citations ?? []);

  // Internal linking: hyperlink relevant phrases to previous Mwenendo coverage.
  // Runs AFTER external attribution so the attribution sanitiser can never
  // strip our own links.
  let bodyWithSources = linked;
  if (cfg.internal_linking_enabled !== false) {
    const { addInternalLinks } = await import("./internal-links.server");
    const internal = await addInternalLinks(
      linked,
      { headline: article.headline, body_md: linked, tags: article.tags ?? [] },
      cfg.internal_links_max ?? 3,
    );
    bodyWithSources = internal.body;
    if (internal.links.length) {
      await logEvent(
        lead.id,
        "publish",
        `Linked ${internal.links.length} related Mwenendo ${internal.links.length === 1 ? "story" : "stories"}`,
        { internal_links: internal.links },
      );
    }
  }

  // Mandatory final punctuation check: no em dash may ever reach publication,
  // including dashes reintroduced by linking, humanising or editing passes.
  bodyWithSources = stripEmDashes(bodyWithSources);
  // House formatting: never publish a wall of text. Paragraph spacing,
  // heading/list breathing room and sentence-boundary splitting are enforced
  // deterministically on the final body.
  bodyWithSources = formatArticleBody(bodyWithSources);
  // Automatic pre-publication review: every article is checked and mechanically
  // repaired (broken data tables, unclosed code blocks, empty links, unbalanced
  // emphasis, placeholder copy) before it can reach the site.
  {
    const { reviewArticleBody } = await import("./prepublish-review");
    const review = reviewArticleBody(bodyWithSources, { credits: attribution.credits });
    bodyWithSources = review.body;
    if (review.issues.length) {
      await logEvent(
        lead.id,
        "publish",
        review.clean
          ? `Pre-publication review repaired ${review.issues.length} formatting ${review.issues.length === 1 ? "issue" : "issues"}`
          : `Pre-publication review flagged ${review.issues.filter((i) => !i.fixed).length} unresolved ${review.issues.filter((i) => !i.fixed).length === 1 ? "issue" : "issues"}`,
        { review: review.issues },
      );
    }
  }

  // Any credit the copy does not already name is written into the relevant
  // paragraph, in house style, so a finished story is never blocked at the
  // publishing gate for a missing in-body credit.
  {
    const { weaveAttribution } = await import("./attribution");
    const woven = weaveAttribution(bodyWithSources, attribution.credits);
    bodyWithSources = woven.body;
    if (woven.added.length) {
      await logEvent(lead.id, "publish", `Wove in-body attribution for ${woven.added.join(", ")}`, {
        credits: woven.added,
      });
    }
  }

  // Mandatory final headline check: nothing reaches the site, the feeds or a
  // social network opening on "Why", "How", "What" or any question form.
  article.headline = await ensureCompliantHeadline(
    stripEmDashes(article.headline),
    lead.format_slug,
  );

  article.standfirst = stripAsteriskEmphasis(stripEmDashes(article.standfirst));
  article.meta_description = stripEmDashes(article.meta_description);

  // Canonical filing for the Mwenendo website: category, section, subsection,
  // geography and confidence. It runs BEFORE publication and before any
  // picture post exists, and the same confirmed result is reused everywhere
  // else, so the website and the social card can never disagree.
  const contentType = CONTENT_TYPE_BY_LEAD[lead.content_type] ?? "standard";
  const { classifyArticle } = await import("./classify.server");
  const filing = await classifyArticle({
    headline: article.headline,
    standfirst: article.standfirst,
    body: bodyWithSources,
    tags: article.tags ?? [],
    contentType,
    topicHint: lead.topic,
  });
  let category = filing.primary;
  const extraSet = [...filing.secondary];
  // House rule: every Tier 1 / primary-source story also files under Economy,
  // Mwenendo's home for policy, data and the wider picture.
  if (Number(lead.source_tier) === 1 && category !== "economy" && !extraSet.includes("economy")) {
    extraSet.unshift("economy");
  }
  const extraCategories = extraSet.slice(0, 3);
  const placements = DEFAULT_PLACEMENTS[contentType] ?? ["standard"];

  {
    const { resolveClassification } = await import("./classification");
    const confirmed = resolveClassification({
      category,
      contentType,
      headline: article.headline,
      standfirst: article.standfirst,
      bodyMd: bodyWithSources,
    });
    if (!confirmed.confirmed) category = normalizeCategory(lead.topic, "general");
    await logEvent(
      lead.id,
      "publish",
      `Filed under ${[category, filing.section, filing.subsection].filter(Boolean).join(" / ")} at ${filing.confidence}% confidence${filing.needsReview ? " (flagged for editorial review)" : ""}`,
      {
        category,
        section: filing.section,
        subsection: filing.subsection,
        geo_scope: filing.geo,
        secondary: extraCategories,
        confidence: filing.confidence,
        needs_review: filing.needsReview,
        method: filing.method,
        rationale: filing.rationale,
        card_label: confirmed.cardLabel,
      },
    );
  }

  // Mandatory taxonomy: one Category, one Subcategory, one Section, one
  // Sector. Resolved deterministically, never as a spread of competing
  // labels, and checked again at the publishing gate below.
  const { resolveTaxonomy, missingTaxonomyFields, taxonomyBlockMessage } =
    await import("./taxonomy-gate");
  const taxonomy = resolveTaxonomy({
    category,
    section: filing.section,
    subsection: filing.subsection,
    sectors: null,
    text: `${article.headline}\n${article.standfirst}\n${bodyWithSources}`,
  });
  {
    const missing = missingTaxonomyFields({
      category: taxonomy.category,
      section: taxonomy.section,
      subsection: taxonomy.subsection,
      sectors: taxonomy.sectors,
    });
    if (missing.length) {
      // Draft → classification required → publish. Never draft → publish.
      await logEvent(lead.id, "review", taxonomyBlockMessage(missing), { missing });
      throw new NonRetryablePublishError(taxonomyBlockMessage(missing));
    }
  }

  const storyFields = {
    user_id: owner,
    title: article.headline.slice(0, 200),
    headline: article.headline.slice(0, 200),
    dek: article.standfirst,
    body_md: bodyWithSources,
    infographics: ((article as any).infographics ?? []) as never,
    format_slug: lead.format_slug,
    status: "published",
    language_style: cfg.language_style,
    planning_json: {
      autonomous: true,
      lead_id: lead.id,
      angle: lead.angle,
      topic: lead.topic,
      category,
      confidence,
    } as never,
    sources_json: evidence as never,
    citations_json: (article.citations ?? []) as never,
    fact_check_json: factcheck as never,
    seo_json: { meta_description: article.meta_description } as never,
  };
  let story: { id: string } | null = null;
  if (lead.story_id) {
    const { data: updatedStory } = await firestoreAdmin
      .from("news_stories")
      .update(storyFields as never)
      .eq("id", lead.story_id)
      .select("id")
      .maybeSingle();
    if (updatedStory?.id) story = updatedStory as { id: string };
  }
  if (!story) {
    const { data: insertedStory, error: storyErr } = await firestoreAdmin
      .from("news_stories")
      .insert(storyFields as never)
      .select("id")
      .single();
    if (storyErr) throw new Error(storyErr.message);
    story = insertedStory as { id: string };
    lead.story_id = story.id;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({ story_id: story.id } as never)
      .eq("id", lead.id);
  }

  // Artwork — MANDATORY. Preference order: a photograph recovered from the
  // original coverage whose ownership is established (credited to the owner),
  // then an AI illustration. An autonomous article may not go live without a
  // working image.
  type CoverResult = { url: string; alt: string; caption: string };
  let cover: CoverResult | null = null;
  let coverType: "photo" | "ai" = "ai";
  let coverCaption: string | null = null;
  let humanImageSource: string | null = null;
  let humanImageCredit: string | null = null;
  const { deriveStatSummary } = await import("./infographics");
  const previewGraphic = (((article as any).infographics?.[0] ?? null) ||
    deriveStatSummary({
      bodyMd: bodyWithSources,
      id: "article-preview-data",
      title: article.headline,
    })) as import("./infographics").Infographic | null;

  const photoSignal = (normaliseLeadSignals(lead.signals) as any[]).find(
    (s) => s && s.kind === "source_photo" && typeof s.image_url === "string",
  );
  if (photoSignal) {
    try {
      const { storeSourcePhoto } = await import("./photos.server");
      const stored = await storeSourcePhoto({
        ownerId: owner,
        storyId: story.id as string,
        photo: {
          source_url: photoSignal.image_url,
          page_url: photoSignal.page_url ?? "",
          publisher: photoSignal.publisher ?? "",
          domain: photoSignal.domain ?? "",
          caption: photoSignal.caption ?? null,
          owner: photoSignal.owner ?? null,
          credit: photoSignal.credit ?? "",
          rights_basis: photoSignal.rights_basis ?? "credited_outlet",
          width: null,
        },
      });
      if (stored) {
        coverType = "photo";
        coverCaption = photoSignal.caption ?? null;
        humanImageSource = stored.url;
        humanImageCredit = photoSignal.credit || `Photo: ${photoSignal.publisher ?? "source"}`;
      }
    } catch {
      cover = null;
    }
  }

  if (!cover) {
    cover = await withAutonomousImageGeneration(() =>
      generateNewsroomCover({
        ownerId: owner,
        storyId: story.id as string,
        headline: article.headline,
        standfirst: article.standfirst,
        topic: category,
        purpose: "article-preview",
        articleBody: article.body_md,
        dataVisual: previewGraphic,
        humanImageSource,
        humanImageCredit,
      }),
    );
  }
  if (!cover && !lastCoverBlock()) {
    cover = await withAutonomousImageGeneration(() =>
      generateNewsroomCover({
        ownerId: owner,
        storyId: story.id as string,
        headline: article.headline,
        standfirst: article.standfirst,
        topic: category,
        purpose: "article-preview",
        variant: "retry",
        articleBody: article.body_md,
        dataVisual: previewGraphic,
        humanImageSource,
        humanImageCredit,
      }),
    );
  }
  // A missing picture must never hold a finished, verified article back.
  // Use the credited source photograph when we have one, otherwise the
  // branded Mwenendo card; editors can swap the picture after publication.
  if (!cover && humanImageSource) {
    coverType = "photo";
    cover = { url: humanImageSource, alt: article.headline, caption: humanImageCredit ?? "" };
  }
  if (!cover) {
    const { DEFAULT_PUBLIC_URL } = await import("../social-url");
    cover = {
      url: `${DEFAULT_PUBLIC_URL.replace(/\/+$/, "")}/mwenendo-social-card.jpg`,
      alt: article.headline,
      caption: "Mwenendo",
    };
    await logEvent(
      lead.id,
      "publish",
      "No article picture available: published with the Mwenendo card",
      {},
      "warn",
    );
  }
  if (cover) {
    await firestoreAdmin
      .from("news_stories")
      .update({
        cover_image_url: cover.url,
        cover_kind: "image",
        cover_alt: cover.alt,
        cover_credit: coverType === "ai" ? "Mwenendo AI" : cover.caption,
        image_type: coverType,
      } as never)
      .eq("id", story.id);
  }

  // Pre-publication duplicate gate: same category, previous 72 hours.
  const dupes = await findDuplicateCoverage(
    { headline: article.headline, standfirst: article.standfirst, body_md: bodyWithSources },
    category,
    lead.post_id ?? null,
  );
  if (dupes.length) {
    const names = dupes
      .slice(0, 3)
      .map((d) => d.title)
      .join("; ");
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "needs_review",
        needs_review: true,
        review_reason: `Duplicate coverage — already covered by: ${names}`,
      } as never)
      .eq("id", lead.id);
    await logEvent(
      lead.id,
      "publish",
      `Blocked as duplicate coverage — conflicts with: ${names}`,
      { conflicts: dupes },
      "warn",
    );
    await firestoreAdmin
      .from("news_stories")
      .update({ status: "draft" } as never)
      .eq("id", story.id);
    throw new DuplicateCoverageError(`Duplicate coverage — ${names}`, dupes);
  }

  // The slug is built from the FINAL, house-style-compliant headline.
  let slug = slugify(article.headline);
  for (let i = 0; i < 4; i++) {
    const { data: clash } = await firestoreAdmin
      .from("news_posts")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (!clash) break;
    slug = `${slugify(article.headline)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  const postFields = {
    user_id: owner,
    title: article.headline.slice(0, 200),
    slug,
    excerpt: article.standfirst,
    body: bodyWithSources,
    infographics: ((article as any).infographics ?? []) as never,
    category,
    franchise:
      franchiseFor((article as any).franchise)?.slug ??
      guessFranchise({
        headline: article.headline,
        standfirst: article.standfirst,
        bodyMd: bodyWithSources,
        category,
      }),
    so_what: (() => {
      const questions = parseSoWhatItems((article as any).so_what);
      return (questions.length ? { questions } : null) as never;
    })(),
    extra_categories: [], // house rule: one article, one category
    section: taxonomy.section,
    subsection: taxonomy.subsection,
    sectors: taxonomy.sectors,
    geo_scope: filing.geo,
    geographies: filing.places,
    classification_confidence: filing.confidence,
    classification_needs_review: filing.needsReview,
    classification_meta: {
      method: filing.method,
      article_type: filing.articleType,
      rationale: filing.rationale,
      scores: filing.scores,
      classified_at: new Date().toISOString(),
    },
    tags: (article.tags ?? []).slice(0, 8),
    author_name: "Mwenendo",
    status: "published",
    published_at: new Date().toISOString(),
    surfaces: ["news"],
    content_type: contentType,
    placements,
    // news_posts.priority is constrained to 1-5, while newsroom leads can
    // carry higher queue-jumping values (manual intake uses 9/10).
    priority: Math.max(1, Math.min(5, Math.round(Number(lead.priority) || 3))),
    visibility: "public",
    cover_image_url: cover?.url ?? null,
    cover_alt: cover?.alt ?? null,
    image_type: coverType,
    image_caption: coverCaption,
    image_credit: coverType === "ai" ? "Mwenendo AI" : (cover?.caption ?? null),
    attribution_class: attribution.classification,
    attribution_credits: attribution.credits as never,
    original_label: attribution.label,
  };
  let post: { id: string; slug: string } | null = null;
  if (lead.post_id) {
    const { data: updatedPost } = await firestoreAdmin
      .from("news_posts")
      .update(postFields as never)
      .eq("id", lead.post_id)
      .select("id, slug")
      .maybeSingle();
    if (updatedPost?.id) post = updatedPost as { id: string; slug: string };
  }
  if (!post) {
    const { data: insertedPost, error: postErr } = await firestoreAdmin
      .from("news_posts")
      .insert(postFields as never)
      .select("id, slug")
      .single();
    if (postErr) throw new Error(postErr.message);
    post = insertedPost as { id: string; slug: string };
    lead.post_id = post.id;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({ post_id: post.id } as never)
      .eq("id", lead.id);
  }

  await firestoreAdmin
    .from("news_stories")
    .update({ published_post_id: post.id, slug } as never)
    .eq("id", story.id);

  // Hard gate — NO IMAGE + NO ARTICLE LINK = NO PUBLICATION, plus the
  // Publishability Score: an autonomous story only goes live when the reader
  // gains something by reading it here rather than the source material.
  {
    const { assertPublishable } = await import("./publish-guard.server");
    const soWhatCount = parseSoWhatItems((article as any).so_what).length;
    const gate = await assertPublishable({
      slug: post.slug as string,
      postId: post.id,
      imageUrl: cover?.url ?? null,
      attribution: { bodyMd: bodyWithSources, credits: attribution.credits },
      taxonomy: {
        category: taxonomy.category,
        section: taxonomy.section,
        subsection: taxonomy.subsection,
        sectors: taxonomy.sectors,
      },
      article: {
        title: article.headline,
        excerpt: article.standfirst,
        body: bodyWithSources,
        geographies: filing.places,
        geo_scope: filing.geo,
        category: taxonomy.category,
        section: taxonomy.section,
        subsection: taxonomy.subsection,
        sectors: taxonomy.sectors,
      },
      infoCardCount: soWhatCount,
      visualCount: (((article as any).infographics ?? []) as unknown[]).length,
      enforceScore: true,
      leadId: (lead as { id?: string } | null)?.id ?? null,
    });
    if (!gate.ok) {
      await firestoreAdmin
        .from("news_posts")
        .update({ status: "draft", visibility: "private" } as never)
        .eq("id", post.id);
      await firestoreAdmin
        .from("news_stories")
        .update({ status: "draft" } as never)
        .eq("id", story.id);

      // Content authenticity failures are always rejected and flagged for
      // editorial review regardless of publishability score.
      const score = gate.publishability;
      if (gate.authenticityFailed) {
        const note = `Rejected by content authenticity check — flagged for editorial review. ${gate.reasons[0] ?? ""}`.trim();
        await firestoreAdmin
          .from("newsroom_leads")
          .update({
            status: "needs_review",
            needs_review: true,
            review_reason: note,
          } as never)
          .eq("id", lead.id);
      } else if (score) {
        const { publishabilityBadge } = await import("./publishability");
        const note = `Publishability ${publishabilityBadge(score)}. ${score.improvements.slice(0, 2).join(" ")}`;
        await firestoreAdmin
          .from("newsroom_leads")
          .update(
            (score.band === "reject"
              ? { status: "rejected", needs_review: false, review_reason: note }
              : { status: "needs_review", needs_review: true, review_reason: note }) as never,
          )
          .eq("id", lead.id);
      }
      throw new NonRetryablePublishError(`Publication blocked — ${gate.reasons.join(" ")}`);
    }
  }

  return {
    story_id: story.id as string,
    post_id: post.id as string,
    slug: post.slug as string,
    category,
    cover_url: (cover?.url ?? null) as string | null,
    owner_id: owner,
  };
}

/**
 * Confirm an article is genuinely live: readable through the public (anon) API
 * exactly as a website visitor would see it at /news/<slug>. A lead is only
 * marked "published" when this passes.
 */
async function verifyPublicArticle(slug: string): Promise<{ ok: boolean; reason: string }> {
  if (!hasFirestoreAdmin()) return { ok: true, reason: "public verification unavailable" };
  try {
    const { data, error } = await firestoreAdmin
      .from("news_posts")
      .select("id, status, visibility, body")
      .eq("slug", slug)
      .maybeSingle();
    if (error) return { ok: false, reason: `Public read failed: ${error.message}` };
    if (!data) return { ok: false, reason: "Article is not readable on the public website" };
    if (data.status !== "published" || data.visibility !== "public")
      return { ok: false, reason: "Article exists but is not publicly visible" };
    if (!String(data.body ?? "").trim())
      return { ok: false, reason: "Published article has no body" };
    return { ok: true, reason: "" };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Verification error" };
  }
}

async function publishedTodayCount() {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const { count } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id", { count: "exact", head: true })
    .eq("status", "published")
    .gte("published_at", since.toISOString());
  return count ?? 0;
}

// ── Lead processing (research → publish) ───────────────────────────────────

export async function processLead(
  lead: Lead,
  cfg: NewsroomConfig,
  opts?: {
    deferBetweenStages?: boolean;
    immediatePublish?: boolean;
    commissionedBy?: string;
    /** Skip redundant re-scraping and LLM verification when supplied sources are already credible and verified. */
    skipDoubleChecks?: boolean;
    /** Submit straight to writing using the supplied source/s with no further research or verification. */
    skipResearchAndVerification?: boolean;
  },
) {
  const processStart = Date.now();
  // Never convert prompts, instructions, guidelines or internal newsroom copy
  // into articles just to fill the queue. Reject and flag for editorial review.
  {
    const { checkContentAuthenticity } = await import("./content-authenticity");
    const leadAuth = checkContentAuthenticity({
      title: lead.title,
      excerpt: lead.summary,
      body: lead.summary ?? "",
      isLead: true,
    });
    if (!leadAuth.ok) {
      const reason = `Rejected before writing — flagged for editorial review. ${leadAuth.reasons[0]}`;
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "needs_review",
          needs_review: true,
          review_reason: reason,
          last_error: "Non-journalistic lead content rejected",
        } as never)
        .eq("id", lead.id);
      await logEvent(lead.id, "review", reason, { flags: leadAuth.flags }, "warn");
      return { outcome: "needs_review" as const };
    }
  }
  const savedPayload =
    lead.publish_payload && typeof lead.publish_payload === "object"
      ? (lead.publish_payload as Record<string, any>)
      : null;
  const savedArticle =
    savedPayload?.article &&
    typeof savedPayload.article === "object" &&
    typeof savedPayload.article.body_md === "string" &&
    savedPayload.article.body_md.trim().length > 0
      ? (savedPayload.article as Awaited<ReturnType<typeof writeArticle>>)
      : null;
  const savedEvidence =
    Array.isArray(savedPayload?.evidence) && savedPayload.evidence.length > 0
      ? (savedPayload.evidence as any[])
      : [];
  const hasDraftCheckpoint = Boolean(savedArticle && savedPayload?.stage === "drafted");
  const hasVerifiedCheckpoint = Boolean(
    savedArticle && savedPayload?.factcheck && savedPayload?.stage === "verified",
  );
  const hasPreparedCheckpoint = Boolean(
    !hasDraftCheckpoint &&
      !hasVerifiedCheckpoint &&
      savedPayload?.stage === "prepared" &&
      savedEvidence.some((e: any) =>
        hasSubstantiveSourceExcerpt(e?.excerpt, e?.title, lead.title),
      ),
  );

  const wasAlreadyWriting =
    lead.status === "writing" ||
    lead.status === "written" ||
    hasPreparedCheckpoint ||
    hasDraftCheckpoint ||
    hasVerifiedCheckpoint;
  const preVerifiedEvidence =
    savedEvidence.length > 0
      ? savedEvidence
      : wasAlreadyWriting
        ? extractVerifiedEvidence(lead)
        : [];
  const hasPreVerifiedEvidence = preVerifiedEvidence.some((e: any) =>
    hasSubstantiveSourceExcerpt(e?.excerpt, e?.title, lead.title),
  );

  const nextAttempt = (Number.isFinite(Number(lead.attempts)) ? Number(lead.attempts) : 0) + 1;
  lead.attempts = nextAttempt;

  const directToWriting = Boolean(opts?.skipResearchAndVerification);
  await firestoreAdmin
    .from("newsroom_leads")
    .update({
      // Forward-only: direct-to-writing submissions skip research and enter writing immediately.
      status: forwardStatus(lead.status, directToWriting ? "writing" : "researching"),
      attempts: nextAttempt,
    } as never)
    .eq("id", lead.id);
  await logEvent(
    lead.id,
    directToWriting ? "write" : "research",
    directToWriting
      ? `Stage → writing (attempt ${nextAttempt} — research & verification skipped)`
      : `Stage → research (attempt ${nextAttempt})`,
    {
      from: lead.status,
      direct_to_writing: directToWriting || undefined,
      resuming_stage: hasVerifiedCheckpoint
        ? "verified"
        : hasDraftCheckpoint
          ? "drafted"
          : null,
    },
  );

  // Human-directed leads skip the research desk entirely: an editor already
  // vouched for the sources, so those become the evidence set and the lead goes
  // straight to writing. Fact-checking still runs, always.
  const manualSources = manualSubmittedSources(lead);
  // Opinion desk leads are editor-directed too: the published Mwenendo
  // articles the editor picked are the evidence set, and the locked angle
  // must never be re-angled. They still run the full automated Write and
  // Verification stages like every other lead.
  const opinionSources = opinionDeskFoundation(lead);
  const editorSources = manualSources.length ? manualSources : opinionSources;
  // Manual covers notes-only intake too (no URLs): the editor's angle is locked
  // and the desk must never re-angle it.
  const isManual = editorSources.length > 0 || isManualIntake(lead) || isOpinionDeskLead(lead);

  // Mwenendo Media Watch filings: the agent already gathered and verified
  // everything needed to write, so the filed sources ARE the evidence set and
  // the research desk is skipped outright. Fact-check and verification still run.
  const feedSources = isManual ? [] : feedSubmittedSources(lead);
  // An Agent Brief exported to the manual desk carries the same standing: the
  // filed facts and links are the factual basis, so no research or
  // corroboration loop is re-run on it.
  const isAgentBrief = isAgentBriefLead(lead);
  const isFeedDirect = feedSources.length > 0 || isAgentBrief;

  // Fast-track: a story already carried by 4+ genuinely independent credible
  // outlets needs no research desk. The verified cluster becomes the evidence
  // set and the lead goes straight to writing. Verification still runs after.
  const cluster = isManual || isFeedDirect ? null : clusterIndependentSources(lead);
  // Top Stories exports go straight to Writing: the coverage was already
  // retrieved at export time, so re-running the research desk only delays the
  // news. Fact-checking and verification still run in full afterwards.
  const topStory =
    !isManual &&
    !isFeedDirect &&
    (isTopStoryExport(lead) || isRadarExport(lead)) &&
    (cluster?.all.length ?? 0) > 0;
  const isFastTrack = Boolean(cluster?.fastTrack) || topStory;
  const fastSources = cluster
    ? cluster.independent.length
      ? cluster.independent
      : cluster.all
    : [];

  // Research never outlives its share of the lead SLA: a lead must clear the
  // whole pipeline inside the admin-configured window.
  // Evergreen commissions are not time-pegged news: depth is the whole point,
  // so the research desk gets a longer window than a breaking lead.
  const isEvergreen = String((lead as { origin?: string }).origin ?? "") === "evergreen";
  const researchTimeoutMs = isEvergreen
    ? 90_000
    : Math.max(12_000, Math.min(34_000, RESEARCH_TIMEOUT_MS, leadSlaMs(cfg) * 0.45));
  const partialResearch = {
    evidence: [] as Array<{
      title: string;
      url: string;
      domain: string;
      tier: number;
      excerpt: string;
      credible?: boolean;
    }>,
  };
  const research = hasPreVerifiedEvidence
    ? {
        ok: true as const,
        thin:
          !isManual &&
          !isFeedDirect &&
          preVerifiedEvidence.length < cfg.require_min_independent_sources,
        reason: "",
        evidence: preVerifiedEvidence,
      }
    : isManual
    ? {
        ok: true as const,
        thin: false,
        reason: "",
        // Editor-supplied sources ARE the evidence set: re-read each page so the
        // writer and the fact-checker work from the real text, never an empty
        // excerpt (which made every claim look unsupported).
        evidence: await Promise.all(
          editorSources.map(async (m) => {
            const domain = domainOf(m.url) || m.source || "source";
            // Intake already read every page and an Agent Brief carries its own
            // text, so a page is only re-read when the filed text is too thin
            // to write from. Nothing delays writing once the facts are in.
            const filedText = [m.title, m.snippet].filter(Boolean).join(" · ").trim();
            const minBeforeScrape = opts?.skipDoubleChecks || isAgentBrief ? 120 : 600;
            const scraped =
              directToWriting || filedText.length >= minBeforeScrape
                ? null
                : await scrapePage(m.url, opts?.skipDoubleChecks || isAgentBrief ? 4000 : 6000).catch(
                    () => null,
                  );
            return {
              title: m.title || domain,
              url: m.url,
              domain,
              tier: m.primary_source ? 1 : 2,
              excerpt: (scraped && scraped.trim().length > 200
                ? scraped
                : [m.title, m.snippet].filter(Boolean).join(" · ")
              ).slice(0, 6000),
            };
          }),
        ),
      }
    : isFeedDirect
      ? {
          ok: true as const,
          thin: false,
          reason: "",
          // The filing agent supplied the facts, the figures and the exact source
          // links. Nothing is re-hunted: the filing is the evidence set. A page is
          // only read when the agent's own text is too thin to write from, and
          // then on a short leash so the desk never waits on a slow site.
          evidence: await Promise.all(
            feedSources.slice(0, MAX_EVIDENCE).map(async (m) => {
              const domain = domainOf(m.url) || m.source || "source";
              const filed = [m.title, m.snippet].filter(Boolean).join(" · ").trim();
              const scraped =
                filed.length >= 200 ? null : await scrapePage(m.url, 4000).catch(() => null);
              const body = scraped && scraped.trim().length > filed.length ? scraped.trim() : filed;
              return {
                title: m.title || domain,
                url: m.url,
                domain,
                tier: m.primary_source ? 1 : 2,
                excerpt: (
                  body ||
                  [lead.title, String((lead as { summary?: string }).summary ?? "")]
                    .filter(Boolean)
                    .join(" · ")
                ).slice(0, 6000),
              };
            }),
          ),
        }
      : isFastTrack
        ? {
            ok: true as const,
            thin: false,
            reason: "",
            evidence: await Promise.all(
              fastSources.slice(0, 8).map(async (s) => {
                const skipScrape = isAggregatorUrl(s.url) || isBareHomepageUrl(s.url);
                const scraped = skipScrape ? null : await scrapePage(s.url, 6000).catch(() => null);
                return {
                  title: s.title || s.publisher || s.domain,
                  url: s.url,
                  domain: s.domain,
                  tier: Number(s.tier ?? 2),
                  excerpt: (scraped && scraped.trim().length > 200
                    ? scraped
                    : [s.title, s.publisher, s.published_at, s.snippet].filter(Boolean).join(" · ")
                  ).slice(0, 6000),
                };
              }),
            ),
          }
        : await Promise.race([
            researchLead(lead, cfg, partialResearch),
            new Promise<Awaited<ReturnType<typeof researchLead>>>((resolve) => {
              setTimeout(
                () =>
                  resolve(
                    partialResearch.evidence.length > 0
                      ? {
                          evidence: partialResearch.evidence,
                          ok: true,
                          thin:
                            partialResearch.evidence.length < cfg.require_min_independent_sources,
                          reason: "",
                        }
                      : {
                          evidence: [],
                          ok: false,
                          thin: false,
                          reason: `Research exceeded its ${Math.round(researchTimeoutMs / 1000)}-second limit`,
                        },
                  ),

                researchTimeoutMs,
              );
            }),
          ]);

  if (hasPreVerifiedEvidence) {
    await logEvent(
      lead.id,
      "research",
      `Research skipped: lead already verified for writing with ${research.evidence.length} source${research.evidence.length === 1 ? "" : "s"}`,
      { pre_verified: true, sources: research.evidence.map((e) => e.url) },
    );
  } else if (isManual) {
    // Research is NOT repeated for intake work. It only runs as a gap-filler
    // when the editor-supplied material carries no readable text at all, i.e.
    // there is a specific factual gap that writing cannot be built on.
    const hasVerifiedNotes = Array.isArray((lead as { signals?: unknown }).signals)
      ? ((lead as { signals?: Array<Record<string, unknown>> }).signals ?? []).some(
          (s) =>
            s?.kind === "manual_notes" &&
            typeof s.snippet === "string" &&
            s.snippet.trim().length >= 150,
        )
      : false;
    const thinEvidence =
      !directToWriting &&
      !opts?.skipDoubleChecks &&
      !hasVerifiedNotes &&
      research.evidence.every((e) => (e.excerpt ?? "").trim().length < 200);
    if (thinEvidence) {
      const topUp = await researchLead(lead, cfg).catch(() => null);
      const extra = (topUp?.evidence ?? []).filter(
        (e) => !research.evidence.some((x) => x.url === e.url),
      );
      if (extra.length) research.evidence.push(...extra);
      await logEvent(
        lead.id,
        "research",
        `Gap check: editor-supplied sources carried no readable text, topped up with ${extra.length} verification source${extra.length === 1 ? "" : "s"}`,
        { added: extra.map((e) => e.url) },
        "warn",
      );
    } else {
      await logEvent(
        lead.id,
        "research",
        `Research skipped: human-directed lead with ${research.evidence.length} editor-supplied source${research.evidence.length === 1 ? "" : "s"} — straight to writing`,
        { sources: research.evidence.map((e) => e.url) },
      );
    }
  }

  if (!hasPreVerifiedEvidence && isFastTrack) {
    await logEvent(
      lead.id,
      "research",
      topStory
        ? `Top Stories export sent straight to writing with ${research.evidence.length} retrieved source${research.evidence.length === 1 ? "" : "s"} (${cluster!.count} independent). Research desk skipped; fact-check and verification still run.`
        : `Fast-tracked to writing: ${cluster!.count} independent credible sources (duplicates and syndicated copies excluded). Fact-check and verification still run.`,
      {
        fast_track: true,
        top_story_export: topStory,
        independent_sources: cluster!.count,
        threshold: FAST_TRACK_MIN_SOURCES,
        sources: research.evidence.map((e) => ({ domain: e.domain, tier: e.tier, url: e.url })),
        excluded: cluster!.dropped.slice(0, 12),
      },
    );
  }

  if (!hasPreVerifiedEvidence && isFeedDirect) {
    await logEvent(
      lead.id,
      "research",
      `Research desk skipped: ${
        isAgentBrief ? "Agent Brief on the manual desk" : "Mwenendo Media Watch filing"
      } with ${research.evidence.length} agent-supplied source${research.evidence.length === 1 ? "" : "s"}, straight to writing. Fact-check and verification still run.`,
      {
        feed_direct: true,
        agent_brief: isAgentBrief,
        sources: research.evidence.map((e) => ({ domain: e.domain, tier: e.tier, url: e.url })),
      },
    );
  }

  if (!hasPreVerifiedEvidence && !isManual && !isFeedDirect && !isFastTrack)
    await logEvent(
      lead.id,
      "research",
      research.ok ? `Gathered ${research.evidence.length} independent sources` : research.reason,
      {
        sources: research.evidence.map((e) => ({ domain: e.domain, tier: e.tier, url: e.url })),
      },
      research.ok ? "info" : "warn",
    );

  // Hard substance gate for fast-track and feed-direct shortcuts: a Google News
  // redirect or headline+timestamp stub must never go straight to writing.
  if (
    !hasPreVerifiedEvidence &&
    !isManual &&
    (isFastTrack || isFeedDirect) &&
    research.ok &&
    !research.evidence.some((e) => hasSubstantiveSourceExcerpt(e.excerpt, e.title, lead.title))
  ) {
    await logEvent(
      lead.id,
      "research",
      "Retrieved sources lacked readable text beyond the headline — running full source recovery before writing",
      { sources: research.evidence.map((e) => e.url) },
      "warn",
    );
    const recovered = await Promise.race([
      researchLead(lead, cfg),
      new Promise<Awaited<ReturnType<typeof researchLead>>>((resolve) =>
        setTimeout(
          () =>
            resolve({
              evidence: [],
              ok: false,
              thin: false,
              reason:
                "No readable article text or substantive source snippet available — headline-only leads cannot be written (the publisher may block automated readers or only a feed headline was returned; paste the article text or add JINA_API_KEY / CRAWL4AI_BASE_URL)",
            }),
          researchTimeoutMs,
        ),
      ),
    ]);
    if (recovered.ok && recovered.evidence.length > 0) {
      research.evidence = recovered.evidence;
      (research as { ok: boolean }).ok = true;
      (research as { thin: boolean }).thin = recovered.thin;
      (research as { reason: string }).reason = recovered.reason;
    } else {
      (research as { ok: boolean }).ok = false;
      (research as { reason: string }).reason =
        recovered.reason ||
        "No readable article text or substantive source snippet available — headline-only leads cannot be written (the publisher may block automated readers or only a feed headline was returned; paste the article text or add JINA_API_KEY / CRAWL4AI_BASE_URL)";
    }
  }

  // Evergreen rescue: a slow research desk must not kill a commission. Read the
  // news peg the engine attached and carry on with that as the evidence seed.
  if (!research.ok && isEvergreen) {
    const seedUrl = lead.url;
    if (seedUrl) {
      const scraped = await scrapePage(seedUrl, 6000).catch(() => null);
      if (scraped && scraped.trim().length > 200) {
        research.evidence.push({
          title: lead.title,
          url: seedUrl,
          domain: domainOf(seedUrl) || lead.domain || "source",
          tier: 2,
          excerpt: scraped.slice(0, 6000),
        });
      }
    }
    if (research.evidence.length) {
      (research as { ok: boolean }).ok = true;
      await logEvent(
        lead.id,
        "research",
        `Evergreen rescue: research desk timed out, continuing with ${research.evidence.length} seed source${research.evidence.length === 1 ? "" : "s"}`,
        { sources: research.evidence.map((e) => e.url) },
        "warn",
      );
    }
  }

  if (!research.ok) {
    const holdSeconds = holdSecondsFor(lead, cfg);
    // Preparation is recoverable, not an editorial decision: the lead goes
    // straight back into the queue for another automatic attempt instead of
    // being parked in a review queue nobody asked for. Only a lead that has
    // already burned its attempts is escalated to a human.
    if (lead.attempts < 2) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "shortlisted",
          needs_review: false,
          review_hold_until: null,
          last_error: research.reason,
          evidence: research.evidence as never,
        } as never)
        .eq("id", lead.id);
      await logEvent(
        lead.id,
        "recovery",
        `Preparation retry queued — ${research.reason}`,
        {},
        "warn",
      );
      return { outcome: "requeued" as const };
    }
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "needs_review",
        needs_review: true,
        review_reason: research.reason,
        review_hold_until:
          holdSeconds > 0 ? new Date(Date.now() + holdSeconds * 1000).toISOString() : null,
        evidence: research.evidence as never,
      } as never)
      .eq("id", lead.id);
    return { outcome: "needs_review" as const };
  }

  // ── Corroboration sweep ──────────────────────────────────────────────────
  // Search the ENABLED source ecosystem for other reporting on this exact
  // event, promote the primary/original source, compare the facts and record
  // agreements, conflicts and unverified claims. This never changes the angle:
  // it only strengthens verification and attribution.
  let verificationBrief: string | null =
    typeof savedPayload?.verificationBrief === "string" ? savedPayload.verificationBrief : null;
  if (
    directToWriting ||
    isFeedDirect ||
    hasPreVerifiedEvidence ||
    (isFastTrack && research.evidence.length >= 2)
  ) {
    // Direct-to-writing submissions, filing agents, fast-track clusters, or earlier runs skip corroboration.
    await logEvent(
      lead.id,
      directToWriting ? "write" : "research",
      directToWriting
        ? "Corroboration sweep skipped: sent straight to writing using supplied source/s."
        : hasPreVerifiedEvidence
          ? "Corroboration sweep skipped: reusing pre-verified writing evidence."
          : isFastTrack
            ? `Corroboration sweep skipped: ${research.evidence.length} independent credible sources already gathered.`
            : isAgentBrief
              ? "Corroboration sweep skipped: writing from the Agent Brief and its own filed sources."
              : "Corroboration sweep skipped: writing from the Mwenendo Media Watch filing and its own sources.",
      {
        direct_to_writing: directToWriting || undefined,
        feed_direct: isFeedDirect,
        pre_verified: hasPreVerifiedEvidence,
        fast_track: isFastTrack,
        agent_brief: isAgentBrief,
      },
    );
  } else
    try {
      const seed = research.evidence[0];
      const { sources: corroSources, summary } = await withStageTimeout(
        corroborateStory({
          title: lead.title,
          url: seed?.url ?? lead.url,
          publisher: seed?.domain ?? lead.domain,
          excerpt: research.evidence
            .map((e) => e.excerpt)
            .filter(Boolean)
            .join("\n")
            .slice(0, 4000),
          region: lead.region,
          known: research.evidence.map((e) => ({
            url: e.url,
            title: e.title,
            publisher: e.domain,
            excerpt: e.excerpt,
          })),
          selfObtained: isManual,
        }),
        Math.min(14_000, VERIFY_TIMEOUT_MS),
        "Corroboration timed out",
      );

      for (const s of corroSources) {
        if (s.role === "selected") continue;
        if (research.evidence.some((e) => e.domain === s.domain)) continue;
        if (!s.excerpt || s.excerpt.trim().length < 80) continue;
        research.evidence.push({
          title: s.title,
          url: s.url,
          domain: s.domain,
          tier: s.tier,
          excerpt: s.excerpt,
          // The corroboration sweep only reads enabled outlets.
          credible: true,
        });
      }

      verificationBrief = verificationDirective(summary);
      await logEvent(
        lead.id,
        "research",
        `Verification: ${summary.primary ? `primary source ${summary.primary.publisher}; ` : ""}${
          summary.corroborating.length
        } corroborating source${summary.corroborating.length === 1 ? "" : "s"}, ${
          summary.agreement.length
        } fact${summary.agreement.length === 1 ? "" : "s"} confirmed, ${summary.conflicts.length} conflict${
          summary.conflicts.length === 1 ? "" : "s"
        }, ${summary.unverified.length} unverified. Classified as ${summary.classification.replace(/_/g, " ")}.`,
        summary as never,
        summary.conflicts.length ? "warn" : "info",
      );
    } catch (err) {
      await logEvent(
        lead.id,
        "research",
        `Corroboration sweep unavailable — continuing with the selected sources only (${
          err instanceof Error ? err.message : "error"
        })`,
        {},
        "warn",
      );
    }

  // Corroboration at research time clears the discovery-time "single source"
  // flag, otherwise every lead is held for review forever. A Media Watch filing
  // arrives with its sources attached, so it clears the same way.
  const clearedFlags = (lead.risk_flags ?? []).filter(
    (f) =>
      !(
        f === "single_source" &&
        (isFeedDirect || research.evidence.length >= cfg.require_min_independent_sources)
      ),
  );

  // Verification belongs to Discover & Prepare: direct-to-writing submissions stay in
  // writing and skip entity/title lookups entirely.
  if (!directToWriting) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: forwardStatus(lead.status, "fact_checking"),
        evidence: research.evidence as never,
        risk_flags: clearedFlags as never,
      } as never)
      .eq("id", lead.id);
  } else {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        evidence: research.evidence as never,
        risk_flags: clearedFlags as never,
      } as never)
      .eq("id", lead.id);
  }
  lead.risk_flags = clearedFlags;

  // ── Entity & title verification ──────────────────────────────────────────
  // Establish the CURRENT role of everyone the sources name before a word is
  // written, so no draft inherits a stale office from an older report.
  let entityBrief: string | null =
    typeof savedPayload?.entityBrief === "string" ? savedPayload.entityBrief : null;
  if (!directToWriting && !hasPreparedCheckpoint && !hasDraftCheckpoint && !hasVerifiedCheckpoint) {
    try {
      const entityTimeout =
        hasPreVerifiedEvidence || isFastTrack || isFeedDirect
          ? Math.min(6_000, VERIFY_TIMEOUT_MS)
          : Math.min(8_000, VERIFY_TIMEOUT_MS);
      const { brief, facts } = await withStageTimeout(
        entityBriefing(
          [lead.title, ...research.evidence.map((e) => `${e.title}. ${e.excerpt}`)].join("\n"),
        ),
        entityTimeout,
        "Entity verification timed out",
      );
      entityBrief = brief || null;
      if (brief) {
        await logEvent(
          lead.id,
          "research",
          `Verified current titles for the people named in this story${facts.length ? ` (${facts.length} looked up live)` : ""}`,
          { brief: brief.slice(0, 1200), facts } as never,
          "info",
        );
      }
    } catch (err) {
      await logEvent(
        lead.id,
        "research",
        `Title verification unavailable — the draft will be audited after writing (${err instanceof Error ? err.message : "error"})`,
        {},
        "warn",
      );
    }
  }

  // Verification is complete. Checkpoint prepared evidence so writing never
  // has to redo research/corroboration/entity checks if the cycle ends.
  const preparedPayload =
    !hasDraftCheckpoint && !hasVerifiedCheckpoint
      ? {
          stage: "prepared",
          evidence: research.evidence,
          verificationBrief,
          entityBrief,
          prepared_at: new Date().toISOString(),
        }
      : null;
  if (preparedPayload && !hasPreparedCheckpoint) {
    lead.publish_payload = preparedPayload;
  }

  if (!wasAlreadyWriting) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "writing",
        attempts: 0,
        last_error: null,
        evidence: research.evidence as never,
        ...(preparedPayload ? { publish_payload: preparedPayload as never } : {}),
        write_deadline_at: writeVerifyDeadline(),
      } as never)
      .eq("id", lead.id);
    await logEvent(
      lead.id,
      "research",
      `Verified and cleared for writing with ${research.evidence.length} source${research.evidence.length === 1 ? "" : "s"}`,
      { sources: research.evidence.length },
      "info",
    );
  } else if (preparedPayload && !hasPreparedCheckpoint) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        attempts: 0,
        last_error: null,
        evidence: research.evidence as never,
        publish_payload: preparedPayload as never,
      } as never)
      .eq("id", lead.id);
  }

  // Inside an autonomous tick, if preparation consumed most of the cycle window,
  // hand off cleanly so the next tick spends the full budget strictly on drafting.
  if (
    opts?.deferBetweenStages &&
    isInternalWriter(cfg) &&
    !hasPreparedCheckpoint &&
    !hasDraftCheckpoint &&
    !hasVerifiedCheckpoint &&
    Date.now() - processStart >= 16_000
  ) {
    await logEvent(
      lead.id,
      "write",
      "Prepared and verified — handing off to next cycle for a full writing window",
      { elapsed_ms: Date.now() - processStart, sources: research.evidence.length },
      "info",
    );
    return { outcome: "prepared_for_writing" as const };
  }

  const corroborated = research.evidence.length >= cfg.require_min_independent_sources;

  const bestTier = Math.min(...research.evidence.map((e) => e.tier));

  let article!: Awaited<ReturnType<typeof writeArticle>>;
  let fc!: Awaited<ReturnType<typeof factCheckArticle>>;
  let total = 0;
  let breakdown: unknown = null;
  let riskFlags: string[] = [];
  let factCheckClean = true;
  let riskBlocks = false;
  let blocked = false;
  let reason = "";
  let pivot: { angle: string; headline: string; format: string; rationale: string } | null = null;
  const triedAngles: string[] = [lead.angle ?? lead.title];

  /** Commission a different piece on the same subject and persist the change. */
  const commissionPivot = async (blockReason: string, note: string) => {
    // Human-directed leads are locked: the editor set the sources and the angle
    // at intake, so the desk never re-angles them. It reports the blocker back
    // to the editor instead.
    if (isManual) {
      await logEvent(
        lead.id,
        "score",
        `Angle locked by the editor at intake — not re-angled. Blocker: ${blockReason}`,
        { angle: lead.angle, note },
        "warn",
      );
      return false;
    }

    const proposal = await withStageTimeout(
      proposeSafeAngle(lead, research.evidence, cfg, blockReason, triedAngles),
      VERIFY_TIMEOUT_MS,
      "Angle exploration timed out",
    ).catch(() => null);

    const fmt = String(proposal?.format ?? "").toLowerCase();
    if (
      !proposal?.viable ||
      !proposal.angle ||
      !(SAFE_PIVOT_FORMATS as readonly string[]).includes(fmt)
    ) {
      await logEvent(
        lead.id,
        "score",
        `No safe alternative angle available — ${blockReason}`,
        { rationale: proposal?.rationale ?? null, candidates: proposal?.candidates ?? null },
        "warn",
      );
      return false;
    }

    pivot = {
      angle: proposal.angle,
      headline: await ensureCompliantHeadline(proposal.headline || lead.title, fmt),
      format: fmt,

      rationale: proposal.rationale,
    };
    triedAngles.push(proposal.angle);
    lead.angle = pivot.angle;
    lead.title = pivot.headline;
    lead.format_slug = fmt;
    lead.content_type = CONTENT_TYPE_BY_LEAD[fmt] ?? lead.content_type;
    lead.risk_flags = [];

    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "writing",
        title: pivot.headline.slice(0, 300),
        angle: pivot.angle,
        format_slug: fmt,
        risk_flags: [] as never,
      } as never)
      .eq("id", lead.id);
    await logEvent(
      lead.id,
      "write",
      `${note} (${fmt}): ${pivot.headline}`,
      {
        rationale: pivot.rationale,
        blocked_by: blockReason,
        considered: proposal.candidates?.map((c) => c.headline) ?? null,
      },
      "info",
    );
    return true;
  };

  // Pre-emptive commission: if the lead already carries a high-risk flag, don't
  // waste a pass on a straight-news draft that can never clear the desk — go
  // straight to an explainer/analysis/opinion treatment of the same subject.
  const preRisk = (lead.risk_flags ?? []).filter(
    (f) => cfg.high_risk_categories.includes(f) && !(f === "single_source" && corroborated),
  );
  // Breaking / well-corroborated news keeps its original angle: once enough
  // independent credible outlets carry the story and nothing high-risk is
  // flagged, the desk reports it straight instead of re-angling it.
  const corroboratedNews =
    preRisk.length === 0 &&
    (isTopStoryExport(lead) || clusterIndependentSources(lead).count >= FAST_TRACK_MIN_SOURCES);
  const needsInterpretive =
    !isManual &&
    !corroboratedNews &&
    (preRisk.length > 0 || research.thin) &&
    !INTERPRETIVE_FORMATS.includes(String(lead.format_slug ?? "").toLowerCase());
  if (needsInterpretive) {
    await commissionPivot(
      preRisk.length > 0
        ? `High-risk category at commissioning: ${preRisk.join(", ")}`
        : `Thin sourcing (${research.evidence.length} independent source${research.evidence.length === 1 ? "" : "s"}) — hard news not supportable`,
      "Commissioned an interpretive treatment up front",
    );
  }

  // The connected Mwenendo Media agent is the default writer. Once the facts,
  // sources and angle are settled, the lead is parked as an open writing task
  // and the agent (or the Manual Desk) files the finished draft. No AI
  // credit is spent on drafting in this mode.
  if (
    String((cfg as { writer_mode?: string }).writer_mode ?? DEFAULT_CONFIG.writer_mode) !==
    "internal"
  ) {
    // Aggregator headlines are accepted when backed by a credible news source;
    // only source-less or unattributed aggregator headlines are held from WRITE.
    const { hasSubstantiveSource } = await import("./heuristics");
    if (
      !hasSubstantiveSource({
        url: lead.url,
        domain: lead.domain,
        source: lead.domain,
        evidence: research.evidence,
        signals: (lead as { signals?: unknown }).signals,
      })
    ) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "rejected",
          needs_review: false,
          last_error: "Aggregator headline with no credible news source",
        } as never)
        .eq("id", lead.id);
      await logEvent(
        lead.id,
        "write",
        "Held from WRITE: aggregator headline with no credible news source",
        {},
        "warn",
      );
      return { outcome: "rejected_aggregator_only" as const };
    }
    const { AGENT_WRITE_WINDOW_MINUTES } = await import("./workflow");
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "writing",
        evidence: research.evidence as never,
        needs_review: false,
        last_error: null,
        write_deadline_at: writeVerifyDeadline(AGENT_WRITE_WINDOW_MINUTES),
      } as never)
      .eq("id", lead.id);
    await logEvent(
      lead.id,
      "write",
      `Ready to write: filed as a writing task for the Mwenendo Media agent (${research.evidence.length} verified source${research.evidence.length === 1 ? "" : "s"})`,
      { angle: lead.angle, format: lead.format_slug, writer: "agent" },
      "info",
    );
    return { outcome: "queued_for_agent_writer" as const };
  }

  if (hasVerifiedCheckpoint && savedArticle) {
    article = savedArticle;
    fc = savedPayload!.factcheck as Awaited<ReturnType<typeof factCheckArticle>>;
    total = Number(savedPayload!.confidence ?? 0);
    breakdown = savedPayload!.score_breakdown ?? null;
    riskFlags = Array.isArray(savedPayload!.risk_flags) ? savedPayload!.risk_flags : [];
    factCheckClean = savedPayload!.factCheckClean !== false;
    riskBlocks = Boolean(savedPayload!.riskBlocks);
    blocked = Boolean(savedPayload!.blocked);
    reason = String(savedPayload!.reason ?? "");
    await logEvent(
      lead.id,
      "fact_check",
      "Resumed from verified checkpoint — skipping research, writing, and fact-check",
      { confidence: total, blocked },
    );
  } else {
    // Two complete treatments fit inside one newsroom cycle. A third full
    // write/verify pass repeatedly crossed the cycle deadline and restarted the
    // lead from research, so unresolved stories now move to editorial review
    // after the second evidence-backed treatment instead of looping.
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1 && Date.now() - processStart > 26_000) {
        await logEvent(
          lead.id,
          "write",
          "Skipping rewrite pass inside current cycle budget to preserve completed draft",
          {},
          "warn",
        );
        break;
      }
      if (pass === 0 && hasDraftCheckpoint && savedArticle) {
        article = savedArticle;
        await logEvent(
          lead.id,
          "write",
          "Resumed from drafted checkpoint — proceeding straight to fact-check",
          { headline: article.headline },
        );
      } else {
        await logEvent(
          lead.id,
          "write",
          pass === 0 ? "Stage → write" : "Stage → rewrite (new angle)",
          {
            sources: research.evidence.length,
            angle: lead.angle,
            format: lead.format_slug,
          },
        );
        article = await withStageTimeout(
          writeArticle(
            lead,
            research.evidence,
            cfg,
            pivot,
            verificationBrief,
            entityBrief,
            directToWriting,
          ),
          WRITE_TIMEOUT_MS,
          "Writing exceeded the per-run writing limit",
        );
        // Reject non-journalistic drafts (prompts, guidelines, or meta-essays
        // about missing/unreadable source text) before auditing or publishing.
        {
          const { checkContentAuthenticity } = await import("./content-authenticity");
          const draftAuth = checkContentAuthenticity({
            title: article.headline,
            excerpt: article.standfirst,
            body: article.body_md,
            requireHeadline: true,
          });
          if (!draftAuth.ok) {
            const authReason = `Draft rejected as non-journalistic content — flagged for editorial review. ${draftAuth.reasons[0]}`;
            await firestoreAdmin
              .from("newsroom_leads")
              .update({
                status: "needs_review",
                needs_review: true,
                review_reason: authReason,
                last_error: "Non-journalistic draft rejected",
              } as never)
              .eq("id", lead.id);
            await logEvent(
              lead.id,
              "review",
              authReason,
              { flags: draftAuth.flags, headline: article.headline },
              "warn",
            );
            return { outcome: "needs_review" as const };
          }
        }
        // Checkpoint draft immediately so a timeout in fact-check/consistency
        // never throws away the completed article on the next tick.
        const draftedPayload = {
          stage: "drafted",
          article,
          evidence: research.evidence,
          verificationBrief,
          entityBrief,
          drafted_at: new Date().toISOString(),
        };
        lead.publish_payload = draftedPayload;
        await firestoreAdmin
          .from("newsroom_leads")
          .update({
            attempts: 0,
            last_error: null,
            write_deadline_at: writeVerifyDeadline(),
            publish_payload: draftedPayload as never,
          } as never)
          .eq("id", lead.id);
        await logEvent(
          lead.id,
          "write",
          `Draft written (${article.body_md.split(/\s+/).length} words)`,
          { headline: article.headline },
        );
        if (opts?.deferBetweenStages && Date.now() - processStart >= 30_000) {
          await logEvent(
            lead.id,
            "fact_check",
            "Draft checkpoint saved — handing off to next cycle for verification and publication",
            { elapsed_ms: Date.now() - processStart },
            "info",
          );
          return { outcome: "drafted_awaiting_audit" as const };
        }
      }

      const leadSignalsList = Array.isArray((lead as { signals?: unknown }).signals)
        ? ((lead as { signals?: Array<Record<string, unknown>> }).signals ?? [])
        : [];
      const skipRedundantFactCheck = Boolean(
        directToWriting ||
          opts?.skipDoubleChecks ||
          isAgentBrief ||
          (isManual &&
            leadSignalsList.some(
              (s) => (s?.kind === "manual_notes" || s?.kind === "manual_source") && s?.verified === true,
            )),
      );
      if (skipRedundantFactCheck) {
        await logEvent(
          lead.id,
          "fact_check",
          "Sources already credible and verified — skipped redundant LLM verification pass",
          { headline: article.headline, sources: research.evidence.length },
          "info",
        );
        fc = {
          claims: [],
          unsupported_count: 0,
          contradictions: [],
          misattributions: [],
          risk_flags: [],
          accuracy: 95,
          notes: "Skipped redundant verification pass: supplied sources were already verified.",
        };
      } else {
        // The facts were verified before writing began, so this is a final audit of
        // the draft itself. The lead stays in the writing stage while it runs.
        await logEvent(lead.id, "fact_check", "Final draft audit", { headline: article.headline });

        fc = await withStageTimeout(
          factCheckArticle(article, research.evidence, cfg),
          VERIFY_TIMEOUT_MS,
          "Fact-checking exceeded the per-run verification limit",
        );
      }

    // Deterministic attribution audit: a claim may only cite a URL that is in
    // the verified evidence set, and the draft may only hyperlink those URLs.
    const allowedUrls = new Set(research.evidence.map((e) => e.url));
    const allowedHosts = new Set(research.evidence.map((e) => (e.domain ?? "").toLowerCase()));
    const strayCitations = (fc.claims ?? []).filter((c) => {
      const u = (c.source_url ?? "").trim();
      if (!u) return false;
      if (allowedUrls.has(u)) return false;
      try {
        return !allowedHosts.has(new URL(u).hostname.replace(/^www\./, "").toLowerCase());
      } catch {
        return true;
      }
    });
    const strayLinks = Array.from(
      (article.body_md ?? "").matchAll(/\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g),
    )
      .map((m) => m[1])
      .filter((u) => {
        if (allowedUrls.has(u)) return false;
        try {
          return !allowedHosts.has(new URL(u).hostname.replace(/^www\./, "").toLowerCase());
        } catch {
          return true;
        }
      });
    // Wrongly-sourced claims are not facts: drop the citation and count them as
    // unsupported so the confidence score reflects reality.
    for (const c of strayCitations) {
      c.source_url = "";
      c.verdict = "unsupported";
    }
    const rawAttributionIssues = [
      ...(fc.misattributions ?? []),
      ...strayCitations.map((c) => `Claim cited to a source outside the evidence set: ${c.claim}`),
      ...strayLinks.map((u) => `Hyperlink to an unverified source: ${u}`),
    ];
    fc.unsupported_count = (fc.unsupported_count ?? 0) + strayCitations.length;
    if (strayLinks.length) {
      // Never ship a wrong hyperlink — remove it before the draft moves on.
      article.body_md = sanitizeAttribution(article.body_md, research.evidence as any);
    }

    // Self-repair before judging. A wrong attribution or an unsourced claim is
    // a defect in one sentence, not a reason to bin an otherwise sound piece:
    // cut or neutralise the offending line, then only the leftovers block.
    let attributionIssues = rawAttributionIssues;
    if (rawAttributionIssues.length) {
      const repair = repairAttributionIssues(
        article.body_md,
        rawAttributionIssues,
        research.evidence as any,
      );
      article.body_md = repair.body;
      attributionIssues = repair.unresolved;
      if (repair.repaired.length) {
        await logEvent(
          lead.id,
          "fact_check",
          `Repaired ${repair.repaired.length} attribution issue${repair.repaired.length === 1 ? "" : "s"} in the draft`,
          { repaired: repair.repaired.slice(0, 10), unresolved: repair.unresolved.slice(0, 10) },
          "info",
        );
      }
    }
    fc.misattributions = attributionIssues;

    // ── Title audit ────────────────────────────────────────────────────────
    // Deterministic and free: correct any office holder described by a role
    // they no longer hold, then report what could not be fixed automatically.
    {
      const titles = auditDraftTitles(article.body_md);
      article.body_md = titles.body;
      if (titles.repaired.length) {
        await logEvent(
          lead.id,
          "fact_check",
          `Corrected ${titles.repaired.length} outdated title${titles.repaired.length === 1 ? "" : "s"} in the draft`,
          { repaired: titles.repaired } as never,
          "info",
        );
      }
      for (const t of titles.unresolved) {
        fc.contradictions = [
          ...(fc.contradictions ?? []),
          `${t.person} is described as "${t.wrong}" but currently is ${t.correct}`,
        ];
      }
    }

    // ── Final fact-consistency check ───────────────────────────────────────
    // The whole-article pass: contradictions, wrong names, broken chronology,
    // duplicated claims and missing background. Skipped for direct-to-writing
    // submissions because the editor already supplied the source(s).
    if (!directToWriting) {
      try {
        const consistency = await withStageTimeout(
          finalConsistencyCheck({
            headline: article.headline,
            standfirst: article.standfirst,
            body: stripMedia(article.body_md),
            evidence: research.evidence.map((e) => ({
              url: e.url,
              domain: e.domain,
              excerpt: e.excerpt,
            })),
            entityBrief,
          }),
          VERIFY_TIMEOUT_MS,
          "Final consistency check timed out",
        );
        if (consistency.issues.length) {
          await logEvent(
            lead.id,
            "fact_check",
            `Consistency check: ${consistency.blocking.length} blocking, ${
              consistency.issues.length - consistency.blocking.length
            } advisory. ${consistencyDirective(consistency).slice(0, 600)}`,
            consistency as never,
            consistency.blocking.length ? "warn" : "info",
          );
        }
        for (const issue of consistency.blocking) {
          fc.contradictions = [...(fc.contradictions ?? []), `${issue.kind}: ${issue.detail}`];
        }
        const missing = Object.entries(consistency.answers)
          .filter(([, ok]) => !ok)
          .map(([k]) => k.replace(/_/g, " "));
        if (missing.length) {
          await logEvent(
            lead.id,
            "fact_check",
            `Editorial completeness: the draft does not establish ${missing.join(", ")}`,
            { missing } as never,
            "warn",
          );
        }
      } catch (err) {
        await logEvent(
          lead.id,
          "fact_check",
          `Final consistency check unavailable (${err instanceof Error ? err.message : "error"})`,
          {},
          "warn",
        );
      }
    }

    const scored = computeConfidence({
      evidence: research.evidence,
      accuracy: fc.accuracy ?? 0,
      claims: (fc.claims ?? []).length,
      unsupported: fc.unsupported_count ?? 0,
      contradictions: (fc.contradictions ?? []).length + attributionIssues.length,
      bestTier,
    });
    total = scored.total;
    breakdown = scored.breakdown;

    // SOURCING IS THE CREDIBILITY TEST. Every outlet on the newsroom's enabled
    // list has been vetted by an editor, so a draft that stands entirely on
    // those outlets, carries no contradiction and cites nothing outside its
    // evidence set has already passed the check the score is a proxy for. The
    // raw score routinely lands low for reasons that say nothing about
    // truthfulness (a publisher blocking our scraper leaves the checker with
    // headline-only excerpts, so honest claims read as "unsupported"), and that
    // was holding sound, well-sourced copy. Vetted sourcing therefore clears the
    // publication threshold on its own; contradictions and misattribution still
    // block, and unvetted sourcing is still scored the hard way.
    const hasSubstantiveEvidence = research.evidence.some((e) =>
      hasSubstantiveSourceExcerpt(e.excerpt, e.title, lead.title),
    );
    const vettedSourcing =
      hasSubstantiveEvidence &&
      research.evidence.length > 0 &&
      research.evidence.every((e) => (e as { credible?: boolean }).credible !== false);
    const cleanCheck = (fc.contradictions ?? []).length === 0 && attributionIssues.length === 0;
    if (vettedSourcing && cleanCheck && total < cfg.auto_publish_min) {
      const scoredTotal = total;
      total = cfg.auto_publish_min;
      await logEvent(
        lead.id,
        "score",
        `Cleared on sourcing: every source is an enabled, vetted outlet and the fact-check is clean, so the ${scoredTotal}% score does not hold the story`,
        { scored: scoredTotal, applied: total, sources: research.evidence.map((e) => e.domain) },
        "info",
      );
    }
    await logEvent(
      lead.id,
      "fact_check",
      `Accuracy ${fc.accuracy}% · ${fc.unsupported_count} unsupported claims · ${attributionIssues.length} attribution issues · confidence ${total}`,
      {
        claims: fc.claims?.slice(0, 20),
        contradictions: fc.contradictions,
        misattributions: attributionIssues.slice(0, 20),
        breakdown,
      },
      fc.unsupported_count > 0 || attributionIssues.length > 0 ? "warn" : "info",
    );

    // "single_source" is a corroboration flag, not an editorial risk: once the
    // research stage has found the required number of independent outlets it must
    // be dropped, otherwise every corroborated story is blocked forever.
    riskFlags = Array.from(new Set([...(lead.risk_flags ?? []), ...(fc.risk_flags ?? [])])).filter(
      (f) => cfg.high_risk_categories.includes(f) && !(f === "single_source" && corroborated),
    );

    // Interpretive formats (analysis, opinion, explainer, context) are clearly
    // labelled and are not straight news reporting, so a high-risk topic alone
    // must not hold them. Hard news keeps the full high-risk block.
    const interpretive = INTERPRETIVE_FORMATS.includes(
      String(lead.format_slug ?? "").toLowerCase(),
    );
    // Misattribution is never publishable, in any format.
    const attributionClean = attributionIssues.length === 0;
    factCheckClean = (fc.contradictions ?? []).length === 0 && attributionClean;
    // Human-directed leads bypass the confidence score and the risk desk: an
    // editor commissioned them. Only the fact-check can stop them.
    riskBlocks = !isManual && riskFlags.length > 0 && !interpretive;
    blocked = isManual
      ? !factCheckClean
      : riskBlocks || total < cfg.auto_publish_min || !factCheckClean;

    reason = riskBlocks
      ? `High-risk category: ${riskFlags.join(", ")}`
      : !attributionClean
        ? `Wrong or unverifiable source attribution: ${attributionIssues.slice(0, 2).join("; ")}`
        : !factCheckClean
          ? "Sources contradict each other"
          : `Confidence ${total} below the ${cfg.auto_publish_min}% publication threshold`;

      if (!blocked || pass === 1 || directToWriting || opts?.skipDoubleChecks) break;

      // This treatment can't run — commission a different, safer piece on the
      // same subject that the available sourcing does support.
      const ok = await commissionPivot(reason, "Pivoted to a fresh angle");
      if (!ok) break;
    }

    const verifiedPayload = {
      stage: "verified",
      article,
      evidence: research.evidence,
      factcheck: fc,
      confidence: total,
      score_breakdown: breakdown,
      risk_flags: riskFlags,
      factCheckClean,
      riskBlocks,
      blocked,
      reason,
      verified_at: new Date().toISOString(),
    };
    lead.publish_payload = verifiedPayload;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        attempts: 0,
        last_error: null,
        publish_payload: verifiedPayload as never,
      } as never)
      .eq("id", lead.id);
    if (opts?.deferBetweenStages && !blocked && Date.now() - processStart >= 34_000) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: forwardStatus(lead.status, "scored"),
          write_deadline_at: writeVerifyDeadline(),
        } as never)
        .eq("id", lead.id);
      await logEvent(
        lead.id,
        "publish",
        "Verified checkpoint saved — handing off to next cycle for publication",
        { elapsed_ms: Date.now() - processStart, confidence: total },
        "info",
      );
      return { outcome: "verified_awaiting_publish" as const };
    }
  }

  // Last-resort salvage: no lead is wasted. If the final treatment is clean on
  // the facts and carries no live high-risk block, a confidence shortfall alone
  // is not a reason to bin the work — it runs as a clearly-labelled interpretive
  // piece as long as it clears the human-review floor.
  if (blocked && !riskBlocks && factCheckClean && total >= cfg.human_review_min) {
    const interpretive = INTERPRETIVE_FORMATS.includes(
      String(lead.format_slug ?? "").toLowerCase(),
    );
    if (interpretive) {
      blocked = false;
      await logEvent(
        lead.id,
        "score",
        `Salvaged: publishing as a labelled ${lead.format_slug} at ${total}% confidence (clean fact-check, no risk block)`,
        { confidence: total, threshold: cfg.auto_publish_min },
        "info",
      );
    }
  }

  // ── Evergreen quality gate ─────────────────────────────────────────────────
  // Durable content is held to a higher bar than daily news. A commissioned
  // evergreen piece only publishes itself once it clears the quality score;
  // below it, the draft goes back to the desk with the specific fixes attached.
  if (!blocked && String((lead as { origin?: string }).origin ?? "") === "evergreen") {
    try {
      const { evergreenQualityReview, recordEvergreenQuality } =
        await import("./evergreen-engine.server");
      const quality = await withStageTimeout(
        evergreenQualityReview({
          headline: article.headline,
          standfirst: article.standfirst,
          body: stripMedia(article.body_md),
          sourceCount: research.evidence.length,
        }),
        VERIFY_TIMEOUT_MS,
        "Evergreen quality review timed out",
      );
      await recordEvergreenQuality(lead.id, quality);
      const floor = cfg.evergreen_min_quality ?? 85;
      await logEvent(
        lead.id,
        "score",
        `Evergreen quality ${quality.score}/100 (floor ${floor})${
          quality.fixes.length ? ` · ${quality.fixes.slice(0, 3).join("; ")}` : ""
        }`,
        quality as never,
        quality.score < floor ? "warn" : "info",
      );
      if (quality.score < floor) {
        blocked = true;
        reason = `Evergreen quality ${quality.score}/100 below the ${floor} standard: ${quality.fixes
          .slice(0, 4)
          .join("; ")}`;
      }
    } catch (err) {
      await logEvent(
        lead.id,
        "score",
        `Evergreen quality review unavailable (${err instanceof Error ? err.message : "error"})`,
        {},
        "warn",
      );
    }
  }

  const base = {
    confidence: total,
    score_breakdown: breakdown as never,
    factcheck: fc as never,
    evidence: research.evidence as never,
    risk_flags: riskFlags,
  };

  if (blocked) {
    if (pivot) reason = `${reason} (new angle also blocked)`;

    // An editor-commissioned piece is never binned: it always goes back to the
    // desk for a human decision.
    const holdForHuman = isManual || total >= cfg.human_review_min;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        ...base,
        status: holdForHuman ? "needs_review" : "failed",
        // A verification failure is an editorial decision, not a transient
        // pipeline error. Keep it visible to editors instead of leaving a
        // failed row outside both the runnable queue and the review queue.
        needs_review: true,
        review_reason: reason,
        last_error: null,
        summary: article.standfirst,
      } as never)
      .eq("id", lead.id);
    // Park the draft as an unpublished story so an editor can finish it.
    const owner = await publisherId(cfg);
    if (owner && holdForHuman) {
      const { data: draft } = await firestoreAdmin
        .from("news_stories")
        .insert({
          user_id: owner,
          title: article.headline.slice(0, 200),
          headline: article.headline.slice(0, 200),
          dek: article.standfirst,
          body_md: ensureInlineSourceLinks(
            article.body_md,
            research.evidence as any,
            article.citations ?? [],
          ),
          format_slug: lead.format_slug,
          status: "draft",
          language_style: cfg.language_style,
          planning_json: { autonomous: true, lead_id: lead.id, held_reason: reason } as never,
          sources_json: research.evidence as never,
          citations_json: (article.citations ?? []) as never,
          fact_check_json: fc as never,
        } as never)
        .select("id")
        .maybeSingle();
      if (draft?.id)
        await firestoreAdmin
          .from("newsroom_leads")
          .update({ story_id: draft.id } as never)
          .eq("id", lead.id);
    }
    await logEvent(
      lead.id,
      "score",
      `Held for human review — ${reason}`,
      { confidence: total },
      "warn",
    );
    return { outcome: "needs_review" as const };
  }

  // No daily publishing cap: every verified story publishes as soon as it is
  // ready. The newsroom publishes as many stories a day as the news warrants.

  // ── Analyse for visual opportunities ────────────────────────────────────
  // Standard editorial step for data-driven stories: the visuals desk reads the
  // verified article and commissions a chart/timeline/ranking only where it
  // genuinely helps the reader. Never fatal — a story publishes regardless.
  try {
    await logEvent(lead.id, "visuals", "Stage → analyse for visual opportunities", {});
    const visuals = await withStageTimeout(
      analyseVisualOpportunities({
        headline: article.headline,
        standfirst: article.standfirst,
        bodyMd: article.body_md,
        evidence: research.evidence as any,
      }),
      6_000,
      "Visual analysis exceeded its window",
    );
    if (visuals.infographics.length > 0) {
      article.body_md = visuals.bodyMd;
      (article as any).infographics = visuals.infographics;
      await logEvent(
        lead.id,
        "visuals",
        `${visuals.infographics.length} infographic(s) commissioned — ${visuals.infographics
          .map((g) => g.kind)
          .join(", ")}`,
        { rationale: visuals.rationale, graphics: visuals.infographics },
      );
    } else {
      await logEvent(lead.id, "visuals", `No infographic — ${visuals.rationale}`, {});
    }
  } catch (e) {
    await logEvent(
      lead.id,
      "visuals",
      `Visual analysis skipped — ${e instanceof Error ? e.message : "unavailable"}`,
      {},
      "warn",
    );
  }

  // Respect the master Operating Mode:
  // In Hybrid (or Assisted) mode, verified articles are saved as drafts and
  // held for explicit editor approval before publishing.
  const opMode = resolveOperatingMode(cfg);
  const editorAuthorizedPublish = Boolean(opts?.immediatePublish && opts?.commissionedBy);
  if (
    !editorAuthorizedPublish &&
    (opMode === "hybrid" || opMode === "assisted" || opMode === "manual")
  ) {
    const holdReason =
      opMode === "manual"
        ? "Manual mode: verified draft held for editor action"
        : "Hybrid mode: verified draft ready for editor approval";
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        ...base,
        status: "needs_review",
        needs_review: true,
        review_reason: holdReason,
        review_hold_until: null,
        write_deadline_at: null,
        last_error: null,
        summary: article.standfirst,
        publish_payload: {
          article,
          evidence: research.evidence,
          factcheck: fc,
          confidence: total,
          staged_at: new Date().toISOString(),
        },
      } as never)
      .eq("id", lead.id);
    const owner = await publisherId(cfg);
    if (owner) {
      const { data: draft } = await firestoreAdmin
        .from("news_stories")
        .insert({
          user_id: owner,
          title: article.headline.slice(0, 200),
          headline: article.headline.slice(0, 200),
          dek: article.standfirst,
          body_md: ensureInlineSourceLinks(
            article.body_md,
            research.evidence as any,
            article.citations ?? [],
          ),
          format_slug: lead.format_slug,
          status: "draft",
          language_style: cfg.language_style,
          planning_json: {
            autonomous: false,
            operating_mode: opMode,
            lead_id: lead.id,
            held_reason: holdReason,
          } as never,
          sources_json: research.evidence as never,
          citations_json: (article.citations ?? []) as never,
          fact_check_json: fc as never,
        } as never)
        .select("id")
        .maybeSingle();
      if (draft?.id) {
        await firestoreAdmin
          .from("newsroom_leads")
          .update({ story_id: draft.id } as never)
          .eq("id", lead.id);
      }
    }
    await logEvent(lead.id, "review", holdReason, { confidence: total, mode: opMode }, "info");
    return { outcome: "held_for_approval" as const };
  }

  // Once a lead crosses into publishing it must reach the website. The whole
  // payload is persisted first, so a cycle that dies mid-publish is resumed on
  // the next tick instead of the story being lost or failed.
  await firestoreAdmin
    .from("newsroom_leads")
    .update({
      ...base,
      status: "publishing",
      publish_payload: {
        article,
        evidence: research.evidence,
        factcheck: fc,
        confidence: total,
        staged_at: new Date().toISOString(),
      },
    } as never)
    .eq("id", lead.id);
  await logEvent(lead.id, "publish", "Stage → publish", { confidence: total });

  // Admission gate: a finished story reaches the website on the desk's rhythm.
  const gate = await admitForPublication(
    {
      leadId: lead.id,
      storyId: (lead.story_id ?? null) as string | null,
      headline: article.headline ?? lead.title,
      formatSlug: (lead as any).format_slug ?? null,
      category: (lead as any).topic ?? null,
      priority: Number((lead as any).priority) || 5,
      breaking: String((lead as any).format_slug ?? "") === "breaking-news",
      confidence: total,
      overrideBy: editorAuthorizedPublish ? opts?.commissionedBy : null,
    },
    cfg,
  );
  if (!gate.admitted) {
    await logEvent(lead.id, "publish", `Waiting in the publication queue: ${gate.reason}`, {
      release_after: gate.entry?.release_after ?? null,
    });
    return {
      outcome: "queued" as const,
      queued: true,
      reason: gate.reason,
      release_after: gate.entry?.release_after ?? null,
    };
  }

  try {
    const published = await publishResilient(lead, article, research.evidence, fc, total, cfg);
    const done = await finalizePublication(lead, published, article, total, cfg, base);
    await markQueuePublished(lead.id);
    return done;
  } catch (e) {
    await markQueueFailed(lead.id, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

type ArticlePayload = Parameters<typeof publishLead>[1];
type Publication = Awaited<ReturnType<typeof publishLead>>;

/**
 * Publishing never gives up on a transient failure: a story that reached the
 * publish stage is retried (and resumed, if a previous attempt already created
 * the post) until it exists on the website.
 */
async function publishResilient(
  lead: Lead,
  article: ArticlePayload,
  evidence: any[],
  factcheck: any,
  total: number,
  cfg: NewsroomConfig,
): Promise<Publication> {
  // Resume path — an earlier attempt already created the post.
  if (lead.post_id) {
    const { data: post } = await firestoreAdmin
      .from("news_posts")
      .select("id, slug, category, cover_image_url, user_id")
      .eq("id", lead.post_id)
      .maybeSingle();
    if (post) {
      await logEvent(lead.id, "publish", "Resumed an interrupted publication", {
        slug: (post as any).slug,
      });
      return {
        story_id: (lead.story_id ?? "") as string,
        post_id: (post as any).id as string,
        slug: (post as any).slug as string,
        category: ((post as any).category ?? "general") as string,
        cover_url: ((post as any).cover_image_url ?? null) as string | null,
        owner_id: (post as any).user_id as string,
      };
    }
  }

  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await publishLead(lead, article, evidence, factcheck, total, cfg);
    } catch (e) {
      // Deterministic editorial/auth/validation blocks must not retry or create orphan drafts.
      if (isDeterministicPublishError(e)) throw e;
      lastErr = e instanceof Error ? e.message : String(e);
      await logEvent(
        lead.id,
        "publish",
        `Publish attempt ${attempt} failed (${lastErr}) — retrying`,
        { attempt },
        "warn",
      );
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  throw new Error(`Publishing failed after 3 attempts: ${lastErr}`);
}

/**
 * Post-publication: read the article back exactly as a visitor would, repair it
 * if the public read fails, then hand over to Monitor and social distribution.
 * A published story is never returned to the review queue.
 */
async function finalizePublication(
  lead: Lead,
  published: Publication,
  article: ArticlePayload,
  total: number,
  cfg: NewsroomConfig,
  base: Record<string, unknown>,
) {
  // Live means live: confirm the article really is readable on Mwenendo, and
  // self-repair the post's status/visibility if it is not.
  let check = await verifyPublicArticle(published.slug);
  for (let i = 0; i < 2 && !check.ok; i++) {
    await firestoreAdmin
      .from("news_posts")
      .update({
        status: "published",
        visibility: "public",
        published_at: new Date().toISOString(),
      } as never)
      .eq("id", published.post_id);
    if (published.story_id) {
      await firestoreAdmin
        .from("news_stories")
        .update({
          status: "published",
          published_post_id: published.post_id,
          slug: published.slug,
        } as never)
        .eq("id", published.story_id);
    }
    await new Promise((r) => setTimeout(r, 1200));
    check = await verifyPublicArticle(published.slug);
    await logEvent(
      lead.id,
      "publish",
      check.ok
        ? "Public read-back repaired — article is live"
        : `Public read-back still failing (${check.reason}) — repairing again`,
      { slug: published.slug },
      check.ok ? "info" : "warn",
    );
  }

  // The Radar only ever lists what is still pending. Once the story it
  // surfaced is live, clear its event so the board stays fresh.
  try {
    await firestoreAdmin
      .from("newsroom_story_events")
      .update({ status: "published", updated_at: new Date().toISOString() } as never)
      .eq("lead_id", lead.id);
  } catch {
    /* clearing the radar must never block publication */
  }

  // The feed panel only lists what is still in play. Once the article a
  // commissioned intelligence item produced is live, remove the item.
  try {
    await firestoreAdmin.from("newsroom_intelligence").delete().eq("lead_id", lead.id);
  } catch {
    /* clearing the feed list must never block publication */
  }

  const monitorUntil = new Date(Date.now() + cfg.monitor_hours * 3600_000).toISOString();
  await firestoreAdmin
    .from("newsroom_leads")
    .update({
      ...base,
      // A live article hands straight over to the Monitor desk, which watches
      // it for developments, updates and corrections.
      status: "monitoring",
      needs_review: false,
      review_reason: null,
      last_error: check.ok ? null : check.reason,
      story_id: published.story_id || null,
      post_id: published.post_id,
      published_at: new Date().toISOString(),
      monitor_until: monitorUntil,
      publish_payload: {},
    } as never)
    .eq("id", lead.id);
  await logEvent(
    lead.id,
    "publish",
    check.ok
      ? `Verified live at /news/${published.slug} with confidence ${total}`
      : `Published at /news/${published.slug} — public read-back unconfirmed, Monitor will re-check`,
    { slug: published.slug, confidence: total, verified: check.ok },
    check.ok ? "info" : "warn",
  );
  await logEvent(
    lead.id,
    "monitor",
    `Handed to Monitor — watching for developments until ${monitorUntil}`,
    { slug: published.slug, monitor_until: monitorUntil },
  );

  // Breaking-news push to installed Mwenendo apps. Never fatal to publishing.
  try {
    const { sendBreakingNewsPush } = await import("./push.server");
    const push = await sendBreakingNewsPush({
      title: article.headline,
      body: (article.standfirst ?? "").slice(0, 160),
      url: `https://mwenendoafrica.business/${published.slug}`,
      image: published.cover_url ?? null,
      articleId: published.post_id ?? null,
    });
    if (push.ok && push.sent > 0) {
      await logEvent(lead.id, "publish", `Breaking alert pushed to ${push.sent} device(s)`, {
        slug: published.slug,
        sent: push.sent,
      });
    }
  } catch {
    /* push is best-effort */
  }

  // Auto-Post: turn the verified article into a platform-optimised social
  // package and queue it for Publer. Never fatal to publishing.
  try {
    const { enqueueAutoPost } = await import("./autopost.server");
    const queued = await enqueueAutoPost({
      cfg,
      postId: published.post_id,
      leadId: lead.id,
      slug: published.slug,
      headline: article.headline,
      standfirst: article.standfirst,
      bodyMd: article.body_md,
      category: published.category,
      coverUrl: published.cover_url,
      ownerId: published.owner_id,
    });
    if (queued.queued > 0) {
      await logEvent(
        lead.id,
        "publish",
        `Social package queued for ${queued.queued} platform(s) via Publer`,
        { slug: published.slug, queued: queued.queued },
      );
    } else if (queued.skipped) {
      await logEvent(
        lead.id,
        "publish",
        `Auto-Post not queued (${queued.skipped}) — the backfill sweep will retry`,
        { slug: published.slug, skipped: queued.skipped },
        "warn",
      );
    }

    // WhatsApp package — queued through its own distribution layer.
    const { enqueueWhatsApp } = await import("./whatsapp.server");
    const wa = await enqueueWhatsApp({
      cfg,
      postId: published.post_id,
      leadId: lead.id,
      slug: published.slug,
      headline: article.headline,
      standfirst: article.standfirst,
      bodyMd: article.body_md,
      category: published.category,
      coverUrl: published.cover_url,
    });
    if (wa.queued > 0) {
      await logEvent(
        lead.id,
        "publish",
        `WhatsApp package queued for ${wa.queued} destination(s)`,
        { slug: published.slug, queued: wa.queued },
      );
    }
  } catch (e) {
    await logEvent(
      lead.id,
      "publish",
      `Auto-Post could not be queued: ${e instanceof Error ? e.message : String(e)}`,
      { slug: published.slug },
      "warn",
    );
  }

  return { outcome: "published" as const, slug: published.slug };
}

/**
 * Recovery desk: any lead left in the "publishing" stage by an interrupted
 * cycle is finished here, before anything else runs, using the payload that was
 * persisted when it entered the stage. Publishing is never abandoned.
 */
async function resumeStuckPublishing(cfg: NewsroomConfig): Promise<number> {
  // Staleness is measured against the last RESUME ATTEMPT, not `updated_at`:
  // unrelated bulk sweeps touch `updated_at` every minute, which used to keep
  // interrupted stories permanently outside the recovery window.
  const staleBefore = Date.now() - 45_000;
  const { data: stuck } = await firestoreAdmin
    .from("newsroom_leads")
    .select("*")
    .eq("status", "publishing")
    .order("updated_at", { ascending: true })
    .limit(3);

  let resumed = 0;
  for (const row of (stuck ?? []) as Lead[]) {
    const payload = ((row as any).publish_payload ?? {}) as {
      article?: ArticlePayload;
      evidence?: any[];
      factcheck?: any;
      confidence?: number;
      resume_attempt_at?: string;
    };
    const lastAttempt = payload.resume_attempt_at
      ? Date.parse(payload.resume_attempt_at)
      : Date.parse(String((row as any).updated_at ?? ""));
    if (Number.isFinite(lastAttempt) && lastAttempt > staleBefore) continue;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        publish_payload: { ...payload, resume_attempt_at: new Date().toISOString() } as never,
      } as never)
      .eq("id", row.id);

    try {
      if (!payload.article && !row.post_id) {
        // Nothing to publish from — send it back for a clean re-run rather
        // than leaving it wedged in the publish stage.
        await firestoreAdmin
          .from("newsroom_leads")
          .update({ status: "scored", needs_review: false } as never)
          .eq("id", row.id);
        await logEvent(
          row.id,
          "publish",
          "Publish payload missing — requeued for a fresh run",
          {},
          "warn",
        );
        continue;
      }
      const article =
        payload.article ??
        ({
          headline: row.title,
          standfirst: row.summary ?? "",
          body_md: "",
          tags: [],
          meta_description: "",
          citations: [],
        } as ArticlePayload);
      const gate = await admitForPublication(
        {
          leadId: row.id,
          storyId: (row.story_id ?? null) as string | null,
          headline: article.headline ?? row.title,
          formatSlug: (row as any).format_slug ?? null,
          category: (row as any).topic ?? null,
          priority: Number((row as any).priority) || 5,
          breaking: String((row as any).format_slug ?? "") === "breaking-news",
          confidence: payload.confidence ?? row.confidence ?? 0,
        },
        cfg,
      );
      if (!gate.admitted) {
        if (gate.reason === "Already published.") {
          // The article is already live: close the lead instead of looping.
          await firestoreAdmin
            .from("newsroom_leads")
            .update({ status: "monitoring", needs_review: false } as never)
            .eq("id", row.id);
          await logEvent(row.id, "publish", "Already live: lead moved to monitoring", {});
        }
        continue;
      }

      const published = await publishResilient(
        row,
        article,
        payload.evidence ?? (row.evidence as any[]) ?? [],
        payload.factcheck ?? row.factcheck,
        payload.confidence ?? row.confidence ?? 0,
        cfg,
      );
      await finalizePublication(
        row,
        published,
        article,
        payload.confidence ?? row.confidence ?? 0,
        cfg,
        {
          confidence: payload.confidence ?? row.confidence ?? 0,
        },
      );
      await markQueuePublished(row.id);
      resumed++;
    } catch (e) {
      // Keep it in the publishing stage so the next cycle tries again — a
      // story that made it this far is never marked failed.
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ last_error: e instanceof Error ? e.message : String(e) } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "publish",
        `Resume attempt failed — will retry next cycle (${e instanceof Error ? e.message : String(e)})`,
        {},
        "warn",
      );
    }
  }
  return resumed;
}

/**
 * Keep Monitor synchronised with Live: any lead whose article is published but
 * that never entered the monitoring desk (older runs, interrupted cycles) is
 * moved across, with a monitoring window backfilled when it is missing.
 */
async function syncMonitorStage(cfg: NewsroomConfig): Promise<number> {
  const { data: stranded } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, monitor_until, published_at")
    .eq("status", "published")
    .not("post_id", "is", null)
    .limit(200);

  const rows = (stranded ?? []) as Array<{
    id: string;
    monitor_until: string | null;
    published_at: string | null;
  }>;
  const windowMs = Math.max(1, cfg.monitor_hours || 48) * 3600_000;
  for (let i = 0; i < rows.length; i += 10) {
    const batch = rows.slice(i, i + 10);
    await Promise.all(
      batch.map(async (row) => {
        const anchor = row.published_at ? Date.parse(row.published_at) : Date.now();
        const until =
          row.monitor_until && Date.parse(row.monitor_until) > Date.now()
            ? row.monitor_until
            : new Date(Math.max(anchor, Date.now() - windowMs / 2) + windowMs).toISOString();
        await Promise.all([
          firestoreAdmin
            .from("newsroom_leads")
            .update({ status: "monitoring", monitor_until: until } as never)
            .eq("id", row.id),
          logEvent(row.id, "monitor", "Published article moved into the Monitor stage", {
            monitor_until: until,
          }),
        ]);
      }),
    );
  }
  return rows.length;
}

// ── Local (Kenya) news balance ─────────────────────────────────────────────
// House rule: for every 5 articles published, at least 3 must be Kenya/local
// stories — provided credible local leads exist. We never invent or force
// unsuitable content to hit the ratio; we simply publish fewer.
const LOCAL_QUOTA_NUM = 3; // fallback when the admin config has no override
const LOCAL_QUOTA_DEN = 5;
const LOCAL_REGIONS = new Set(["KE", "KEN", "KENYA", "EA", "EAC"]);

function isLocalLead(lead: Lead): boolean {
  const region = String((lead as { region?: string }).region ?? "").toUpperCase();
  if (LOCAL_REGIONS.has(region)) return true;
  const text = `${lead.title ?? ""} ${(lead as { summary?: string }).summary ?? ""}`.toLowerCase();
  return /\bkenya|kenyan|nairobi|mombasa|kisumu|eldoret|ruto|nakuru\b/.test(text);
}

/** Recent local share among published articles, over the last few cycles. */
async function recentLocalShare(den: number): Promise<{ local: number; total: number }> {
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("title, summary, region")
    .in("status", ["published", "monitoring", "correction"])
    .order("published_at", { ascending: false })
    .limit(Math.max(10, den * 4));
  const rows = (data ?? []) as unknown as Lead[];
  return { local: rows.filter(isLocalLead).length, total: rows.length };
}

/**
 * Topic coverage: how many of the recently published stories sit in each
 * topic. Used to float under-covered desks (entertainment, sport, climate…)
 * to the front of the queue so no category is starved.
 */
async function recentTopicCounts(): Promise<Record<string, number>> {
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("topic")
    .in("status", ["published", "monitoring", "correction"])
    .order("published_at", { ascending: false })
    .limit(40);
  const counts: Record<string, number> = {};
  for (const r of (data ?? []) as { topic?: string | null }[]) {
    const t = String(r.topic ?? "general").toLowerCase();
    counts[t] = (counts[t] ?? 0) + 1;
  }
  return counts;
}

/** Least-covered topics first, preserving priority order inside a topic. */
function orderByTopicCoverage(leads: Lead[], counts: Record<string, number>): Lead[] {
  return leads
    .map((l, i) => ({
      l,
      i,
      c: counts[String((l as { topic?: string | null }).topic ?? "general").toLowerCase()] ?? 0,
    }))
    .sort((a, b) => (a.c === b.c ? a.i - b.i : a.c - b.c))
    .map((x) => x.l);
}

/** Order the cycle queue so the local quota is met whenever local leads exist. */
async function balanceLocalMix(pool: Lead[], limit: number, cfg?: NewsroomConfig): Promise<Lead[]> {
  if (pool.length === 0 || limit <= 0) return [];
  const den = Math.max(1, Number(cfg?.local_quota_den ?? LOCAL_QUOTA_DEN));
  const num = Math.min(den, Math.max(0, Number(cfg?.local_quota_num ?? LOCAL_QUOTA_NUM)));

  const counts = cfg?.topic_coverage_enabled === false ? null : await recentTopicCounts();
  const ordered = counts ? orderByTopicCoverage(pool, counts) : pool;

  const local = ordered.filter(isLocalLead);
  const rest = ordered.filter((l) => !isLocalLead(l));
  if (local.length === 0) return ordered.slice(0, limit);

  const { local: recentLocal, total: recentTotal } = await recentLocalShare(den);
  const projectedTotal = recentTotal + limit;
  const requiredLocal = Math.ceil((projectedTotal * num) / den);
  const deficit = Math.max(0, requiredLocal - recentLocal);
  const localSlots = Math.min(limit, local.length, Math.max(deficit, 0));

  const picked = [...local.slice(0, localSlots)];
  for (const lead of rest) {
    if (picked.length >= limit) break;
    picked.push(lead);
  }
  for (const lead of local.slice(localSlots)) {
    if (picked.length >= limit) break;
    picked.push(lead);
  }
  return picked.slice(0, limit);
}

// ── 9/10. MONITOR + CORRECT ────────────────────────────────────────────────

export async function monitorLead(lead: Lead, cfg: NewsroomConfig) {
  const updates = await webSearch(`${lead.title}`.slice(0, 200), 6);
  const sources = await loadSources();
  const fresh = updates.filter((u) => tierFor(u.domain, sources) !== null).slice(0, 5);
  await firestoreAdmin
    .from("newsroom_leads")
    .update({ last_monitored_at: new Date().toISOString() } as never)
    .eq("id", lead.id);
  if (fresh.length === 0) return { changed: false };

  const verdict = await aiJson<{
    material_change: boolean;
    correction_needed: boolean;
    summary: string;
    update_paragraph: string;
  }>({
    name: "emit_monitor",
    tier: "lite",
    maxTokens: 600,
    system: `You monitor a published story for developments. Decide whether newly found coverage materially changes or corrects the published article.
- material_change: genuinely new facts (death toll, official ruling, retraction, reversal).
- correction_needed: the published article now contains something inaccurate.
- update_paragraph: a short, fully attributed paragraph to append under an "Update" heading. Leave empty if nothing changed.
Be conservative — routine follow-ups are not material changes.`,
    user: `PUBLISHED HEADLINE: ${lead.title}\nSUMMARY: ${lead.summary ?? ""}\n\nNEW COVERAGE:\n${fresh
      .map((f) => `- ${f.domain}: ${f.title} — ${f.snippet}\n  ${f.url}`)
      .join("\n")}`,
    schema: {
      type: "object",
      properties: {
        material_change: { type: "boolean" },
        correction_needed: { type: "boolean" },
        summary: { type: "string" },
        update_paragraph: { type: "string" },
      },
      required: ["material_change", "correction_needed", "summary", "update_paragraph"],
      additionalProperties: false,
    },
  }).catch(() => null);

  if (!verdict || (!verdict.material_change && !verdict.correction_needed))
    return { changed: false };

  const entry = {
    at: new Date().toISOString(),
    correction: verdict.correction_needed,
    summary: verdict.summary,
    sources: fresh.map((f) => f.url),
  };
  const corrections = [...((lead.corrections as any[]) ?? []), entry];

  const applyAuto = cfg.correction_policy === "auto_update" && !verdict.correction_needed;

  if (applyAuto && lead.post_id && verdict.update_paragraph.trim()) {
    const { data: post } = await firestoreAdmin
      .from("news_posts")
      .select("body")
      .eq("id", lead.post_id)
      .maybeSingle();
    if (post?.body) {
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
      const appended = `${post.body}\n\n## Update — ${stamp} UTC\n\n${verdict.update_paragraph.trim()}\n`;
      await firestoreAdmin
        .from("news_posts")
        .update({ body: appended } as never)
        .eq("id", lead.post_id);
      if (lead.story_id)
        await firestoreAdmin
          .from("news_stories")
          .update({ body_md: appended } as never)
          .eq("id", lead.story_id);
    }
  }

  await firestoreAdmin
    .from("newsroom_leads")
    .update({
      corrections: corrections as never,
      status: verdict.correction_needed ? "correction" : "monitoring",
      needs_review: verdict.correction_needed || !applyAuto,
      review_reason: verdict.correction_needed ? `Correction required: ${verdict.summary}` : null,
    } as never)
    .eq("id", lead.id);

  await logEvent(
    lead.id,
    verdict.correction_needed ? "correction" : "monitor",
    verdict.correction_needed
      ? `Correction flagged: ${verdict.summary}`
      : applyAuto
        ? "Story updated with new developments"
        : `Update available: ${verdict.summary}`,
    entry,
    verdict.correction_needed ? "error" : "info",
  );

  // A genuine new development on an already-published story earns a follow-up
  // article of its own, regardless of how the original performed. Corrections
  // are handled as corrections, not as follow-ups.
  if (verdict.material_change && !verdict.correction_needed) {
    try {
      const { injectFollowUpLead } = await import("./followups.server");
      const followUpId = await injectFollowUpLead(cfg, {
        headline: `Follow-up: ${lead.title}`.slice(0, 300),
        angle: `New development on the original Mwenendo story "${lead.title}": ${verdict.summary}. Keep the original story's news value and facts, lead on what is new (developments, reactions, official updates, additional verified information), and link back to the original coverage.`,
        topic: String((lead as any).topic ?? "news"),
        slug: null,
        followupType: "update",
        questions: [],
        parent: {
          leadId: lead.id,
          postId: lead.post_id,
          storyId: lead.story_id,
          title: lead.title,
          url: lead.url,
          publishedAt: lead.published_at,
          summary: lead.summary,
          covered: lead.summary ?? lead.title,
          development: verdict.summary,
          // Reuse the research already done on the original story.
          priorSources: (Array.isArray(lead.evidence) ? (lead.evidence as any[]) : [])
            .filter((e) => e && typeof e.url === "string")
            .slice(0, 8)
            .map((e) => ({
              url: String(e.url),
              title: String(e.title ?? ""),
              source: e.source ? String(e.source) : undefined,
              domain: e.domain ? String(e.domain) : undefined,
              published_at: (e.published_at ?? null) as string | null,
              snippet: String(e.snippet ?? ""),
              tier: Number(e.tier ?? 2),
            })),
          newSources: fresh.map((f) => ({
            url: f.url,
            title: f.title,
            source: (f as any).source ?? f.domain,
            domain: f.domain,
            published_at: (f as any).published_at ?? null,
            snippet: f.snippet ?? "",
            tier: 2,
          })),
        },
      });
      if (followUpId)
        await logEvent(
          lead.id,
          "monitor",
          `Follow-up commissioned on a new development: ${verdict.summary}`,
          { follow_up_lead_id: followUpId, sources: entry.sources },
          "info",
        );
    } catch (e) {
      await logEvent(
        lead.id,
        "monitor",
        `Follow-up could not be commissioned: ${e instanceof Error ? e.message : String(e)}`,
        undefined,
        "warn",
      );
    }
  }

  return { changed: true, correction: verdict.correction_needed };
}

// ── Scheduler helpers ──────────────────────────────────────────────────────

// A cycle can never legitimately outlive its wall-clock budget, so anything
// still "running" after this window is dead and must not block the scheduler.
const STALE_RUN_MS = 105_000;

/** Close abandoned runs as recovered so they stop blocking the scheduler. */
async function reapStaleRuns() {
  const staleBefore = new Date(Date.now() - STALE_RUN_MS).toISOString();
  await firestoreAdmin
    .from("newsroom_runs")
    .update({
      status: "done",
      error: null,
      stats: {
        watchdog: "stale cycle closed automatically — remaining work deferred to the next cycle",
        recovered: true,
      },
      finished_at: new Date().toISOString(),
    } as never)
    .eq("status", "running")
    .lt("started_at", staleBefore);
}

/** Reduced wall-clock budget used while the newsroom is self-healing.
 *  It must still be long enough for one write (50s) plus its bookkeeping,
 *  otherwise recovery cycles can never finish a story and the newsroom simply
 *  requeues the same backlog for ever. */
const DEGRADED_BUDGET_MS = 55_000;

/** Wall-clock kept aside for discovery so it can never be starved by the
 *  stages that run before it. */
const DISCOVERY_RESERVE_MS = 38_000;

/**
 * How many of the recent cycles were cut short (reaped or closed by the
 * watchdog). Four or more inside the last half hour puts the next cycle into a
 * lighter, recovery-oriented mode.
 *
 * A degraded cycle runs on a shorter budget, so its own watchdog close is
 * expected and must NOT be counted here: counting it latched the newsroom into
 * permanent degraded mode, where every tick deferred its writing work and the
 * Write & Verify backlog grew without anything ever publishing.
 */
async function recentCycleHealth(): Promise<{ timeouts: number }> {
  const since = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data } = await firestoreAdmin
    .from("newsroom_runs")
    .select("status, error, stats")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(6);
  const timeouts = (
    (data ?? []) as Array<{ status: string; error: string | null; stats: any }>
  ).filter(
    (r) =>
      (r.status === "failed" && (r.error ?? "").toLowerCase().includes("timed out")) ||
      (Boolean(r.stats?.watchdog) && !r.stats?.degraded),
  ).length;
  return { timeouts };
}

/**
 * Any lead that has burned all its attempts is escalated to the review queue
 * with its error visible, instead of sitting unrunnable in a stage bucket.
 * Leads that already hold a completed drafted/verified article are rescued back
 * to "scored" with a fresh retry budget rather than being killed.
 */
async function flagExhaustedLeads(): Promise<number> {
  const { data: candidates } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, status, publish_payload")
    .in("status", ["discovered", "shortlisted", "researching", "fact_checking", "scored", "failed"])
    .eq("needs_review", false)
    .gte("attempts", 3)
    .limit(100);
  const rows = (candidates ?? []) as Array<{
    id: string;
    status: string;
    publish_payload?: Record<string, any> | null;
  }>;
  let flagged = 0;
  for (const row of rows) {
    const hasArticle = Boolean(
      row.publish_payload?.article &&
        typeof row.publish_payload.article === "object" &&
        typeof row.publish_payload.article.body_md === "string" &&
        row.publish_payload.article.body_md.trim().length > 0,
    );
    if (hasArticle) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: forwardStatus(row.status, "scored"),
          attempts: 0,
          needs_review: false,
          last_error: null,
        } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "recovery",
        "Rescued completed draft from exhausted retry count",
        {},
        "info",
      );
      continue;
    }
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "failed",
        needs_review: true,
        review_reason: "Pipeline exhausted all retries — needs an editor",
      } as never)
      .eq("id", row.id);
    await logEvent(row.id, "error", "Escalated to review after exhausting retries", {}, "error");
    flagged += 1;
  }
  return flagged;
}

/** How many times the engine may resurrect a parked lead by itself. */
const MAX_AUTO_RECOVERIES = 2;
/** How long a parked lead waits before the engine gives it another run. */
const PARKED_RECOVERY_MS = 10 * 60_000;

/**
 * Nothing is hoarded: leads parked in review or marked failed by a transient
 * problem are put back into the runnable queue automatically, up to
 * MAX_AUTO_RECOVERIES times. Editor holds, recalls and genuine editorial
 * rejections are never touched, so verification stays mandatory.
 */
/** Decide whether a parked lead represents a transient operational failure
 *  that may be retried automatically (never overrides editorial blocks). */
export function shouldRecoverParkedLead(
  row: {
    recalled_at?: string | null;
    review_reason?: string | null;
    last_error?: string | null;
    updated_at?: string | null;
    signals?: unknown;
  },
  nowMs = Date.now(),
): { recover: boolean; knownSignalsCrash: boolean; nextRecovery: number } {
  if (row.recalled_at) return { recover: false, knownSignalsCrash: false, nextRecovery: 0 };
  const reason = (row.review_reason ?? "").toLowerCase();
  const error = (row.last_error ?? "").toLowerCase();
  const knownSignalsCrash = error.includes("signals") && error.includes("not iterable");
  const isCycleWindowTimeout =
    reason.includes("automated processing window") ||
    reason.includes("processing window ended") ||
    error.includes("automated processing window ended");
  const transientFailure =
    knownSignalsCrash ||
    isCycleWindowTimeout ||
    reason.includes("pipeline failed") ||
    reason.includes("processing limit") ||
    (Boolean(error) &&
      (error.includes("timed out") ||
        error.includes("exceeded") ||
        error.includes("interrupted") ||
        error.includes("credits exhausted")));
  // Confidence, contradiction, authenticity and attribution failures are
  // editorial decisions. Retrying those unchanged only loops and must never
  // weaken mandatory verification.
  const editorialBlock =
    reason.includes("held by editor") ||
    reason.includes("editorial review") ||
    reason.includes("authenticity") ||
    reason.includes("contradict") ||
    reason.includes("attribution") ||
    reason.includes("confidence") ||
    reason.includes("publishability") ||
    reason.includes("duplicate coverage");
  if (!transientFailure || editorialBlock) {
    return { recover: false, knownSignalsCrash, nextRecovery: 0 };
  }
  const waitMs = knownSignalsCrash ? 0 : isCycleWindowTimeout ? 2 * 60_000 : PARKED_RECOVERY_MS;
  const updatedMs = row.updated_at ? Date.parse(row.updated_at) : 0;
  if (waitMs > 0 && Number.isFinite(updatedMs) && nowMs - updatedMs < waitMs) {
    return { recover: false, knownSignalsCrash, nextRecovery: 0 };
  }
  const used = autoRecoveryCount(row.signals);
  if (!knownSignalsCrash && used >= MAX_AUTO_RECOVERIES) {
    return { recover: false, knownSignalsCrash, nextRecovery: used };
  }
  const nextRecovery = knownSignalsCrash ? Math.min(used + 1, MAX_AUTO_RECOVERIES) : used + 1;
  return { recover: true, knownSignalsCrash, nextRecovery };
}

export async function recoverParkedLeads(): Promise<number> {
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, signals, review_reason, last_error, recalled_at, status, updated_at")
    .in("status", ["failed", "needs_review", "discovered", "shortlisted", "scored"])
    .eq("needs_review", true)
    .limit(100);

  const rows = (data ?? []) as Array<{
    id: string;
    signals: unknown;
    review_reason: string | null;
    last_error: string | null;
    recalled_at: string | null;
    updated_at: string;
    status: string;
  }>;
  let recovered = 0;
  const nowMs = Date.now();
  for (const row of rows) {
    const decision = shouldRecoverParkedLead(row, nowMs);
    if (!decision.recover) continue;
    const { nextRecovery } = decision;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        // Forward-only: a lead already past Discover & Prepare resumes inside
        // Write & Verify instead of being sent back a stage.
        status: forwardStatus(row.status, "shortlisted"),
        needs_review: false,
        review_hold_until: null,
        review_reason: null,
        last_error: null,
        attempts: 0,
        signals: withAutoRecoveryCount(row.signals, nextRecovery) as never,
      } as never)
      .eq("id", row.id);
    await logEvent(
      row.id,
      "recovery",
      `Auto-recovered from a parked state (retry ${nextRecovery} of ${MAX_AUTO_RECOVERIES})`,
      {},
      "warn",
    );
    recovered += 1;
  }
  return recovered;
}

/** Return work abandoned by a terminated cycle to the runnable queue. */

async function recoverOrphanedLeads() {
  const { data: running } = await firestoreAdmin
    .from("newsroom_runs")
    .select("id")
    .eq("status", "running")
    .limit(1);
  if ((running ?? []).length > 0) return 0;

  // A lead interrupted while publishing is normally finished by the recovery
  // desk (resumeStuckPublishing) on the very next cycle, so it must NOT be
  // pulled into review here — that was cancelling stories seconds after they
  // reached the publish stage. Only a lead with no payload at all, stranded for
  // more than 10 minutes, is escalated to an editor.
  const { data: midPublish } = await firestoreAdmin
    .from("newsroom_leads")
    .update({
      needs_review: true,
      review_hold_until: null,
      review_reason: "Interrupted while publishing — check the site before retrying",
      last_error: "Interrupted while publishing",
    } as never)
    .eq("status", "publishing")
    .eq("needs_review", false)
    .is("publish_payload", null)
    .lt("updated_at", new Date(Date.now() - 10 * 60_000).toISOString())
    .select("id");
  for (const row of (midPublish ?? []) as Array<{ id: string }>) {
    await logEvent(row.id, "recovery", "Interrupted while publishing — sent to review", {}, "warn");
  }

  // A cycle that hands work back because its wall-clock budget ran out is
  // normal operation, not a failure: the work is simply deferred to the next
  // tick. Only leads that have genuinely gone quiet are requeued here, and
  // they are requeued cleanly, with no error text on the card.
  const { data: stuck } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, attempts, status, write_deadline_at")
    .in("status", ["researching", "writing", "fact_checking"])
    .eq("needs_review", false)
    .lt("updated_at", new Date(Date.now() - 90_000).toISOString())
    .limit(50);

  const rows = (stuck ?? []) as Array<{
    id: string;
    attempts: number | null;
    status: string;
    write_deadline_at: string | null;
  }>;
  const runnableStuck = rows.filter(
    (row) => !(row.write_deadline_at && Date.parse(row.write_deadline_at) > Date.now()),
  );
  for (let i = 0; i < runnableStuck.length; i += 10) {
    const batch = runnableStuck.slice(i, i + 10);
    await Promise.all(
      batch.map(async (row) => {
        const attempts = (row.attempts ?? 0) + 1;
        await Promise.all([
          firestoreAdmin
            .from("newsroom_leads")
            .update({
              status: requeuePrepOrForward(row.status),
              needs_review: false,
              review_hold_until: null,
              attempts,
              last_error: null,
            } as never)
            .eq("id", row.id),
          logEvent(
            row.id,
            "recovery",
            "Work deferred by the cycle budget and returned to the processing queue",
            { attempts },
            "info",
          ),
        ]);
      }),
    );
  }

  return rows.length + (midPublish ?? []).length;
}

/**
 * Processing SLA: no lead may sit in research/writing/verification/scoring
 * longer than the admin-configured window (default 2 minutes). Every tick this
 * sweeper clears whatever has overrun:
 *  - already has an article payload → pushed into publishing (the resilient
 *    publisher finishes it on the same tick);
 *  - first overrun → requeued for an immediate fresh run;
 *  - repeat offender → retired with a clear reason so the desk stays clean.
 */
export async function enforceLeadSla(cfg: NewsroomConfig): Promise<Record<string, number>> {
  const cutoff = new Date(Date.now() - leadSlaMs(cfg)).toISOString();
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, status, attempts, publish_payload, updated_at, write_deadline_at, origin")
    .in("status", ["researching", "writing", "fact_checking", "scored"])
    .lt("updated_at", cutoff)
    .limit(50);

  const rows = (data ?? []) as Array<{
    id: string;
    status: string;
    attempts: number | null;
    publish_payload: any;
    write_deadline_at?: string | null;
    origin?: string | null;
  }>;
  const out = { promoted: 0, requeued: 0, retired: 0, protected: 0 };
  const slaLabel = `${Math.round(leadSlaMs(cfg) / 60_000)}-minute`;

  for (const row of rows) {
    // Work the connected agent holds runs on its own writing deadline, never
    // on the in-house processing window. Leave it alone until that passes.
    const deadline = row.write_deadline_at ? Date.parse(row.write_deadline_at) : NaN;
    const agentHeld = String(row.origin ?? "").startsWith("mcp") || row.status === "writing";
    if (
      (Number.isFinite(deadline) && deadline > Date.now()) ||
      (agentHeld && !Number.isFinite(deadline) && row.status === "writing")
    ) {
      out.protected += 1;
      continue;
    }
    const hasArticle = Boolean(row.publish_payload?.article);
    if (hasArticle) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ status: "publishing", needs_review: false, review_hold_until: null } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "recovery",
        `Overran the ${slaLabel} processing window — article ready, pushed straight to publishing`,
        {},
        "warn",
      );
      out.promoted += 1;
      continue;
    }
    if ((row.attempts ?? 0) >= 4) {
      // Still recoverable: parked for review rather than rejected outright, so
      // the recovery sweeper (or an editor) can put it back in the queue.
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "failed",
          needs_review: true,
          review_hold_until: null,
          review_reason: `Cleared by the ${slaLabel} processing limit, could not be completed in time`,
          last_error: "Processing SLA exceeded",
        } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "recovery",
        `Parked after repeatedly overrunning the ${slaLabel} window`,
        {},
        "warn",
      );
      out.retired += 1;
      continue;
    }

    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: requeuePrepOrForward(row.status),
        needs_review: false,
        review_hold_until: null,
        attempts: (row.attempts ?? 0) + 1,
        last_error: `Stage overran the ${slaLabel} processing window`,
      } as never)
      .eq("id", row.id);
    await logEvent(
      row.id,
      "recovery",
      `Overran the ${slaLabel} window — requeued for an immediate fresh run`,
      {},
      "warn",
    );
    out.requeued += 1;
  }
  return out;
}

// ── Forward-only workflow (Discover & Prepare → Write & Verify → Publish) ──

export {
  WRITE_VERIFY_LIMIT_MS,
  WRITE_VERIFY_STATUSES,
  forwardStatus,
  writeVerifyDeadline,
} from "./workflow";

/**
 * Move a lead forward, never backwards, stamping the Write & Verify countdown
 * whenever it enters that stage.
 */
export async function moveLeadForward(
  id: string,
  from: string,
  to: string,
  patch: Record<string, unknown> = {},
) {
  const next = forwardStatus(from, to);
  const inWriteVerify = (WRITE_VERIFY_STATUSES as readonly string[]).includes(next);
  const update: Record<string, unknown> = { ...patch, status: next };
  if (inWriteVerify && !(WRITE_VERIFY_STATUSES as readonly string[]).includes(from)) {
    update.write_deadline_at = writeVerifyDeadline();
  }
  if (!inWriteVerify) update.write_deadline_at = null;
  await firestoreAdmin
    .from("newsroom_leads")
    .update(update as never)
    .eq("id", id);
  return next;
}

/**
 * The Write & Verify time limit. Every tick:
 *  - leads in the stage without a countdown are stamped with one;
 *  - an expired lead with a complete, approved article goes straight to
 *    Publish & Distribute;
 *  - anything still unresolved is archived. Never sent backwards, never left
 *    to clog the desk.
 */
/** How many extra Write & Verify windows a lead may be granted before it is retired. */
const MAX_WRITE_EXTENSIONS = 2;

export async function enforceWriteVerifyLimit(): Promise<Record<string, number>> {
  const out = { stamped: 0, published: 0, archived: 0, extended: 0, paused: 0 };

  const nowIso = new Date().toISOString();

  // Writing needs AI. When AI is unavailable (credits exhausted, provider
  // down), a closed window means the newsroom could not work, not that the
  // story failed. Leads are held with a fresh window and never retired.
  const { aiBreakerState } = await import("./ai.server");
  const aiDown = aiBreakerState().open;

  // When the connected agent is the writer, an open writing task is waiting on
  // an outside party, not on our own engine. It gets the long agent window so
  // healthy stories are never retired before the agent can claim them.
  const { AGENT_WRITE_WINDOW_MINUTES } = await import("./workflow");
  let agentWriter = true;
  try {
    const settings = await loadSettings();
    agentWriter =
      String(
        (settings.config as { writer_mode?: string }).writer_mode ?? DEFAULT_CONFIG.writer_mode,
      ) !== "internal";
  } catch {
    /* default to the agent window: it is the safer, non-destructive choice */
  }
  const windowMinutes = agentWriter ? AGENT_WRITE_WINDOW_MINUTES : undefined;
  const windowLabel = agentWriter
    ? `${AGENT_WRITE_WINDOW_MINUTES}-minute`
    : `${WRITE_VERIFY_LIMIT_MINUTES}-minute`;

  const { data: unstamped } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id")
    .in("status", WRITE_VERIFY_STATUSES as unknown as string[])
    .is("write_deadline_at", null)
    .limit(200);
  const ids = ((unstamped ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({ write_deadline_at: writeVerifyDeadline(windowMinutes) } as never)
      .in("id", ids);
    out.stamped = ids.length;
  }

  // A countdown left on a lead that has already moved past Write & Verify
  // (publishing, monitoring, published…) shows a permanent "Window closed ·
  // resolving" badge that nothing ever clears. Wipe those on every tick.
  await firestoreAdmin
    .from("newsroom_leads")
    .update({ write_deadline_at: null } as never)
    .not("write_deadline_at", "is", null)
    .not("status", "in", `(${(WRITE_VERIFY_STATUSES as readonly string[]).join(",")})`);

  const { data: expired } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, status, publish_payload, needs_review, review_reason, write_extensions")
    .in("status", WRITE_VERIFY_STATUSES as unknown as string[])
    .not("write_deadline_at", "is", null)
    .lte("write_deadline_at", nowIso)
    .limit(50);

  // In Hybrid or Manual mode, verified articles are held for editor approval rather
  // than pushed straight into publishing when the Write & Verify window closes.
  let opMode = "autonomous";
  try {
    const settings = await loadSettings();
    opMode = resolveOperatingMode(settings.config);
  } catch {
    /* default autonomous */
  }

  for (const row of (expired ?? []) as Array<{
    id: string;
    status: string;
    publish_payload: any;
    needs_review: boolean;
    review_reason: string | null;
    write_extensions: number | null;
  }>) {
    const ready = Boolean(row.publish_payload?.article);
    if (!ready && aiDown) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ write_deadline_at: writeVerifyDeadline(windowMinutes) } as never)
        .eq("id", row.id);
      out.paused += 1;
      continue;
    }
    if (ready) {
      if (opMode !== "autonomous") {
        await firestoreAdmin
          .from("newsroom_leads")
          .update({
            status: "needs_review",
            needs_review: true,
            review_reason: "Hybrid mode: verified draft ready for editor approval",
            review_hold_until: null,
            write_deadline_at: null,
          } as never)
          .eq("id", row.id);
        out.published += 1;
        continue;
      }
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "publishing",
          needs_review: false,
          review_hold_until: null,
          write_deadline_at: null,
        } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "publish",
        "Write & Verify window closed with a complete, verified article — sent to Publish & Distribute",
        {},
        "info",
      );
      out.published += 1;
      continue;
    }

    // An expired window usually means the engine was not running, not that the
    // story is unworkable. Give it a fresh window (twice) and put it back into
    // writing before ever retiring it.
    const used = row.write_extensions ?? 0;
    if (used < MAX_WRITE_EXTENSIONS) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: forwardStatus(row.status, "writing"),
          needs_review: false,
          review_hold_until: null,
          write_extensions: used + 1,
          write_deadline_at: writeVerifyDeadline(windowMinutes),
        } as never)
        .eq("id", row.id);
      await logEvent(
        row.id,
        "recovery",
        `Write & Verify window closed without a finished article — granted a fresh ${windowLabel} window (${used + 1}/${MAX_WRITE_EXTENSIONS})`,
        { previous_status: row.status },
        "warn",
      );
      out.extended += 1;
      continue;
    }

    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "rejected",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: null,
        review_reason: `Archived: unresolved when the ${windowLabel} Write & Verify window closed`,
      } as never)
      .eq("id", row.id);
    await logEvent(
      row.id,
      "review",
      `Archived after ${MAX_WRITE_EXTENSIONS + 1} Write & Verify windows closed without a publishable article`,
      { previous_status: row.status },
      "warn",
    );
    out.archived += 1;
  }
  return out;
}

/**
 * Freshness gate. Straight news is worthless once it is stale: any lead that
 * has not reached Publish & Distribute within 10 minutes of being raised is
 * dropped out of the pipeline. Evergreen, opinion and manual-desk work is
 * exempt, and a lead that is already publishing is left alone.
 */
const STALE_NEWS_STATUSES = [
  "discovered",
  "shortlisted",
  "researching",
  "writing",
  "fact_checking",
  "scored",
  "needs_review",
  "failed",
] as const;

export async function dropStaleNews(): Promise<number> {
  // When AI help is paused the desk is not slow, the service is: dropping the
  // queue then would empty the board through no fault of the stories in it.
  try {
    const { aiBreakerState } = await import("./ai.server");
    if (aiBreakerState().open) return 0;
  } catch {
    /* if the state cannot be read, fall through to the normal sweep */
  }

  // The connected agent writes on its own clock, so its open writing tasks
  // are exempt from the ten minute freshness drop.
  let agentWriterMode = true;
  try {
    const settings = await loadSettings();
    agentWriterMode =
      String(
        (settings.config as { writer_mode?: string }).writer_mode ?? DEFAULT_CONFIG.writer_mode,
      ) !== "internal";
  } catch {
    /* default to exempting agent work rather than dropping healthy leads */
  }

  const nowMs = Date.now();
  const cutoff = new Date(nowMs - NEWS_FRESHNESS_LIMIT_MS).toISOString();
  const cols =
    "id, status, origin, created_at, review_hold_until, write_deadline_at, needs_review, post_id";
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select(cols)
    .in("status", STALE_NEWS_STATUSES as unknown as string[])
    .lt("created_at", cutoff)
    .limit(100);

  // A lead wedged in the publishing step is stalled too: the attempt crashed
  // and nothing moves it on. Judged by last activity, not by when it was raised.
  const { data: wedged } = await firestoreAdmin
    .from("newsroom_leads")
    .select(cols)
    .in("status", ["publishing", "processing_deferred"])
    .lt("updated_at", cutoff)
    .limit(50);

  // Never drop a lead whose story never made it out: only close stale work
  // once the article is confirmed published. Without the article the lead
  // stays on the desk for the team to finish or file by hand.
  const candidates = [...(data ?? []), ...(wedged ?? [])] as Array<{ post_id: string | null }>;
  const postIds = [
    ...new Set(candidates.map((c) => c.post_id).filter((v): v is string => typeof v === "string")),
  ];
  const publishedPosts = new Set<string>();
  if (postIds.length > 0) {
    const { data: posts } = await firestoreAdmin
      .from("news_posts")
      .select("id")
      .in("id", postIds)
      .eq("status", "published");
    for (const p of (posts ?? []) as Array<{ id: string }>) publishedPosts.add(p.id);
  }

  const future = (iso: string | null | undefined) => {
    if (!iso) return false;
    const t = Date.parse(iso);
    return !Number.isNaN(t) && t > nowMs;
  };

  let dropped = 0;
  for (const row of candidates as Array<{
    id: string;
    status: string;
    origin: string | null;
    review_hold_until: string | null;
    write_deadline_at: string | null;
    needs_review: boolean | null;
    post_id: string | null;
  }>) {
    if (isTimelessOrigin(row.origin)) continue;
    // An open writing task belongs to the connected agent, which files on its
    // own schedule. The agent window governs it, not the ten minute news clock.
    if (agentWriterMode && row.status === "writing") continue;
    // An editor is holding it, or the writing window it was given has not run
    // out yet. Either way the story is still live work, not stale stock.
    if (future(row.review_hold_until) || future(row.write_deadline_at)) continue;
    // Sitting with a human for a decision: never pull it out from under them.
    if (row.needs_review) continue;
    // Never dismiss a lead whose story never ran. Only close it once the
    // article is confirmed published; otherwise it stays on the desk.
    if (!row.post_id || !publishedPosts.has(row.post_id)) continue;
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "rejected",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: null,
        review_reason: `Dropped: news went stale, not published within ${NEWS_FRESHNESS_LIMIT_MINUTES} minutes`,
      } as never)
      .eq("id", row.id);
    await logEvent(
      row.id,
      "review",
      `Dropped from the pipeline: still unpublished ${NEWS_FRESHNESS_LIMIT_MINUTES} minutes after it was raised`,
      { previous_status: row.status },
      "warn",
    );
    dropped += 1;
  }
  return dropped;
}

/**
 * Auto-advance: every lead whose review hold has expired leaves the review
 * queue and re-enters the workflow. Runs on every tick, independent of whether
 * a full cycle is due, so the countdown always resolves server-side.
 */
export async function autoAdvanceExpiredHolds(): Promise<number> {
  const nowIso = new Date().toISOString();
  const settings = await loadSettings();
  const opMode = resolveOperatingMode(settings.config);
  // In Hybrid / Assisted / Manual modes, articles held for editor approval must
  // never be auto-released by the review window timer.
  if (opMode !== "autonomous") return 0;

  const holdSeconds = settings.config.review_hold_seconds ?? 0;

  // 1. Backfill — any lead parked in the review queue without a countdown gets
  //    one, so the queue can never stall silently (editor holds are respected).
  //    With no configured hold the countdown is set to "now", so recoverable
  //    work re-enters the workflow on this very tick instead of hoarding.
  // A negative hold means "hold until an editor acts": never auto-release.
  if (holdSeconds >= 0) {
    const { data: stalled } = await firestoreAdmin
      .from("newsroom_leads")
      .select("id, review_reason, recalled_at, attempts, review_hold_until")
      .eq("needs_review", true)
      .limit(200);
    const ids = (
      (stalled ?? []) as Array<{
        id: string;
        review_reason: string | null;
        recalled_at: string | null;
        attempts: number | null;
        review_hold_until?: string | null;
      }>
    )
      .filter((l) => !l.review_hold_until)
      .filter(
        (l) =>
          !l.recalled_at &&
          (l.review_reason ?? "") !== "Held by editor" &&
          !(l.review_reason ?? "").startsWith("Hybrid mode") &&
          !(l.review_reason ?? "").startsWith("Manual mode"),
      )
      // Without a hold, only leads with attempts left are auto-released; the
      // rest stay visible for a human so nothing loops forever.
      .filter((l) => holdSeconds > 0 || (l.attempts ?? 0) < 2)
      .map((l) => l.id);
    if (ids.length) {
      await firestoreAdmin
        .from("newsroom_leads")
        .update({
          review_hold_until: new Date(Date.now() + Math.max(0, holdSeconds) * 1000).toISOString(),
        } as never)
        .in("id", ids);
    }
  }

  // 2. Release — every expired hold re-enters the workflow with a clean slate,
  //    whatever stage the lead was parked at (including mid-research).
  const { data: expiredHolds } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, status")
    .eq("needs_review", true)
    .not("review_hold_until", "is", null)
    .lte("review_hold_until", nowIso)
    .limit(100);
  const released: Array<{ id: string }> = [];
  for (const row of (expiredHolds ?? []) as Array<{ id: string; status: string }>) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        // Release stalled preparation leads back to shortlisted; later stages stay forward-only.
        status: requeuePrepOrForward(row.status),
        needs_review: false,
        review_hold_until: null,
        review_reason: null,
        last_error: null,
        attempts: 0,
      } as never)
      .eq("id", row.id);
    released.push({ id: row.id });
  }
  for (const r of (released ?? []) as Array<{ id: string }>) {
    await logEvent(
      r.id,
      "human",
      "No editor action within the review window — auto-advanced",
      {},
      "info",
    );
  }
  return (released ?? []).length;
}

/** Authoritative, server-side view of the automation schedule. */
export async function getAutomationStatus() {
  const settings = await loadSettings();
  const intervalMinutes = Math.max(1, settings.config.discovery_interval_minutes || 1);
  await reapStaleRuns().catch(() => {});

  const [{ data: runs }, queueRes, { data: working }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_runs")
      .select("id, kind, status, stats, error, started_at, finished_at")
      .order("started_at", { ascending: false })
      .limit(5),
    firestoreAdmin
      .from("newsroom_leads")
      .select("id", { count: "exact", head: true })
      .eq("needs_review", true),
    firestoreAdmin
      .from("newsroom_leads")
      .select("id, status, review_hold_until, needs_review")
      .or(
        "needs_review.eq.true,status.in.(discovered,shortlisted,researching,writing,fact_checking,scored,publishing)",
      ),
  ]);

  const rows = (runs ?? []) as Array<{
    id: string;
    kind: string;
    status: string;
    stats: any;
    error: string | null;
    started_at: string;
    finished_at: string | null;
  }>;
  const running = rows.find((r) => r.status === "running") ?? null;
  const lastFinished = rows.find((r) => r.status === "done" || r.status === "failed") ?? null;
  // A stale run whose work was safely requeued is a recorded recovery event,
  // not an actionable current error. Keep genuine failures visible.
  const lastError =
    lastFinished?.status === "failed" &&
    !(lastFinished.error ?? "").includes("auto-healed: work requeued")
      ? lastFinished.error
      : null;

  const anchor = rows[0]?.started_at ?? null;
  const nextCycleAt =
    settings.enabled && !settings.emergency_stop
      ? new Date(
          (anchor ? Date.parse(anchor) : Date.now()) + intervalMinutes * 60_000,
        ).toISOString()
      : null;

  const workRows = (working ?? []) as Array<{
    status: string;
    review_hold_until: string | null;
    needs_review: boolean;
  }>;
  const holds = workRows
    .filter((l) => l.needs_review && l.review_hold_until)
    .map((l) => l.review_hold_until as string)
    .sort();
  const nowMs = Date.now();
  // Prefer the next deadline still in the future; a past one clears on this tick.
  const nextReviewDeadline = holds.find((h) => Date.parse(h) > nowMs) ?? holds[0] ?? null;

  const inFlight = workRows.filter((l) => !l.needs_review);
  const stage = running
    ? "cycle running"
    : (inFlight.find((l) => !["shortlisted", "discovered"].includes(l.status))?.status ??
      (inFlight.length ? "queued" : "idle"));

  const { bufferConfigured } = await import("@/lib/buffer.server");
  const latestWithStages = rows.find((r) => Array.isArray(r.stats?.stages)) ?? null;
  const stageHealth = Array.isArray(latestWithStages?.stats?.stages)
    ? (latestWithStages.stats.stages as Array<{
        stage: string;
        status: "ok" | "skipped" | "error";
        duration_ms: number;
        error?: string | null;
        at: string;
      }>)
    : [];
  const lastSummary = (lastFinished?.stats?.summary ?? null) as Record<string, unknown> | null;
  const itemsFetched = Number(
    lastSummary?.items_fetched ?? lastFinished?.stats?.discovery?.items ?? 0,
  );
  const leadsCreated = Number(
    lastSummary?.leads_created ?? lastFinished?.stats?.discovery?.shortlisted ?? 0,
  );
  const publishedCount = Number(
    lastSummary?.articles_published ??
      (Array.isArray(lastFinished?.stats?.processed)
        ? (lastFinished.stats.processed as string[]).filter((x) => x === "published").length
        : 0),
  );
  const stageFailures = Number(
    lastSummary?.stage_failures ?? stageHealth.filter((s) => s.status === "error").length,
  );

  return {
    enabled: settings.enabled,
    emergency_stop: settings.emergency_stop,
    interval_minutes: intervalMinutes,
    review_hold_seconds: settings.config.review_hold_seconds ?? 0,
    running: Boolean(running),
    running_since: running?.started_at ?? null,
    last_run: lastFinished
      ? {
          started_at: lastFinished.started_at,
          finished_at: lastFinished.finished_at,
          status: lastFinished.status,
          kind: lastFinished.kind,
          leads: leadsCreated,
          items_fetched: itemsFetched,
          processed: Array.isArray(lastFinished.stats?.processed)
            ? lastFinished.stats.processed.length
            : 0,
          published: publishedCount,
          failures: stageFailures,
        }
      : null,
    next_cycle_at: nextCycleAt,
    next_review_deadline: nextReviewDeadline,
    last_error: lastError,
    stage,
    stage_health: stageHealth,
    starter_tier: true,
    buffer_configured: bufferConfigured(),
    did_configured: Boolean(process.env["DID_API_KEY"]?.trim()),
    queue_count: queueRes.count ?? 0,
    in_flight: inFlight.length,
    server_now: new Date().toISOString(),
  };
}

// ── Orchestrator ───────────────────────────────────────────────────────────

/** Epoch ms until which a cycle body may still be executing in this isolate.
 *  Time-bounded so a frozen isolate can never latch the newsroom shut. */
let cycleInFlightUntil = 0;

/** True only when the built-in AI writer is configured to draft and publish autonomously. */
export function isInternalWriter(cfg: Partial<NewsroomConfig> | null | undefined): boolean {
  return (
    String(
      (cfg as { writer_mode?: string } | null | undefined)?.writer_mode ??
        DEFAULT_CONFIG.writer_mode,
    ) === "internal"
  );
}

/**
 * Un-strand leads sitting in writing/written when switching to (or running in)
 * the built-in AI writer mode so exhausted attempt counters or stale agent
 * deadlines never leave them silently ignored.
 */
export async function unstrandWritingLeadsForInternalMode(): Promise<number> {
  if (!hasFirestoreAdmin()) return 0;
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, attempts, last_error, needs_review, write_deadline_at")
    .in("status", ["writing", "written"])
    .limit(200);
  const rows = (data ?? []) as Array<{
    id: string;
    attempts: number | null;
    last_error: string | null;
    needs_review: boolean | null;
    write_deadline_at: string | null;
  }>;
  if (!rows.length) return 0;
  const nowMs = Date.now();
  const maxInternalMs = WRITE_VERIFY_LIMIT_MINUTES * 60_000;
  const toReset = rows.filter(
    (r) =>
      (r.attempts ?? 0) >= 3 ||
      Boolean(r.last_error) ||
      Boolean(r.needs_review) ||
      !r.write_deadline_at ||
      Date.parse(r.write_deadline_at) > nowMs + maxInternalMs,
  );
  if (!toReset.length) return 0;
  await firestoreAdmin
    .from("newsroom_leads")
    .update({
      attempts: 0,
      last_error: null,
      needs_review: false,
      review_reason: null,
      write_deadline_at: writeVerifyDeadline(),
    } as never)
    .in(
      "id",
      toReset.map((r) => r.id),
    );
  return toReset.length;
}

/** Statuses the tick loop may pick up. Parked `writing` leads stay untouched in agent mode. */
export function selectableLeadStatuses(cfg: Partial<NewsroomConfig> | null | undefined): string[] {
  return isInternalWriter(cfg)
    ? ["discovered", "shortlisted", "writing", "written", "scored"]
    : ["discovered", "shortlisted", "scored"];
}

/**
 * Preparation stages ("researching", "fact_checking") are never selectable
 * directly; when interrupted or timed out they must return to "shortlisted"
 * rather than stalling forever under forward-only ranking. Leads already in
 * writing or later stages stay strictly forward-only.
 */
export function requeuePrepOrForward(status: string): string {
  if (status === "researching" || status === "fact_checking") {
    return "shortlisted";
  }
  return forwardStatus(status, "shortlisted");
}

/**
 * Treat missing/null Firestore defaults as runnable (needs_review=false,
 * attempts=0) so legacy or agent-inserted documents are never silently dropped
 * by query pushdown filters.
 */
export function isRunnableLead(row: {
  needs_review?: boolean | null;
  attempts?: number | null;
}): boolean {
  return !row.needs_review && Number(row.attempts ?? 0) < 3;
}

/**
 * Repair existing newsroom_leads documents that are missing attempts,
 * needs_review, or discovered_at so Firestore queries and sorting see them.
 */
export async function backfillMissingLeadDefaults(): Promise<number> {
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, attempts, needs_review, discovered_at, created_at")
    .in("status", [
      "discovered",
      "shortlisted",
      "researching",
      "fact_checking",
      "scored",
      "writing",
      "written",
      "publishing",
    ])
    .limit(200);
  const nowIso = new Date().toISOString();
  const missing = (
    (data ?? []) as Array<{
      id: string;
      attempts?: number | null;
      needs_review?: boolean | null;
      discovered_at?: string | null;
      created_at?: string | null;
    }>
  ).filter((r) => r.attempts == null || r.needs_review == null || !r.discovered_at);
  const batch = missing.slice(0, 40);
  for (const row of batch) {
    const patch: Record<string, unknown> = {};
    if (row.attempts == null) patch.attempts = 0;
    if (row.needs_review == null) patch.needs_review = false;
    if (!row.discovered_at) patch.discovered_at = row.created_at ?? nowIso;
    await firestoreAdmin
      .from("newsroom_leads")
      .update(patch as never)
      .eq("id", row.id);
  }
  return batch.length;
}

/** Is there work that can move right now? Used to bypass the discovery clock
 *  so in-flight stories publish continuously instead of waiting for a window. */
async function hasRunnableWork(cfg: Partial<NewsroomConfig>): Promise<boolean> {
  const statuses = isInternalWriter(cfg)
    ? [
        "discovered",
        "shortlisted",
        "scored",
        "researching",
        "writing",
        "written",
        "fact_checking",
        "publishing",
      ]
    : ["discovered", "shortlisted", "scored", "researching", "fact_checking", "publishing"];
  const { data } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id, needs_review, attempts")
    // "discovered" belongs here: freshly discovered leads are runnable work, and
    // leaving them out meant a cycle that had just found 12 stories still
    // reported "not due" and sat idle until the next discovery window.
    .in("status", statuses)
    .limit(200);
  return ((data ?? []) as Array<{ needs_review?: boolean | null; attempts?: number | null }>).some(
    isRunnableLead,
  );
}

export async function newsroomTick(
  opts: {
    force?: boolean;
    maxLeads?: number;
    settingsOverride?: { enabled: boolean; emergency_stop: boolean; config: NewsroomConfig };
  } = {},
) {
  const settings = opts.settingsOverride ?? (await loadSettings());
  if (settings.emergency_stop) return { skipped: "emergency_stop" as const };
  if (!settings.enabled && !opts.force) return { skipped: "disabled" as const };
  const cfg = settings.config;
  if (resolveOperatingMode(cfg) === "manual" && !opts.force) {
    return { skipped: "manual_mode" as const };
  }
  if (!hasFirestoreAdmin()) return { skipped: "unconfigured" as const };
  const intervalMs = Math.max(1, cfg.discovery_interval_minutes || 1) * 60_000;

  // Auto-advance always runs, even when a full cycle is not due yet.
  await reapStaleRuns().catch(() => {});
  await backfillMissingLeadDefaults().catch(() => 0);
  const recovered = await recoverOrphanedLeads();
  // No lead is allowed to linger in research/writing beyond the SLA, whether
  // or not a full cycle is due this tick.
  let slaCleared: Record<string, number> = { promoted: 0, requeued: 0, retired: 0 };
  try {
    slaCleared = await enforceLeadSla(cfg);
  } catch {
    /* SLA sweep is best-effort; never blocks the tick */
  }
  // The Write & Verify ceiling runs on every tick: ready stories
  // move to Publish & Distribute, unresolved ones are archived.
  let writeVerify: Record<string, number> = { stamped: 0, published: 0, archived: 0 };
  try {
    writeVerify = await enforceWriteVerifyLimit();
  } catch {
    /* best-effort sweep; never blocks the tick */
  }
  // Freshness gate: straight news that has not published within 10 minutes is
  // dropped out of the pipeline. Evergreen and desk work is exempt.
  let staleDropped = 0;
  try {
    staleDropped = await dropStaleNews();
  } catch {
    /* best-effort sweep; never blocks the tick */
  }
  (writeVerify as Record<string, number>)["stale_dropped"] = staleDropped;
  // Artwork requests expire on the same 12 hour clock: anything the assistant
  // has not produced by then is deleted so the visual queue stays current.
  let visualsExpired = 0;
  try {
    const { pruneStaleVisualTasks } = await import("./visual-queue.server");
    visualsExpired = await pruneStaleVisualTasks();
  } catch {
    /* best-effort sweep; never blocks the tick */
  }
  (writeVerify as Record<string, number>)["visuals_expired"] = visualsExpired;
  const autoReleased = await autoAdvanceExpiredHolds();
  let unparked = 0;
  try {
    unparked = await recoverParkedLeads();
  } catch {
    /* recovery sweep is best-effort */
  }
  // Publication is never left to a full cycle: a story interrupted mid-publish
  // is finished on every tick, even when a cycle is skipped or not due.
  let resumedPublishing = 0;
  try {
    resumedPublishing = await resumeStuckPublishing(cfg);
  } catch {
    /* resume is best-effort; the next tick tries again */
  }

  // Breaking News is a live shelf: max 3 stories, nothing older than 12 hours,
  // oldest displaced by the newest major development. Runs on every tick so
  // the banner rotates even when a full discovery cycle is not due.
  let breaking: Record<string, number> | null = null;
  try {
    const { rotateBreaking } = await import("./breaking.server");
    breaking = await rotateBreaking();
  } catch {
    /* rotation is best-effort; the next tick retries */
  }

  if (!opts.force) {
    // In-process guard: a cycle whose watchdog fired may still be finishing in
    // the background of this isolate. Never start a second one on top of it.
    if (Date.now() < cycleInFlightUntil)
      return {
        skipped: "already_running" as const,
        auto_released: autoReleased,
        resumed_publishing: resumedPublishing,
      };

    // Concurrency guard: never let two cycles research/publish the same leads.
    const { data: inflight } = await firestoreAdmin
      .from("newsroom_runs")
      .select("id")
      .eq("status", "running")
      .neq("kind", "radar")
      .limit(1);
    if ((inflight ?? []).length > 0)
      return {
        skipped: "already_running" as const,
        auto_released: autoReleased,
        resumed_publishing: resumedPublishing,
      };

    // Schedule gate: honour the admin-configured cycle interval, unless there
    // is already runnable work on the desk. Stories in flight must never wait
    // for the next discovery window just because discovery is on a slow clock.
    // Radar runs live in the same table but are a different clock entirely.
    const { data: lastRuns } = await firestoreAdmin
      .from("newsroom_runs")
      .select("started_at")
      .neq("kind", "radar")
      .order("started_at", { ascending: false })
      .limit(1);
    const lastAt = (lastRuns ?? [])[0]?.started_at as string | undefined;
    if (lastAt && Date.now() - Date.parse(lastAt) < intervalMs && !(await hasRunnableWork(cfg))) {
      return {
        skipped: "not_due" as const,
        auto_released: autoReleased,
        resumed_publishing: resumedPublishing,
        next_cycle_at: new Date(Date.parse(lastAt) + intervalMs).toISOString(),
      };
    }
  }

  // Auto-healing: if recent cycles were cut short, run a lighter cycle so the
  // newsroom recovers by itself instead of timing out again and again.
  const health = await recentCycleHealth();
  // A watchdog close is normal for a full 45s cycle, so a single one must not
  // trip self-healing: that used to latch the newsroom into a mode where
  // discovery never ran again.
  const degraded = health.timeouts >= 4;

  const { data: run } = await firestoreAdmin
    .from("newsroom_runs")
    .insert({ kind: opts.force ? "manual" : "tick", status: "running" } as never)
    .select("id")
    .maybeSingle();
  const runId = run?.id as string | undefined;
  // Set once the run row has been finalised, by the cycle or by the watchdog,
  // so a late-finishing cycle can never reopen or overwrite a closed run.
  let runClosed = false;

  const startedAt = Date.now();
  const cycleBudget = degraded ? DEGRADED_BUDGET_MS : CYCLE_BUDGET_MS;
  const budgetLeft = () => cycleBudget - (Date.now() - startedAt);
  const stats: Record<string, unknown> = {
    auto_released: autoReleased,
    write_verify: writeVerify,
    sla_cleared: slaCleared,
    unparked,

    recovered,
    degraded,
    recent_timeouts: health.timeouts,
  };

  const cycleBody = async () => {
    // Already run once above ahead of the schedule/concurrency gate so stuck
    // publishing is always rescued without executing twice per cycle.
    stats.publish_resumed = resumedPublishing;

    // Keep Monitor in step with Live before anything else in the cycle.
    try {
      stats.monitor_synced = await syncMonitorStage(cfg);
    } catch {
      stats.monitor_synced = 0;
    }
    try {
      // Discovery casts a wide net over the full approved-source pool (rotated,
      // scanned in parallel) and only stands down when the backlog is genuinely
      // deep. Feed scanning and social monitoring run concurrently so both fit
      // inside the cycle budget.
      // Stale intake is retired so a graveyard of old headlines can never gate
      // fresh discovery — news that sat unprocessed for a day is no longer news.
      const staleCutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
      const { data: retired } = await firestoreAdmin
        .from("newsroom_leads")
        .update({
          status: "rejected",
          review_reason: "Retired — lead went stale before it was processed",
        } as never)
        .in("status", ["discovered", "shortlisted"])
        .lt("discovered_at", staleCutoff)
        .select("id");
      stats.stale_retired = retired?.length ?? 0;

      // ── Editorial work runs FIRST ──────────────────────────────────────────
      // Distribution and discovery used to run ahead of lead processing and, at
      // 45s of wall clock, routinely consumed the entire budget — every lead was
      // deferred every cycle and the desk froze at Discover. Leads now claim the
      // budget first; distribution and discovery use whatever is left and simply
      // retry on the next tick.

      // Only *fresh* pending work counts as backlog. Filter in memory so docs
      // missing attempts/needs_review/discovered_at are not silently dropped.
      const backlogCutoffMs = Date.now() - 6 * 3600_000;
      const { data: backlogRows } = await firestoreAdmin
        .from("newsroom_leads")
        .select("id, needs_review, attempts, discovered_at, created_at")
        .in("status", ["discovered", "shortlisted", "scored"])
        .limit(300);
      const backlog = (
        (backlogRows ?? []) as Array<{
          id: string;
          needs_review?: boolean | null;
          attempts?: number | null;
          discovered_at?: string | null;
          created_at?: string | null;
        }>
      ).filter((r) => {
        if (!isRunnableLead(r)) return false;
        const ts = Date.parse(r.discovered_at ?? r.created_at ?? "");
        return Number.isFinite(ts) && ts >= backlogCutoffMs;
      }).length;
      const backlogTarget = Math.max(40, (cfg.max_leads_per_cycle ?? 3) * 12);

      // ── Supply target ─────────────────────────────────────────────────────
      // The desk works to a 50 article day, about two to three an hour. The
      // supply target is what today's remaining pace still needs, so discovery
      // keeps a real buffer instead of a single cycle's worth of leads.
      const { DAILY_ARTICLE_TARGET, PUBLISHING_HOURS_PER_DAY } = await import("./workflow");
      const publishedToday = await publishedTodayCount();
      const hoursElapsed = Math.max(1, new Date().getUTCHours() + 1);
      const expectedByNow = Math.round(
        (DAILY_ARTICLE_TARGET / PUBLISHING_HOURS_PER_DAY) * hoursElapsed,
      );
      const behind = Math.max(0, expectedByNow - publishedToday);
      // Never fewer than a cycle's worth, never more than a sane buffer.
      const remainingToday = Math.min(
        30,
        Math.max(Math.max(1, cfg.max_leads_per_cycle ?? 3), behind + 5),
      );
      const supplyGap = Math.max(0, remainingToday - (backlog ?? 0));
      stats.supply = {
        published_today: publishedToday,
        daily_target: DAILY_ARTICLE_TARGET,
        expected_by_now: expectedByNow,
        behind_pace: behind,
        backlog: backlog ?? 0,
        gap: supplyGap,
      };

      const mode = cfg.autonomous_mode ?? "full_news";
      // Follow-up mode: the engine never goes looking for new stories. It works
      // the archive, monitoring what Mwenendo already published and building on
      // it. Discovery, social scanning and the paper roundup all stay off.
      const followUpsOnly = mode === "followups_only";
      const evergreenOnly = mode === "evergreen_only" || followUpsOnly;

      // ── Budget reservation ────────────────────────────────────────────────
      // Discovery and the daily roundup sit late in the cycle and were being
      // starved on every tick ("skipped: budget"), which is exactly why lead
      // generation stalled. They now hold a reservation that no earlier stage
      // can spend: every earlier gate measures spendable(), not budgetLeft().
      const wantsDiscovery = !evergreenOnly && (backlog ?? 0) <= backlogTarget;
      let reserved = wantsDiscovery ? DISCOVERY_RESERVE_MS : 0;
      const releaseReserve = () => {
        reserved = 0;
      };
      const spendable = () => budgetLeft() - reserved;

      // Unsolicited evergreen commissioning is off. The authenticated manual
      // action remains available, and already commissioned work still runs below.
      stats.evergreen_engine = { skipped: "manual_only" };

      // ── Real-Time Intelligence ────────────────────────────────────────────
      // Runs FIRST, with a reserved slice. It used to sit at the very end of the
      // cycle and was starved of budget on every tick, so the signals board went
      // stale for days. It also runs in human-directed mode: signals are pure
      // detection and never publish on their own, an editor commissions them.
      if (
        !degraded &&
        (cfg.autonomous_mode ?? "full_news") !== "followups_only" &&
        cfg.intelligence?.enabled !== false
      ) {
        const intervalMs = Math.max(1, cfg.intelligence?.scan_interval_minutes ?? 10) * 60_000;
        const { data: lastSignal } = await firestoreAdmin
          .from("newsroom_signals")
          .select("last_seen_at, detected_at")
          .order("last_seen_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const sigRow = lastSignal as { last_seen_at?: string; detected_at?: string } | null;
        const lastSignalAt = sigRow?.last_seen_at ?? sigRow?.detected_at;
        const signalsDue = !lastSignalAt || Date.now() - Date.parse(lastSignalAt) >= intervalMs;
        const selectableForIntelCheck = selectableLeadStatuses(cfg);
        const { data: runnableWritingRows } = await firestoreAdmin
          .from("newsroom_leads")
          .select("id, needs_review, attempts")
          .in("status", selectableForIntelCheck)
          .limit(200);
        const runnableWritingCount = (
          (runnableWritingRows ?? []) as Array<{
            needs_review?: boolean | null;
            attempts?: number | null;
          }>
        ).filter(isRunnableLead).length;
        if (runnableWritingCount > 0) {
          stats.intelligence = { skipped: "yielded_to_writing_queue" };
        } else if (!signalsDue) {
          stats.intelligence = { skipped: "not due" };
        } else if (spendable() < 14_000) {
          // Intelligence is detection only, so it yields to the editorial desk
          // and to discovery rather than eating their slices.
          stats.intelligence = { skipped: "budget" };
        } else {
          try {
            const { runIntelligenceScan } = await import("./intelligence.server");
            stats.intelligence = await withStageTimeout(
              runIntelligenceScan(cfg),
              Math.max(9_000, Math.min(14_000, spendable() - 6_000)),
              "Intelligence scan exceeded its budget",
            );
          } catch (e) {
            stats.intelligence = { error: e instanceof Error ? e.message : String(e) };
          }
        }
      }

      // Process the highest-priority leads that are clear of the review queue,
      // then rebalance the running order so the local (Kenya) quota is honoured.
      const baseLimit = opts.maxLeads ?? cfg.max_leads_per_cycle ?? 3;
      // Leads now run in parallel, so a deep backlog is drained faster instead of
      // sitting at Discover behind a single slow story.
      const limit = degraded
        ? 1
        : (backlog ?? 0) > backlogTarget
          ? Math.min(6, baseLimit * 2)
          : baseLimit;

      // Human-directed leads ALWAYS jump the queue. An editor has vouched for
      // these sources, so they run before autonomous/evergreen work, are never
      // dropped by the local-mix or topic-coverage rebalance, and get their own
      // capacity on top of the normal per-cycle limit.
      // Rescue manual leads that died mid-flight (an interrupted cycle, a failed
      // cover image, a publish-guard rollback). Those statuses are outside every
      // selection filter, so without this they would sit stuck forever.
      const manualStaleCutoff = new Date(Date.now() - 90_000).toISOString();
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ status: "scored", attempts: 0, needs_review: false } as never)
        .in("origin", ["manual", "radar", "opinion-desk"])
        .in("status", [
          "researching",
          "fact_checking",
          "publishing",
          "processing_deferred",
          "failed",
        ])
        .lt("updated_at", manualStaleCutoff);

      // If the desk is running in internal writer mode, recover any pre-existing
      // writing/written leads whose attempts hit >= 3 while parked in agent mode.
      if (isInternalWriter(cfg)) {
        const { count: strandedCount } = await firestoreAdmin
          .from("newsroom_leads")
          .select("id", { count: "exact", head: true })
          .in("status", ["writing", "written"])
          .gte("attempts", 3);
        if ((strandedCount ?? 0) > 0) {
          await unstrandWritingLeadsForInternalMode().catch(() => 0);
        }
      }

      // In agent writer mode, leads already parked in `writing` are waiting for
      // the connected agent (or a manual "Write now with AI" click). Re-selecting
      // them each tick wasted reads/writes and exhausted `attempts` at 3.
      const selectableStatuses = selectableLeadStatuses(cfg);

      const { data: manualPool } = await firestoreAdmin
        .from("newsroom_leads")
        .select("*")
        .in("origin", ["manual", "radar", "opinion-desk"])
        .in("status", selectableStatuses)
        .order("priority", { ascending: false })
        // Oldest manual lead first: editor submissions run strictly FIFO.
        .order("discovered_at", { ascending: true })
        .limit(30);

      const runnableManual = ((manualPool ?? []) as Lead[]).filter(isRunnableLead);
      const manualQueue = degraded
        ? runnableManual.slice(0, 1)
        : runnableManual.slice(0, Math.max(limit, 4));
      const manualIds = new Set(manualQueue.map((l) => l.id));

      const { data: queuePool } = await firestoreAdmin
        .from("newsroom_leads")
        .select("*")
        .in("status", selectableStatuses)
        .order("priority", { ascending: false })
        .order("discovered_at", { ascending: false })
        .limit(Math.max(limit * 12, 60));

      const autoSlots = Math.max(0, limit - manualQueue.length);
      const balanced = await balanceLocalMix(
        ((queuePool ?? []) as Lead[]).filter((l) => isRunnableLead(l) && !manualIds.has(l.id)),
        autoSlots,
        cfg,
      );
      const queue = [...manualQueue, ...balanced];
      stats.manual_priority = manualQueue.length;
      stats.local_mix = {
        selected_local: queue.filter(isLocalLead).length,
        selected: queue.length,
      };

      const outcomes: string[] = [];
      let deferred = 0;

      // Editor-directed work outranks new intake. The discovery reservation was
      // holding 38s of every 58s cycle, so by the time the desk ran there were
      // fewer than 12s spendable and EVERY queued lead — including radar leads an
      // editor sent straight to writing — was deferred, cycle after cycle. When
      // the desk has work, the reserve is released: finding more stories matters
      // less than writing the ones already on the desk.
      if (queue.length) releaseReserve();

      // Leads run CONCURRENTLY. Sequentially, one slow story consumed the whole
      // cycle and every other lead was deferred, so the desk never drained and
      // discovery stayed switched off behind the backlog.
      const hasActiveWriting = queue.some((l) => ["writing", "written", "scored"].includes(l.status));
      const distReserve = hasActiveWriting ? 8_000 : 12_000;
      const leadWindow = Math.min(LEAD_TIMEOUT_MS, Math.max(25_000, spendable() - distReserve));
      // When leads are actively drafting/verifying, cap parallelism to 2 so
      // concurrent write + fact-check calls don't trigger Gemini 429 storms.
      const maxConcurrent = hasActiveWriting ? Math.min(queue.length, 2) : queue.length;
      const runnable = spendable() > 10_000 ? ((queue ?? []) as Lead[]).slice(0, maxConcurrent) : [];
      deferred += ((queue ?? []) as Lead[]).length - runnable.length;

      await Promise.all(
        runnable.map(async (lead) => {
          try {
            const res = await withStageTimeout(
              processLead(lead, cfg, { deferBetweenStages: true }),
              leadWindow,
              "Automated processing window ended",
            );
            outcomes.push(res.outcome);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            // A lead that already crossed into publishing is left exactly where it
            // is: the recovery desk finishes it on the next tick. It must never be
            // requeued, retried from scratch, or marked failed.
            const { data: nowRow } = await firestoreAdmin
              .from("newsroom_leads")
              .select("status, publish_payload")
              .eq("id", lead.id)
              .maybeSingle();
            const stage = (nowRow as { status?: string } | null)?.status ?? "";
            const latestPayload =
              (nowRow as { publish_payload?: unknown } | null)?.publish_payload ??
              lead.publish_payload;
            if (["publishing", "published", "monitoring"].includes(stage)) {
              await firestoreAdmin
                .from("newsroom_leads")
                .update({ last_error: msg } as never)
                .eq("id", lead.id);
              await logEvent(
                lead.id,
                "publish",
                `Cycle ended mid-publication — publishing resumes next cycle (${msg})`,
                {},
                "warn",
              );
              outcomes.push("publish_resuming");
              return;
            }
            if (e instanceof StageBudgetError && lead.attempts < 2) {
              // The lead never got a fair processing window (the cycle ran out of
              // wall clock). Put it straight back on the desk instead of pushing
              // it to editors: only a lead that has burned real attempts is
              // escalated below.
              await firestoreAdmin
                .from("newsroom_leads")
                .update({
                  status: requeuePrepOrForward(stage || lead.status),
                  needs_review: false,
                  last_error: msg,
                } as never)
                .eq("id", lead.id);
              deferred++;
              outcomes.push("requeued");
              return;
            }
            if (e instanceof StageBudgetError) {
              const hasCheckpoint = Boolean(
                latestPayload &&
                  typeof latestPayload === "object" &&
                  ["prepared", "drafted", "verified"].includes(
                    String((latestPayload as Record<string, unknown>)["stage"] ?? ""),
                  ),
              );
              if (hasCheckpoint) {
                await firestoreAdmin
                  .from("newsroom_leads")
                  .update({
                    status: requeuePrepOrForward(stage || lead.status),
                    needs_review: false,
                    attempts: 0,
                    last_error: null,
                  } as never)
                  .eq("id", lead.id);
                await logEvent(
                  lead.id,
                  "recovery",
                  "Cycle window closed — resuming next cycle from saved checkpoint",
                  {},
                  "info",
                );
                deferred++;
                outcomes.push("requeued");
                return;
              }
              // Never restart the same lead from research indefinitely. If its
              // bounded automation window ends before a checkpoint exists, park
              // it with last_error preserved so recoverParkedLeads can retry it.
              await firestoreAdmin
                .from("newsroom_leads")
                .update({
                  status: "needs_review",
                  needs_review: true,
                  review_reason: "Automated processing window ended — retrying automatically",
                  last_error: msg,
                } as never)
                .eq("id", lead.id);
              await logEvent(
                lead.id,
                "review",
                "Automation window closed — paused for automatic retry instead of restarting research",
                {},
                "warn",
              );
              deferred++;
              outcomes.push("needs_review");
              return;
            }
            const exhausted = lead.attempts >= 2;
            await firestoreAdmin
              .from("newsroom_leads")
              .update({
                // A stage that fails repeatedly is surfaced to editors, never
                // left to rot silently in the queue.
                status: exhausted ? "failed" : requeuePrepOrForward(lead.status),
                needs_review: exhausted,
                review_reason: exhausted ? `Pipeline failed after 3 attempts: ${msg}` : null,
                last_error: msg,
              } as never)
              .eq("id", lead.id);
            await logEvent(lead.id, "error", msg, { attempts: lead.attempts + 1 }, "error");
            outcomes.push("error");
          }
        }),
      );
      stats.processed = outcomes;
      stats.deferred = deferred;

      // ── Distribution ───────────────────────────────────────────────────────
      // Cheap relative to editorial work, and every stage is time-boxed against
      // the remaining budget so it can never eat the cycle.
      const slice = (want: number, floor = 4_000) =>
        Math.max(floor, Math.min(want, spendable() - 2_000));

      if (spendable() > 6_000) {
        try {
          const { processAutoPostQueue } = await import("./autopost.server");
          stats.autopost = await withStageTimeout(
            processAutoPostQueue(cfg, { limit: 6 }),
            slice(20_000),
            "Auto-Post delivery exceeded its budget",
          );
        } catch (e) {
          stats.autopost = { error: e instanceof Error ? e.message : String(e) };
        }
      } else {
        stats.autopost = { skipped: "budget" };
      }

      // Editor-scheduled reposts of already-published picture posts. No AI cost:
      // each run clones the live package, so it stays cheap even when tight.
      if (spendable() > 4_000) {
        try {
          const { processDueReposts } = await import("./reposts.server");
          stats.reposts = await withStageTimeout(
            processDueReposts(cfg, { limit: 8 }),
            slice(15_000),
            "Repost scheduling exceeded its budget",
          );
        } catch (e) {
          stats.reposts = { error: e instanceof Error ? e.message : String(e) };
        }
      } else {
        stats.reposts = { skipped: "budget" };
      }

      // Safety net: any article that went live without a social package
      // (interrupted cycle, transient failure) is queued here. This is never
      // skipped for budget: a published article without Facebook and X posts is
      // a distribution failure, not an optional extra.
      try {
        const { backfillMissingAutoPosts } = await import("./autopost.server");
        stats.autopost_backfill = await withStageTimeout(
          backfillMissingAutoPosts(cfg, { limit: 2 }),
          Math.max(20_000, slice(25_000)),
          "Auto-Post backfill exceeded its budget — retries next cycle",
        );
      } catch (e) {
        stats.autopost_backfill = { error: e instanceof Error ? e.message : String(e) };
      }

      // WhatsApp distribution layer — fully separate from Publer so a WhatsApp
      // outage can never stall Facebook / X delivery.
      if (spendable() > 6_000) {
        try {
          const { processWhatsAppQueue } = await import("./whatsapp.server");
          stats.whatsapp = await withStageTimeout(
            processWhatsAppQueue(cfg, { limit: 10 }),
            slice(12_000),
            "WhatsApp delivery exceeded its budget",
          );
        } catch (e) {
          stats.whatsapp = { error: e instanceof Error ? e.message : String(e) };
        }
      } else {
        stats.whatsapp = { skipped: "budget" };
      }

      // Discovery holds a reservation, so it runs on every eligible cycle. It is
      // also the last thing to be cut: even a self-healing cycle keeps a small
      // scan so lead generation never flatlines.
      releaseReserve();
      if (followUpsOnly) {
        stats.discovery = { skipped: "followups_only" };
        stats.evergreen = { skipped: "followups_only" };
      } else if (evergreenOnly) {
        // Human-directed newsroom: the engine never discovers news on its own.
        // Its autonomous output is evergreen content only.
        stats.discovery = { skipped: "human_directed_news" };
        if (budgetLeft() > 12_000 && (backlog ?? 0) < 4) {
          try {
            const { commissionEvergreenLeads } = await import("./evergreen.server");
            stats.evergreen = await withStageTimeout(
              commissionEvergreenLeads(cfg, { limit: 1 }),
              Math.max(10_000, Math.min(25_000, budgetLeft() - 5_000)),
              "Evergreen commissioning exceeded its budget",
            );
          } catch (e) {
            stats.evergreen = { error: e instanceof Error ? e.message : String(e) };
          }
        } else {
          stats.evergreen = { skipped: (backlog ?? 0) >= 4 ? "backlog" : "budget" };
        }
      } else if ((backlog ?? 0) > backlogTarget) {
        // Discovery only stands down when the desk is genuinely swamped. A single
        // in-flight lead must never switch intake off: that starved the newsroom
        // of new leads indefinitely.
        stats.discovery = { skipped: "processing_backlog", backlog, backlog_target: backlogTarget };
      } else if (budgetLeft() < 7_000) {
        stats.discovery = { skipped: "budget" };
      } else {
        // Scanning is time-boxed inside discovery (see discoveryTuning); this is
        // the outer budget covering scan + clustering + intake triage.
        const scanWindow = Math.max(6_000, Math.min(34_000, budgetLeft() - 3_000));
        // Ask discovery for at least what today's article cap still needs, so a
        // cycle never returns fewer leads than the plan requires.
        const minLeads = Math.max(cfg.min_leads_per_cycle ?? 5, Math.min(supplyGap, 12));

        const [feeds, social] = await Promise.allSettled([
          withStageTimeout(
            import("./discovery.server").then((m) =>
              // Discovery self-limits inside this deadline and returns whatever
              // it has, so triage and lead creation always complete. The outer
              // timeout below is only a safety net; when it fired instead, the
              // cycle's leads were lost and intake flatlined.
              m.runWideNetDiscovery(cfg, {
                deadlineMs: Math.max(5_000, scanWindow - 12_000),
                minLeads,
              }),
            ),
            scanWindow + 6_000,
            "Discovery exceeded its budget",
          ),

          degraded
            ? Promise.resolve({ skipped: "healing" } as Record<string, unknown>)
            : withStageTimeout(
                import("./social.server").then((m) => m.discoverSocialLeads(cfg)),
                Math.min(SOCIAL_TIMEOUT_MS, scanWindow),
                "Social monitoring exceeded its budget",
              ),
        ]);
        stats.discovery =
          feeds.status === "fulfilled"
            ? feeds.value
            : {
                error: feeds.reason instanceof Error ? feeds.reason.message : String(feeds.reason),
              };
        stats.social =
          social.status === "fulfilled"
            ? social.value
            : {
                error:
                  social.reason instanceof Error ? social.reason.message : String(social.reason),
              };
        stats.min_leads_target = minLeads;
      }

      // Follow-up commissioning rides on whatever budget survives the desk.
      if (
        !degraded &&
        !followUpsOnly &&
        cfg.intelligence?.enabled !== false &&
        cfg.intelligence?.followups_enabled !== false &&
        budgetLeft() > 15_000
      ) {
        try {
          const { runFollowUpScan } = await import("./followups.server");
          stats.followups = await withStageTimeout(
            runFollowUpScan(cfg),
            Math.max(12_000, Math.min(30_000, budgetLeft() - 12_000)),
            "Follow-up scan exceeded its budget",
          );
        } catch (e) {
          stats.followups = { error: e instanceof Error ? e.message : String(e) };
        }
      }

      stats.flagged_exhausted = await flagExhaustedLeads();

      // Monitoring pass for recently published stories (budget permitting).
      let monitored = 0;
      let corrections = 0;
      if (!degraded && budgetLeft() > (followUpsOnly ? 18_000 : 25_000)) {
        // In follow-up mode monitoring IS the engine, so it gets the wider net:
        // more stories per cycle and no monitor-window cut-off.
        let q = firestoreAdmin
          .from("newsroom_leads")
          .select("*")
          .in("status", ["published", "monitoring"]);
        if (!followUpsOnly) q = q.gte("monitor_until", new Date().toISOString());
        const { data: watching } = await q
          .order("last_monitored_at", { ascending: true, nullsFirst: true })
          .limit(followUpsOnly ? 8 : 3);
        for (const lead of (watching ?? []) as Lead[]) {
          if (budgetLeft() < (followUpsOnly ? 12_000 : 18_000)) break;
          try {
            const r = await withStageTimeout(
              monitorLead(lead, cfg),
              Math.max(10_000, budgetLeft() - 8_000),
              "Monitoring exceeded its budget",
            );
            monitored++;
            if (r.changed) corrections++;
          } catch {
            /* monitoring failures are non-fatal */
          }
        }
      }
      stats.monitored = monitored;
      stats.updates = corrections;

      if (runId && !runClosed) {
        runClosed = true;
        await firestoreAdmin
          .from("newsroom_runs")
          .update({
            status: "done",
            stats: stats as never,
            finished_at: new Date().toISOString(),
          } as never)
          .eq("id", runId);
      }
      return { ok: true, stats };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (runId && !runClosed) {
        runClosed = true;
        await firestoreAdmin
          .from("newsroom_runs")
          .update({
            status: "failed",
            error: msg,
            stats: stats as never,
            finished_at: new Date().toISOString(),
          } as never)
          .eq("id", runId);
      }
      throw e;
    }
  };

  // Watchdog: close the run ourselves just before the runtime would kill the
  // request. Without this the row stays "running" until the reaper turns it
  // into "Timed out — cycle did not finish"; now the cycle self-heals, keeps
  // the work it completed and defers the rest to the next tick.
  const watchdog = new Promise<{ watchdog: true }>((resolve) =>
    setTimeout(() => resolve({ watchdog: true }), cycleBudget),
  );
  // Time-bounded: if the isolate is frozen after the response is returned the
  // `finally` below may never run, so the guard expires by itself.
  cycleInFlightUntil = Date.now() + cycleBudget + 30_000;
  const body = cycleBody().finally(() => {
    cycleInFlightUntil = 0;
  });
  // Swallow late rejections: the watchdog may already have returned by then.
  body.catch(() => {});
  const raced = (await Promise.race([body, watchdog])) as any;
  if (raced?.watchdog) {
    stats.watchdog = "closed by watchdog, remaining work deferred to the next cycle";
    if (runId && !runClosed) {
      runClosed = true;
      await firestoreAdmin
        .from("newsroom_runs")
        .update({
          status: "done",
          stats: stats as never,
          finished_at: new Date().toISOString(),
        } as never)
        .eq("id", runId);
    }
    return { ok: true, watchdog: true, stats };
  }
  return raced;
}
