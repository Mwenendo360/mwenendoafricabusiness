// Shared free-first AI routing guardrail (client- and server-safe).
//
// Prevents paid/high-cost models from being used for tasks that can run cleanly
// on the free/lowest-cost tier (gemini-3.5-flash-lite). Full-length editorial
// synthesis still supports gemini-helium where allowed, while pro/hydrogen/media
// models are reserved strictly for explicit paid-only operations.

export const FREE_FIRST_MODEL = "gemini-3.5-flash-lite";
export const STANDARD_WRITER_MODEL = "gemini-helium";

/** Models considered paid/high-cost — never allowed for free-capable tasks. */
export const PAID_ONLY_MODELS = new Set<string>([
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-lite-image",
  "gemini-omni-1.2-flash",
]);

/**
 * Tasks verified to run accurately on the free/lite model (`gemini-3.5-flash-lite`).
 * When `block_paid_for_free_tasks` is enabled (the default), these tasks are ALWAYS
 * pinned to `FREE_FIRST_MODEL`, even if a caller passes `tier: "standard"`,
 * `complex: true`, or a higher-tier `model`.
 */
export const FREE_CAPABLE_TASKS = new Set<string>([
  "emit_triage",
  "emit_intake_triage",
  "emit_angle_suggestions",
  "emit_category",
  "emit_entity_title",
  "emit_internal_links",
  "emit_visual_plan",
  "emit_monitor",
  "emit_safe_angle",
  "emit_evergreen_ideas",
  "emit_evergreen_opportunities",
  "emit_evergreen_quality",
  "emit_consistency_check",
  "emit_card_validate",
  "social_package",
  "image_text_options",
  "image_text_options_retry",
  "podcast_title",
  "google_search",
  "recheck_ai_status",
  "opinion_topics",
  "opinion_angle",
  "mcp_ask_json",
  "free_tier_test",
]);

export function isPaidOnlyModel(model: string | null | undefined): boolean {
  const m = String(model ?? "").trim().toLowerCase();
  if (!m) return false;
  if (PAID_ONLY_MODELS.has(m)) return true;
  return /\b(neon|hydrogen|pro)\b/.test(m) && !m.includes("lite");
}

export function isFreeCapableTask(
  taskName?: string | null,
  opts?: { routine?: boolean; complex?: boolean; tier?: "micro" | "lite" | "standard" },
): boolean {
  if (opts?.routine) return true;
  const clean = String(taskName ?? "").trim().toLowerCase();
  if (clean && FREE_CAPABLE_TASKS.has(clean)) return true;
  return false;
}

export type FreeGuardDecision = {
  model: string;
  downgraded: boolean;
  reason?: string;
};

/**
 * Single guardrail enforcing that paid AI is never used for tasks capable of
 * running on free/lite AI.
 */
export function enforceFreeFirstModel(input: {
  requestedModel: string;
  taskName?: string;
  routine?: boolean;
  complex?: boolean;
  tier?: "micro" | "lite" | "standard";
  /** Explicitly true only for genuine paid-only tasks (e.g. high-stakes synthesis). */
  allowPaidOverride?: boolean;
  /** Master guardrail switch (defaults to true). */
  blockPaidForFreeTasks?: boolean;
}): FreeGuardDecision {
  const enabled = input.blockPaidForFreeTasks !== false;
  const requested = String(input.requestedModel ?? "").trim() || FREE_FIRST_MODEL;
  if (!enabled) return { model: requested, downgraded: false };

  const freeTask = isFreeCapableTask(input.taskName, {
    routine: input.routine,
    complex: input.complex,
    tier: input.tier,
  });

  // Rule 1: Free-capable or routine tasks are ALWAYS pinned to gemini-3.5-flash-lite.
  if (freeTask) {
    if (requested !== FREE_FIRST_MODEL) {
      return {
        model: FREE_FIRST_MODEL,
        downgraded: true,
        reason: `Task "${input.taskName ?? "routine"}" can run on free-tier ${FREE_FIRST_MODEL} (blocked ${requested}).`,
      };
    }
    return { model: FREE_FIRST_MODEL, downgraded: false };
  }

  // Rule 2: Paid-only models (pro / hydrogen / media) are blocked for text tasks
  // unless the caller explicitly marks a paid-only override.
  if (isPaidOnlyModel(requested) && !input.allowPaidOverride) {
    return {
      model: FREE_FIRST_MODEL,
      downgraded: true,
      reason: `Paid model ${requested} is blocked without an explicit paid-only override; routed to ${FREE_FIRST_MODEL}.`,
    };
  }

  return { model: requested, downgraded: false };
}
