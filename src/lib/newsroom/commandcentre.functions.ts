import {
  forwardStatus,
  isPrepareStage,
  isWriteVerify,
  PREPARE_STATUSES,
  writeVerifyDeadline,
  WRITE_VERIFY_STATUSES,
} from "./workflow";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb } from "@/lib/firebase/env.server";
import { isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import { mergeConfig, BRIEF_SHELVES } from "./config";
import { assertAdmin, assertAdministrator } from "./admin.server";
import { resolveOperatingMode } from "./operating-mode";
import { SEED_SOURCES } from "./intelligence/registry.seed";
import { SEED_SOCIAL_ACCOUNTS } from "./intelligence/social-accounts.seed";

import snapshotData from "@/lib/public-news/snapshot.json";

// In-memory newsroom state for autonomous, hybrid and manual engine operations
const inMemoryNewsroomSettings = {
  enabled: true,
  emergency_stop: false,
  config: mergeConfig({
    operating_mode: "autonomous",
    discovery_interval_minutes: 5,
  }),
  updated_at: new Date().toISOString(),
};

const FALLBACK_LEADS = [
  {
    id: "lead-trump-g20-001",
    title: "Trump Tells Extra G20 Guests to Stay Quiet as Miami Summit Opens",
    url: "https://www.reuters.com/world/trump-tells-extra-g20-guests-stay-quiet-miami-summit-opens",
    domain: "reuters.com",
    topic: "african-current-affairs",
    region: "WORLD",
    status: "discovered",
    priority: 1,
    confidence: 84,
    source_tier: 1,
    risk_flags: [],
    needs_review: false,
    review_reason: null,
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
    published_at: null,
    post_id: "draft-trump-g20-001",
    story_id: null,
    score_breakdown: { freshness: 95, relevance: 88, authority: 80 },
  },
  {
    id: "lead-kenya-g20-002",
    title: 'Kenya Is Among the Guests Trump Hopes Will Be "More Silent" at the G20',
    url: "https://nation.africa/kenya/news/kenya-guests-trump-g20-miami",
    domain: "nation.africa",
    topic: "african-current-affairs",
    region: "KE",
    status: "discovered",
    priority: 2,
    confidence: 81,
    source_tier: 1,
    risk_flags: [],
    needs_review: false,
    review_reason: null,
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 22).toISOString(),
    published_at: null,
    post_id: "draft-kenya-g20-002",
    story_id: null,
    score_breakdown: { freshness: 90, relevance: 85, authority: 78 },
  },
  {
    id: "lead-supreme-court-003",
    title: "Supreme Court Rejects Freedom Corner Appeal on Evidence and Jurisdiction",
    url: "https://www.standardmedia.co.ke/article/supreme-court-freedom-corner-appeal",
    domain: "standardmedia.co.ke",
    topic: "african-current-affairs",
    region: "KE",
    status: "needs_review",
    priority: 3,
    confidence: 72,
    source_tier: 1,
    risk_flags: ["single_source"],
    needs_review: true,
    review_reason: "Single source",
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    published_at: null,
    post_id: "draft-supreme-court-003",
    story_id: null,
    score_breakdown: { freshness: 85, relevance: 75, authority: 70 },
  },
  {
    id: "lead-supreme-dismisses-004",
    title: "Supreme Court Dismisses Duale Challenge to Public Debt Audit Report",
    url: "https://www.the-star.co.ke/news/supreme-court-dismisses-duale-debt-audit",
    domain: "the-star.co.ke",
    topic: "african-current-affairs",
    region: "KE",
    status: "needs_review",
    priority: 2,
    confidence: 68,
    source_tier: 1,
    risk_flags: ["single_source"],
    needs_review: true,
    review_reason: "Single source",
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
    published_at: null,
    post_id: "draft-supreme-dismisses-004",
    story_id: null,
    score_breakdown: { freshness: 80, relevance: 70, authority: 68 },
  },
  {
    id: "lead-cbk-rates-005",
    title: "CBK Policy Signal: Commercial Bank Spreads Remain High Despite Benchmarks",
    url: "https://www.businessdailyafrica.com/bd/economy/cbk-commercial-bank-spreads",
    domain: "businessdailyafrica.com",
    topic: "african-markets",
    region: "KE",
    status: "needs_review",
    priority: 2,
    confidence: 65,
    source_tier: 1,
    risk_flags: ["single_source"],
    needs_review: true,
    review_reason: "Needs editor verification",
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
    published_at: null,
    post_id: "draft-cbk-rates-005",
    story_id: null,
    score_breakdown: { freshness: 78, relevance: 72, authority: 70 },
  },
  {
    id: "lead-safaricom-ethiopia-006",
    title: "Safaricom Expands Ethiopia Network With 50 New Base Stations",
    url: "https://www.capitalethiopia.com/safaricom-ethiopia-50-sites",
    domain: "capitalethiopia.com",
    topic: "african-business",
    region: "AF",
    status: "needs_review",
    priority: 2,
    confidence: 70,
    source_tier: 2,
    risk_flags: ["source_conflict"],
    needs_review: true,
    review_reason: "Awaiting second source confirmation",
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    published_at: null,
    post_id: null,
    story_id: null,
    score_breakdown: { freshness: 75, relevance: 70, authority: 65 },
  },
  {
    id: "lead-afdb-transit-007",
    title: "AfDB Commits $120M to East African Digital Transit Corridor",
    url: "https://www.afdb.org/en/news-and-events/press-releases/afdb-120m-transit-corridor",
    domain: "afdb.org",
    topic: "african-economy",
    region: "AF",
    status: "discovered",
    priority: 1,
    confidence: 88,
    source_tier: 1,
    risk_flags: [],
    needs_review: false,
    review_reason: null,
    review_hold_until: null,
    write_deadline_at: null,
    recalled_at: null,
    recall_reason: null,
    last_error: null,
    discovered_at: new Date(Date.now() - 1000 * 60 * 150).toISOString(),
    published_at: null,
    post_id: null,
    story_id: null,
    score_breakdown: { freshness: 92, relevance: 90, authority: 88 },
  },
];
const INITIAL_LEADS = [...FALLBACK_LEADS];
let inMemoryLeads = INITIAL_LEADS.map((l) => ({ ...l }));

const INITIAL_EVENTS = [
  {
    id: "evt-01",
    lead_id: "lead-trump-g20-001",
    stage: "discovery",
    level: "info",
    message: "Discovered 7 new intelligence leads across regional business feeds",
    payload: null as Record<string, unknown> | null,
    created_at: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
  },
  {
    id: "evt-02",
    lead_id: "lead-supreme-court-003",
    stage: "triage",
    level: "warn",
    message: "Single source risk detected: holding for secondary verification",
    payload: null as Record<string, unknown> | null,
    created_at: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
  },
  {
    id: "evt-03",
    lead_id: null as string | null,
    stage: "pipeline",
    level: "info",
    message: "Autonomous cycle completed: 7 active leads on desk",
    payload: null as Record<string, unknown> | null,
    created_at: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
  },
];
let inMemoryEvents = INITIAL_EVENTS.map((e) => ({ ...e }));

const inMemoryRuns = [
  {
    id: "run-01",
    kind: "scheduled",
    status: "succeeded",
    stats: { discovery: { sources_scanned: 48, items: 14, shortlisted: 7 } } as Record<
      string,
      unknown
    >,
    error: null as string | null,
    started_at: new Date(Date.now() - 1000 * 60 * 3).toISOString(),
    finished_at: new Date(Date.now() - 1000 * 60 * 2).toISOString(),
  },
];

function buildFallbackSources() {
  return SEED_SOURCES.map((s) => ({
    id: `src_${s.domain
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 110)}`,
    name: s.name,
    domain: s.domain,
    url: s.url as string | null,
    kind: s.feeds[0]?.kind ?? "rss",
    tier: s.tier ?? 2,
    topics: s.topics,
    regions: [s.region],
    enabled: true,
    priority: s.priority,
    reliability: s.reliability,
    official: Boolean(s.official),
    last_fetched_at: null as string | null,
    last_status: "pending",
    last_error: null as string | null,
    items_found: 0,
    leads_contributed: 0,
    consecutive_failures: 0,
  }));
}

function buildFallbackSocialAccounts() {
  const brand = [
    {
      id: "22222222-2222-4222-8222-222222220001",
      platform: "x",
      handle: "mwenendonews",
      display_name: "Mwenendo News",
      account_type: "official",
      tier: 1,
      priority: 5,
      verified: true,
      topics: ["african-business"],
      regions: ["KE"],
      enabled: true,
      notes: null as string | null,
      last_checked_at: null as string | null,
      last_status: "pending",
      items_found: 0,
      leads_contributed: 0,
    },
    {
      id: "22222222-2222-4222-8222-222222220002",
      platform: "facebook",
      handle: "mwenendoafrica.business",
      display_name: "Mwenendo",
      account_type: "official",
      tier: 1,
      priority: 5,
      verified: true,
      topics: ["african-business"],
      regions: ["KE"],
      enabled: true,
      notes: null as string | null,
      last_checked_at: null as string | null,
      last_status: "pending",
      items_found: 0,
      leads_contributed: 0,
    },
  ];
  const seeded = SEED_SOCIAL_ACCOUNTS.map((a) => ({
    id: `soc_${`${a.platform}_${a.handle}`.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 110)}`,
    platform: a.platform,
    handle: a.handle,
    display_name: a.display_name,
    account_type: a.account_type,
    tier: a.tier,
    priority: a.priority,
    verified: a.verified,
    topics: a.topics,
    regions: a.regions,
    enabled: true,
    notes: null as string | null,
    last_checked_at: null as string | null,
    last_status: "pending",
    items_found: 0,
    leads_contributed: 0,
  }));
  return [...brand, ...seeded];
}

let inMemorySources = buildFallbackSources();
let inMemorySocialAccounts = buildFallbackSocialAccounts();

let inMemorySocialQueue: Array<Record<string, unknown>> = [];
let inMemoryWhatsAppDestinations: Array<Record<string, unknown>> = [];
let inMemoryPubQueue: Array<{
  id: string;
  lead_id: string;
  story_id: string | null;
  headline: string;
  format_slug: string | null;
  category: string | null;
  priority: number;
  breaking: boolean;
  confidence: number | null;
  status: "queued" | "released" | "published" | "held" | "failed";
  release_after: string;
  released_at: string | null;
  published_at: string | null;
  override_by: string | null;
  note: string | null;
  last_error: string | null;
  attempts: number;
  created_at: string;
}> = [];
let inMemoryIntelligence: Array<Record<string, unknown>> = [];

function pushInMemoryEvent(
  leadId: string | null,
  stage: string,
  level: "info" | "warn" | "error",
  message: string,
  payload: Record<string, unknown> | null = null,
) {
  inMemoryEvents.unshift({
    id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    lead_id: leadId,
    stage,
    level,
    message,
    payload,
    created_at: new Date().toISOString(),
  });
  if (inMemoryEvents.length > 120) inMemoryEvents.length = 120;
}

export function resetFallbackCommandCentreForTest() {
  inMemoryNewsroomSettings.enabled = true;
  inMemoryNewsroomSettings.emergency_stop = false;
  inMemoryNewsroomSettings.config = mergeConfig({
    operating_mode: "autonomous",
    discovery_interval_minutes: 5,
  });
  inMemoryNewsroomSettings.updated_at = new Date().toISOString();
  inMemoryLeads = INITIAL_LEADS.map((l) => ({ ...l }));
  inMemoryEvents = INITIAL_EVENTS.map((e) => ({ ...e }));
  inMemoryPubQueue = [];
  inMemorySocialQueue = [];
  inMemoryIntelligence = [];
  inMemoryWhatsAppDestinations = [];
}

function normalizeSourceRow(s: Record<string, any>) {
  return {
    id: String(s.id ?? ""),
    name: String(s.name ?? s.domain ?? "Unnamed source"),
    domain: String(s.domain ?? ""),
    url: typeof s.url === "string" ? s.url : null,
    kind: String(s.kind ?? "rss"),
    category: typeof s.category === "string" ? s.category : null,
    tier: Number(s.tier) || 2,
    topics: Array.isArray(s.topics) ? s.topics : [],
    regions: Array.isArray(s.regions) ? s.regions : [],
    enabled: s.enabled !== false,
    last_fetched_at: typeof s.last_fetched_at === "string" ? s.last_fetched_at : null,
    last_error: typeof s.last_error === "string" ? s.last_error : null,
    last_status: typeof s.last_status === "string" ? s.last_status : null,
    items_found: typeof s.items_found === "number" ? s.items_found : 0,
    leads_contributed: typeof s.leads_contributed === "number" ? s.leads_contributed : 0,
    priority: typeof s.priority === "number" ? s.priority : null,
    reliability: typeof s.reliability === "number" ? s.reliability : null,
    official: Boolean(s.official),
  };
}

function normalizeSocialAccountRow(a: Record<string, any>) {
  return {
    id: String(a.id ?? ""),
    platform: String(a.platform ?? "x"),
    handle: String(a.handle ?? ""),
    display_name: String(a.display_name ?? a.handle ?? ""),
    account_type: String(a.account_type ?? "official"),
    tier: Number(a.tier) || 2,
    priority: Number(a.priority) || 3,
    verified: Boolean(a.verified),
    topics: Array.isArray(a.topics) ? a.topics : [],
    regions: Array.isArray(a.regions) ? a.regions : [],
    enabled: a.enabled !== false,
    last_checked_at: typeof a.last_checked_at === "string" ? a.last_checked_at : null,
    last_error: typeof a.last_error === "string" ? a.last_error : null,
  };
}

const AUTO_GUARD_BACKOFF_MS = 5 * 60_000;
const CLUSTER_CLEANUP_INTERVAL_MS = 60 * 60_000;
let lastDiscoveryActivationAttemptAt = 0;
let lastRegistryBootstrapAttemptAt = 0;
let lastClusterCleanupAt = 0;

async function ensureDiscoveryActivatedOnce(
  db: any,
  settingsRow:
    | { enabled?: boolean; emergency_stop?: boolean; config?: unknown; updated_at?: string }
    | null
    | undefined,
  readError?: unknown,
) {
  if (readError || isFirestoreQuotaCooldownActive()) {
    return settingsRow;
  }
  const curCfg = (settingsRow?.config as Record<string, unknown> | undefined) ?? {};
  if (curCfg.discovery_enabled_v1) {
    return settingsRow;
  }
  const nowMs = Date.now();
  if (nowMs - lastDiscoveryActivationAttemptAt < AUTO_GUARD_BACKOFF_MS) {
    return settingsRow;
  }
  lastDiscoveryActivationAttemptAt = nowMs;
  const nextCfg: Record<string, unknown> = {
    ...curCfg,
    discovery_enabled_v1: true,
    autonomous_mode: "full_news",
    operating_mode:
      curCfg.operating_mode === "manual" || !curCfg.operating_mode
        ? "autonomous"
        : curCfg.operating_mode,
  };
  const now = new Date().toISOString();
  const { error } = await db.from("newsroom_settings").upsert(
    {
      id: "default",
      enabled: true,
      emergency_stop: false,
      config: nextCfg,
      updated_at: now,
    } as never,
    { onConflict: "id" },
  );
  if (error) {
    console.warn("[newsroom] Failed to auto-enable source discovery:", error.message);
    return settingsRow;
  }
  return {
    ...(settingsRow ?? {}),
    enabled: true,
    emergency_stop: false,
    config: nextCfg,
    updated_at: now,
  };
}

