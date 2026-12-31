// Autonomous Newsroom — shared server utilities (AI gateway, web search,
// scraping, feed reading). Server-only.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import {
  GEMINI_MODELS,
  GeminiApiError,
  type GeminiThinkingLevel,
  classifyGeminiError,
  clearModelRateLimits,
  geminiGoogleSearch,
  geminiJsonWithUsage,
  hasGeminiApiKey,
  isGoogleSearchCooldownActive,
  noteModelRateLimited,
  resolveFallbackModel,
} from "@/lib/gemini/server";
import { enforceFreeFirstModel, isFreeCapableTask } from "@/lib/gemini/cost-guard";
import { AiNotRequested, aiIntentContext } from "./ai-intent.server";
import { DEFAULT_AI_COST, estimateUsd, tierForComplexity, type AiCostConfig } from "./ai-cost";
import { filterAllowed, sourceAllowed } from "./source-policy.server";

/** fetch() with a hard deadline so a hung upstream can never stall the pipeline. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  ms = 12_000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
const AI_TIMEOUT_MS = 45_000;

/**
 * Cost tiers. Routine, high-frequency judgement work (triage, scoring,
 * classification, planning) runs on the cheap lite model; only writing that a
 * reader actually sees uses the standard model.
 */
export const AI_MODELS = {
  /** Cheapest capable model — routine shaping, extraction and short copy. */
  micro: GEMINI_MODELS.lite,
  lite: GEMINI_MODELS.lite,
  standard: GEMINI_MODELS.text,
} as const;
export type AiTier = keyof typeof AI_MODELS;

/** Input budgets per tier — trims prompt bloat before it becomes spend. */
const MAX_INPUT_CHARS: Record<AiTier, number> = { micro: 4_000, lite: 6_000, standard: 12_000 };
const DEFAULT_MAX_TOKENS: Record<AiTier, number> = { micro: 600, lite: 2_000, standard: 2_800 };

/** One step down the cost ladder. */
const CHEAPER: Record<AiTier, AiTier> = { standard: "lite", lite: "micro", micro: "micro" };

/**
 * Automatic model selection. A caller may state the tier outright, hand us a
 * deterministic complexity score (preferred), or flag the task as routine.
 * With "prefer cheapest models" on, anything that is not genuinely complex
 * drops one rung so paid-grade capacity is reserved for real reasoning.
 */
export function selectTier(opts: {
  name?: string;
  tier?: AiTier;
  complexity?: number;
  routine?: boolean;
  /** Genuinely hard work (nuanced analysis, contested facts) — never downgraded. */
  complex?: boolean;
}): AiTier {
  const blockPaid = costCfg.block_paid_for_free_tasks !== false;
  if (blockPaid && isFreeCapableTask(opts.name, opts)) {
    return opts.routine ? "micro" : "lite";
  }
  const auto = costCfg.enabled !== false && costCfg.auto_model_selection !== false;
  let tier: AiTier = opts.tier ?? "lite";
  if (auto && typeof opts.complexity === "number") tier = tierForComplexity(opts.complexity);
  if (opts.complex) return tier === "micro" ? "lite" : tier;
  if (auto && opts.routine) return "micro";
  if (
    auto &&
    costCfg.prefer_cheapest_models !== false &&
    opts.tier === undefined &&
    opts.complexity === undefined
  ) {
    return CHEAPER[tier];
  }
  return tier;
}

// ── Cost governor ──────────────────────────────────────────────────────────

let costCfg: AiCostConfig = { ...DEFAULT_AI_COST };

/** Called once per cycle with the admin's saved newsroom AI settings. */
export function configureAiCost(cfg: Partial<AiCostConfig> | undefined | null) {
  costCfg = { ...DEFAULT_AI_COST, ...(cfg ?? {}) };
}
export function aiCostConfig(): AiCostConfig {
  return costCfg;
}
/** Deterministic-first mode: try free logic before paying for a call. */
export function heuristicsFirst(): boolean {
  return costCfg.enabled !== false && costCfg.heuristics_first !== false;
}

// ── Background triage ownership ────────────────────────────────────────────
// "agent": background triage and curation run on free deterministic rules and
// the connected Mwenendo Media agent makes the editorial judgement through the
// triage tools. No background triage call ever reaches the gateway.
let triageMode: "agent" | "internal" = "agent";

/** Called once per cycle with the admin's saved newsroom settings. */
export function configureTriageMode(mode: "agent" | "internal" | undefined | null) {
  triageMode = mode === "internal" ? "internal" : "agent";
}

/** False when the connected agent owns triage, so background triage AI is off. */
export function backgroundTriageAi(): boolean {
  return triageMode === "internal";
}

type Spend = { at: number; usd: number; calls: number };
let spendToday: Spend = { at: 0, usd: 0, calls: 0 };
const SPEND_TTL_MS = 5 * 60_000;
const USAGE_META_FLUSH_MS = 5 * 60_000;
const pendingMetaUsage = new Map<
  string,
  { name: string; tier: string; model: string; cacheHits: number; skipped: number; at: number }
