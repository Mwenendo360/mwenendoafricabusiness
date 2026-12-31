// Forward-only newsroom workflow rules.
// Discover & Prepare → Write & Verify → Publish & Distribute. Never backwards.
// Client-safe (no server imports) so the board, the server functions and the
// pipeline all share one definition of "forward".

/** Hard ceiling for the Write & Verify stage: 12 minutes.
 *  Writing, fact-checking and scoring span several ticks, so the ceiling is
 *  a safety net against stuck leads, not a per-tick deadline. Five minutes was
 *  archiving healthy leads that simply had not reached their turn yet. */
export const WRITE_VERIFY_LIMIT_MINUTES = 12;
export const WRITE_VERIFY_LIMIT_MS = WRITE_VERIFY_LIMIT_MINUTES * 60_000;

/** When the connected Mwenendo Media agent is the writer, the desk is waiting
 *  on an outside party that files on its own schedule. A 12 minute window
 *  retires healthy stories long before the agent can claim them, which is what
 *  starved daily output. Agent writing tasks get a four hour window, matching
 *  the visual queue. */
export const AGENT_WRITE_WINDOW_MINUTES = 240;
export const AGENT_WRITE_WINDOW_MS = AGENT_WRITE_WINDOW_MINUTES * 60_000;

/** House publishing target: 50 articles a day, roughly two to three an hour. */
export const DAILY_ARTICLE_TARGET = 50;
/** Hours of the day the desk is expected to be publishing. */
export const PUBLISHING_HOURS_PER_DAY = 20;

/** News goes stale fast: a straight news lead that is not published within
 *  10 minutes of being raised is dropped. Evergreen, opinion and manual-desk
 *  work is exempt because it is not time-critical. */
export const NEWS_FRESHNESS_LIMIT_MINUTES = 10;
export const NEWS_FRESHNESS_LIMIT_MS = NEWS_FRESHNESS_LIMIT_MINUTES * 60_000;

/** Lead origins that are not time-critical news. */
export const TIMELESS_ORIGINS = ["evergreen", "opinion-desk", "manual"] as const;

export function isTimelessOrigin(origin: string | null | undefined): boolean {
  return (TIMELESS_ORIGINS as readonly string[]).includes(String(origin ?? ""));
}

/** Statuses that make up the Discover, Prepare & Verify backlog before writing. */
export const PREPARE_STATUSES = [
  "discovered",
  "shortlisted",
  "researching",
  "fact_checking",
] as const;

export function isPrepareStage(status: string): boolean {
  return (PREPARE_STATUSES as readonly string[]).includes(status);
}

/** Statuses that make up the Writing stage. Verification now happens in
 *  Discover & Prepare, so the writing window covers drafting only. */
export const WRITE_VERIFY_STATUSES = ["writing", "scored", "needs_review", "failed"] as const;

export function isWriteVerify(status: string): boolean {
  return (WRITE_VERIFY_STATUSES as readonly string[]).includes(status);
}

/** Monotonic workflow ranking — a lead may never move to a lower rank.
 *  Verification (fact_checking) sits inside preparation, before writing. */
const STAGE_RANK: Record<string, number> = {
  discovered: 0,
  shortlisted: 1,
  researching: 2,
  fact_checking: 3,
  writing: 4,
  needs_review: 4,
  failed: 4,
  scored: 5,
  written: 5,
  publishing: 6,
  published: 7,
  monitoring: 7,
  correction: 7,
  rejected: 9,
  archived: 9,
};

/**
 * Forward-only guard. Any attempt to send a lead backwards (e.g.
 * writing → shortlisted) is rewritten as a re-run inside Write & Verify.
 */
export function forwardStatus(from: string, to: string): string {
  const a = STAGE_RANK[from] ?? 0;
  const b = STAGE_RANK[to] ?? 0;
  if (b >= a) return to;
  return a >= 4 ? "writing" : from;
}

/** Deadline stamp for a lead entering Write & Verify. Agent writing tasks use
 *  the longer agent window because an outside writer files on its own clock. */
export function writeVerifyDeadline(minutes?: number): string {
  const span =
    Number.isFinite(minutes) && (minutes as number) > 0
      ? (minutes as number) * 60_000
      : WRITE_VERIFY_LIMIT_MS;
  return new Date(Date.now() + span).toISOString();
}

/** Seconds remaining on a Write & Verify countdown, floored at 0. */
export function writeVerifySecondsLeft(
  deadline: string | null | undefined,
  nowMs: number,
): number | null {
  if (!deadline) return null;
  const ms = Date.parse(deadline) - nowMs;
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.round(ms / 1000));
}