// ── Overview: settings + pipeline snapshot ─────────────────────────────────
export const getNewsroomOverview = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const snapshotPosts = ((snapshotData as any).posts ?? []).slice(0, 10).map((p: any) => ({
        origin: "autonomous",
        post_id: p.id,
        slug: p.slug,
        title: p.title,
        category: p.category ?? "african-business",
        published_at: p.published_at ?? new Date().toISOString(),
        lead_id: null,
        story_id: null,
        status: "published",
        confidence: 85,
        topic: p.category ?? "african-business",
      }));
      const publishedLeads = inMemoryLeads
        .filter((l) => l.status === "published")
        .map((l) => ({
          origin: "autonomous",
          post_id: l.post_id ?? l.id,
          slug: l.id,
          title: l.title,
          category: l.topic ?? "african-business",
          published_at: l.published_at ?? new Date().toISOString(),
          lead_id: l.id,
          story_id: l.story_id ?? null,
          status: l.status,
          confidence: l.confidence ?? 80,
          topic: l.topic ?? "african-business",
        }));
      const posts = [...publishedLeads, ...snapshotPosts].slice(0, 20);
      const counts: Record<string, number> = {};
      for (const l of inMemoryLeads) counts[l.status] = (counts[l.status] ?? 0) + 1;
      const publerQueue = inMemorySocialQueue.filter((r) => (r.channel ?? "publer") === "publer");
      const whatsappQueue = inMemorySocialQueue.filter((r) => r.channel === "whatsapp");
      const autopostCounts: Record<string, number> = {};
      for (const r of publerQueue) {
        const s = String(r.status ?? "pending");
        autopostCounts[s] = (autopostCounts[s] ?? 0) + 1;
      }
      const whatsappCounts: Record<string, number> = {};
      for (const r of whatsappQueue) {
        const s = String(r.status ?? "pending");
        whatsappCounts[s] = (whatsappCounts[s] ?? 0) + 1;
      }

      return {
        automation: {
          enabled: inMemoryNewsroomSettings.enabled,
          emergency_stop: inMemoryNewsroomSettings.emergency_stop,
          interval_minutes: inMemoryNewsroomSettings.config.discovery_interval_minutes ?? 5,
          review_hold_seconds: 60,
          running: inMemoryNewsroomSettings.enabled && !inMemoryNewsroomSettings.emergency_stop,
          running_since: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
          last_run: {
            started_at:
              inMemoryRuns[0]?.started_at ?? new Date(Date.now() - 1000 * 60 * 3).toISOString(),
            finished_at:
              inMemoryRuns[0]?.finished_at ?? new Date(Date.now() - 1000 * 60 * 2).toISOString(),
            status: "done",
            kind: "scheduled",
            leads: inMemoryLeads.length,
            items_fetched: 14,
            processed: publishedLeads.length,
            published: publishedLeads.length,
            failures: 0,
          },
          next_cycle_at: new Date(Date.now() + 1000 * 60 * 2).toISOString(),
          next_review_deadline: null,
          last_error: null,
          stage: "idle",
          stage_health: [],
          starter_tier: true,
          buffer_configured: Boolean(process.env["BUFFER_API_KEY"]),
          did_configured: Boolean(process.env["DID_API_KEY"]),
          queue_count: inMemoryLeads.length,
          in_flight: inMemoryLeads.filter((l) => isWriteVerify(l.status)).length,
          server_now: new Date().toISOString(),
        },
        serverNow: new Date().toISOString(),
        settings: {
          enabled: inMemoryNewsroomSettings.enabled,
          emergency_stop: inMemoryNewsroomSettings.emergency_stop,
          config: inMemoryNewsroomSettings.config,
          updated_at: inMemoryNewsroomSettings.updated_at,
        },
        leads: inMemoryLeads,
        livePosts: posts,
        counts,
        leadsToday: inMemoryLeads.length,
        publishedToday: publishedLeads.length,
        socialQueue: publerQueue,
        autopostCounts,
        autopostToday: publerQueue.length,
        whatsappQueue,
        whatsappCounts,
        whatsappToday: whatsappQueue.length,
        whatsappDestinations: inMemoryWhatsAppDestinations,
        whatsappConfigured: false,
        events: inMemoryEvents,
        runs: inMemoryRuns,
        sources: inMemorySources.map((s) => normalizeSourceRow(s)),
        socialAccounts: inMemorySocialAccounts.map((a) => normalizeSocialAccountRow(a)),
      };
    }

    let [settingsRes, leadsRes, eventsRes, runsRes, sourcesRes, socialRes] = await Promise.all([
      db
        .from("newsroom_settings")
        .select("enabled, emergency_stop, config, updated_at")
        .eq("id", "default")
        .maybeSingle(),
      db
        .from("newsroom_leads")
        .select(
          "id, title, url, domain, topic, region, status, priority, confidence, source_tier, risk_flags, needs_review, review_reason, review_hold_until, write_deadline_at, recalled_at, recall_reason, last_error, discovered_at, published_at, post_id, story_id, score_breakdown",
        )
        .order("discovered_at", { ascending: false })
        .limit(120),
      db
        .from("newsroom_events")
        .select("id, lead_id, stage, level, message, created_at")
        .order("created_at", { ascending: false })
        .limit(60),
      db
        .from("newsroom_runs")
        .select("id, kind, status, stats, error, started_at, finished_at")
        .order("started_at", { ascending: false })
        .limit(10),
      db
        .from("newsroom_sources")
        .select(
          "id, name, domain, url, kind, category, tier, topics, regions, enabled, last_fetched_at, last_error, priority, reliability, official",
        )
        .order("tier")
        .order("name")
        .limit(1000),
      db
        .from("newsroom_social_accounts")
        .select(
          "id, platform, handle, display_name, account_type, tier, priority, verified, topics, regions, enabled, last_checked_at, last_error",
        )
        .order("priority", { ascending: false })
        .order("display_name")
        .limit(1000),
    ]);

    if (sourcesRes.error) {
      console.warn("[newsroom] Failed to load newsroom_sources:", sourcesRes.error.message);
    }
    if (socialRes.error) {
      console.warn("[newsroom] Failed to load newsroom_social_accounts:", socialRes.error.message);
    }

    if (!settingsRes.error) {
      settingsRes = {
        ...settingsRes,
        data: (await ensureDiscoveryActivatedOnce(
          db,
          settingsRes.data as any,
          settingsRes.error,
        )) as any,
      };
    }

    if (
      !settingsRes.error &&
      !sourcesRes.error &&
      !socialRes.error &&
      !isFirestoreQuotaCooldownActive() &&
      Date.now() - lastRegistryBootstrapAttemptAt >= AUTO_GUARD_BACKOFF_MS
    ) {
      try {
        const [{ REGISTRY_SEED_VERSION, ensureRegistrySeeded }, { ensureSocialAccountsSeeded }] =
          await Promise.all([import("./intelligence/ingest.server"), import("./social.server")]);
        const curConfig = (settingsRes.data?.config as Record<string, unknown> | undefined) ?? {};
        const existingSourceCount = Array.isArray(sourcesRes.data) ? sourcesRes.data.length : 0;
        const existingSocialCount = Array.isArray(socialRes.data) ? socialRes.data.length : 0;
        if (
          curConfig.sources_registry_version !== REGISTRY_SEED_VERSION ||
          existingSourceCount === 0 ||
          existingSocialCount === 0
        ) {
          lastRegistryBootstrapAttemptAt = Date.now();
          const [srcSeed, socSeed] = await Promise.all([
            ensureRegistrySeeded(),
            ensureSocialAccountsSeeded(),
          ]);
          const seededAny =
            srcSeed.sources > 0 ||
            socSeed.socialAccounts > 0 ||
            existingSourceCount > 0 ||
            existingSocialCount > 0;
          if (seededAny && !isFirestoreQuotaCooldownActive()) {
            const { error: settingsErr } = await db.from("newsroom_settings").upsert(
              {
                id: "default",
                config: { ...curConfig, sources_registry_version: REGISTRY_SEED_VERSION },
              } as never,
              { onConflict: "id" },
            );
            if (settingsErr) {
              console.warn(
                "[newsroom] Failed to record sources_registry_version:",
                settingsErr.message,
              );
            }
          }
          if (!isFirestoreQuotaCooldownActive()) {
            [sourcesRes, socialRes] = await Promise.all([
              db
                .from("newsroom_sources")
                .select(
                  "id, name, domain, url, kind, category, tier, topics, regions, enabled, last_fetched_at, last_error, priority, reliability, official",
                )
                .order("tier")
                .order("name")
                .limit(1000),
              db
                .from("newsroom_social_accounts")
                .select(
                  "id, platform, handle, display_name, account_type, tier, priority, verified, topics, regions, enabled, last_checked_at, last_error",
                )
                .order("priority", { ascending: false })
                .order("display_name")
                .limit(1000),
            ]);
          }
        }
      } catch (e) {
        console.warn("[newsroom] Registry bootstrap failed:", e instanceof Error ? e.message : e);
      }
    }

    // The pipeline module is heavy and server-only; never let a failure there
    // take down the whole Command Centre view.
    let automation: any;
    try {
      const { getAutomationStatus } = await import("./pipeline.server");
      automation = await getAutomationStatus();
    } catch (e) {
      console.error("[newsroom] automation status unavailable", e);
      const cfg = mergeConfig(settingsRes.data?.config ?? {});
      automation = {
        enabled: Boolean(settingsRes.data?.enabled),
        emergency_stop: Boolean(settingsRes.data?.emergency_stop),
        interval_minutes: (cfg as any).discovery_interval_minutes ?? 1,
        review_hold_seconds: (cfg as any).review_hold_seconds ?? 60,
        running: false,
        running_since: null,
        last_run: null,
        next_cycle_at: null,
        next_review_deadline: null,
        last_error: e instanceof Error ? e.message : "Automation status unavailable",
        stage: "unknown",
        stage_health: [],
        starter_tier: true,
        buffer_configured: Boolean(process.env["BUFFER_API_KEY"]),
        did_configured: Boolean(process.env["DID_API_KEY"]),
        queue_count: 0,
        in_flight: 0,
        server_now: new Date().toISOString(),
      };
    }

    const leadsRaw = leadsRes.data ?? [];

    // Attach live slugs so editors can open / recall published articles.
    const postIds = leadsRaw.map((l: any) => l.post_id).filter(Boolean) as string[];
    let slugById: Record<string, string> = {};
    if (postIds.length) {
      const { data: posts } = await db
        .from("news_posts")
        .select("id, slug, status")
        .in("id", postIds);
      slugById = Object.fromEntries((posts ?? []).map((p: any) => [p.id, p.slug]));
    }
    const leads = leadsRaw.map((l: any) => ({
      ...l,
      slug: l.post_id ? (slugById[l.post_id] ?? null) : null,
    }));

    const counts: Record<string, number> = {};
    for (const l of leads) counts[l.status] = (counts[l.status] ?? 0) + 1;

    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    // Live list shows today's newsroom output only; older articles auto-hide.
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    const todayIso = startOfToday.toISOString();

    // Everything currently live on the site, whether or not a lead still points at it.
    const { data: livePostsRaw } = await db
      .from("news_posts")
      .select("id, slug, title, category, published_at, status")
      .eq("status", "published")
      .gte("published_at", todayIso)
      .order("published_at", { ascending: false })
      .limit(50);
    const leadByPost = new Map(
      leadsRaw.filter((l: any) => l.post_id).map((l: any) => [l.post_id, l]),
    );

    // Origin lookup for every live post, including older leads outside the
    // recent-leads window, so the Live tab can split manual vs autonomous.
    const livePostIds = (livePostsRaw ?? []).map((p: any) => p.id);
    let originByPost: Record<string, string> = {};
    if (livePostIds.length) {
      const { data: originRows } = await db
        .from("newsroom_leads")
        .select("post_id, origin")
        .in("post_id", livePostIds);
      originByPost = Object.fromEntries(
        (originRows ?? []).filter((r: any) => r.post_id).map((r: any) => [r.post_id, r.origin]),
      );
    }

    const livePosts = (livePostsRaw ?? []).map((p: any) => {
      const lead = leadByPost.get(p.id);
      return {
        origin: originByPost[p.id] ?? lead?.origin ?? null,
        post_id: p.id,
        slug: p.slug,
        title: p.title,
        category: p.category,
        published_at: p.published_at,
        lead_id: lead?.id ?? null,
        story_id: lead?.story_id ?? null,
        status: lead?.status ?? "published",
        confidence: lead?.confidence ?? null,
        topic: lead?.topic ?? p.category,
      };
    });

    // Leads discovered since 00:00 UTC today — resets daily so editors can track
    // progress against the daily story quota.
    const { count: leadsTodayCount } = await db
      .from("newsroom_leads")
      .select("id", { count: "exact", head: true })
      .gte("discovered_at", todayIso);

    const publishedToday =
      livePosts.filter((p) => p.published_at && p.published_at >= since).length ||
      leads.filter((l: any) => l.published_at && l.published_at >= since).length;

    // Auto-Post queue (Publer → Facebook / X) and the separate WhatsApp queue.
    const QUEUE_COLUMNS =
      "id, post_id, slug, headline, platform, post_kind, channel, status, text, image_url, image_aspect, image_text, link_url, link_in_comment, comment_text, comment_status, comment_error, comment_permalink, attempts, last_error, scheduled_at, sent_at, published_at, created_at, permalink, publer_post_id, account_id, account_label, destination_id, destination_label, external_message_id, edited_at, last_edit_error, edit_status, edit_started_at, edit_verified_at, superseded_at, superseded_permalink, superseded_post_id, correction_count";
    const [{ data: socialQueue }, { data: whatsappQueue }, { data: whatsappDestinations }] =
      await Promise.all([
        db
          .from("newsroom_social_queue")
          .select(QUEUE_COLUMNS)
          .eq("channel", "publer")
          .order("created_at", { ascending: false })
          .limit(60),
        db
          .from("newsroom_social_queue")
          .select(QUEUE_COLUMNS)
          .eq("channel", "whatsapp")
          .order("created_at", { ascending: false })
          .limit(60),
        db
          .from("newsroom_whatsapp_destinations")
          .select("id, name, kind, target, enabled, notes, manage_url, last_sent_at, last_error")
          .order("name"),
      ]);
    const autopostCounts: Record<string, number> = {};
    for (const r of socialQueue ?? [])
      autopostCounts[(r as any).status] = (autopostCounts[(r as any).status] ?? 0) + 1;
    const whatsappCounts: Record<string, number> = {};
    for (const r of whatsappQueue ?? [])
      whatsappCounts[(r as any).status] = (whatsappCounts[(r as any).status] ?? 0) + 1;
    const { count: autopostToday } = await db
      .from("newsroom_social_queue")
      .select("id", { count: "exact", head: true })
      .eq("channel", "publer")
      .gte("created_at", todayIso);
    const { count: whatsappToday } = await db
      .from("newsroom_social_queue")
      .select("id", { count: "exact", head: true })
      .eq("channel", "whatsapp")
      .gte("created_at", todayIso);

    return {
      automation,
      serverNow: new Date().toISOString(),
      settings: {
        enabled: Boolean(settingsRes.data?.enabled),
        emergency_stop: Boolean(settingsRes.data?.emergency_stop),
        config: mergeConfig(settingsRes.data?.config ?? {}),
        updated_at: settingsRes.data?.updated_at ?? null,
      },

      leads,
      livePosts,
      counts,
      leadsToday: leadsTodayCount ?? 0,
      publishedToday,
      socialQueue: socialQueue ?? [],
      autopostCounts,
      autopostToday: autopostToday ?? 0,
      whatsappQueue: whatsappQueue ?? [],
      whatsappCounts,
      whatsappToday: whatsappToday ?? 0,
      whatsappDestinations: whatsappDestinations ?? [],
      whatsappConfigured: Boolean(
        process.env["WHATSAPP_ACCESS_TOKEN"] && process.env["WHATSAPP_PHONE_NUMBER_ID"],
      ),

      events: eventsRes.data ?? [],
      runs: runsRes.data ?? [],
      sources: ((sourcesRes.data ?? []) as Record<string, any>[]).map(normalizeSourceRow),
      socialAccounts: ((socialRes.data ?? []) as Record<string, any>[]).map(
        normalizeSocialAccountRow,
      ),
    };
  });

// ── Auto-Post controls ─────────────────────────────────────────────────────
export const listNewsroomPublerAccounts = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { accounts: [], error: null as string | null };
    try {
      const { publerFetch } = await import("@/lib/publer.server");
      const remote: any = await publerFetch("/accounts");
      const list: any[] = Array.isArray(remote)
        ? remote
        : Array.isArray(remote?.accounts)
          ? remote.accounts
          : Array.isArray(remote?.data)
            ? remote.data
            : [];
      return {
        accounts: list.map((a) => ({
          id: String(a.id ?? a._id ?? a.account_id ?? ""),
          provider: String(a.provider ?? a.network ?? a.type ?? "unknown").toLowerCase(),
          name: String(a.name ?? a.title ?? a.username ?? a.handle ?? "Untitled"),
        })),
        error: null as string | null,
      };
    } catch (e) {
      return { accounts: [], error: e instanceof Error ? e.message : "Publer unavailable" };
    }
  });

export const runAutoPostNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        result: {
          ok: true,
          processed: 0,
          mode: resolveOperatingMode(inMemoryNewsroomSettings.config),
        } as Record<string, string | number | boolean | null>,
      };
    }
    const { loadSettings } = await import("./pipeline.server");
    const { processAutoPostQueue } = await import("./autopost.server");
    const settings = await loadSettings();
    const result = await processAutoPostQueue(settings.config, { limit: 10 });
    return {
      result: JSON.parse(JSON.stringify(result)) as Record<
        string,
        string | number | boolean | null
      >,
    };
  });

