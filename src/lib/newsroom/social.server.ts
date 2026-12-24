// Autonomous Newsroom — social media monitoring layer (server only).
//
// Watches an admin-curated roster of credible accounts (government, state
// agencies, spokespersons, public figures, companies) and turns genuinely
// newsworthy posts into leads for the normal
// DISCOVER → RESEARCH → WRITE → VERIFY → REVIEW → SCORE → LIVE → MONITOR flow.
//
// It is deliberately NOT a post-rewriter: a social post only ever becomes a
// *lead*. Research, corroboration, fact-check and scoring still run as usual.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import {
  aiJsonOptional,
  backgroundTriageAi,
  clusterKeyFor,
  domainOf,
  webSearch,
  type WebResult,
} from "./ai.server";
import { fingerprint, isDuplicate } from "./dedupe";
import { businessRelevance, BUSINESS_RELEVANCE_FLOOR } from "./editorial-brain";
import { isObviousJunk } from "./heuristics";
import { discoveryTuning, freshnessHours, type NewsroomConfig } from "./config";
import { SEED_SOCIAL_ACCOUNTS, type SeedSocialAccount } from "./intelligence/social-accounts.seed";

export type SocialAccount = {
  id: string;
  platform: string;
  handle: string;
  display_name: string;
  account_type: string;
  tier: number;
  priority: number;
  verified: boolean;
  topics: string[];
  regions: string[];
  enabled: boolean;
};

/** Account types whose posts count as primary-source material, not chatter. */
const PRIMARY_TYPES = new Set(["government", "agency", "official", "spokesperson"]);

export function isPrimarySocialSource(a: Pick<SocialAccount, "account_type" | "verified">) {
  return PRIMARY_TYPES.has(a.account_type) && a.verified;
}

function platformHost(platform: string): string {
  switch (platform) {
    case "facebook":
      return "facebook.com";
    case "instagram":
      return "instagram.com";
    case "linkedin":
      return "linkedin.com";
    case "youtube":
      return "youtube.com";
    case "tiktok":
      return "tiktok.com";
    case "threads":
      return "threads.net";
    default:
      return "x.com";
  }
}

function profileUrl(a: SocialAccount): string {
  const h = a.handle.replace(/^@/, "");
  const host = platformHost(a.platform);
  return a.platform === "x" ? `https://x.com/${h}` : `https://${host}/${h}`;
}

export async function loadSocialAccounts(): Promise<SocialAccount[]> {
  const { data } = await firestoreAdmin
    .from("newsroom_social_accounts")
    .select(
      "id, platform, handle, display_name, account_type, tier, priority, verified, topics, regions, enabled",
    )
    .eq("enabled", true)
    .order("priority", { ascending: false })
    .order("tier", { ascending: true })
    .order("last_checked_at", { ascending: true, nullsFirst: true });
  return (data ?? []) as SocialAccount[];
}

function socialAccountDocId(platform: string, handle: string): string {
  const clean = `${platform}_${handle.replace(/^@/, "").toLowerCase()}`
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110);
  return `soc_${clean}`;
}