>();

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

async function loadSpend(): Promise<Spend> {
  if (Date.now() - spendToday.at < SPEND_TTL_MS) return spendToday;
  if (isFirestoreQuotaCooldownActive()) return spendToday;
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_ai_usage")
      .select("calls, est_usd")
      .eq("day", utcDay());
    const rows = (data ?? []) as Array<{ calls: number; est_usd: number | string }>;
    spendToday = {
      at: Date.now(),
      usd: rows.reduce((s, r) => s + Number(r.est_usd ?? 0), 0),
      calls: rows.reduce((s, r) => s + Number(r.calls ?? 0), 0),
    };
  } catch {
    spendToday = { ...spendToday, at: Date.now() };
  }
  return spendToday;
}

/** True when today's estimated spend or call count is past the admin's cap. */
export async function overBudget(): Promise<boolean> {
  if (!costCfg.enabled) return false;
  const s = await loadSpend();
  const usdCap = costCfg.daily_usd_budget || 0;
  const callCap = costCfg.daily_call_budget || 0;
  return (usdCap > 0 && s.usd >= usdCap) || (callCap > 0 && s.calls >= callCap);
}

async function recordUsage(row: {
  name: string;
  tier: string;
  model: string;
  calls?: number;
  cacheHits?: number;
  skipped?: number;
  promptTokens?: number;
  completionTokens?: number;
  usd?: number;
}) {
  spendToday = {
    at: spendToday.at || Date.now(),
    usd: spendToday.usd + (row.usd ?? 0),
    calls: spendToday.calls + (row.calls ?? 0),
  };
  if (isFirestoreQuotaCooldownActive()) return;

  const isRealCall = Boolean(
    (row.calls ?? 0) > 0 ||
    (row.promptTokens ?? 0) > 0 ||
    (row.completionTokens ?? 0) > 0 ||
    (row.usd ?? 0) > 0,
  );
  const metaKey = `${row.name}|${row.tier}|${row.model}`;
  let addCacheHits = row.cacheHits ?? 0;
  let addSkipped = row.skipped ?? 0;

  if (!isRealCall) {
    // Batch pure cache-hit and skip counters in memory to avoid per-hit Firestore reads/writes.
    const existing = pendingMetaUsage.get(metaKey);
    const nowMs = Date.now();
    if (!existing) {
      pendingMetaUsage.set(metaKey, {
        name: row.name,
        tier: row.tier,
        model: row.model,
        cacheHits: addCacheHits,
        skipped: addSkipped,
        at: nowMs,
      });
      return;
    }
    existing.cacheHits += addCacheHits;
    existing.skipped += addSkipped;
    if (nowMs - existing.at < USAGE_META_FLUSH_MS) return;
    addCacheHits = existing.cacheHits;
    addSkipped = existing.skipped;
    pendingMetaUsage.delete(metaKey);
  } else {
    const existing = pendingMetaUsage.get(metaKey);
    if (existing) {
      addCacheHits += existing.cacheHits;
      addSkipped += existing.skipped;
      pendingMetaUsage.delete(metaKey);
    }
  }

  try {
    const day = utcDay();
    const { data } = await firestoreAdmin
      .from("newsroom_ai_usage")
      .select("id, calls, cache_hits, skipped, prompt_tokens, completion_tokens, est_usd")
      .eq("day", day)
      .eq("name", row.name)
      .eq("tier", row.tier)
      .eq("model", row.model)
      .maybeSingle();
    const prev = (data ?? null) as null | {
      id: string;
      calls: number;
      cache_hits: number;
      skipped: number;
      prompt_tokens: number;
      completion_tokens: number;
      est_usd: number | string;
    };
    const next = {
      day,
      name: row.name,
      tier: row.tier,
      model: row.model,
      calls: (prev?.calls ?? 0) + (row.calls ?? 0),
      cache_hits: (prev?.cache_hits ?? 0) + addCacheHits,
      skipped: (prev?.skipped ?? 0) + addSkipped,
      prompt_tokens: (prev?.prompt_tokens ?? 0) + (row.promptTokens ?? 0),
      completion_tokens: (prev?.completion_tokens ?? 0) + (row.completionTokens ?? 0),
      est_usd: Number(prev?.est_usd ?? 0) + (row.usd ?? 0),
      updated_at: new Date().toISOString(),
    };
    if (prev?.id) {
      await firestoreAdmin
        .from("newsroom_ai_usage")
        .update(next as never)
        .eq("id", prev.id);
    } else {
      await firestoreAdmin.from("newsroom_ai_usage").insert(next as never);
    }
  } catch {
    /* metering must never break a cycle */
  }
}

/** Records a non-text AI call (such as narration) against the same daily budget. */
export async function meterAiCall(row: {
  name: string;
  model: string;
  calls: number;
  usd: number;
}) {
  await recordUsage({
    name: row.name,
    tier: "media",
    model: row.model,
    calls: row.calls,
    usd: row.usd,
  });
}