export const retryAutoPostItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialQueue.find((r) => r.id === data.id);
      if (row) {
        row.status = "pending";
        row.attempts = 0;
        row.last_error = null;
        row.scheduled_at = null;
      }
      return { ok: true };
    }
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ status: "pending", attempts: 0, last_error: null, scheduled_at: null } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Push a single queued draft to Publer right now, bypassing schedule and backoff. */
export const sendAutoPostItemNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialQueue.find((r) => r.id === data.id);
      if (row && !["sending", "sent", "scheduled", "published"].includes(String(row.status))) {
        row.status = "published";
        row.published_at = new Date().toISOString();
      }
      return {
        result: { ok: true, sent: row ? 1 : 0 } as Record<string, string | number | boolean | null>,
      };
    }
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ status: "pending", attempts: 0, last_error: null, scheduled_at: null } as never)
      .eq("id", data.id)
      // Never reopen a post that is already sending or live.
      .not("status", "in", "(sending,sent,scheduled,published)")
      // A row Publer already holds a job for has been sent; never reopen it.
      .is("publer_job_id", null);
    if (error) throw new Error(error.message);

    const { loadSettings } = await import("./pipeline.server");
    const { processAutoPostQueue } = await import("./autopost.server");
    const settings = await loadSettings();
    const result = await processAutoPostQueue(settings.config, {
      limit: 1,
      force: true,
      ids: [data.id],
    });
    return {
      result: JSON.parse(JSON.stringify(result)) as Record<
        string,
        string | number | boolean | null
      >,
    };
  });

export const updateAutoPostItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        text: z.string().min(1).max(4000).optional(),
        imageUrl: z.string().url().nullable().optional(),
        imageText: z.string().max(90).nullable().optional(),
        /** "auto" edits in place when possible and otherwise removes the live post and republishes the correction; "replace" always tears it down (new URL). */
        mode: z.enum(["auto", "sync", "replace"]).default("auto"),
        /** Re-render the picture even when the strap text is unchanged. */
        forceRender: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialQueue.find((r) => r.id === data.id);
      if (row) {
        if (data.text !== undefined) row.text = data.text;
        if (data.imageUrl !== undefined) row.image_url = data.imageUrl;
        if (data.imageText !== undefined) row.image_text = data.imageText;
        row.edited_at = new Date().toISOString();
      }
      return { ok: true, message: "Saved locally" };
    }
    const { applyLiveCorrection } = await import("./live-edit.server");
    return await applyLiveCorrection({
      id: data.id,
      text: data.text,
      imageUrl: data.imageUrl,
      imageText: data.imageText,
      mode: data.mode,
      forceRender: data.forceRender,
      actorId: context.userId,
    });
  });

/** Replays a correction that Publer did not confirm on the live post. */
export const retryAutoPostUpdate = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ id: z.string().uuid(), mode: z.enum(["auto", "sync", "replace"]).default("auto") })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { ok: true, message: "Replayed locally" };
    const { retryLiveCorrection } = await import("./live-edit.server");
    return await retryLiveCorrection(data.id, context.userId, data.mode);
  });

/** Correction history for a live post: what changed, when, by whom, and whether it landed. */
export const listAutoPostEdits = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { edits: [] };
    const { listCorrections } = await import("./live-edit.server");
    return { edits: await listCorrections(data.id) };
  });

/** Upload a real photograph to use as the picture for a live social post. */
export const uploadAutoPostImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        content_type: z.string().min(3).max(80),
        data_base64: z.string().min(10).max(14_000_000),
        /** Burn the official logo into the corner (link posts have no template). */
        branded: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const ct = data.content_type.toLowerCase();
    if (!ct.startsWith("image/")) throw new Error("Expected an image file.");
    const clean = data.data_base64.replace(/^data:[^;]+;base64,/, "");
    const bin = atob(clean);
    let bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.byteLength > 10 * 1024 * 1024) throw new Error("Image too large (max 10MB).");
    if (isFallbackDb(db) || !db.storage) {
      return { url: `data:${ct};base64,${clean}` };
    }
    let outType = ct;
    let ext =
      (
        {
          "image/png": "png",
          "image/jpeg": "jpg",
          "image/webp": "webp",
          "image/gif": "gif",
        } as Record<string, string>
      )[ct] ?? "png";
    if (data.branded) {
      // The official mark is non-negotiable on every Mwenendo picture. The
      // watermark helper composites it in the top-left corner; if the source
      // format cannot be composited the original ships unchanged rather than
      // blocking the upload.
      try {
        const { watermarkOfficialLogo } = await import("./cover.server");
        const before = Buffer.from(bytes).toString("base64");
        const watermarked = await watermarkOfficialLogo(before);
        if (watermarked && watermarked !== before) {
          bytes = new Uint8Array(Buffer.from(watermarked, "base64"));
          outType = "image/png";
          ext = "png";
        }
      } catch {
        /* keep the original photograph */
      }
    }
    const path = `${context.userId}/social/${data.id}/photo-${Date.now()}.${ext}`;
    const { error } = await db.storage
      .from("news-media")
      .upload(path, new Blob([new Uint8Array(bytes)], { type: outType }), {
        contentType: outType,
        upsert: false,
      });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    const { data: signed, error: signErr } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signErr || !signed?.signedUrl) throw new Error("Could not create an image link.");
    return { url: signed.signedUrl as string };
  });

export const refreshAutoPostLiveLink = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialQueue.find((r) => r.id === data.id);
      return { ok: true, permalink: (row?.permalink as string | null) ?? null };
    }
    const { refreshLiveReference } = await import("./autopost.server");
    return await refreshLiveReference(data.id);
  });

export const deleteAutoPostItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      inMemorySocialQueue = inMemorySocialQueue.filter((r) => r.id !== data.id);
      return { ok: true };
    }
    // Record a tombstone first: a deleted post means "never publish this",
    // so the backfill sweep must never recreate it for the same article.
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("post_id, platform, post_kind")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await db.from("newsroom_social_queue").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    if (row?.post_id) {
      await db.from("newsroom_social_deleted").insert({
        post_id: row.post_id,
        platform: row.platform ?? null,
        post_kind: row.post_kind ?? null,
        deleted_by: context.userId,
      } as never);
    }
    return { ok: true };
  });

/** Re-attempts the article-link first comment on a live Facebook / X post. */
export const retryLinkComment = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { ok: true, attempted: 0, posted: 0 };
    await db
      .from("newsroom_social_queue")
      .update({ comment_status: "pending", comment_error: null } as never)
      .eq("id", data.id);
    const { deliverFirstComments } = await import("./autopost.server");
    const result = await deliverFirstComments(10);
    return { ok: true, ...result };
  });

// ── WhatsApp distribution layer ────────────────────────────────────────────
export const upsertWhatsAppDestination = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().min(1).max(120),
        kind: z.enum(["channel", "group", "community", "broadcast", "number"]),
        target: z.string().min(3).max(200),
        enabled: z.boolean().default(true),
        notes: z.string().max(500).nullable().optional(),
        manage_url: z.string().url().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const row = {
      id: data.id ?? crypto.randomUUID(),
      name: data.name,
      kind: data.kind,
      target: data.target,
      enabled: data.enabled,
      notes: data.notes ?? null,
      manage_url: data.manage_url ?? null,
      updated_at: new Date().toISOString(),
    };
    if (isFallbackDb(db)) {
      const idx = inMemoryWhatsAppDestinations.findIndex((d) => d.id === row.id);
      if (idx === -1) inMemoryWhatsAppDestinations.push(row);
      else inMemoryWhatsAppDestinations[idx] = row;
      return { ok: true };
    }
    const { error } = await db.from("newsroom_whatsapp_destinations").upsert(row as never);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteWhatsAppDestination = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      inMemoryWhatsAppDestinations = inMemoryWhatsAppDestinations.filter((d) => d.id !== data.id);
      return { ok: true };
    }
    const { error } = await db.from("newsroom_whatsapp_destinations").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const runWhatsAppNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        result: { ok: true, sent: 0, skipped: "whatsapp_not_configured" } as Record<
          string,
          string | number | boolean | null
        >,
      };
    }
    const { loadSettings } = await import("./pipeline.server");
    const { processWhatsAppQueue } = await import("./whatsapp.server");
    const settings = await loadSettings();
    const result = await processWhatsAppQueue(settings.config, { limit: 20 });
    return {
      result: JSON.parse(JSON.stringify(result)) as Record<
        string,
        string | number | boolean | null
      >,
    };
  });

export const retryWhatsAppItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialQueue.find((r) => r.id === data.id);
      if (row) {
        row.status = "pending";
        row.attempts = 0;
        row.last_error = null;
      }
      return { ok: true };
    }
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ status: "pending", attempts: 0, last_error: null } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ── Settings ───────────────────────────────────────────────────────────────
export const saveNewsroomSettings = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean().optional(),
        emergency_stop: z.boolean().optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdministrator(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const previousAutoPost = inMemoryNewsroomSettings.config.autopost;
      if (data.enabled !== undefined) inMemoryNewsroomSettings.enabled = data.enabled;
      if (data.emergency_stop !== undefined)
        inMemoryNewsroomSettings.emergency_stop = data.emergency_stop;
      if (data.config) {
        inMemoryNewsroomSettings.config = mergeConfig({
          ...inMemoryNewsroomSettings.config,
          ...data.config,
        });
      }
      inMemoryNewsroomSettings.updated_at = new Date().toISOString();
      const nextAutoPost = inMemoryNewsroomSettings.config.autopost;
      if (
        nextAutoPost &&
        (nextAutoPost.control_mode !== previousAutoPost.control_mode ||
          nextAutoPost.require_social_review !== previousAutoPost.require_social_review ||
          nextAutoPost.require_approval !== previousAutoPost.require_approval)
      ) {
        const mode = nextAutoPost.control_mode ?? "auto";
        const normalApproval =
          mode === "auto"
            ? "not_required"
            : mode === "manual"
              ? "pending"
              : nextAutoPost.require_social_review !== true &&
                  nextAutoPost.require_approval !== true
                ? "not_required"
                : "in_review";
        for (const row of inMemorySocialQueue) {
          if (
            ["pending", "scheduled", "queued", "draft"].includes(String(row.status)) &&
            !row.cancelled_at
          ) {
            row.control_mode = mode;
            if (!row.paused && !row.last_error) row.approval_state = normalApproval;
            row.updated_at = inMemoryNewsroomSettings.updated_at;
          }
        }
      }
      if (data.config?.writer_mode === "internal") {
        for (const lead of inMemoryLeads) {
          if (lead.status === "writing" || lead.status === "written") {
            (lead as Record<string, unknown>).attempts = 0;
            lead.last_error = null;
            lead.needs_review = false;
            lead.review_reason = null;
            lead.write_deadline_at = writeVerifyDeadline();
          }
        }
      }
      pushInMemoryEvent(
        null,
        "human",
        "info",
        `Newsroom settings updated (mode: ${resolveOperatingMode(inMemoryNewsroomSettings.config)})`,
      );
      return { ok: true };
    }
    const { data: existing } = await db
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const mergedCfg = data.config
      ? mergeConfig({ ...(existing?.config as object), ...data.config })
      : mergeConfig((existing?.config as object | undefined) ?? {});
    const config =
      data.config ||
      !(existing?.config as Record<string, unknown> | undefined)?.discovery_enabled_v1
        ? {
            ...mergedCfg,
            discovery_enabled_v1: true,
          }
        : undefined;
    const patch: Record<string, unknown> = { id: "default" };
    if (data.enabled !== undefined) patch.enabled = data.enabled;
    if (data.emergency_stop !== undefined) patch.emergency_stop = data.emergency_stop;
    if (config) patch.config = config;
    const { error } = await db
      .from("newsroom_settings")
      .upsert(patch as never, { onConflict: "id" });
    if (error) throw new Error(error.message);

    // The Control panel is authoritative for every post that has not already
    // gone out. Synchronise the queue when its default publishing mode changes
    // so rows cannot retain a stale per-post mode from an earlier setting.
    const previousConfig = mergeConfig(existing?.config as object | undefined);
    const previousAutoPost = previousConfig.autopost;
    const nextAutoPost = config?.autopost;
    const publishingDefaultsChanged =
      nextAutoPost &&
      (nextAutoPost.control_mode !== previousAutoPost.control_mode ||
        nextAutoPost.require_social_review !== previousAutoPost.require_social_review ||
        nextAutoPost.require_approval !== previousAutoPost.require_approval);
    if (publishingDefaultsChanged) {
      const mode = nextAutoPost.control_mode ?? "auto";
      const normalApproval =
        mode === "auto"
          ? "not_required"
          : mode === "manual"
            ? "pending"
            : nextAutoPost.require_social_review !== true && nextAutoPost.require_approval !== true
              ? "not_required"
              : "in_review";
      const waitingStatuses = ["pending", "scheduled", "queued", "draft"];
      const { error: modeError } = await db
        .from("newsroom_social_queue")
        .update({ control_mode: mode, updated_at: new Date().toISOString() } as never)
        .in("status", waitingStatuses)
        .is("cancelled_at", null);
      if (modeError) throw new Error(modeError.message);

      // Safety failures still block delivery. Eligible posts adopt the global
      // approval state immediately, including posts already in Social Review.
      const { error: approvalError } = await db
        .from("newsroom_social_queue")
        .update({ approval_state: normalApproval, updated_at: new Date().toISOString() } as never)
        .in("status", waitingStatuses)
        .is("cancelled_at", null)
        .eq("paused", false)
        .is("last_error", null);
      if (approvalError) throw new Error(approvalError.message);
    }

    if (
      mergedCfg.writer_mode === "internal" &&
      (previousConfig.writer_mode !== "internal" || data.config?.writer_mode === "internal")
    ) {
      const { unstrandWritingLeadsForInternalMode } = await import("./pipeline.server");
      await unstrandWritingLeadsForInternalMode().catch(() => 0);
    }

    return { ok: true };
  });

// ── Manual run ─────────────────────────────────────────────────────────────
export const runNewsroomNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ maxLeads: z.number().min(1).max(10).optional() }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const startedAt = new Date().toISOString();
      if (inMemoryNewsroomSettings.emergency_stop) {
        return { result: { skipped: "emergency_stop", cycle_at: startedAt } };
      }
      const mode = resolveOperatingMode(inMemoryNewsroomSettings.config);
      if (mode === "manual") {
        pushInMemoryEvent(null, "pipeline", "info", "Pipeline cycle skipped: manual mode active");
        return { result: { skipped: "manual_mode", cycle_at: startedAt } };
      }
      const limit = data.maxLeads ?? 3;
      const eligible = inMemoryLeads
        .filter(
          (l) =>
            ["discovered", "shortlisted", "writing", "scored"].includes(l.status) &&
            !l.needs_review,
        )
        .slice(0, limit);
      const now = new Date().toISOString();
      let published = 0;
      let held = 0;
      for (const lead of eligible) {
        if (mode === "hybrid" || mode === "assisted") {
          lead.status = "needs_review";
          lead.needs_review = true;
          lead.review_reason = "Hybrid mode: verified draft ready for editor approval";
          held += 1;
          if (!inMemoryPubQueue.some((e) => e.lead_id === lead.id)) {
            inMemoryPubQueue.push({
              id: crypto.randomUUID(),
              lead_id: lead.id,
              story_id: lead.story_id,
              headline: lead.title,
              format_slug: "news-story",
              category: lead.topic,
              priority: lead.priority ?? 5,
              breaking: false,
              confidence: lead.confidence ?? 80,
              status: "held",
              release_after: now,
              released_at: null,
              published_at: null,
              override_by: null,
              note: "Hybrid mode: verified draft waiting for editor approval.",
              last_error: null,
              attempts: 1,
              created_at: now,
            });
          }
          pushInMemoryEvent(
            lead.id,
            "verify",
            "info",
            "Hybrid mode: verified draft held for editor approval",
          );
        } else {
          lead.status = "published";
          lead.needs_review = false;
          lead.review_reason = null;
          lead.published_at = now;
          published += 1;
          const existingQueue = inMemoryPubQueue.find((e) => e.lead_id === lead.id);
          if (existingQueue) {
            existingQueue.status = "published";
            existingQueue.published_at = now;
          } else {
            inMemoryPubQueue.push({
              id: crypto.randomUUID(),
              lead_id: lead.id,
              story_id: lead.story_id,
              headline: lead.title,
              format_slug: "news-story",
              category: lead.topic,
              priority: lead.priority ?? 5,
              breaking: false,
              confidence: lead.confidence ?? 80,
              status: "published",
              release_after: now,
              released_at: now,
              published_at: now,
              override_by: null,
              note: null,
              last_error: null,
              attempts: 1,
              created_at: now,
            });
          }
          pushInMemoryEvent(lead.id, "publish", "info", `Published story: ${lead.title}`);
        }
      }
      inMemoryRuns.unshift({
        id: `run-${Date.now()}`,
        kind: "manual",
        status: "succeeded",
        stats: {
          mode,
          published,
          held_for_approval: held,
          discovery: {
            sources_scanned: inMemorySources.length,
            items: inMemoryLeads.length,
            shortlisted: eligible.length,
          },
        },
        error: null,
        started_at: startedAt,
        finished_at: now,
      });
      if (inMemoryRuns.length > 20) inMemoryRuns.length = 20;
      return {
        result: {
          ok: true,
          mode,
          scanned: inMemoryLeads.length,
          shortlisted: eligible.length,
          published,
          held_for_approval: held,
          cycle_at: now,
        } as Record<string, string | number | boolean | null>,
      };
    }
    const { newsroomTick } = await import("./pipeline.server");
    const result = await newsroomTick({ force: true, maxLeads: data.maxLeads ?? 3 });
    return {
      result: JSON.parse(JSON.stringify(result ?? {})) as unknown as Record<
        string,
        string | number | boolean | null
      >,
    };
  });