export async function ensureSocialAccountsSeeded(
  list: SeedSocialAccount[] = SEED_SOCIAL_ACCOUNTS,
): Promise<{ socialAccounts: number }> {
  try {
    const { data: existing, error: readErr } = await firestoreAdmin
      .from("newsroom_social_accounts")
      .select("id, platform, handle")
      .limit(2000);
    if (readErr) {
      console.warn(
        "[social] ensureSocialAccountsSeeded skipped due to read error:",
        readErr.message,
      );
      return { socialAccounts: 0 };
    }
    const known = new Set(
      ((existing ?? []) as Array<{ platform?: string | null; handle?: string | null }>).map(
        (r) =>
          `${String(r.platform ?? "x").toLowerCase()}:${String(r.handle ?? "")
            .replace(/^@/, "")
            .toLowerCase()}`,
      ),
    );
    const missing = list.filter(
      (a) => !known.has(`${a.platform.toLowerCase()}:${a.handle.replace(/^@/, "").toLowerCase()}`),
    );
    if (!missing.length) return { socialAccounts: 0 };

    let inserted = 0;
    let cursor = 0;
    let loggedError = false;
    let quotaHit = false;
    await Promise.all(
      Array.from({ length: Math.min(8, missing.length) }, async () => {
        for (;;) {
          if (quotaHit) return;
          const i = cursor++;
          if (i >= missing.length) return;
          const a = missing[i]!;
          const cleanHandle = a.handle.replace(/^@/, "");
          const docId = socialAccountDocId(a.platform, cleanHandle);
          const { error } = await firestoreAdmin.from("newsroom_social_accounts").upsert(
            {
              id: docId,
              platform: a.platform,
              handle: cleanHandle,
              display_name: a.display_name,
              account_type: a.account_type,
              tier: a.tier,
              priority: a.priority,
              verified: a.verified,
              topics: a.topics,
              regions: a.regions,
              enabled: true,
              notes: null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" },
          );
          if (!error) {
            inserted += 1;
          } else {
            if (
              error.code === "429" ||
              /429|RESOURCE_EXHAUSTED|Quota exceeded/i.test(String(error.message ?? ""))
            ) {
              quotaHit = true;
            }
            if (!loggedError) {
              loggedError = true;
              console.error("[social] account upsert failed:", a.handle, error.message);
            }
            if (quotaHit) return;
          }
        }
      }),
    );
    return { socialAccounts: inserted };
  } catch (e) {
    console.error(
      "[social] ensureSocialAccountsSeeded failed:",
      e instanceof Error ? e.message : e,
    );
    return { socialAccounts: 0 };
  }
}

const MISSING_SOCIAL_CHECK_TTL_MS = 6 * 60 * 60_000;
const SOCIAL_CHECK_WRITE_INTERVAL_MS = 60 * 60_000;
let lastMissingSocialCheckAt = 0;
const lastSocialCheckWriteAt = new Map<string, number>();
const lastSocialStatus = new Map<string, string>();

export async function ensureMissingSocialAccounts(): Promise<number> {
  if (isFirestoreQuotaCooldownActive()) return 0;
  if (Date.now() - lastMissingSocialCheckAt < MISSING_SOCIAL_CHECK_TTL_MS) return 0;
  const count = (await ensureSocialAccountsSeeded()).socialAccounts;
  if (!isFirestoreQuotaCooldownActive()) lastMissingSocialCheckAt = Date.now();
  return count;
}

type Candidate = {
  account: SocialAccount;
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
};

type SocialTriageItem = {
  index: number;
  newsworthy: boolean;
  reason: string;
  headline: string;
  summary: string;
  angle: string;
  topic: string;
  format: string;
  content_type: string;
  priority: number;
  risk_flags: string[];
  needs_corroboration: boolean;
};

/** Recent public posts for one account, surfaced through web search. */
async function recentPosts(a: SocialAccount, hours: number): Promise<Candidate[]> {
  const host = platformHost(a.platform);
  const handle = a.handle.replace(/^@/, "");
  const window = hours <= 24 ? "today" : "this week";
  const results: WebResult[] = await webSearch(
    `site:${host} ${handle} ${a.topics[0] ?? "announcement statement"} ${window}`,
    8,
  );
  return results
    .filter((r) => domainOf(r.url).endsWith(host.replace(/^www\./, "")))
    .filter((r) => r.url.toLowerCase().includes(handle.toLowerCase()))
    .slice(0, 5)
    .map((r) => ({
      account: a,
      title: (r.title || r.snippet || "").slice(0, 300),
      url: r.url,
      snippet: r.snippet ?? "",
      publishedAt: r.publishedAt ?? null,
    }))
    .filter((c) => c.title.trim().length > 15);
}

/**
 * Monitor the roster and shortlist newsworthy posts as leads.
 * Accounts are rotated least-recently-checked first and scanned in parallel,
 * so the whole roster is covered continuously rather than the same few names.
 * Returns a small stats object for the cycle log.
 */
export async function discoverSocialLeads(cfg: NewsroomConfig, maxAccounts?: number) {
  const roster = await loadSocialAccounts();
  if (!roster.length) return { accounts: 0, candidates: 0, shortlisted: 0, duplicates: 0 };

  const tuning = discoveryTuning(cfg);
  const accounts = roster.slice(0, maxAccounts ?? tuning.social_accounts_per_cycle);
  const hours = freshnessHours(cfg.freshness);

  // Bounded parallelism keeps a slow profile from stalling the whole sweep.
  const candidates: Candidate[] = [];
  const perAccount = new Map<string, number>();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(tuning.max_parallel_scans, accounts.length) }, () =>
      (async () => {
        for (;;) {
          const i = cursor++;
          if (i >= accounts.length) return;
          const a = accounts[i];
          const found = await recentPosts(a, hours).catch(() => [] as Candidate[]);
          perAccount.set(a.id, found.length);
          candidates.push(...found);
        }
      })(),
    ),
  );

  if (!isFirestoreQuotaCooldownActive()) {
    const checkedMs = Date.now();
    const checkedAt = new Date(checkedMs).toISOString();
    const accountsToUpdate = accounts.filter((a) => {
      const found = perAccount.get(a.id) ?? 0;
      const status = found > 0 ? "ok" : "empty";
      if (found > 0) return true;
      const prevStatus = lastSocialStatus.get(a.id);
      const lastWrite = lastSocialCheckWriteAt.get(a.id) ?? 0;
      return prevStatus !== status || checkedMs - lastWrite >= SOCIAL_CHECK_WRITE_INTERVAL_MS;
    });
    await Promise.all(
      accountsToUpdate.map((a) => {
        if (isFirestoreQuotaCooldownActive()) return Promise.resolve();
        const found = perAccount.get(a.id) ?? 0;
        const status = found > 0 ? "ok" : "empty";
        lastSocialStatus.set(a.id, status);
        lastSocialCheckWriteAt.set(a.id, checkedMs);
        return firestoreAdmin
          .from("newsroom_social_accounts")
          .update({
            last_checked_at: checkedAt,
            last_status: status,
            items_found: found,
          } as never)
          .eq("id", a.id);
      }),
    );
  }

  if (!candidates.length)
    return { accounts: accounts.length, candidates: 0, shortlisted: 0, duplicates: 0 };

  // ── De-duplication against everything the newsroom already knows ──────────
  const seenSince = new Date(Date.now() - 21 * 24 * 3600_000).toISOString();
  const [{ data: recentLeads }, { data: recentPostsRows }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_leads")
      .select("title, title_fingerprint, url")
      .gte("discovered_at", seenSince)
      .limit(600),
    firestoreAdmin.from("news_posts").select("title").gte("created_at", seenSince).limit(400),
  ]);
  const knownUrls = new Set(
    ((recentLeads ?? []) as any[]).map((r) => String(r.url ?? "")).filter(Boolean),
  );
  const knownPrints = new Set(
    ((recentLeads ?? []) as any[]).map((r) => r.title_fingerprint).filter(Boolean) as string[],
  );
  const knownTitles = [
    ...((recentLeads ?? []) as any[]).map((r) => String(r.title ?? "")),
    ...((recentPostsRows ?? []) as any[]).map((r) => String(r.title ?? "")),
  ].filter(Boolean);

  const accepted: string[] = [];
  const fresh: Candidate[] = [];
  let duplicates = 0;
  for (const c of candidates) {
    if (knownUrls.has(c.url) || knownPrints.has(fingerprint(c.title))) {
      duplicates++;
      continue;
    }
    if (isDuplicate(c.title, knownTitles) || isDuplicate(c.title, accepted)) {
      duplicates++;
      continue;
    }
    accepted.push(c.title);
    fresh.push(c);
  }
  if (!fresh.length)
    return { accounts: accounts.length, candidates: candidates.length, shortlisted: 0, duplicates };

  // ── Editorial intelligence: is this actually news? ────────────────────────
  // With the connected agent owning triage, the rules shortlist primary-source
  // and clearly business-relevant posts for free and the agent makes the
  // editorial judgement afterwards through the triage tools.
  const triage: { items: SocialTriageItem[] } | null = !backgroundTriageAi()
    ? {
        items: fresh.map((c, index) => {
          const relevance = businessRelevance(`${c.title} ${c.snippet ?? ""}`);
          const primary = isPrimarySocialSource(c.account);
          const newsworthy =
            !isObviousJunk(c.title) && (primary || relevance.score >= BUSINESS_RELEVANCE_FLOOR);
          return {
            index,
            newsworthy,
            reason: primary
              ? "Primary-source account. Awaiting the agent's editorial judgement."
              : `Rules relevance: ${relevance.reason}.`,
            headline: String(c.title).slice(0, 200),
            summary: String(c.snippet ?? c.title).slice(0, 400),
            angle: String(c.title).slice(0, 200),
            topic: c.account.topics?.[0] ?? "business",
            format: "news",
            content_type: "standard",
            priority: primary ? 3 : 2,
            risk_flags: [] as string[],
            needs_corroboration: !primary,
          };
        }),
      }
    : await aiJsonOptional<{
        items: SocialTriageItem[];
      }>({
        name: "triage_social_posts",
        tier: "lite",
        maxTokens: 3000,
        system: `You are the Mwenendo social-monitoring desk editor. You are shown public posts from monitored accounts and must decide which are genuinely newsworthy LEADS for original reporting.

Judge on: source credibility and authority, significance, freshness, public interest, likely corroboration, and risk.

Rules:
- Official government, state-agency and verified-spokesperson posts are PRIMARY SOURCES (announcements, statements, appointments, directives, data releases, incident updates).
- Posts from celebrities, influencers and companies are leads only when the claim itself is consequential and checkable.
- Reject: routine promotion, greetings, memes, engagement bait, recycled old news, personal chatter, purely speculative claims with no checkable content.
- An unverified or contested claim can still be newsworthy — flag it with risk flags and mark needs_corroboration true. Never treat it as established fact.
- headline: a neutral working headline for the STORY (not a copy of the post text).
- angle: the original reporting angle Mwenendo should pursue beyond the post itself.
- format: news | explainer | analysis | context | opinion. content_type: breaking | developing | standard | feature | analysis | explainer.
- priority 1–5 (5 = urgent breaking).`,
        user: fresh
          .map(
            (c, i) =>
              `[${i}] ${c.account.display_name} (@${c.account.handle}, ${c.account.platform}, type=${c.account.account_type}, tier=${c.account.tier}, verified=${c.account.verified})
Posted: ${c.publishedAt ?? "recent"}
URL: ${c.url}
Content: ${c.title}\n${c.snippet}`,
          )
          .join("\n\n---\n\n"),
        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  index: { type: "number" },
                  newsworthy: { type: "boolean" },
                  reason: { type: "string" },
                  headline: { type: "string" },
                  summary: { type: "string" },
                  angle: { type: "string" },
                  topic: { type: "string" },
                  format: { type: "string" },
                  content_type: { type: "string" },
                  priority: { type: "number" },
                  risk_flags: { type: "array", items: { type: "string" } },
                  needs_corroboration: { type: "boolean" },
                },
                required: [
                  "index",
                  "newsworthy",
                  "reason",
                  "headline",
                  "summary",
                  "angle",
                  "topic",
                  "format",
                  "content_type",
                  "priority",
                  "risk_flags",
                  "needs_corroboration",
                ],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
      }).catch(() => ({ items: [] as any[] }));

  const holdSeconds = cfg.review_hold_seconds ?? 0;
  const cap = Math.max(cfg.max_leads_per_discovery ?? 5, 3);
  let shortlisted = 0;

  for (const t of triage?.items ?? []) {
    const c = fresh[t.index];
    if (!c || !t.newsworthy || shortlisted >= cap) continue;
    const primary = isPrimarySocialSource(c.account);
    const flags = new Set<string>([...(t.risk_flags ?? []), "social_origin"]);
    if (!primary) flags.add("unverified_social_claim");
    if (t.needs_corroboration || !primary) flags.add("single_source");

    const title = (t.headline || c.title).slice(0, 300);
    const holdUntil =
      holdSeconds > 0 ? new Date(Date.now() + holdSeconds * 1000).toISOString() : null;

    const { data: inserted } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKeyFor(title),
        title_fingerprint: fingerprint(title),
        title,
        url: c.url,
        domain: domainOf(c.url),
        // Primary official accounts carry their own tier; everyone else is
        // treated as a tip, never as an approved outlet.
        source_tier: primary ? c.account.tier : Math.max(c.account.tier, 3),
        topic: t.topic || c.account.topics[0] || "general",
        region: c.account.regions[0] ?? "WORLD",
        format_slug: t.format || cfg.default_format,
        content_type: t.content_type || "standard",
        summary: t.summary,
        angle: t.angle,
        priority: Math.max(1, Math.min(5, Math.round(t.priority || 3))),
        risk_flags: Array.from(flags),
        status: "discovered",
        origin: "social",
        social_account_id: c.account.id,
        needs_review: holdSeconds !== 0,
        review_hold_until: holdUntil,
        review_reason:
          holdSeconds < 0
            ? "Awaiting editor decision (social lead)"
            : holdSeconds > 0
              ? `Social lead from @${c.account.handle} — auto-advances in ${holdSeconds}s unless an editor acts`
              : null,
        signals: [
          {
            title: c.title,
            url: c.url,
            source: `${c.account.display_name} (@${c.account.handle})`,
            published_at: c.publishedAt,
            platform: c.account.platform,
            account_type: c.account.account_type,
            primary_source: primary,
            snippet: c.snippet,
            profile_url: profileUrl(c.account),
          },
        ] as never,
      } as never)
      .select("id")
      .maybeSingle();

    shortlisted++;
    await firestoreAdmin
      .from("newsroom_social_accounts")
      .update({ leads_contributed: 1, last_status: "lead" } as never)
      .eq("id", c.account.id);
    if (inserted?.id) {
      await firestoreAdmin.from("newsroom_events").insert({
        lead_id: inserted.id as string,
        stage: "discover",
        level: "info",
        message:
          `Social lead from @${c.account.handle} (${c.account.account_type}${primary ? ", primary source" : ""}) — ${t.reason}`.slice(
            0,
            400,
          ),
        payload: {
          platform: c.account.platform,
          account: c.account.display_name,
          post_url: c.url,
          primary_source: primary,
          needs_corroboration: t.needs_corroboration,
        } as never,
      } as never);
    }
  }

  return { accounts: accounts.length, candidates: candidates.length, shortlisted, duplicates };
}
