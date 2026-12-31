// Fault tolerance for the social search connector (server only).
//
// Social search is one signal source, never a dependency. When the provider
// throttles us we: retry with exponential backoff, open a short circuit so we
// stop hammering it, serve the last good results from cache, and let every
// other newsroom stage (Signals, Desk, writing, verification, publishing)
// carry on untouched. Monitoring resumes automatically once the cooldown
// expires and the next call succeeds.
//
// Credential and configuration failures are different in kind: retrying can
// never fix them, so we latch a "disconnected" state, stop calling the
// provider entirely, and tell the admin exactly what to fix. Only a fixed key
// or an explicit "Test Social Connection" run clears that latch.

export type SocialSearchState =
  "connected" | "rate_limited" | "disconnected" | "error" | "unconfigured";

export type SocialSearchStatus = {
  state: SocialSearchState;
  /** Plain-language explanation of the current state for the admin console. */
  reason: string;
  /** What the admin must do, when anything is required of them. */
  action_required: string | null;
  configured: boolean;
  throttled: boolean;
  /** True when retrying cannot help (bad or missing credentials). */
  blocked: boolean;
  /** ISO time when live calls resume automatically. */
  cooldown_until: string | null;
  cooldown_seconds_remaining: number;
  consecutive_rate_limits: number;
  last_rate_limited_at: string | null;
  last_success_at: string | null;
  last_attempt_at: string | null;
  last_error: string | null;
  cached_queries: number;
  server_now: string;
};

type CacheEntry = { at: number; results: unknown[] };

const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE = 200;

const state = {
  cooldownUntil: 0,
  strikes: 0,
  lastRateLimitedAt: 0,
  lastSuccessAt: 0,
  lastAttemptAt: 0,
  lastError: null as string | null,
  /** Latched credential/config failure: retries are pointless until fixed. */
  authBlocked: false,
  authMessage: null as string | null,
  cache: new Map<string, CacheEntry>(),
};

export function isSocialSearchThrottled(): boolean {
  return Date.now() < state.cooldownUntil;
}

/** Credentials rejected or plan exhausted: stop calling until an admin acts. */
export function isSocialSearchBlocked(): boolean {
  return state.authBlocked;
}

/** Any reason we should not issue a live call right now. */
export function shouldSkipSocialCall(): boolean {
  return state.authBlocked || isSocialSearchThrottled();
}

export function recordSocialAttempt() {
  state.lastAttemptAt = Date.now();
}

/** Exponential cooldown: 30s, 60s, 2m, 4m, capped at 10m. */
export function recordSocialRateLimit(retryAfterSeconds?: number) {
  state.strikes = Math.min(state.strikes + 1, 6);
  const backoff = Math.min(30_000 * 2 ** (state.strikes - 1), 600_000);
  const wait = Math.max(backoff, (retryAfterSeconds ?? 0) * 1000);
  state.cooldownUntil = Date.now() + wait;
  state.lastRateLimitedAt = Date.now();
  state.lastError = "Social search provider rate-limited (HTTP 429)";
}

/**
 * 401/403 (bad or revoked key) and 402 (no provider credits) can never be
 * fixed by retrying, so we latch and surface the fix instead of looping.
 */
export function recordSocialAuthFailure(status: number, message?: string) {
  state.authBlocked = true;
  state.authMessage =
    status === 402
      ? "The social-search provider (Jina) rejected the request: the account is out of credits."
      : `The social-search provider (Jina) rejected the API key (HTTP ${status}).`;
  state.lastError = `${state.authMessage}${message ? ` ${message.slice(0, 200)}` : ""}`;
  state.cooldownUntil = 0;
}

export function recordSocialError(message: string) {
  state.lastError = message.slice(0, 300);
}

/** A clean call resets the breaker so monitoring resumes at full rate. */
export function recordSocialSuccess() {
  state.strikes = 0;
  state.cooldownUntil = 0;
  state.lastSuccessAt = Date.now();
  state.lastError = null;
  state.authBlocked = false;
  state.authMessage = null;
}

/** Clears the latched credential block so a manual test can probe again. */
export function clearSocialBlock() {
  state.authBlocked = false;
  state.authMessage = null;
  state.cooldownUntil = 0;
  state.strikes = 0;
}

export function cacheKey(parts: Array<string | number | undefined>): string {
  return parts
    .map((p) => String(p ?? ""))
    .join("|")
    .toLowerCase();
}

export function getCachedSocial(key: string): unknown[] | null {
  const hit = state.cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    state.cache.delete(key);
    return null;
  }
  return hit.results;
}

export function setCachedSocial(key: string, results: unknown[]) {
  if (!results.length) return;
  if (state.cache.size >= MAX_CACHE) {
    const oldest = state.cache.keys().next().value;
    if (oldest) state.cache.delete(oldest);
  }
  state.cache.set(key, { at: Date.now(), results });
}

export function socialSearchStatus(configured: boolean): SocialSearchStatus {
  const throttled = isSocialSearchThrottled();
  const secondsLeft = throttled ? Math.ceil((state.cooldownUntil - Date.now()) / 1000) : 0;

  let s: SocialSearchState;
  let reason: string;
  let action: string | null = null;

  if (!configured) {
    s = "unconfigured";
    reason =
      "Using live indexed search for verified accounts (no JINA_API_KEY configured for direct Jina search).";
    action =
      "Optional: add JINA_API_KEY in server secrets for direct Jina search, then click Test Social Connection.";
  } else if (state.authBlocked) {
    s = "disconnected";
    reason = state.authMessage ?? "The social-search provider (Jina) rejected the API key.";
    action = "Check JINA_API_KEY in server secrets, then run Test Social Connection.";
  } else if (throttled) {
    s = "rate_limited";
    reason = `Rate limited by the social-search provider. Live calls resume automatically in about ${secondsLeft}s (backoff step ${state.strikes}).`;
    action = null;
  } else if (state.lastError) {
    s = "error";
    reason = state.lastError;
    action = "Usually temporary. Run Test Social Connection to re-check now.";
  } else {
    s = "connected";
    reason = "Live social search is connected and responding.";
  }

  return {
    state: s,
    reason,
    action_required: action,
    configured,
    throttled,
    blocked: state.authBlocked,
    cooldown_until: throttled ? new Date(state.cooldownUntil).toISOString() : null,
    cooldown_seconds_remaining: secondsLeft,
    consecutive_rate_limits: state.strikes,
    last_rate_limited_at: state.lastRateLimitedAt
      ? new Date(state.lastRateLimitedAt).toISOString()
      : null,
    last_success_at: state.lastSuccessAt ? new Date(state.lastSuccessAt).toISOString() : null,
    last_attempt_at: state.lastAttemptAt ? new Date(state.lastAttemptAt).toISOString() : null,
    last_error: state.lastError,
    cached_queries: state.cache.size,
    server_now: new Date().toISOString(),
  };
}