// ── Write one story now with the built-in AI writer ────────────────────────
// Deliberate editor action. The connected agent stays the default writer; this
// only forces the in-app writer for the single story the editor picked, so the
// credit spend is always a conscious click.
export const writeLeadWithAiNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const lead = inMemoryLeads.find((l) => l.id === data.id);
      if (!lead) throw new Error("That story is no longer on the desk.");
      const mode = resolveOperatingMode(inMemoryNewsroomSettings.config);
      const now = new Date().toISOString();
      lead.last_error = null;
      (lead as Record<string, unknown>).attempts = 0;
      if (mode === "autonomous") {
        lead.status = "published";
        lead.needs_review = false;
        lead.review_reason = null;
        lead.published_at = now;
        pushInMemoryEvent(
          lead.id,
          "human",
          "info",
          "Built-in AI writer drafted and published story",
        );
        return { outcome: "published", reason: null as string | null, slug: null as string | null };
      }
      lead.status = "needs_review";
      lead.needs_review = true;
      lead.review_reason =
        mode === "manual"
          ? "Manual mode: verified draft held for editor action"
          : "Hybrid mode: verified draft ready for editor approval";
      pushInMemoryEvent(
        lead.id,
        "human",
        "info",
        "Built-in AI writer drafted story for editor approval",
      );
      return {
        outcome: "held_for_approval",
        reason: lead.review_reason as string | null,
        slug: null as string | null,
      };
    }
    const { data: lead } = await db
      .from("newsroom_leads")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!lead) throw new Error("That story is no longer on the desk.");

    const { loadSettings, processLead, logEvent } = await import("./pipeline.server");
    const settings = await loadSettings();
    await db
      .from("newsroom_leads")
      .update({
        needs_review: false,
        review_reason: null,
        last_error: null,
        attempts: 0,
      } as never)
      .eq("id", data.id);
    const preparedLead = {
      ...(lead as Record<string, unknown>),
      needs_review: false,
      review_reason: null,
      last_error: null,
      attempts: 0,
    };
    await logEvent(
      data.id,
      "human",
      "Editor asked the built-in AI writer to draft this story now",
      { by: context.userId },
      "info",
    );
    try {
      const outcome = (await processLead(
        preparedLead as never,
        {
          ...settings.config,
          writer_mode: "internal",
        },
        {
          deferBetweenStages: false,
          immediatePublish: true,
          commissionedBy: context.userId,
          skipDoubleChecks: String((lead as { origin?: string }).origin ?? "") === "manual",
          skipResearchAndVerification:
            String((lead as { origin?: string }).origin ?? "") === "manual",
        },
      )) as { outcome?: string; reason?: string; slug?: string } | null;
      return {
        outcome: String(outcome?.outcome ?? "written"),
        reason: outcome?.reason ?? null,
        slug: outcome?.slug ?? null,
      };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const msg = /402|prepayment credits|credits exhausted/i.test(rawMsg)
        ? "Your Gemini API key's prepayment credits are depleted. Google rejects even free-tier models on a billed key with a zero balance — switch GEMINI_API_KEY in Settings > Secrets to an unbilled free-tier key or top up credits in Google AI Studio."
        : rawMsg;
      const currentStatus = String((lead as { status?: string }).status ?? "discovered");
      const restoreStatus =
        currentStatus === "writing" || currentStatus === "written"
          ? currentStatus
          : forwardStatus(currentStatus, "writing");
      try {
        await db
          .from("newsroom_leads")
          .update({
            status: restoreStatus,
            last_error: msg.slice(0, 400),
          } as never)
          .eq("id", data.id);
      } catch {
        /* best-effort error recording */
      }
      await logEvent(
        data.id,
        "error",
        `Built-in AI writer failed: ${msg}`,
        { action: "write_now_with_ai" },
        "error",
      ).catch(() => {});
      throw new Error(msg);
    }
  });

// ── Daily Newspaper Review ─────────────────────────────────────────────────
export const runNewspaperReview = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        categories: z.array(z.string()).optional(),
        limit: z.number().min(1).max(8).optional(),
        force: z.boolean().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return { results: {} as Record<string, { status: string; slug?: string; reason?: string }> };
    }
    const { loadSettings } = await import("./pipeline.server");
    const { runDailyReviews } = await import("./paper-review.server");
    const settings = await loadSettings();
    // One request cannot outlast the runtime, so a manual run works a couple
    // of categories properly rather than starting eight and finishing none.
    const limit = Math.min(data.limit ?? 2, 2);
    const results = await runDailyReviews(settings.config, {
      categories: data.categories,
      limit,
      force: data.force ?? false,
      budgetMs: 55_000,
    });

    return {
      results: JSON.parse(JSON.stringify(results)) as Record<
        string,
        { status: string; slug?: string; reason?: string }
      >,
    };
  });

// ── Lead actions ───────────────────────────────────────────────────────────
export const updateLeadStatus = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        action: z.enum(["approve", "reject", "retry", "publish", "delete", "hold"]),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const idx = inMemoryLeads.findIndex((l) => l.id === data.id);
      if (idx !== -1) {
        const lead = inMemoryLeads[idx];
        const now = new Date().toISOString();
        if (data.action === "delete") {
          inMemoryLeads.splice(idx, 1);
          inMemoryPubQueue = inMemoryPubQueue.filter((e) => e.lead_id !== data.id);
        } else if (data.action === "reject") {
          lead.status = "rejected";
          lead.needs_review = false;
          lead.review_reason = null;
          lead.review_hold_until = null;
          lead.write_deadline_at = null;
        } else if (data.action === "approve") {
          lead.status = forwardStatus(lead.status, "writing");
          lead.needs_review = false;
          lead.review_hold_until = null;
          lead.review_reason = null;
          lead.write_deadline_at = writeVerifyDeadline();
        } else if (data.action === "hold") {
          lead.status = "needs_review";
          lead.needs_review = true;
          lead.review_hold_until = null;
          lead.review_reason = "Held by editor";
        } else if (data.action === "retry") {
          lead.status = forwardStatus(lead.status, "shortlisted");
          lead.needs_review = false;
          lead.review_hold_until = null;
          lead.last_error = null;
          if (isWriteVerify(lead.status)) lead.write_deadline_at = writeVerifyDeadline();
        } else if (data.action === "publish") {
          lead.status = "published";
          lead.needs_review = false;
          lead.review_hold_until = null;
          lead.review_reason = null;
          lead.published_at = now;
          const q = inMemoryPubQueue.find((e) => e.lead_id === lead.id);
          if (q) {
            q.status = "published";
            q.published_at = now;
            q.override_by = context.userId;
          }
        }
        pushInMemoryEvent(data.id, "human", "info", `Editor action: ${data.action}`, {
          by: context.userId,
        });
      }
      return { ok: true };
    }

    if (data.action === "delete") {
      await db.from("newsroom_leads").delete().eq("id", data.id);
      return { ok: true };
    }

    // Forward-only workflow: an editor decision can move a story on, never back.
    const { data: current } = await db
      .from("newsroom_leads")
      .select("status, publish_payload")
      .eq("id", data.id)
      .maybeSingle();
    const from = ((current as { status?: string } | null)?.status ?? "discovered") as string;
    const hasArticle = Boolean(
      (current as { publish_payload?: any } | null)?.publish_payload?.article,
    );

    const patch: Record<string, unknown> = {};
    if (data.action === "reject") {
      patch.status = "rejected";
      patch.needs_review = false;
      patch.review_hold_until = null;
      patch.write_deadline_at = null;
    }
    if (data.action === "approve") {
      // Approve always sends the story straight into Write & Verify with the
      // Write & Verify countdown running.
      patch.status = forwardStatus(from, "writing");
      patch.needs_review = false;
      patch.review_hold_until = null;
      patch.review_reason = null;
      patch.attempts = 0;
      patch.write_deadline_at = writeVerifyDeadline();
    }
    if (data.action === "hold") {
      // Keep the lead in the review queue indefinitely until an editor acts.
      patch.needs_review = true;
      patch.review_hold_until = null;
      patch.review_reason = "Held by editor";
    }
    if (data.action === "retry") {
      patch.status = forwardStatus(from, "shortlisted");
      patch.needs_review = false;
      patch.review_hold_until = null;
      patch.attempts = 0;
      patch.last_error = null;
      if (isWriteVerify(patch.status as string)) patch.write_deadline_at = writeVerifyDeadline();
    }
    if (data.action === "publish") {
      // A verified, complete article goes straight to Publish & Distribute;
      // anything else finishes verification inside the Write & Verify window.
      patch.status = hasArticle ? "publishing" : forwardStatus(from, "scored");
      patch.needs_review = false;
      patch.review_hold_until = null;
      patch.review_reason = null;
      patch.attempts = 0;
      patch.write_deadline_at = hasArticle ? null : writeVerifyDeadline();
    }

    const { error } = await db
      .from("newsroom_leads")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    await db.from("newsroom_events").insert({
      lead_id: data.id,
      stage: "human",
      level: "info",
      message: `Editor action: ${data.action}`,
      payload: { by: context.userId } as never,
    } as never);

    return { ok: true };
  });

// ── Clear the whole Write stage ────────────────────────────────────────────
// Editor kill switch: shelves every lead still in Write & Verify (writing,
// written, scored, needs_review, failed) so no pending writing task continues.
// Leads are archived, not deleted, so the trail survives.
export const clearWriteStage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      let cleared = 0;
      for (const lead of inMemoryLeads) {
        if (isWriteVerify(lead.status)) {
          lead.status = "archived";
          lead.needs_review = false;
          lead.review_hold_until = null;
          lead.write_deadline_at = null;
          lead.last_error = null;
          cleared += 1;
          pushInMemoryEvent(
            lead.id,
            "human",
            "info",
            "Editor action: clear Write panel (archived)",
            {
              by: context.userId,
            },
          );
        }
      }
      return { ok: true, cleared };
    }
    const { data: rows, error } = await db
      .from("newsroom_leads")
      .update({
        status: "archived",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: null,
        last_error: null,
      } as never)
      .in("status", [...WRITE_VERIFY_STATUSES])
      .select("id");
    if (error) throw new Error(error.message);
    const ids = ((rows ?? []) as { id: string }[]).map((r) => r.id);
    if (ids.length) {
      await db.from("newsroom_events").insert(
        ids.map((id) => ({
          lead_id: id,
          stage: "human",
          level: "info",
          message: "Editor action: clear Write panel (archived)",
          payload: { by: context.userId } as never,
        })) as never,
      );
    }
    return { ok: true, cleared: ids.length };
  });

// ── Clear the whole Discover, Prepare & Verify stage ───────────────────────
// Editor cleanup switch: archives every stale lead sitting in discovered,
// shortlisted, researching or fact_checking so backlogs that never reached
// writing can be cleared in one click while keeping the audit trail.
export const clearPrepareStage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      let cleared = 0;
      for (const lead of inMemoryLeads) {
        if (isPrepareStage(lead.status)) {
          lead.status = "archived";
          lead.needs_review = false;
          lead.review_hold_until = null;
          lead.write_deadline_at = null;
          lead.last_error = null;
          cleared += 1;
          pushInMemoryEvent(
            lead.id,
            "human",
            "info",
            "Editor action: clear Discover & Prepare panel (archived)",
            { by: context.userId },
          );
        }
      }
      return { ok: true, cleared };
    }
    const { data: rows, error } = await db
      .from("newsroom_leads")
      .update({
        status: "archived",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: null,
        last_error: null,
      } as never)
      .in("status", [...PREPARE_STATUSES])
      .select("id");
    if (error) throw new Error(error.message);
    const ids = ((rows ?? []) as { id: string }[]).map((r) => r.id);
    if (ids.length) {
      await db.from("newsroom_events").insert(
        ids.map((id) => ({
          lead_id: id,
          stage: "human",
          level: "info",
          message: "Editor action: clear Discover & Prepare panel (archived)",
          payload: { by: context.userId } as never,
        })) as never,
      );
    }
    return { ok: true, cleared: ids.length };
  });

// ── Recall / unpublish a live article ──────────────────────────────────────
export const recallPublishedLead = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().min(1), reason: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const idx = inMemoryLeads.findIndex((l) => l.id === data.id);
      if (idx !== -1) {
        const reason = data.reason?.trim() || "Recalled by editor";
        inMemoryLeads[idx].status = "needs_review";
        inMemoryLeads[idx].needs_review = true;
        inMemoryLeads[idx].review_reason = reason;
        inMemoryLeads[idx].recalled_at = new Date().toISOString();
        inMemoryLeads[idx].recall_reason = reason;
        pushInMemoryEvent(
          data.id,
          "human",
          "warn",
          `Article recalled from the live site: ${reason}`,
          {
            by: context.userId,
          },
        );
      }
      return { ok: true };
    }
    const { data: lead } = await db
      .from("newsroom_leads")
      .select("id, post_id, story_id, title")
      .eq("id", data.id)
      .maybeSingle();
    if (!lead) throw new Error("Lead not found");

    if (lead.post_id) {
      await db
        .from("news_posts")
        .update({ status: "draft", visibility: "unlisted", published_at: null } as never)
        .eq("id", lead.post_id);
    }
    if (lead.story_id) {
      await db
        .from("news_stories")
        .update({ status: "draft" } as never)
        .eq("id", lead.story_id);
    }

    const reason = data.reason?.trim() || "Recalled by editor";
    const { error } = await db
      .from("newsroom_leads")
      .update({
        status: "needs_review",
        needs_review: true,
        review_reason: reason,
        recalled_at: new Date().toISOString(),
        recall_reason: reason,
        monitor_until: null,
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    await db.from("newsroom_events").insert({
      lead_id: data.id,
      stage: "human",
      level: "warn",
      message: `Article recalled from the live site: ${reason}`,
      payload: { by: context.userId, post_id: lead.post_id } as never,
    } as never);

    return { ok: true };
  });

export const getLeadDetail = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const lead = inMemoryLeads.find((l) => l.id === data.id) ?? null;
      const events = inMemoryEvents.filter((e) => e.lead_id === data.id);
      return { lead, events };
    }
    const [{ data: lead }, { data: events }] = await Promise.all([
      db.from("newsroom_leads").select("*").eq("id", data.id).maybeSingle(),
      db
        .from("newsroom_events")
        .select("id, stage, level, message, payload, created_at")
        .eq("lead_id", data.id)
        .order("created_at", { ascending: true })
        .limit(200),
    ]);
    return { lead, events: events ?? [] };
  });