// ── Response cache (in-memory + shared, so restarts keep the savings) ──────

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; value: unknown }>();

function cacheKeyOf(parts: string): string {
  let h = 0;
  for (let i = 0; i < parts.length; i++) h = (Math.imul(31, h) + parts.charCodeAt(i)) | 0;
  return `${parts.length}:${h}`;
}

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

async function sharedCacheGet<T>(key: string): Promise<T | undefined> {
  if (!costCfg.cache_enabled || isFirestoreQuotaCooldownActive()) return undefined;
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_ai_cache")
      .select("value, expires_at")
      .eq("cache_key", key)
      .maybeSingle();
    const row = (data ?? null) as null | { value: unknown; expires_at: string };
    if (!row) return undefined;
    if (Date.parse(row.expires_at) < Date.now()) return undefined;
    return row.value as T;
  } catch {
    return undefined;
  }
}

async function sharedCacheSet(key: string, name: string, value: unknown, ttlMinutes: number) {
  if (!costCfg.cache_enabled || isFirestoreQuotaCooldownActive()) return;
  try {
    await firestoreAdmin.from("newsroom_ai_cache").upsert(
      {
        cache_key: key,
        name,
        value: value as never,
        expires_at: new Date(Date.now() + ttlMinutes * 60_000).toISOString(),
      } as never,
      { onConflict: "cache_key" },
    );
  } catch {
    /* cache writes are best-effort */
  }
}

/** Raised when the cost governor refuses a non-essential call. */
export class AiBudgetExceeded extends Error {
  constructor(name: string) {
    super(`AI budget reached — skipped "${name}"`);
    this.name = "AiBudgetExceeded";
  }
}

// ── Provider circuit breaker ───────────────────────────────────────────────
// A 402 (credits exhausted) or 403 (blocked by policy) is terminal: retrying
// only burns time and, worse, can burn credits. The breaker parks every AI
// call for a cooling-off window so the newsroom falls straight through to its
// deterministic paths instead of hammering a provider that will keep refusing.

type Breaker = { until: number; reason: string; status: number };
let breaker: Breaker | null = null;

export function aiBreakerState(): {
  open: boolean;
  reason: string;
  status: number;
  resumesAt: string | null;
} {
  if (breaker && breaker.until > Date.now()) {
    return {
      open: true,
      reason: breaker.reason,
      status: breaker.status,
      resumesAt: new Date(breaker.until).toISOString(),
    };
  }
  breaker = null;
  return { open: false, reason: "", status: 0, resumesAt: null };
}

export function resetAiBreaker(): void {
  breaker = null;
  clearModelRateLimits();
}

function tripBreaker(status: number, reason: string) {
  // 402 recovers quickly (2 min) once credits are added; 403 holds 10 min.
  const holdMs = status === 402 ? 2 * 60_000 : 10 * 60_000;
  breaker = { until: Date.now() + holdMs, reason, status };
}

/** Raised when the provider is refusing calls (credits/policy) or unreachable. */
export class AiUnavailable extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AiUnavailable";
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Explicit optional prose polish via the Gemini SDK; shares newsroom budgets, cache and metering. */
export async function aiStructured(opts: {
  name: string;
  system: string;
  user: string;
  schema: Record<string, unknown>;
}): Promise<unknown> {
  const scope = aiIntentContext();
  if (scope?.creditFree) throw new AiNotRequested(opts.name, scope.label);
  const model = resolveFallbackModel(GEMINI_MODELS.text);
  let usedModel = model;
  const key = cacheKeyOf(`${model}|${opts.name}|${opts.system}|${opts.user}`);
  if (costCfg.cache_enabled) {
    const cached = cacheGet<unknown>(key) ?? (await sharedCacheGet<unknown>(key));
    if (cached !== undefined) return cached;
  }
  if (await overBudget())
    throw new Error("The newsroom AI budget has been reached. Your draft is unchanged.");
  const state = aiBreakerState();
  if (state.open) throw new Error("AI writing is currently unavailable. Your draft is unchanged.");

  let promptTokens = 0;
  let completionTokens = 0;
  let completed = false;
  let result: unknown = null;

  try {
    const res = await geminiJsonWithUsage<unknown>({
      model,
      system: opts.system,
      user: opts.user,
      schema: opts.schema,
      thinkingLevel: "low",
      timeoutMs: AI_TIMEOUT_MS,
    });
    result = res.data;
    usedModel = res.model;
    promptTokens = res.promptTokens;
    completionTokens = res.completionTokens;
    completed = true;
  } catch (err) {
    const classified = err instanceof GeminiApiError ? err : classifyGeminiError(err);
    console.error("Chart rewrite Gemini failure", {
      status: classified.status,
      message: classified.message,
    });
    if (classified.status === 402 || classified.status === 403) {
      tripBreaker(classified.status, classified.message);
    }
    const explanation =
      classified.status === 402 || classified.status === 403
        ? "Gemini API quota or key check failed."
        : "The AI rewrite could not be completed.";
    throw new Error(`${explanation} Your draft is unchanged. No automatic retry will be made.`);
  } finally {
    if (completed) {
      await recordUsage({
        name: opts.name,
        tier: usedModel === GEMINI_MODELS.lite ? "lite" : "standard",
        model: usedModel,
        calls: 1,
        promptTokens,
        completionTokens,
        usd: estimateUsd(usedModel, promptTokens, completionTokens),
      });
    }
  }

  if (costCfg.cache_enabled) {
    cacheSet(key, result);
    await sharedCacheSet(key, opts.name, result, costCfg.cache_ttl_minutes);
  }
  return result;
}

