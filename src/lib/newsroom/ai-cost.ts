// Client-safe AI cost settings for the Autonomous Newsroom.
// The engine (ai.server.ts) and the Command Centre both read from here.

export type AiCostConfig = {
  /** Master switch for the cost-control layer. */
  enabled: boolean;
  /** Try deterministic (non-AI) logic before spending a call. */
  heuristics_first: boolean;
  /** Reuse identical recent AI judgements from the shared cache. */
  cache_enabled: boolean;
  /** How long a cached judgement stays valid. */
  cache_ttl_minutes: number;
  /** Soft daily spend cap (USD, estimated). 0 = no cap. */
  daily_usd_budget: number;
  /** Hard daily call cap across every newsroom task. 0 = no cap. */
  daily_call_budget: number;
  /**
   * When the budget is spent: "degrade" keeps essential writing/fact-checking
   * running and drops optional AI polish; "stop" blocks every AI call.
   */
  over_budget_mode: "degrade" | "stop";
  /** Model tier used for the published article draft. */
  writer_tier: "micro" | "lite" | "standard";
  /** Pick the model automatically from each task's complexity score. */
  auto_model_selection: boolean;
  /** Route routine work to the cheapest capable model before anything paid-tier. */
  prefer_cheapest_models: boolean;
  /** Hard guardrail: block paid AI models for any task capable of running on free/lite AI. */
  block_paid_for_free_tasks: boolean;
};

export const DEFAULT_AI_COST: AiCostConfig = {
  enabled: true,
  heuristics_first: true,
  cache_enabled: true,
  cache_ttl_minutes: 720,
  daily_usd_budget: 3,
  daily_call_budget: 400,
  over_budget_mode: "degrade",
  writer_tier: "lite",
  auto_model_selection: true,
  prefer_cheapest_models: true,
  block_paid_for_free_tasks: true,
};

/** Rough USD per 1M tokens, used only for budgeting/reporting estimates. */
export const MODEL_PRICING: Record<string, { in: number; out: number }> = {
  "gemini-3.5-flash-lite": { in: 0.1, out: 0.4 },
  "gemini-helium": { in: 0.2, out: 0.8 },
  "gemini-4-hydrogen": { in: 0.35, out: 1.5 },
  "gemini-4-neon": { in: 1.25, out: 5.0 },
  "gemini-3.8-flash-lite-tts": { in: 0.15, out: 0.6 },
  "gemini-3.8-flash-tts": { in: 0.5, out: 2.0 },
  "gemini-3.1-flash-lite-image": { in: 0.5, out: 2.5 },
  "gemini-omni-1.2-flash": { in: 1.0, out: 4.0 },
};

export function estimateUsd(model: string, promptTokens: number, completionTokens: number): number {
  const p = MODEL_PRICING[model] ?? { in: 0.75, out: 3.75 };
  return (promptTokens / 1e6) * p.in + (completionTokens / 1e6) * p.out;
}

export const OVER_BUDGET_MODES = [
  { value: "degrade", label: "Degrade gracefully (keep publishing)" },
  { value: "stop", label: "Stop AI calls until tomorrow" },
] as const;

export const WRITER_TIERS = [
  { value: "standard", label: "Standard (best prose)" },
  { value: "lite", label: "Lite (low cost)" },
  { value: "micro", label: "Micro (cheapest)" },
] as const;

/**
 * Complexity → model tier. Scores are produced deterministically by the
 * caller (source count, risk flags, word target, reasoning depth) so routine
 * work never touches a paid-grade model by accident.
 *   0-34   routine text shaping, extraction, short copy      → micro
 *   35-64  ordinary judgement, straight-news writing         → lite
 *   65-100 nuanced analysis, contested facts, long features  → standard
 */
export function tierForComplexity(score: number): "micro" | "lite" | "standard" {
  if (score >= 65) return "standard";
  if (score >= 35) return "lite";
  return "micro";
}