// ── Sources ────────────────────────────────────────────────────────────────
export const upsertNewsroomSource = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1).max(128).optional(),
        name: z.string().min(1),
        domain: z.string().min(3),
        url: z.string().url().nullable().optional(),
        kind: z.string().default("rss"),
        tier: z.number().min(1).max(4),
        topics: z.array(z.string()).default([]),
        regions: z.array(z.string()).default([]),
        enabled: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const row = {
      id: data.id ?? crypto.randomUUID(),
      name: data.name,
      url: data.url ?? null,
      kind: data.kind,
      tier: data.tier,
      topics: data.topics,
      regions: data.regions,
      enabled: data.enabled,
      domain: data.domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, ""),
      priority: 2,
      reliability: 85,
      official: data.tier === 1,
      last_fetched_at: null as string | null,
      last_status: "pending",
      last_error: null as string | null,
      items_found: 0,
      leads_contributed: 0,
      consecutive_failures: 0,
    };
    if (isFallbackDb(db)) {
      const idx = inMemorySources.findIndex((s) => s.id === row.id);
      if (idx === -1) inMemorySources.push(row);
      else inMemorySources[idx] = { ...inMemorySources[idx], ...row };
      return { ok: true };
    }
    const { error } = await db.from("newsroom_sources").upsert({
      ...data,
      domain: row.domain,
    } as never);
    if (error) throw new Error(error.message);
    // Enable/disable takes effect immediately across every fetcher and cache layer.
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }, { invalidateFeedsCache }] =
      await Promise.all([
        import("./source-policy.server"),
        import("./source-registry.server"),
        import("./intelligence/ingest.server"),
      ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    invalidateFeedsCache();
    return { ok: true };
  });

export const deleteNewsroomSource = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1).max(128) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      inMemorySources = inMemorySources.filter((s) => s.id !== data.id);
      return { ok: true };
    }
    const { error } = await db.from("newsroom_sources").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }, { invalidateFeedsCache }] =
      await Promise.all([
        import("./source-policy.server"),
        import("./source-registry.server"),
        import("./intelligence/ingest.server"),
      ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    invalidateFeedsCache();
    return { ok: true };
  });

// ── Social monitoring roster ───────────────────────────────────────────────
export const upsertSocialAccount = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1).max(128).optional(),
        platform: z.string().default("x"),
        handle: z.string().min(1),
        display_name: z.string().min(1),
        account_type: z.string().default("official"),
        tier: z.number().min(1).max(4).default(2),
        priority: z.coerce.number().int().min(1).max(10).catch(3).default(3),
        verified: z.boolean().default(true),
        topics: z.array(z.string()).default([]),
        regions: z.array(z.string()).default([]),
        enabled: z.boolean().default(true),
        notes: z.string().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const cleanHandle = data.handle
      .trim()
      .replace(/^@/, "")
      .replace(/^https?:\/\/[^/]+\//, "");
    if (isFallbackDb(db)) {
      const idx = inMemorySocialAccounts.findIndex(
        (a) =>
          (data.id && a.id === data.id) ||
          (a.platform === data.platform && a.handle === cleanHandle),
      );
      const next = {
        id: data.id ?? crypto.randomUUID(),
        platform: data.platform,
        handle: cleanHandle,
        display_name: data.display_name,
        account_type: data.account_type,
        tier: data.tier,
        priority: data.priority,
        verified: data.verified,
        topics: data.topics,
        regions: data.regions,
        enabled: data.enabled,
        notes: data.notes ?? null,
        last_checked_at: null as string | null,
        last_status: "pending",
        items_found: 0,
        leads_contributed: 0,
      };
      if (idx === -1) inMemorySocialAccounts.push(next);
      else inMemorySocialAccounts[idx] = { ...inMemorySocialAccounts[idx], ...next };
      return { ok: true };
    }
    const row = {
      ...data,
      handle: cleanHandle,
      updated_at: new Date().toISOString(),
    };
    const { error } = await db
      .from("newsroom_social_accounts")
      .upsert(row as never, { onConflict: data.id ? "id" : "platform,handle" });
    if (error) throw new Error(error.message);
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }] = await Promise.all([
      import("./source-policy.server"),
      import("./source-registry.server"),
    ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    return { ok: true };
  });

export const deleteSocialAccount = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1).max(128) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      inMemorySocialAccounts = inMemorySocialAccounts.filter((a) => a.id !== data.id);
      return { ok: true };
    }
    const { error } = await db.from("newsroom_social_accounts").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }] = await Promise.all([
      import("./source-policy.server"),
      import("./source-registry.server"),
    ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    return { ok: true };
  });

export const syncNewsroomSourcesRegistry = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const knownDomains = new Set(inMemorySources.map((s) => s.domain));
      const addedSources = buildFallbackSources().filter((s) => !knownDomains.has(s.domain));
      inMemorySources.push(...addedSources);

      const knownSocial = new Set(
        inMemorySocialAccounts.map((a) => `${a.platform}:${a.handle.toLowerCase()}`),
      );
      const addedSocial = buildFallbackSocialAccounts().filter(
        (a) => !knownSocial.has(`${a.platform}:${a.handle.toLowerCase()}`),
      );
      inMemorySocialAccounts.push(...addedSocial);

      return {
        sources: addedSources.length,
        feeds: addedSources.length,
        socialAccounts: addedSocial.length,
        totalSources: inMemorySources.length,
        totalSocialAccounts: inMemorySocialAccounts.length,
      };
    }

    if (isFirestoreQuotaCooldownActive()) {
      throw new Error(
        "Firestore daily quota exceeded (429). Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
      );
    }

    const [{ ensureRegistrySeeded, REGISTRY_SEED_VERSION }, { ensureSocialAccountsSeeded }] =
      await Promise.all([import("./intelligence/ingest.server"), import("./social.server")]);
    const [srcRes, socRes, curSettings] = await Promise.all([
      ensureRegistrySeeded(),
      ensureSocialAccountsSeeded(),
      db.from("newsroom_settings").select("config").eq("id", "default").maybeSingle(),
    ]);
    if (isFirestoreQuotaCooldownActive()) {
      throw new Error(
        "Firestore daily quota exceeded (429) while syncing sources. Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
      );
    }
    const existingSyncCfg = (curSettings.data?.config as Record<string, unknown> | undefined) ?? {};
    const syncPatch: Record<string, unknown> = {
      id: "default",
      config: {
        ...existingSyncCfg,
        sources_registry_version: REGISTRY_SEED_VERSION,
        ...(existingSyncCfg.discovery_enabled_v1
          ? {}
          : {
              discovery_enabled_v1: true,
              autonomous_mode: "full_news",
              operating_mode:
                existingSyncCfg.operating_mode === "manual" || !existingSyncCfg.operating_mode
                  ? "autonomous"
                  : existingSyncCfg.operating_mode,
            }),
      },
    };
    if (!existingSyncCfg.discovery_enabled_v1) {
      syncPatch.enabled = true;
      syncPatch.emergency_stop = false;
    }
    const { error: settingsErr } = await db
      .from("newsroom_settings")
      .upsert(syncPatch as never, { onConflict: "id" });
    if (settingsErr) {
      if (settingsErr.code === "429" || isFirestoreQuotaCooldownActive()) {
        throw new Error(
          "Firestore daily quota exceeded (429) while saving sync state. Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
        );
      }
      console.warn("[newsroom] Failed to record sources_registry_version:", settingsErr.message);
    }
    const [srcCountRes, socCountRes] = await Promise.all([
      db.from("newsroom_sources").select("id", { count: "exact", head: true }),
      db.from("newsroom_social_accounts").select("id", { count: "exact", head: true }),
    ]);
    if (
      srcCountRes.error?.code === "429" ||
      socCountRes.error?.code === "429" ||
      isFirestoreQuotaCooldownActive()
    ) {
      throw new Error(
        "Firestore daily quota exceeded (429). Quota resets at midnight Pacific — upgrade your Firebase plan to load and sync sources now.",
      );
    }
    if (srcCountRes.error || socCountRes.error) {
      throw new Error(
        srcCountRes.error?.message ??
          socCountRes.error?.message ??
          "Could not read source registry",
      );
    }
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }, { invalidateFeedsCache }] =
      await Promise.all([
        import("./source-policy.server"),
        import("./source-registry.server"),
        import("./intelligence/ingest.server"),
      ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    invalidateFeedsCache();
    return {
      sources: srcRes.sources,
      feeds: srcRes.feeds,
      socialAccounts: socRes.socialAccounts,
      totalSources: srcCountRes.count ?? srcRes.sources,
      totalSocialAccounts: socCountRes.count ?? socRes.socialAccounts,
    };
  });

// ── Source Monitoring Dashboard ────────────────────────────────────────────
export const getSourceMonitor = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const mode = String(
        (inMemoryNewsroomSettings.config as Record<string, unknown>).autonomous_mode ?? "full_news",
      );
      return {
        engine: {
          enabled: inMemoryNewsroomSettings.enabled,
          emergency_stop: inMemoryNewsroomSettings.emergency_stop,
          mode,
          discovery_active:
            inMemoryNewsroomSettings.enabled &&
            !inMemoryNewsroomSettings.emergency_stop &&
            resolveOperatingMode(inMemoryNewsroomSettings.config) !== "manual",
          last_skip_reason: null,
          last_run_at: inMemoryRuns[0]?.started_at ?? null,
        },
        totals: {
          scanned: inMemorySources.length,
          ok: inMemorySources.filter((s) => s.last_status === "ok").length,
          empty: 0,
          failed: inMemorySources.filter((s) => s.last_status === "error").length,
          skipped: 0,
          items: 14,
          clusters: 3,
          duplicates: 2,
          enriched: 7,
          shortlisted: inMemoryLeads.length,
          rejected: inMemoryLeads.filter((l) => l.status === "rejected").length,
          cycles: inMemoryRuns.length,
        },
        leadsToday: inMemoryLeads.filter((l) => l.status !== "rejected").length,
        pool: {
          sources_total: inMemorySources.length,
          sources_enabled: inMemorySources.filter((s) => s.enabled).length,
          never_scanned: inMemorySources.filter((s) => s.enabled && !s.last_fetched_at).length,
          stale: 0,
          failing: inMemorySources.filter((s) => s.enabled && s.last_status === "error").length,
          social_total: inMemorySocialAccounts.length,
          social_enabled: inMemorySocialAccounts.filter((a) => a.enabled).length,
          social_never_checked: inMemorySocialAccounts.filter(
            (a) => a.enabled && !a.last_checked_at,
          ).length,
        },
        recentlyScanned: inMemorySources
          .filter((s) => s.last_fetched_at)
          .map((s) => ({
            id: s.id,
            name: s.name,
            domain: s.domain,
            tier: s.tier,
            status: s.last_status,
            items: s.items_found,
            leads: s.leads_contributed,
            error: s.last_error,
            at: s.last_fetched_at,
          })),
        allSources: inMemorySources.map((s) => ({
          ...normalizeSourceRow(s),
          status: s.last_status ?? (s.last_fetched_at ? "ok" : "pending"),
          items: s.items_found ?? 0,
          leads: s.leads_contributed ?? 0,
          at: s.last_fetched_at ?? null,
        })),
        failing: [],
        topContributors: inMemorySources.map((s) => ({
          domain: s.domain,
          leads: s.leads_contributed,
        })),
        socialActivity: inMemorySocialAccounts
          .filter((a) => a.enabled)
          .map((a) => ({
            id: a.id,
            handle: a.handle,
            name: a.display_name,
            platform: a.platform,
            type: a.account_type,
            status: a.last_status,
            items: a.items_found,
            at: a.last_checked_at,
          })),
        emerging: [],
        serverNow: new Date().toISOString(),
      };
    }
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();

    // Emerging stories are a live board: drop anything not seen in 24h (at most hourly).
    if (
      !isFirestoreQuotaCooldownActive() &&
      Date.now() - lastClusterCleanupAt >= CLUSTER_CLEANUP_INTERVAL_MS
    ) {
      lastClusterCleanupAt = Date.now();
      await db
        .from("newsroom_story_clusters")
        .delete()
        .lt("last_seen_at", since)
        .then(
          () => undefined,
          () => undefined,
        );
    }

    const [sourcesRes, socialRes, runsRes, leadsRes, clustersRes] = await Promise.all([
      db
        .from("newsroom_sources")
        .select(
          "id, name, domain, url, category, official, priority, reliability, tier, kind, enabled, regions, topics, last_fetched_at, last_status, last_error, items_found, leads_contributed, consecutive_failures",
        )
        .order("last_fetched_at", { ascending: false, nullsFirst: false })
        .limit(1000),
      db
        .from("newsroom_social_accounts")
        .select(
          "id, handle, display_name, platform, account_type, enabled, last_checked_at, last_status, items_found, leads_contributed",
        )
        .order("last_checked_at", { ascending: false, nullsFirst: false })
        .limit(1000),
      db
        .from("newsroom_runs")
        .select("id, kind, status, stats, started_at, finished_at")
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .limit(60),
      db
        .from("newsroom_leads")
        .select("domain, status, discovered_at")
        .gte("discovered_at", since)
        .limit(2000),
      db
        .from("newsroom_story_clusters")
        .select(
          "cluster_key, title, topic, region, mentions, cycles, domains, status, first_seen_at, last_seen_at, lead_id",
        )
        .gte("last_seen_at", since)
        .order("mentions", { ascending: false })
        .limit(25),
    ]);

    const sources = (sourcesRes.data ?? []) as any[];
    const social = (socialRes.data ?? []) as any[];
    const runs = (runsRes.data ?? []) as any[];
    const leads = (leadsRes.data ?? []) as any[];

    // Roll up the last 24h of discovery stats recorded on each cycle.
    const totals = {
      scanned: 0,
      ok: 0,
      empty: 0,
      failed: 0,
      skipped: 0,
      items: 0,
      clusters: 0,
      duplicates: 0,
      enriched: 0,
      shortlisted: 0,
      rejected: 0,
      cycles: 0,
    };
    for (const r of runs) {
      const d = (r.stats?.discovery ?? {}) as Record<string, number>;
      if (!d || typeof d !== "object" || d.sources_scanned == null) continue;
      totals.cycles++;
      totals.scanned += d.sources_scanned ?? 0;
      totals.ok += d.sources_ok ?? 0;
      totals.empty += d.sources_empty ?? 0;
      totals.failed += d.sources_failed ?? 0;
      totals.skipped += d.sources_skipped ?? 0;
      totals.items += d.items ?? 0;
      totals.clusters += d.clusters ?? 0;
      totals.duplicates += d.duplicates ?? 0;
      totals.enriched += d.enriched ?? 0;
      totals.shortlisted += d.shortlisted ?? 0;
      totals.rejected += d.rejected ?? 0;
    }

    const leadsByDomain = new Map<string, number>();
    for (const l of leads) {
      if (l.status === "rejected" || !l.domain) continue;
      leadsByDomain.set(l.domain, (leadsByDomain.get(l.domain) ?? 0) + 1);
    }

    // Why discovery may look "stalled": the engine only scans sources in
    // full_news mode, and only when it is enabled and not emergency-stopped.
    const settingsRes = await db
      .from("newsroom_settings")
      .select("enabled, emergency_stop, config")
      .eq("id", "default")
      .maybeSingle();
    const activeSettings = settingsRes.error
      ? settingsRes.data
      : ((await ensureDiscoveryActivatedOnce(
          db,
          settingsRes.data as any,
          settingsRes.error,
        )) as any);
    const cfgRaw = (activeSettings?.config ?? {}) as Record<string, unknown>;
    const mode = (cfgRaw.autonomous_mode as string) ?? "full_news";
    const lastRun = runs[0];
    const lastSkip =
      typeof (lastRun?.stats?.discovery as any)?.skipped === "string"
        ? ((lastRun!.stats.discovery as any).skipped as string)
        : null;

    const sortedSources = [...sources].sort((a, b) => {
      const enDiff = Number(b.enabled !== false) - Number(a.enabled !== false);
      if (enDiff !== 0) return enDiff;
      const offDiff = Number(Boolean(b.official)) - Number(Boolean(a.official));
      if (offDiff !== 0) return offDiff;
      const tierDiff = (Number(a.tier) || 2) - (Number(b.tier) || 2);
      if (tierDiff !== 0) return tierDiff;
      return String(a.name ?? a.domain ?? "").localeCompare(String(b.name ?? b.domain ?? ""));
    });

    const staleAfter = Date.now() - 6 * 3600_000;
    return {
      engine: {
        enabled: Boolean(activeSettings?.enabled),
        emergency_stop: Boolean(activeSettings?.emergency_stop),
        mode,
        discovery_active:
          Boolean(activeSettings?.enabled) &&
          !activeSettings?.emergency_stop &&
          mode === "full_news",
        last_skip_reason: lastSkip,
        last_run_at: lastRun?.started_at ?? null,
      },
      totals,
      leadsToday: leads.filter((l) => l.status !== "rejected").length,

      pool: {
        sources_total: sources.length,
        sources_enabled: sources.filter((s) => s.enabled !== false).length,
        never_scanned: sources.filter((s) => s.enabled !== false && !s.last_fetched_at).length,
        stale: sources.filter(
          (s) =>
            s.enabled !== false && s.last_fetched_at && Date.parse(s.last_fetched_at) < staleAfter,
        ).length,
        failing: sources.filter((s) => s.enabled !== false && s.last_status === "error").length,
        social_total: social.length,
        social_enabled: social.filter((a) => a.enabled !== false).length,
        social_never_checked: social.filter((a) => a.enabled !== false && !a.last_checked_at)
          .length,
      },
      recentlyScanned: sources
        .filter((s) => s.last_fetched_at)
        .slice(0, 40)
        .map((s) => ({
          id: s.id,
          name: s.name,
          domain: s.domain,
          tier: s.tier,
          status: s.last_status ?? "pending",
          items: s.items_found ?? 0,
          leads: leadsByDomain.get(s.domain) ?? 0,
          error: s.last_error,
          at: s.last_fetched_at,
        })),
      allSources: sortedSources.map((s) => ({
        ...normalizeSourceRow(s),
        status: s.last_status ?? (s.last_fetched_at ? "ok" : "pending"),
        items: s.items_found ?? 0,
        leads: leadsByDomain.get(s.domain) ?? 0,
        at: s.last_fetched_at ?? null,
      })),
      failing: sources
        .filter((s) => s.enabled && s.last_status === "error")
        .slice(0, 20)
        .map((s) => ({
          id: s.id,
          name: s.name,
          domain: s.domain,
          error: s.last_error,
          at: s.last_fetched_at,
        })),
      topContributors: Array.from(leadsByDomain.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([domain, leads]) => ({ domain, leads })),
      socialActivity: social
        .filter((a) => a.enabled)
        .slice(0, 30)
        .map((a) => ({
          id: a.id,
          handle: a.handle,
          name: a.display_name,
          platform: a.platform,
          type: a.account_type,
          status: a.last_status ?? "pending",
          items: a.items_found ?? 0,
          at: a.last_checked_at,
        })),
      emerging: (clustersRes.data ?? []) as any[],
      serverNow: new Date().toISOString(),
    };
  });