export async function aiJson<T>(opts: {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  name: string;
  model?: string;
  temperature?: number;
  /** Cost tier. Omit it and the tier is chosen automatically (see selectTier). */
  tier?: AiTier;
  /** Deterministic 0-100 task complexity used to pick the cheapest capable model. */
  complexity?: number;
  /** Routine, mechanical work: always runs on the cheapest model. */
  routine?: boolean;
  /** Genuinely complex reasoning/analysis: keeps the capable model. */
  complex?: boolean;
  /** Hard cap on completion tokens; defaults per tier. */
  maxTokens?: number;
  /** Reuse an identical recent result instead of paying for it again. */
  cacheable?: boolean;
  /**
   * Stable identity for the unit of work (e.g. `article:<id>` or a content
   * hash). When given, a repeat of the same task is served from cache even if
   * the prompt text differs slightly, which is what stops the same article
   * being re-processed cycle after cycle.
   */
  dedupeKey?: string;
  /** Override the shared-cache lifetime for this call. */
  cacheTtlMinutes?: number;
  /**
   * Essential calls (writing, fact-checking, publishing) always run.
   * Everything else is optional polish and is dropped once the daily budget
   * is spent, so the newsroom degrades in cost rather than in output.
   */
  essential?: boolean;
  /**
   * Free-tier editor tool call (gemini-helium / gemini-3.5-flash-lite).
   * Bypasses daily spend/call caps so free-tier writing always runs without paid credits.
   */
  freeTier?: boolean;
  /** Override Gemini thinking level (defaults to minimal/low/medium based on tier). */
  thinkingLevel?: GeminiThinkingLevel;
  /** Per-attempt Gemini request timeout in ms (defaults to AI_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Max retry attempts on transient 429/5xx errors (defaults to 3). */
  maxAttempts?: number;
}): Promise<T> {
  if (!hasGeminiApiKey()) throw new Error("GEMINI_API_KEY is not configured");

  const tier: AiTier = selectTier(opts);
  const effectiveThinking: GeminiThinkingLevel =
    opts.thinkingLevel ??
    (opts.routine || tier === "micro" || tier === "lite"
      ? "minimal"
      : opts.complex
        ? "medium"
        : "low");
  const rawModel = opts.model ?? AI_MODELS[tier];
  const normalizedModel = rawModel.startsWith("google/")
    ? tier === "micro" || tier === "lite"
      ? GEMINI_MODELS.lite
      : GEMINI_MODELS.text
    : rawModel;
  const guarded = enforceFreeFirstModel({
    requestedModel: normalizedModel,
    taskName: opts.name,
    routine: opts.routine,
    complex: opts.complex,
    tier,
    blockPaidForFreeTasks: costCfg.block_paid_for_free_tasks !== false,
  });
  if (guarded.downgraded) {
    console.info(`[ai-cost-guard] ${guarded.reason}`);
  }
  const model = resolveFallbackModel(guarded.model);
  const limit = MAX_INPUT_CHARS[tier];
  const user = opts.user.length > limit ? `${opts.user.slice(0, limit)}\n…[truncated]` : opts.user;
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS[tier];

  const key = opts.dedupeKey
    ? cacheKeyOf(`${model}|${opts.name}|dedupe:${opts.dedupeKey}`)
    : opts.cacheable
      ? cacheKeyOf(`${model}|${opts.name}|${opts.system}|${user}`)
      : "";
  if (key) {
    const hit = cacheGet<T>(key);
    if (hit !== undefined) {
      void recordUsage({ name: opts.name, tier, model, cacheHits: 1 });
      return hit;
    }
    const shared = await sharedCacheGet<T>(key);
    if (shared !== undefined) {
      cacheSet(key, shared);
      void recordUsage({ name: opts.name, tier, model, cacheHits: 1 });
      return shared;
    }
  }

  // Ordinary newsroom actions run credit-free: an AI call from inside one is
  // refused before it reaches Gemini.
  {
    const scope = aiIntentContext();
    if (scope?.creditFree) {
      void recordUsage({ name: opts.name, tier, model, skipped: 1 });
      throw new AiNotRequested(opts.name, scope.label);
    }
  }

  if (!opts.freeTier && costCfg.enabled && (await overBudget())) {
    const stopEverything = costCfg.over_budget_mode === "stop";
    if (stopEverything || !opts.essential) {
      void recordUsage({ name: opts.name, tier, model, skipped: 1 });
      throw new AiBudgetExceeded(opts.name);
    }
  }

  // Provider is refusing calls: skip straight to the caller's fallback.
  const state = aiBreakerState();
  if (state.open) {
    void recordUsage({ name: opts.name, tier, model, skipped: 1 });
    throw new AiUnavailable(state.status, state.reason);
  }

  const MAX_ATTEMPTS = Math.max(1, opts.maxAttempts ?? 3);
  const attemptTimeoutMs = opts.timeoutMs ?? AI_TIMEOUT_MS;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const targetModel = resolveFallbackModel(model);
      const res = await geminiJsonWithUsage<T>({
        model: targetModel,
        system: opts.system,
        user,
        schema: opts.schema,
        maxTokens,
        thinkingLevel: effectiveThinking,
        timeoutMs: attemptTimeoutMs,
      });

      const actualModel = res.model || targetModel;
      void recordUsage({
        name: opts.name,
        tier: actualModel === GEMINI_MODELS.lite && tier === "standard" ? "lite" : tier,
        model: actualModel,
        calls: 1,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        usd: estimateUsd(actualModel, res.promptTokens, res.completionTokens),
      });

      if (key) {
        cacheSet(key, res.data);
        void sharedCacheSet(
          key,
          opts.name,
          res.data,
          opts.cacheTtlMinutes ?? costCfg.cache_ttl_minutes,
        );
      }
      return res.data;
    } catch (err) {
      lastErr = err;
      const classified = err instanceof GeminiApiError ? err : classifyGeminiError(err);

      if (classified.status === 402 || classified.status === 403) {
        const reason =
          classified.status === 402
            ? "Gemini credits exhausted — the newsroom is running on its deterministic paths."
            : "Gemini API key or access was rejected.";
        tripBreaker(classified.status, reason);
        void recordUsage({ name: opts.name, tier, model, skipped: 1 });
        throw new AiUnavailable(classified.status, reason);
      }

      if (classified.status === 429 || classified.status >= 500) {
        noteModelRateLimited(model, classified.message);
        if (attempt === MAX_ATTEMPTS) {
          void recordUsage({ name: opts.name, tier, model, skipped: 1 });
          const detail = classified.message.replace(/\s+/g, " ").trim().slice(0, 180);
          throw new AiUnavailable(
            classified.status,
            classified.status === 429
              ? "Gemini rate limit reached"
              : detail
                ? `Gemini error (${classified.status}): ${detail}`
                : `Gemini error (${classified.status})`,
          );
        }
        await sleep(800 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400));
        continue;
      }

      throw classified;
    }
  }

  throw new AiUnavailable(
    0,
    `Gemini unreachable: ${String((lastErr as Error)?.message ?? "network error")}`,
  );
}