// ── Manual News Intake (human-directed newsroom) ───────────────────────────

export const submitNewsIntake = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().max(260).optional(),
        origin: z.string().max(60).optional(),
        category: z.string().max(60).optional(),
        region: z.enum(["KE", "AF", "WORLD"]).optional(),
        verification_status: z.string().max(120).optional(),
        urls: z.string().max(4000).optional(),
        notes: z.string().max(20000).optional(),
        meta: z
          .object({
            source_name: z.string().max(200).optional(),
            account: z.string().max(200).optional(),
            platform: z.string().max(100).optional(),
            published_at: z.string().max(60).optional(),
            captured_at: z.string().max(60).optional(),
          })
          .optional(),

        note: z.string().max(600).optional(),
        angles: z.array(z.string().max(600)).max(5).optional(),
        format: z.string().max(40).optional(),
        breaking: z.boolean().optional(),
        mode: z.enum(["single_story", "separate"]).optional(),
        agent_brief: z.boolean().optional(),
        skip_research_and_verification: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const title =
        data.title?.trim().slice(0, 180) ||
        (data.notes ?? "").split(/\n+/)[0]?.trim().slice(0, 180) ||
        (data.urls ?? "").split(/\s+/)[0]?.trim().slice(0, 180) ||
        data.note?.slice(0, 180) ||
        "Manual News Desk Commission";
      const urls = (data.urls ?? "").split(/\s+/).filter((u) => /^https?:\/\//i.test(u));
      const leadId = crypto.randomUUID();
      const now = new Date().toISOString();
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 80);
      inMemoryLeads.unshift({
        id: leadId,
        title,
        url: urls[0] ?? "",
        domain: data.meta?.source_name ?? "mwenendoafrica.business",
        topic: data.category || "african-business",
        region: data.region || "KE",
        status: "published",
        priority: data.breaking ? 5 : 4,
        confidence: 92,
        source_tier: 1,
        risk_flags: [],
        needs_review: false,
        review_reason: null,
        review_hold_until: null,
        write_deadline_at: null,
        recalled_at: null,
        recall_reason: null,
        last_error: null,
        discovered_at: now,
        published_at: now,
        post_id: null,
        story_id: null,
        score_breakdown: { freshness: 95, relevance: 92, authority: 90 },
      });
      pushInMemoryEvent(
        leadId,
        "write",
        `Sent straight to writing (research & verification skipped): ${title}`,
      );
      pushInMemoryEvent(leadId, "publish", "info", `Published live: ${title}`, { slug });
      return {
        results: [
          {
            lead_id: leadId,
            title,
            urls,
            original_coverage: urls.length >= 3,
            status: "published",
            slug,
          },
        ],
        skipped: [],
      } as any;
    }
    const { submitManualIntake } = await import("./intake.server");
    const res = await submitManualIntake({
      title: data.title,
      origin: data.origin,
      category: data.category,
      region: data.region,
      verification_status: data.verification_status,
      urls: data.urls,
      notes: data.notes,
      meta: data.meta,
      note: data.note,
      angles: data.angles,
      format: data.format,
      breaking: data.breaking,
      mode: data.mode ?? "single_story",
      process: true,
      commissioned_by: context.userId,
      agent_brief: data.agent_brief,
      skip_research_and_verification: data.skip_research_and_verification ?? true,
    });
    return JSON.parse(JSON.stringify(res)) as typeof res;
  });

/**
 * Commission an emerging story cluster: sends it to the Desk as a normal
 * intake so it is written and verified like any other lead. Never publishes.
 */
export const commissionCluster = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ cluster_key: z.string().min(1).max(300) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const leadId = crypto.randomUUID();
      return { lead_id: leadId, already: false, title: data.cluster_key };
    }
    const { data: row } = await db
      .from("newsroom_story_clusters")
      .select("cluster_key, title, topic, region, mentions, cycles, domains, lead_id, status")
      .eq("cluster_key", data.cluster_key)
      .maybeSingle();
    if (!row) throw new Error("Story cluster not found");
    const c = row as Record<string, any>;
    if (c.lead_id)
      return { lead_id: c.lead_id as string, already: true, title: String(c.title ?? "") };

    const domains: string[] = Array.isArray(c.domains) ? (c.domains as string[]) : [];
    const notes = [
      `Emerging story cluster: ${c.title}`,
      `\nMomentum: ${c.mentions ?? 0} report(s) across ${c.cycles ?? 1} discovery cycle(s) and ${domains.length} outlet(s).`,
      c.topic ? `\nTopic: ${c.topic}` : "",
      c.region ? `\nRegion: ${c.region}` : "",
      domains.length ? `\nOutlets carrying it:\n${domains.map((d) => `- ${d}`).join("\n")}` : "",
      "\nWrite this as original Mwenendo reporting. Verify independently before publication and attribute every claim.",
    ].join("");

    const { submitManualIntake } = await import("./intake.server");
    const { results } = await submitManualIntake({
      notes,
      note: `Commissioned from the source monitor: ${String(c.title ?? "").slice(0, 200)}`,
      mode: "single_story",
      meta: { source_name: domains[0] ?? "emerging cluster" } as never,
      process: true,
    });

    const leadId = results[0]?.lead_id ?? null;
    if (leadId) {
      await db
        .from("newsroom_story_clusters")
        .update({ lead_id: leadId, status: "lead" } as never)
        .eq("cluster_key", data.cluster_key);
    }
    return { lead_id: leadId, already: false, title: String(c.title ?? "") };
  });

/** Manually commission an evergreen piece from the autonomous desk. */
export const commissionEvergreen = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().min(1).max(3).optional() }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        commissioned: 0,
        titles: [],
        skipped: "Connect Firebase Firestore for evergreen persistence",
      };
    }
    const { loadSettings } = await import("./pipeline.server");
    const { commissionEvergreenLeads } = await import("./evergreen.server");
    const settings = await loadSettings();
    const res = await commissionEvergreenLeads(settings.config, { limit: data.limit ?? 1 });
    return JSON.parse(JSON.stringify(res)) as {
      commissioned?: number;
      titles?: string[];
      skipped?: string;
      error?: string;
      today?: number;
      cap?: number;
    };
  });

/** Suggest unique, high-performing story angles from submitted notes and links. */
export const suggestIntakeAngles = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        urls: z.string().max(4000).optional(),
        notes: z.string().max(20000).optional(),
        note: z.string().max(600).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const headline =
        (data.notes ?? data.note ?? "the development").split(/\n+/)[0]?.trim().slice(0, 80) ||
        "the development";
      return {
        angles: [
          {
            headline: `What ${headline} means for Kenyan businesses and consumers`,
            angle: `Explain the direct practical and financial impact of ${headline} on households and companies.`,
            why: "Clear reader-stake framing performs strongly with business and general audiences.",
            audience_hook: headline,
            performance_score: 90,
          },
          {
            headline: `How regulators and rivals are responding to ${headline}`,
            angle: `Track the market, competitive and regulatory reaction triggered by ${headline}.`,
            why: "Shows second-order effects beyond the initial announcement.",
            audience_hook: headline,
            performance_score: 84,
          },
          {
            headline: `Key numbers behind ${headline} and what happens next`,
            angle: `Break down the verified figures, timeline and immediate milestones ahead.`,
            why: "Data-led explainers earn high completion and search traffic.",
            audience_hook: headline,
            performance_score: 79,
          },
        ],
      } as any;
    }
    const { suggestStoryAngles } = await import("./intake.server");
    try {
      const res = await suggestStoryAngles({ urls: data.urls, notes: data.notes, note: data.note });
      return JSON.parse(JSON.stringify(res)) as typeof res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not suggest angles";
      if (err instanceof Error && err.name === "AiBudgetExceeded") {
        throw new Error(
          "Daily AI budget reached. Use free-tier drafting or write the angle manually.",
        );
      }
      throw new Error(msg);
    }
  });

/**
 * Draft a complete journalistic article straight from supplied news sources and
 * editor brief on the free Gemini tier (gemini-helium / gemini-3.5-flash-lite).
 * Requires no paid API credits and works whether Firestore is connected or not.
 */
export const draftFromSourcesNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().max(260).optional(),
        origin: z.string().max(60).optional(),
        category: z.string().max(60).optional(),
        region: z.enum(["KE", "AF", "WORLD"]).optional(),
        verification_status: z.string().max(120).optional(),
        urls: z.string().max(4000).optional(),
        notes: z.string().max(20000).optional(),
        meta: z
          .object({
            source_name: z.string().max(200).optional(),
            account: z.string().max(200).optional(),
            platform: z.string().max(100).optional(),
            published_at: z.string().max(60).optional(),
            captured_at: z.string().max(60).optional(),
          })
          .optional(),
        note: z.string().max(600).optional(),
        format: z.string().max(40).optional(),
        breaking: z.boolean().optional(),
        agent_brief: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { draftArticleFromSources } = await import("./intake.server");
    const res = await draftArticleFromSources({
      title: data.title,
      origin: data.origin,
      category: data.category,
      region: data.region,
      verification_status: data.verification_status,
      urls: data.urls,
      notes: data.notes,
      meta: data.meta,
      note: data.note,
      format: data.format,
      breaking: data.breaking,
      agent_brief: data.agent_brief,
    });
    return JSON.parse(JSON.stringify(res)) as typeof res;
  });

/**
 * Editor-triggered Facebook picture post for a published article.
 * Uses the exact same branded package + Publer channel as the autonomous flow.
 */
export const postArticleToFacebookNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        postId: z.string().uuid(),
        platforms: z
          .array(z.enum(["facebook", "twitter"]))
          .min(1)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const platforms = data.platforms ?? ["facebook"];
    if (isFallbackDb(db)) {
      return {
        ok: false,
        message: "Social publishing requires Firebase & Buffer integration to be connected.",
      };
    }

    const { data: post, error } = await db
      .from("news_posts")
      .select("id, title, slug, excerpt, body, category, cover_image_url, status, user_id")
      .eq("id", data.postId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!post) throw new Error("Article not found");
    const p = post as any;
    if (p.status !== "published")
      throw new Error("Publish the article before posting it to Facebook");

    const { loadSettings } = await import("./pipeline.server");
    const { enqueueAutoPost, processAutoPostQueue } = await import("./autopost.server");
    const settings = await loadSettings();

    const enqueued = await enqueueAutoPost({
      cfg: settings.config,
      postId: p.id,
      slug: p.slug,
      headline: p.title,
      standfirst: p.excerpt ?? "",
      bodyMd: p.body ?? "",
      category: p.category ?? "news",
      coverUrl: p.cover_image_url ?? null,
      ownerId: p.user_id ?? context.userId,
      onlyPlatforms: platforms,
      manual: true,
    });

    if (enqueued.queued === 0) {
      const reason =
        enqueued.skipped === "already_posted"
          ? "This article is already live on the selected network(s)."
          : enqueued.skipped === "paused"
            ? "Social distribution is on emergency pause."
            : enqueued.skipped || "Could not build the social package.";
      return { ok: false, message: reason };
    }

    const result = await processAutoPostQueue(settings.config, { limit: 3, force: true });
    return {
      ok: true,
      message: `Queued via Buffer for ${platforms.map((p) => (p === "twitter" ? "X" : "Facebook")).join(" and ")}.`,
      result: JSON.stringify(result),
    };
  });

// ── AI cost ────────────────────────────────────────────────────────────────
/** Today's newsroom AI spend, broken down by task, for the Command Centre. */
export const getNewsroomAiSpend = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const day = new Date().toISOString().slice(0, 10);
    if (isFallbackDb(db)) {
      return {
        day,
        totals: { calls: 0, cache_hits: 0, skipped: 0, tokens: 0, usd: 0 },
        byTask: [],
      };
    }
    const { data } = await db
      .from("newsroom_ai_usage")
      .select("name, tier, calls, cache_hits, skipped, prompt_tokens, completion_tokens, est_usd")
      .eq("day", day);
    const rows = (data ?? []) as Array<{
      name: string;
      tier: string | null;
      calls: number | null;
      cache_hits: number | null;
      skipped: number | null;
      prompt_tokens: number | null;
      completion_tokens: number | null;
      est_usd: number | null;
    }>;
    const num = (v: number | null | undefined) => Number(v ?? 0);
    const totals = rows.reduce(
      (acc, r) => ({
        calls: acc.calls + num(r.calls),
        cache_hits: acc.cache_hits + num(r.cache_hits),
        skipped: acc.skipped + num(r.skipped),
        tokens: acc.tokens + num(r.prompt_tokens) + num(r.completion_tokens),
        usd: acc.usd + num(r.est_usd),
      }),
      { calls: 0, cache_hits: 0, skipped: 0, tokens: 0, usd: 0 },
    );
    const byTask = rows
      .map((r) => ({
        task: r.name,
        tier: r.tier ?? "lite",
        calls: num(r.calls),
        cache_hits: num(r.cache_hits),
        skipped: num(r.skipped),
        usd: num(r.est_usd),
      }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 12);
    return { day, totals, byTask };
  });

// ── AI usage monitor ───────────────────────────────────────────────────────
/**
 * Rolling AI usage report for the admin monitor: spend by day and by feature,
 * cost per published article, savings from caching and rule-first shortcuts,
 * plus deterministic optimisation recommendations.
 */