/** aiJson that returns null instead of throwing — for optional enrichment. */
export async function aiJsonOptional<T>(opts: Parameters<typeof aiJson<T>>[0]): Promise<T | null> {
  try {
    return await aiJson<T>(opts);
  } catch (err) {
    if (
      !(err instanceof AiBudgetExceeded) &&
      !(err instanceof AiUnavailable) &&
      !(err instanceof AiNotRequested)
    ) {
      console.warn(`[newsroom-ai] ${opts.name} failed:`, err);
    }
    return null;
  }
}

// ── Web search / scrape ────────────────────────────────────────────────────

export type WebResult = {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  publishedAt?: string | null;
};

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

let jinaSearchOpenUntil = 0;

function unwrapFeedRedirectUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (u.hostname.endsWith("bing.com") && u.pathname.includes("apiclick")) {
      const target = u.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target;
    }
  } catch {
    // keep rawUrl
  }
  return rawUrl;
}

const RSS_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Accept: "application/rss+xml,application/xml,text/xml,*/*",
};

export async function bingNews(opts: {
  query: string;
  limit?: number;
  gate?: boolean;
}): Promise<FeedItem[]> {
  const q = opts.query.trim().slice(0, 380);
  if (!q) return [];
  try {
    const res = await fetchWithTimeout(
      `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss`,
      { headers: RSS_HEADERS },
      10_000,
    );
    if (!res.ok) return [];
    const items = parseRss(await res.text());
    const limit = opts.limit ?? 12;
    if (opts.gate === false) return items.slice(0, limit);
    const gated = await filterAllowed(items, (r) => r.url);
    return gated.kept.slice(0, limit);
  } catch {
    return [];
  }
}