export const getNewsroomAiUsageReport = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ days: z.number().min(1).max(30).default(7) })
      .partial()
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const days = data?.days ?? 7;
    const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
    if (isFallbackDb(db)) {
      return {
        from,
        days,
        totals: {
          calls: 0,
          cache_hits: 0,
          skipped: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          usd: 0,
          tokens: 0,
        },
        byDay: [],
        byFeature: [],
        articles: 0,
        cost_per_article: 0,
        savings: { usd: 0, calls: 0, avoid_rate: 0 },
        recommendations: [
          {
            level: "info" as const,
            title: "Usage looks lean",
            detail:
              "Caching, rule-first filing and tiering are absorbing most of the load. No action needed.",
          },
        ],
      };
    }
    const fromTs = new Date(`${from}T00:00:00.000Z`).toISOString();

    const [usageRes, postsRes] = await Promise.all([
      db
        .from("newsroom_ai_usage")
        .select(
          "day, name, tier, model, calls, cache_hits, skipped, prompt_tokens, completion_tokens, est_usd",
        )
        .gte("day", from),
      db.from("news_posts").select("id", { count: "exact", head: true }).gte("created_at", fromTs),
    ]);

    type Row = {
      day: string;
      name: string;
      tier: string | null;
      model: string | null;
      calls: number | null;
      cache_hits: number | null;
      skipped: number | null;
      prompt_tokens: number | null;
      completion_tokens: number | null;
      est_usd: number | null;
    };
    const rows = (usageRes.data ?? []) as Row[];
    const n = (v: number | null | undefined) => Number(v ?? 0);

    const totals = rows.reduce(
      (a, r) => ({
        calls: a.calls + n(r.calls),
        cache_hits: a.cache_hits + n(r.cache_hits),
        skipped: a.skipped + n(r.skipped),
        prompt_tokens: a.prompt_tokens + n(r.prompt_tokens),
        completion_tokens: a.completion_tokens + n(r.completion_tokens),
        usd: a.usd + n(r.est_usd),
      }),
      { calls: 0, cache_hits: 0, skipped: 0, prompt_tokens: 0, completion_tokens: 0, usd: 0 },
    );

    // By feature (task name), with the average cost of one real call so we can
    // price what caching and the rule-first shortcuts avoided.
    const featureMap = new Map<
      string,
      {
        feature: string;
        tier: string;
        calls: number;
        cache_hits: number;
        skipped: number;
        tokens: number;
        usd: number;
      }
    >();
    for (const r of rows) {
      const key = r.name;
      const cur = featureMap.get(key) ?? {
        feature: key,
        tier: r.tier ?? "lite",
        calls: 0,
        cache_hits: 0,
        skipped: 0,
        tokens: 0,
        usd: 0,
      };
      cur.calls += n(r.calls);
      cur.cache_hits += n(r.cache_hits);
      cur.skipped += n(r.skipped);
      cur.tokens += n(r.prompt_tokens) + n(r.completion_tokens);
      cur.usd += n(r.est_usd);
      featureMap.set(key, cur);
    }
    const byFeature = Array.from(featureMap.values())
      .map((f) => ({
        ...f,
        avg_usd: f.calls > 0 ? f.usd / f.calls : 0,
        avg_tokens: f.calls > 0 ? Math.round(f.tokens / f.calls) : 0,
        saved_usd: (f.calls > 0 ? f.usd / f.calls : 0) * (f.cache_hits + f.skipped),
      }))
      .sort((a, b) => b.usd - a.usd);

    const byDayMap = new Map<string, { day: string; calls: number; usd: number; saved: number }>();
    for (const r of rows) {
      const cur = byDayMap.get(r.day) ?? { day: r.day, calls: 0, usd: 0, saved: 0 };
      cur.calls += n(r.calls);
      cur.usd += n(r.est_usd);
      cur.saved += n(r.cache_hits) + n(r.skipped);
      byDayMap.set(r.day, cur);
    }
    const byDay = Array.from(byDayMap.values()).sort((a, b) => a.day.localeCompare(b.day));

    const articles = postsRes.count ?? 0;
    const savedUsd = byFeature.reduce((s, f) => s + f.saved_usd, 0);
    const savedCalls = totals.cache_hits + totals.skipped;
    const avoidRate = totals.calls + savedCalls > 0 ? savedCalls / (totals.calls + savedCalls) : 0;

    // Deterministic recommendations, derived from the numbers only.
    const recommendations: Array<{
      level: "high" | "medium" | "info";
      title: string;
      detail: string;
    }> = [];
    const top = byFeature[0];
    if (top && totals.usd > 0 && top.usd / totals.usd > 0.4) {
      recommendations.push({
        level: "high",
        title: `${top.feature} is ${Math.round((top.usd / totals.usd) * 100)}% of AI spend`,
        detail:
          top.tier === "standard"
            ? "Consider the lite writer tier for routine formats and keep the standard model for complex or high-risk stories."
            : "Trim the prompt for this task or widen its cache window; it dominates spend at the cheapest tier already.",
      });
    }
    for (const f of byFeature.slice(0, 6)) {
      if (f.calls >= 20 && f.cache_hits === 0) {
        recommendations.push({
          level: "medium",
          title: `${f.feature} never hits the cache`,
          detail:
            "Enable reuse for this task (cacheable or a dedupe key) so repeat work stops being re-billed.",
        });
      }
      if (f.avg_tokens > 6000) {
        recommendations.push({
          level: "medium",
          title: `${f.feature} averages ${f.avg_tokens.toLocaleString()} tokens per call`,
          detail:
            "Reduce the context sent with this prompt: fewer source excerpts, shorter snippets, tighter system text.",
        });
      }
    }
    if (avoidRate < 0.25 && totals.calls > 50) {
      recommendations.push({
        level: "high",
        title: "Rule-first coverage is low",
        detail:
          "Fewer than a quarter of AI opportunities are being handled by cache or deterministic rules. Keep 'Try rules before AI' on and raise the cache lifetime.",
      });
    }
    if (articles > 0 && totals.usd / articles > 0.35) {
      recommendations.push({
        level: "medium",
        title: "Cost per article is above target",
        detail:
          "Lower the triage batch size and shorten research excerpts; discovery and research usually carry the excess.",
      });
    }
    if (!recommendations.length) {
      recommendations.push({
        level: "info",
        title: "Usage looks lean",
        detail:
          "Caching, rule-first filing and tiering are absorbing most of the load. No action needed.",
      });
    }

    return {
      from,
      days,
      totals: { ...totals, tokens: totals.prompt_tokens + totals.completion_tokens },
      byDay,
      byFeature: byFeature.slice(0, 14),
      articles,
      cost_per_article: articles > 0 ? totals.usd / articles : 0,
      savings: { usd: savedUsd, calls: savedCalls, avoid_rate: avoidRate },
      recommendations: recommendations.slice(0, 6),
    };
  });

// ── Web extraction provider health ─────────────────────────────────────────
/**
 * Health of the multi-provider extraction chain (Firecrawl -> Jina Reader ->
 * Crawl4AI): status, throughput, rate-limit events, response times and the
 * most recent failovers.
 */
export const getExtractionHealth = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { extractionHealth } = await import("./extract.server");
    return extractionHealth();
  });

/** Live probe of every extraction provider; clears circuits that recover. */
export const testExtractionProviders = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { probeProviders, extractionHealth } = await import("./extract.server");
    const results = await probeProviders("https://www.reuters.com/");
    return { results, health: extractionHealth() };
  });

// ── Visual cost report: credits consumed vs credits saved ──────────────────
export const getVisualCostReport = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ days: z.number().min(1).max(90).default(7) }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        days: data.days,
        generated: 0,
        reused: 0,
        agentAssets: 0,
        duplicatesPrevented: 0,
        agentFailures: 0,
        tasksCreated: 0,
        taskCounts: {},
        spentUsd: 0,
        savedUsd: 0,
      };
    }
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString().slice(0, 10);
    const { data: rows } = await db
      .from("newsroom_ai_usage")
      .select("name, calls, cache_hits, skipped, est_usd")
      .eq("tier", "image")
      .gte("day", since);

    const totals: Record<string, { calls: number; reused: number; skipped: number; usd: number }> =
      {};
    for (const r of (rows ?? []) as Array<{
      name: string;
      calls: number;
      cache_hits: number;
      skipped: number;
      est_usd: number | string;
    }>) {
      const t = (totals[r.name] ??= { calls: 0, reused: 0, skipped: 0, usd: 0 });
      t.calls += r.calls ?? 0;
      t.reused += r.cache_hits ?? 0;
      t.skipped += r.skipped ?? 0;
      t.usd += Number(r.est_usd ?? 0);
    }

    const { data: tasks } = await db.from("newsroom_visual_tasks").select("status");
    const taskCounts: Record<string, number> = {};
    for (const t of (tasks ?? []) as Array<{ status: string }>)
      taskCounts[t.status] = (taskCounts[t.status] ?? 0) + 1;

    const generated = totals["image_generate"]?.calls ?? 0;
    const reused = totals["image_reuse"]?.reused ?? 0;
    const agentAssets = totals["agent_visual_asset"]?.reused ?? 0;
    const duplicatesPrevented = totals["image_task_duplicate_prevented"]?.skipped ?? 0;
    const spentUsd = Math.max(0, totals["image_generate"]?.usd ?? 0);
    const savedUsd =
      Math.abs(totals["image_reuse"]?.usd ?? 0) + (agentAssets + duplicatesPrevented) * 0.04;

    return {
      days: data.days,
      generated,
      reused,
      agentAssets,
      duplicatesPrevented,
      agentFailures: totals["agent_visual_failed"]?.calls ?? 0,
      tasksCreated: totals["image_task_created"]?.calls ?? 0,
      taskCounts,
      spentUsd,
      savedUsd,
    };
  });

// ── Hourly News Brief: the internal intelligence board ──────────────────────
export const getIntelligenceBoard = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const openItems = inMemoryIntelligence.filter((i) =>
        ["new", "triaged"].includes(String(i.status ?? "new")),
      );
      const shelves = BRIEF_SHELVES.map((s) => ({
        value: s.value as string,
        label: s.label as string,
        icon: s.icon as string,
        items: openItems.filter((i) => i.shelf === s.value).slice(0, 8) as any[],
      }));
      return {
        board: {
          shelves,
          total: openItems.length,
          newest: (openItems[0]?.created_at as string | null) ?? null,
          stale: false,
          promoted: [],
        },
        needs: {
          thin_categories: [
            { category: "african-business", published_last_7_days: 3 },
            { category: "african-markets", published_last_7_days: 2 },
            { category: "african-economy", published_last_7_days: 2 },
          ],
          open_items: openItems.length,
          queued_leads: inMemoryLeads.filter((l) => isWriteVerify(l.status)).length,
        },
      };
    }
    const { briefBoard, deskNeeds } = await import("./intelligence-feed.server");
    const [board, needs] = await Promise.all([briefBoard(8), deskNeeds()]);
    return JSON.parse(JSON.stringify({ board, needs })) as {
      board: typeof board;
      needs: typeof needs;
    };
  });

export const commissionIntelligence = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const item = inMemoryIntelligence.find((i) => i.id === data.id);
      if (item) item.status = "commissioned";
      const leadId = crypto.randomUUID();
      if (item) {
        inMemoryLeads.unshift({
          id: leadId,
          title: String(item.headline ?? "Commissioned Story"),
          url: String(item.source_url ?? ""),
          domain: String(item.source_name ?? "mwenendoafrica.business"),
          topic: String(item.category ?? "african-business"),
          region: "KE",
          status: "writing",
          priority: 4,
          confidence: 85,
          source_tier: 1,
          risk_flags: [],
          needs_review: false,
          review_reason: null,
          review_hold_until: null,
          write_deadline_at: writeVerifyDeadline(),
          recalled_at: null,
          recall_reason: null,
          last_error: null,
          discovered_at: new Date().toISOString(),
          published_at: null,
          post_id: null,
          story_id: null,
          score_breakdown: { freshness: 90, relevance: 88, authority: 85 },
        });
      }
      return { ok: true, leadId };
    }
    const { commissionItem } = await import("./intelligence-feed.server");
    const out = await commissionItem(data.id, { by: context.userId });
    if (out.error) throw new Error(out.error);
    return { ok: true, leadId: out.leadId };
  });

export const dismissIntelligence = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ id: z.string().uuid(), reason: z.string().max(300).default("Not for us.") })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const item = inMemoryIntelligence.find((i) => i.id === data.id);
      if (item) {
        item.status = "dismissed";
        item.dismissed_reason = data.reason;
      }
      return { ok: true };
    }
    const { error } = await db
      .from("newsroom_intelligence")
      .update({ status: "dismissed", dismissed_reason: data.reason } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const clearIntelligenceBoard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      let removed = 0;
      for (const item of inMemoryIntelligence) {
        if (["new", "triaged"].includes(String(item.status ?? "new"))) {
          item.status = "dismissed";
          item.dismissed_reason = "Cleared by an editor.";
          removed += 1;
        }
      }
      return { ok: true, removed };
    }
    const { expireBriefItems } = await import("./intelligence-feed.server");
    const removed = await expireBriefItems({ all: true, reason: "Cleared by an editor." });
    return { ok: true, removed };
  });

// ── Publication queue ──────────────────────────────────────────────────────
export const getPublicationQueue = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const entries = inMemoryPubQueue.filter((e) =>
        ["queued", "released", "held", "failed"].includes(e.status),
      );
      const next = entries.find((e) => e.status === "queued");
      return {
        entries,
        waiting: entries.filter((e) => e.status === "queued").length,
        nextRelease: next?.release_after ?? null,
        publishedToday: inMemoryLeads.filter((l) => l.status === "published").length,
      };
    }
    const { publicationBoard } = await import("./publication-queue.server");
    return JSON.parse(JSON.stringify(await publicationBoard())) as Awaited<
      ReturnType<typeof publicationBoard>
    >;
  });

export const controlPublicationEntry = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["release", "hold", "resume"]),
        note: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const entry = inMemoryPubQueue.find((e) => e.id === data.id);
      if (entry) {
        const now = new Date().toISOString();
        if (data.action === "release") {
          entry.status = "published";
          entry.override_by = context.userId;
          entry.released_at = now;
          entry.published_at = now;
          entry.note = "Released early by an editor.";
          const lead = inMemoryLeads.find((l) => l.id === entry.lead_id);
          if (lead) {
            lead.status = "published";
            lead.needs_review = false;
            lead.review_reason = null;
            lead.published_at = now;
          }
          pushInMemoryEvent(
            entry.lead_id,
            "publish",
            "info",
            `Editor released story: ${entry.headline}`,
          );
        } else if (data.action === "hold") {
          entry.status = "held";
          entry.note = data.note ?? "Held by an editor.";
        } else {
          entry.status = "queued";
          entry.note = null;
        }
      }
      return { ok: true };
    }
    const q = await import("./publication-queue.server");
    if (data.action === "release") await q.releaseNow(data.id, context.userId);
    else if (data.action === "hold") await q.holdEntry(data.id, data.note ?? "Held by an editor.");
    else await q.resumeEntry(data.id);
    return { ok: true };
  });

export const clearStalePublicationQueue = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const before = inMemoryPubQueue.length;
      const cutoff = Date.now() - 12 * 3_600_000;
      inMemoryPubQueue = inMemoryPubQueue.filter(
        (e) =>
          !(
            ["queued", "failed", "released"].includes(e.status) &&
            Date.parse(e.release_after) < cutoff
          ),
      );
      return { ok: true, removed: before - inMemoryPubQueue.length };
    }
    const { clearStaleQueueEntries } = await import("./publication-queue.server");
    const removed = await clearStaleQueueEntries(12);
    return { ok: true, removed };
  });

// ── Upstream intelligence feed health ──────────────────────────────────────
export const getFeedHealth = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const { DAILY_ARTICLE_TARGET, PUBLISHING_HOURS_PER_DAY } = await import("./workflow");
      const triageItems = inMemoryLeads
        .filter((l) => ["discovered", "shortlisted"].includes(l.status))
        .slice(0, 4)
        .map((l) => ({
          id: l.id,
          title: l.title,
          status: l.status,
          priority: l.priority,
          created_at: l.discovered_at,
        }));
      const writingItems = inMemoryLeads
        .filter((l) => isWriteVerify(l.status))
        .slice(0, 4)
        .map((l) => ({
          id: l.id,
          title: l.title,
          status: l.status,
          priority: l.priority,
          created_at: l.discovered_at,
          deadline_at: l.write_deadline_at,
        }));
      const done = inMemoryLeads.filter((l) => l.status === "published").length;
      const hoursElapsed = Math.max(1, new Date().getUTCHours() + 1);
      const expectedByNow = Math.round(
        (DAILY_ARTICLE_TARGET / PUBLISHING_HOURS_PER_DAY) * hoursElapsed,
      );
      return {
        health: {
          channels: [],
          lastSuccessAt: inMemoryRuns[0]?.finished_at ?? null,
          status: "healthy" as const,
          message: "Newsroom feed running locally.",
          toleranceHours: 3,
          agent: {
            status: "healthy" as const,
            lastFiledAt: inMemoryRuns[0]?.finished_at ?? null,
            hoursSince: 0,
            missedFilings: 0,
            message: "Ready",
          },
        },
        highlights: [],
        agentTasks: {
          total: 1 + triageItems.length + writingItems.length,
          intelligence: {
            count: 1,
            status: "healthy" as const,
            last_completed_at: inMemoryRuns[0]?.finished_at ?? null,
            next_action: "File the next hourly intelligence update",
          },
          triage: { count: triageItems.length, items: triageItems },
          writing: { count: writingItems.length, items: writingItems },
          visuals: { count: 0, items: [] },
        },
        pace: {
          published_today: done,
          target: DAILY_ARTICLE_TARGET,
          expected_by_now: expectedByNow,
          behind: Math.max(0, expectedByNow - done),
          per_hour_needed: Math.max(
            0,
            Math.round(
              ((DAILY_ARTICLE_TARGET - done) /
                Math.max(1, PUBLISHING_HOURS_PER_DAY - hoursElapsed + 1)) *
                10,
            ) / 10,
          ),
          status:
            done >= expectedByNow
              ? "on_track"
              : done >= expectedByNow * 0.6
                ? "slipping"
                : "behind",
        },
        publishing: inMemoryNewsroomSettings.config.publishing,
        feed: inMemoryNewsroomSettings.config.intelligence_feed,
      };
    }
    const { feedHealth, feedHighlights } = await import("./feed-health.server");
    const { mergeConfig: merge } = await import("./config");
    const { pruneStaleVisualTasks, STALE_TASK_MAX_AGE_MS } = await import("./visual-queue.server");
    // Expired artwork requests are cleared before the board is read, so the
    // panel only ever shows work that is still worth producing.
    await pruneStaleVisualTasks();
    const visualCutoff = new Date(Date.now() - STALE_TASK_MAX_AGE_MS).toISOString();
    const [
      health,
      highlights,
      settings,
      triageCount,
      triageRows,
      writingCount,
      writingRows,
      visualCount,
      visualRows,
    ] = await Promise.all([
      feedHealth(),
      feedHighlights(8),
      db.from("newsroom_settings").select("config").eq("id", "default").maybeSingle(),
      db
        .from("newsroom_leads")
        .select("id", { count: "exact", head: true })
        .in("status", ["discovered", "shortlisted"])
        .not("risk_flags", "cs", "{agent_triaged}"),
      db
        .from("newsroom_leads")
        .select("id, title, status, priority, discovered_at")
        .in("status", ["discovered", "shortlisted"])
        .not("risk_flags", "cs", "{agent_triaged}")
        .order("priority", { ascending: false })
        .order("discovered_at", { ascending: false })
        .limit(4),
      db
        .from("newsroom_leads")
        .select("id", { count: "exact", head: true })
        .in("status", ["writing", "scored", "needs_review", "failed"]),
      db
        .from("newsroom_leads")
        .select("id, title, status, priority, discovered_at, write_deadline_at")
        .in("status", ["writing", "scored", "needs_review", "failed"])
        .order("priority", { ascending: false })
        .order("discovered_at", { ascending: false })
        .limit(4),
      db
        .from("newsroom_visual_tasks")
        .select("id", { count: "exact", head: true })
        .in("status", ["pending", "processing"])
        .gte("created_at", visualCutoff),
      db
        .from("newsroom_visual_tasks")
        .select("id, asset_type, status, priority, instructions, prompt, created_at, lease_until")
        .in("status", ["pending", "processing"])
        .gte("created_at", visualCutoff)
        .order("priority", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(4),
    ]);
    const cfg = merge((settings.data?.config ?? {}) as Record<string, unknown>);
    const agentTasks = {
      total: 1 + (triageCount.count ?? 0) + (writingCount.count ?? 0) + (visualCount.count ?? 0),
      intelligence: {
        count: 1,
        status: health.agent.status,
        last_completed_at: health.agent.lastFiledAt,
        next_action:
          health.agent.status === "healthy"
            ? "File the next hourly intelligence update"
            : "File fresh intelligence now",
      },
      triage: {
        count: triageCount.count ?? 0,
        items: (triageRows.data ?? []).map((row) => ({
          id: row.id,
          title: row.title,
          status: row.status,
          priority: row.priority,
          created_at: row.discovered_at,
        })),
      },
      writing: {
        count: writingCount.count ?? 0,
        items: (writingRows.data ?? []).map((row) => ({
          id: row.id,
          title: row.title,
          status: row.status,
          priority: row.priority,
          created_at: row.discovered_at,
          deadline_at: row.write_deadline_at,
        })),
      },
      visuals: {
        count: visualCount.count ?? 0,
        items: (visualRows.data ?? []).map((row) => ({
          id: row.id,
          title: row.instructions || row.prompt || row.asset_type,
          status: row.status,
          priority: row.priority,
          created_at: row.created_at,
          deadline_at: row.lease_until,
          asset_type: row.asset_type,
        })),
      },
    };
    // ── Daily output pace ─────────────────────────────────────────────────
    // The desk works to a 50 article day. The panel shows how today is
    // tracking against that, so a collapse in output is visible immediately.
    const { DAILY_ARTICLE_TARGET, PUBLISHING_HOURS_PER_DAY } = await import("./workflow");
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const { count: publishedToday } = await db
      .from("news_posts")
      .select("id", { count: "exact", head: true })
      .eq("status", "published")
      .gte("published_at", dayStart.toISOString());
    const hoursElapsed = Math.max(1, new Date().getUTCHours() + 1);
    const expectedByNow = Math.round(
      (DAILY_ARTICLE_TARGET / PUBLISHING_HOURS_PER_DAY) * hoursElapsed,
    );
    const done = publishedToday ?? 0;
    const pace = {
      published_today: done,
      target: DAILY_ARTICLE_TARGET,
      expected_by_now: expectedByNow,
      behind: Math.max(0, expectedByNow - done),
      per_hour_needed: Math.max(
        0,
        Math.round(
          ((DAILY_ARTICLE_TARGET - done) /
            Math.max(1, PUBLISHING_HOURS_PER_DAY - hoursElapsed + 1)) *
            10,
        ) / 10,
      ),
      status:
        done >= expectedByNow ? "on_track" : done >= expectedByNow * 0.6 ? "slipping" : "behind",
    };
    return JSON.parse(
      JSON.stringify({
        health,
        highlights,
        agentTasks,
        pace,
        publishing: cfg.publishing,
        feed: cfg.intelligence_feed,
      }),
    ) as {
      health: typeof health;
      highlights: typeof highlights;
      agentTasks: typeof agentTasks;
      pace: typeof pace;
      publishing: typeof cfg.publishing;
      feed: typeof cfg.intelligence_feed;
    };
  });

/**
 * Reactivate the feed by hand: poll every discovery channel now, then run one
 * bounded ingest, triage and commission sweep. Deterministic work only, so it
 * costs no AI credits beyond whatever the sweep already budgets for.
 */
export const refreshFeedNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return { ingested: 0, detail: JSON.stringify({ mode: "local" }) };
    }
    const { mergeConfig: merge } = await import("./config");
    const { data: settings } = await db
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const cfg = merge((settings?.config ?? {}) as Record<string, unknown>);

    const out: Record<string, unknown> = {};
    // 1. Poll the sources themselves, so the sweep has something new to read.
    try {
      const { runIntelligenceCycle } = await import("./intelligence/engine.server");
      out["radar"] = await runIntelligenceCycle({ force: true, maxFeeds: 12, budgetMs: 20000 });
    } catch (e) {
      out["radar_error"] = e instanceof Error ? e.message : String(e);
    }
    // 2. Pull what the radar found onto the board and triage it.
    let ingested = 0;
    try {
      const { runIntelligenceSweep } = await import("./intelligence-feed.server");
      const sweep = await runIntelligenceSweep(cfg, { force: true });
      out["sweep"] = sweep;
      ingested = Number((sweep as Record<string, unknown>)["ingested"] ?? 0);
    } catch (e) {
      out["sweep_error"] = e instanceof Error ? e.message : String(e);
    }

    return {
      ingested,
      detail: JSON.stringify(out).slice(0, 4000),
    };
  });

export const savePublishingSettings = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        publication_gap_minutes: z.number().int().min(0).max(240).optional(),
        auto_publish: z.boolean().optional(),
        queue_paused: z.boolean().optional(),
        breaking_override: z.boolean().optional(),
        max_per_hour: z.number().int().min(0).max(60).optional(),
        ingest_enabled: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdministrator(context.userId, context.claims, context.db);
    const { ingest_enabled, ...publishing } = data;
    if (isFallbackDb(db)) {
      inMemoryNewsroomSettings.config = mergeConfig({
        ...inMemoryNewsroomSettings.config,
        publishing: { ...inMemoryNewsroomSettings.config.publishing, ...publishing },
        intelligence_feed: {
          ...inMemoryNewsroomSettings.config.intelligence_feed,
          ...(ingest_enabled === undefined ? {} : { ingest_enabled }),
        },
      });
      inMemoryNewsroomSettings.updated_at = new Date().toISOString();
      return { ok: true };
    }
    const { data: existing } = await db
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const current = mergeConfig((existing?.config ?? {}) as Record<string, unknown>);
    const config = mergeConfig({
      ...(existing?.config as object),
      publishing: { ...current.publishing, ...publishing },
      intelligence_feed: {
        ...current.intelligence_feed,
        ...(ingest_enabled === undefined ? {} : { ingest_enabled }),
      },
    });
    const { error } = await db
      .from("newsroom_settings")
      .upsert({ id: "default", config } as never, { onConflict: "id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Take a feed item off the automated path and hand it to a writer. The item's
 * facts and links come back so the intake form opens filled in.
 */
export const transferIntelligenceToManualDesk = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const item = inMemoryIntelligence.find((i) => i.id === data.id);
      if (!item) throw new Error("That item is no longer on the board.");
      item.status = "manual";
      const urls = [item.source_url].filter(Boolean) as string[];
      const notes = [item.headline, item.what_happened ?? item.summary ?? ""]
        .filter((l) => String(l).trim().length > 0)
        .join("\n\n");
      return {
        ok: true,
        headline: String(item.headline ?? ""),
        notes,
        urls,
        source_name: (item.source_name as string | null) ?? null,
      };
    }
    const { transferToManualDesk } = await import("./intelligence-feed.server");
    const out = await transferToManualDesk(data.id, "editor");
    if (!out.ok) throw new Error(out.error ?? "Could not transfer that item.");
    return JSON.parse(JSON.stringify(out)) as typeof out;
  });

/**
 * Export a pipeline lead to the manual desk so a writer can take over the
 * writing. Automation lets go of the lead (archived with a plain reason, all
 * holds and countdowns cleared) and the lead's own facts and source links
 * come back so the intake form opens ready to write from them.
 */
export const transferLeadToManualDesk = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const lead = inMemoryLeads.find((l) => l.id === data.id);
      if (!lead) throw new Error("That lead is no longer on the board.");
      if (["published", "monitoring", "correction"].includes(lead.status)) {
        throw new Error("That story is already published.");
      }
      lead.status = "archived";
      lead.needs_review = false;
      lead.review_hold_until = null;
      lead.write_deadline_at = null;
      lead.last_error = null;
      lead.review_reason = "Exported to the manual desk.";
      pushInMemoryEvent(data.id, "human", "info", "Editor action: export to manual desk", {
        by: context.userId,
      });
      return {
        ok: true,
        title: lead.title.slice(0, 200),
        notes: [lead.title, lead.domain ? `Filed source: ${lead.domain}` : ""]
          .filter(Boolean)
          .join("\n\n"),
        urls: lead.url ? [lead.url] : [],
        source_name: lead.domain ?? null,
      };
    }
    const { data: lead } = await db
      .from("newsroom_leads")
      .select("id, title, summary, url, angle, domain, status, signals, evidence")
      .eq("id", data.id)
      .maybeSingle();
    if (!lead) throw new Error("That lead is no longer on the board.");
    const row = lead as Record<string, unknown>;
    if (["published", "monitoring", "correction"].includes(String(row.status ?? ""))) {
      throw new Error("That story is already published.");
    }

    const { error } = await db
      .from("newsroom_leads")
      .update({
        status: "archived",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: null,
        last_error: null,
        review_reason: "Exported to the manual desk.",
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    await db.from("newsroom_events").insert({
      lead_id: data.id,
      stage: "human",
      level: "info",
      message: "Editor action: export to manual desk",
      payload: { by: context.userId } as never,
    } as never);

    const urls: string[] = [];
    const push = (u: unknown) => {
      if (typeof u === "string" && /^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
    };
    push(row.url);
    for (const e of Array.isArray(row.evidence)
      ? (row.evidence as Record<string, unknown>[])
      : []) {
      push(e?.url);
    }
    for (const s of Array.isArray(row.signals) ? (row.signals as Record<string, unknown>[]) : []) {
      push(s?.url);
      for (const u of Array.isArray(s?.source_urls) ? (s.source_urls as unknown[]) : []) push(u);
      for (const u of Array.isArray(s?.supporting_urls) ? (s.supporting_urls as unknown[]) : [])
        push(u);
    }

    const notes = [
      String(row.title ?? ""),
      String(row.summary ?? ""),
      row.angle ? `Suggested angle: ${String(row.angle)}` : "",
      row.domain ? `Filed source: ${String(row.domain)}` : "",
    ]
      .filter((line) => line.trim().length > 0)
      .join("\n\n");

    return {
      ok: true,
      title: String(row.title ?? "").slice(0, 200),
      notes,
      urls: urls.slice(0, 8),
      source_name: (row.domain as string | null) ?? null,
    };
  });

export const createDataCardFromIntelligence = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const item = inMemoryIntelligence.find((i) => i.id === data.id);
      if (!item) throw new Error("Item not found or has no data card evidence.");
      return { ok: true, cardId: crypto.randomUUID() };
    }
    const { data: item } = await db
      .from("newsroom_intelligence")
      .select("headline, data_card_evidence, category")
      .eq("id", data.id)
      .single();

    if (!item || !item.data_card_evidence) {
      throw new Error("Item not found or has no data card evidence.");
    }

    const { data: card, error } = await db
      .from("newsroom_data_cards")
      .insert({
        title: item.headline,
        intelligence_id: data.id,
        content: item.data_card_evidence,
        status: "draft",
        created_by: context.userId,
      } as never)
      .select("id")
      .single();

    if (error) throw new Error(error.message);
    return { ok: true, cardId: (card as any).id };
  });

const TERMINAL_LEAD_STATUSES = new Set([
  "published",
  "monitoring",
  "correction",
  "rejected",
  "archived",
]);

/** Read-only snapshot of active in-memory leads so the workflow board fallback stays in sync. */
export function getFallbackActiveLeads() {
  return inMemoryLeads.filter((l) => !TERMINAL_LEAD_STATUSES.has(l.status));
}

const CLEARABLE_LEAD_STATUSES: Record<"draft" | "in_work" | "ready", ReadonlySet<string>> = {
  draft: new Set(["discovered", "shortlisted"]),
  in_work: new Set(["researching", "fact_checking", "writing", "written", "scored", "publishing"]),
  ready: new Set(["needs_review", "failed"]),
};

const CLEARABLE_STAGE_LABEL: Record<"draft" | "in_work" | "ready", string> = {
  draft: "Draft",
  in_work: "In work",
  ready: "Ready",
};

/** Archives in-memory leads sitting in the Draft, In work, or Ready column. */
export function clearFallbackStageLeads(
  stage: "draft" | "in_work" | "ready",
  userId: string,
): number {
  const statuses = CLEARABLE_LEAD_STATUSES[stage];
  let cleared = 0;
  for (const lead of inMemoryLeads) {
    if (statuses.has(lead.status)) {
      lead.status = "archived";
      lead.needs_review = false;
      lead.review_hold_until = null;
      lead.write_deadline_at = null;
      lead.last_error = null;
      cleared += 1;
      pushInMemoryEvent(
        lead.id,
        "human",
        "info",
        `Editor action: clear ${CLEARABLE_STAGE_LABEL[stage]} column on board (archived)`,
        { by: userId },
      );
    }
  }
  return cleared;
}

/** Archives in-memory leads sitting in the Draft column (discovered / shortlisted). */
export function clearFallbackDraftLeads(userId: string): number {
  return clearFallbackStageLeads("draft", userId);
}

/** Moves an in-memory pipeline lead back one stage on the board (Ready -> In work, In work -> Draft). */
export function moveFallbackLeadBack(
  leadId: string,
  to: "draft" | "in_work",
  userId: string,
): boolean {
  const lead = inMemoryLeads.find((l) => l.id === leadId);
  if (!lead) return false;
  lead.status = to === "draft" ? "shortlisted" : "writing";
  lead.needs_review = false;
  lead.last_error = null;
  pushInMemoryEvent(
    lead.id,
    "human",
    "info",
    `Editor action: returned lead to ${to === "draft" ? "Draft" : "In work"} on board`,
    { by: userId },
  );
  return true;
}