async function bingWebSearch(query: string, limit = 8): Promise<WebResult[]> {
  const q = query.trim().slice(0, 380);
  if (!q) return [];
  const siteFilters = Array.from(
    q.matchAll(/\bsite:([a-z0-9.-]+\.[a-z]{2,})/gi),
    (m) => m[1].replace(/^www\./, "").toLowerCase(),
  );
  try {
    const res = await fetchWithTimeout(
      `https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss`,
      { headers: RSS_HEADERS },
      10_000,
    );
    if (!res.ok) return [];
    const items = parseRss(await res.text());
    const seen = new Set<string>();
    const out: WebResult[] = [];
    for (const item of items) {
      if (!item.url || seen.has(item.url) || isAggregatorUrl(item.url)) continue;
      const dom = domainOf(item.url);
      if (
        siteFilters.length &&
        !siteFilters.some((sf) => dom === sf || dom.endsWith(`.${sf}`))
      ) {
        continue;
      }
      seen.add(item.url);
      out.push({
        title: item.title,
        url: item.url,
        snippet: item.snippet.slice(0, 400),
        domain: dom,
        publishedAt: item.publishedAt,
      });
    }
    const gated = await filterAllowed(out, (r) => r.url);
    return gated.kept.slice(0, limit);
  } catch {
    return [];
  }
}

export async function googleWebSearch(
  query: string,
  limit = 8,
  opts?: { system?: string },
): Promise<{ results: WebResult[]; summary: string; error?: string }> {
  const q = query.trim().slice(0, 380);
  if (!q || !hasGeminiApiKey() || isGoogleSearchCooldownActive()) {
    return { results: [], summary: "" };
  }
  try {
    const grounded = await geminiGoogleSearch({
      query: q,
      model: GEMINI_MODELS.lite,
      system:
        opts?.system ??
        "Search the live web for credible, recent news articles, official statements, and primary sources matching the query. Cite original publisher pages directly and avoid social-media aggregators.",
      maxSources: Math.max(limit * 2, 10),
      timeoutMs: 12_000,
    });
    const seen = new Set<string>();
    const out: WebResult[] = [];
    for (const c of grounded.citations) {
      if (!c.url || seen.has(c.url) || isAggregatorUrl(c.url)) continue;
      seen.add(c.url);
      out.push({
        title: (c.title || domainOf(c.url)).trim(),
        url: c.url,
        snippet: (c.snippet || grounded.summary.slice(0, 260)).trim().slice(0, 400),
        domain: domainOf(c.url),
        publishedAt: null,
      });
    }
    const gated = await filterAllowed(out, (r) => r.url);
    return {
      results: gated.kept.slice(0, limit),
      summary: grounded.summary,
    };
  } catch (err) {
    return {
      results: [],
      summary: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function webSearch(query: string, limit = 8): Promise<WebResult[]> {
  const key = process.env.JINA_API_KEY;
  if (Date.now() >= jinaSearchOpenUntil) {
    try {
      const res = await fetchWithTimeout(
        `https://s.jina.ai/?q=${encodeURIComponent(query.slice(0, 380))}`,
        {
          headers: {
            Accept: "application/json",
            "X-Respond-With": "no-content",
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
          },
        },
        9_000,
      );
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        jinaSearchOpenUntil = Date.now() + (key ? 5 * 60_000 : 15 * 60_000);
      } else if (res.status === 429) {
        const retrySecs = Number(res.headers.get("retry-after")) || 120;
        jinaSearchOpenUntil = Date.now() + Math.max(retrySecs * 1000, 120_000);
      } else if (res.ok) {
        const json = (await res.json()) as any;
        const rows = Array.isArray(json?.data) ? (json.data as any[]) : [];
        const seen = new Set<string>();
        const out: WebResult[] = [];
        for (const r of rows) {
          const url: string = r?.url ?? r?.link ?? "";
          if (!url || seen.has(url)) continue;
          seen.add(url);
          out.push({
            title: String(r?.title ?? "").trim(),
            url,
            snippet: String(r?.description ?? r?.content ?? "")
              .trim()
              .slice(0, 400),
            domain: domainOf(url),
            publishedAt: r?.date ?? r?.publishedDate ?? null,
          });
        }
        // Source control: disabled and unregistered publishers never reach the
        // newsroom, not even as a search snippet.
        const gated = await filterAllowed(out, (r) => r.url);
        if (gated.kept.length > 0) return gated.kept.slice(0, limit);
      }
    } catch {
      // fall through to Google Search grounding / Bing News RSS
    }
  }

  // Fallback 1: Gemini Google Search grounding (live Google web index + citations).
  if (hasGeminiApiKey() && !isGoogleSearchCooldownActive()) {
    const grounded = await googleWebSearch(query, limit);
    if (grounded.results.length > 0) return grounded.results.slice(0, limit);
  }

  // Fallback 2: Bing News RSS returns direct publisher article URLs + 150-205 char summaries.
  const newsHits = await bingNews({ query, limit: Math.max(limit * 2, 16), gate: false });
  if (newsHits.length) {
    const seen = new Set<string>();
    const out: WebResult[] = [];
    for (const item of newsHits) {
      if (!item.url || seen.has(item.url) || isAggregatorUrl(item.url)) continue;
      seen.add(item.url);
      out.push({
        title: item.title,
        url: item.url,
        snippet: item.snippet.slice(0, 400),
        domain: domainOf(item.url),
        publishedAt: item.publishedAt,
      });
    }
    const gated = await filterAllowed(out, (r) => r.url);
    if (gated.kept.length > 0) return gated.kept.slice(0, limit);
  }

  // Fallback 3: Google News RSS (free, no key, returns recent news coverage).
  const gnHits = await googleNews({ query: query.slice(0, 220), withinHours: 168 }).catch(() => []);
  if (gnHits.length) {
    const seen = new Set<string>();
    const out: WebResult[] = [];
    for (const item of gnHits) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      out.push({
        title: item.title,
        url: item.url,
        snippet: item.snippet.slice(0, 400),
        domain: domainOf(item.url),
        publishedAt: item.publishedAt,
      });
    }
    if (out.length > 0) return out.slice(0, limit);
  }

  // Fallback 4: Bing Web RSS reaches institutional press releases and primary portals.
  return bingWebSearch(query, limit);
}

/**
 * Last-resort reader: fetch the page directly and strip it down to text. Used
 * when the extraction chain is unavailable or refuses a publisher, so the writer and
 * fact-checker still get real reporting instead of a bare headline.
 */
async function fetchPageText(url: string, maxChars: number): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        redirect: "follow",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      7_000,
    );
    if (!res.ok) return null;
    const html = await res.text();
    const { extractHtmlArticleText } = await import("./extract.server");
    const { text } = extractHtmlArticleText(html);
    return text.length > 400 ? text.slice(0, maxChars) : null;
  } catch {
    return null;
  }
}

/**
 * Page reader. Goes through the multi-provider extraction layer
 * (Firecrawl -> Jina Reader -> Crawl4AI), so a rate-limited or offline
 * provider never stops the newsroom from reading a page.
 */
export async function scrapePage(url: string, maxChars = 6000): Promise<string | null> {
  let targetUrl = url;
  try {
    const { isGoogleNewsLink, resolveGoogleNewsUrl } = await import("./gnews-resolve.server");
    if (isGoogleNewsLink(targetUrl)) {
      const resolved = await resolveGoogleNewsUrl(targetUrl, 4_000);
      if (!resolved) return null;
      targetUrl = resolved;
    }
  } catch {
    // proceed with original URL if resolver is unavailable
  }
  // A disabled source must not be fetched, scraped or analysed for any purpose.
  if (!(await sourceAllowed(targetUrl))) return null;
  try {
    const { extractUrl } = await import("./extract.server");
    const r = await extractUrl(targetUrl, { maxChars });
    if (r?.text) return r.text.slice(0, maxChars);
  } catch {
    // fall through to the local reader below
  }
  return fetchPageText(targetUrl, maxChars);
}

/** Cheap liveness check so we never cite a dead link. */
export async function urlIsLive(url: string): Promise<boolean> {
  if (!(await sourceAllowed(url))) return false;
  try {
    let r = await fetchWithTimeout(url, { method: "HEAD", redirect: "follow" }, 8_000);
    if (r.status === 405 || r.status === 403) {
      r = await fetchWithTimeout(url, { method: "GET", redirect: "follow" }, 8_000);
    }
    return r.ok;
  } catch {
    return false;
  }
}

// ── Google News RSS ────────────────────────────────────────────────────────

const LOCALES: Record<string, { hl: string; gl: string; ceid: string }> = {
  KE: { hl: "en-KE", gl: "KE", ceid: "KE:en" },
  UG: { hl: "en-UG", gl: "UG", ceid: "UG:en" },
  TZ: { hl: "en-TZ", gl: "TZ", ceid: "TZ:en" },
  NG: { hl: "en-NG", gl: "NG", ceid: "NG:en" },
  ZA: { hl: "en-ZA", gl: "ZA", ceid: "ZA:en" },
  US: { hl: "en-US", gl: "US", ceid: "US:en" },
  GB: { hl: "en-GB", gl: "GB", ceid: "GB:en" },
  AF: { hl: "en-KE", gl: "KE", ceid: "KE:en" },
  WORLD: { hl: "en-US", gl: "US", ceid: "US:en" },
};

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .trim();
}

export type FeedItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  snippet: string;
  /** Publisher homepage/domain when the feed exposes it (Google News does). */
  sourceUrl?: string | null;
};

const AGGREGATOR_HOSTS = ["news.google.com", "google.com", "news.yahoo.com", "flipboard.com"];

/** True when a URL points at an aggregator rather than the original publisher. */
export function isAggregatorUrl(url: string): boolean {
  const d = domainOf(url);
  return !d || AGGREGATOR_HOSTS.some((h) => d === h || d.endsWith(`.${h}`));
}

export function parseRss(xml: string): FeedItem[] {
  const items = xml.match(/<item[\s\S]*?<\/item>/g) ?? xml.match(/<entry[\s\S]*?<\/entry>/g) ?? [];
  const out: FeedItem[] = [];
  for (const raw of items) {
    const pick = (tag: string) => {
      const m = raw.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
      return m ? decodeEntities(m[1]) : "";
    };
    let link = unwrapFeedRedirectUrl(pick("link"));
    if (!link) {
      const m = raw.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? unwrapFeedRedirectUrl(decodeEntities(m[1])) : "";
    }
    const title = pick("title");
    if (!title || !link) continue;

    // Google News wraps everything in news.google.com links. The real publisher
    // is exposed via <source url="..."> and inside the description markup, and
    // the pipeline needs it for source-tier checks, de-duplication and scraping.
    const sourceAttr = raw.match(/<source[^>]*url="([^"]+)"/i)?.[1] ?? null;
    const descHref = raw
      .match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1]
      ?.match(/href="(https?:\/\/[^"]+)"/i)?.[1];
    // A publisher homepage is not a story. When the only alternative to the
    // aggregator link is a bare domain, keep the wrapper so the article URL can
    // still be decoded downstream; the publisher is carried in `sourceUrl`.
    const hasArticlePath = (u: string) => {
      try {
        const p = new URL(u).pathname.replace(/\/+$/, "");
        return p.length > 1;
      } catch {
        return false;
      }
    };
    let resolved = link;
    if (isAggregatorUrl(link)) {
      if (descHref && !isAggregatorUrl(descHref) && hasArticlePath(descHref)) resolved = descHref;
      else if (sourceAttr && !isAggregatorUrl(sourceAttr) && hasArticlePath(sourceAttr))
        resolved = sourceAttr;
    }

    out.push({
      title,
      url: resolved,
      source: pick("source") || pick("News:Source") || domainOf(resolved) || domainOf(link),
      publishedAt: pick("pubDate") || pick("updated") || pick("published") || null,
      snippet: pick("description").slice(0, 400),
      sourceUrl: sourceAttr,
    });
  }
  return out;
}

/**
 * Keep only items published by an enabled source. Google News items point at a
 * redirect, so the publisher is resolved from the feed's source fields first.
 */
async function gateFeedItems(items: FeedItem[]): Promise<FeedItem[]> {
  const resolved = items.map((i) => {
    const explicit = i.sourceUrl ?? "";
    const nameLooksLikeDomain = /\.[a-z]{2,}$/i.test(i.source ?? "");
    return { item: i, probe: explicit || (nameLooksLikeDomain ? i.source : "") };
  });
  // Items with no resolvable publisher stay in: the research desk maps them to
  // the registry itself and drops anything that is not an approved outlet.
  const checkable = resolved.filter((r) => r.probe);
  const gated = await filterAllowed(checkable, (r) => r.probe);
  const keep = new Set(gated.kept.map((r) => r.item));
  return resolved.filter((r) => !r.probe || keep.has(r.item)).map((r) => r.item);
}

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  // Never poll a feed belonging to a disabled source.
  if (!(await sourceAllowed(url))) return [];
  try {
    const r = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Mwenendo-Autonomous-Newsroom/1.0)",
        Accept: "application/rss+xml,application/xml,text/xml,*/*",
      },
    });
    if (!r.ok) return [];
    return gateFeedItems(parseRss(await r.text()));
  } catch {
    return [];
  }
}

export async function googleNews(opts: {
  query: string;
  region?: string;
  withinHours?: number;
}): Promise<FeedItem[]> {
  const loc = LOCALES[(opts.region ?? "WORLD").toUpperCase()] ?? LOCALES.WORLD;
  const when = !opts.withinHours
    ? ""
    : opts.withinHours <= 24
      ? `${opts.withinHours}h`
      : `${Math.round(opts.withinHours / 24)}d`;
  const q = when ? `${opts.query} when:${when}` : opts.query;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=${loc.hl}&gl=${loc.gl}&ceid=${loc.ceid}`;
  return fetchFeed(url);
}

/** Rough normalisation used for duplicate/cluster detection. */
export function clusterKeyFor(title: string): string {
  const stop = new Set([
    "the",
    "a",
    "an",
    "of",
    "in",
    "on",
    "for",
    "to",
    "and",
    "as",
    "at",
    "by",
    "with",
    "from",
    "after",
    "over",
    "amid",
    "says",
    "say",
    "said",
    "is",
    "are",
    "was",
    "were",
    "its",
    "his",
    "her",
    "their",
    "new",
    "after",
  ]);
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w));
  return (
    Array.from(new Set(words)).sort().slice(0, 7).join("-") || title.toLowerCase().slice(0, 60)
  );
}

/**
 * URL slug from the FINAL published headline. Never cuts mid-word: when the
 * line is longer than the limit the slug ends at the last complete word.
 */
export function slugify(s: string, limit = 80): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base.length <= limit) return base;
  const cut = base.slice(0, limit);
  const lastWord = cut.lastIndexOf("-");
  const trimmed = lastWord > 20 ? cut.slice(0, lastWord) : cut;
  return trimmed.replace(/-+$/, "");
}
