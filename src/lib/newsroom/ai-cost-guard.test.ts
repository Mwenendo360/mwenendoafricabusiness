import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  interactionsCreate: vi.fn(),
  filterAllowed: vi.fn(async <T>(rows: T[]) => ({ kept: rows, dropped: [] as T[] })),
  sourceAllowed: vi.fn(async () => true),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create: mocks.interactionsCreate };
  },
}));

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: { from: vi.fn() },
  isFirestoreQuotaCooldownActive: () => false,
}));

vi.mock("./source-policy.server", () => ({
  filterAllowed: mocks.filterAllowed,
  sourceAllowed: mocks.sourceAllowed,
}));

import {
  FREE_FIRST_MODEL,
  enforceFreeFirstModel,
  isFreeCapableTask,
  isPaidOnlyModel,
} from "@/lib/gemini/cost-guard";
import {
  clearGoogleSearchCooldownForTest,
  clearModelRateLimitsForTest,
  geminiGoogleSearch,
  geminiMultimodalJson,
} from "@/lib/gemini/server";
import { aiJson, configureAiCost, selectTier } from "./ai.server";
import { DEFAULT_AI_COST } from "./ai-cost";

describe("free-first AI cost guardrails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key";
    clearGoogleSearchCooldownForTest();
    clearModelRateLimitsForTest();
    configureAiCost({ ...DEFAULT_AI_COST });
  });

  it("classifies paid-only models and free-capable tasks accurately", () => {
    expect(isPaidOnlyModel("gemini-4-neon")).toBe(true);
    expect(isPaidOnlyModel("gemini-4-hydrogen")).toBe(true);
    expect(isPaidOnlyModel("gemini-3.1-flash-lite-image")).toBe(true);
    expect(isPaidOnlyModel("gemini-3.5-flash-lite")).toBe(false);

    expect(isFreeCapableTask("emit_angle_suggestions")).toBe(true);
    expect(isFreeCapableTask("emit_consistency_check")).toBe(true);
    expect(isFreeCapableTask("google_search")).toBe(true);
    expect(isFreeCapableTask("custom_task", { routine: true })).toBe(true);
    expect(isFreeCapableTask("emit_article")).toBe(false);
  });

  it("downgrades free-capable tasks even when a caller requests standard, complex, or pro models", () => {
    const d1 = enforceFreeFirstModel({
      requestedModel: "gemini-helium",
      taskName: "emit_angle_suggestions",
      tier: "standard",
    });
    expect(d1.model).toBe(FREE_FIRST_MODEL);
    expect(d1.downgraded).toBe(true);

    const d2 = enforceFreeFirstModel({
      requestedModel: "gemini-4-neon",
      taskName: "emit_consistency_check",
      complex: true,
    });
    expect(d2.model).toBe(FREE_FIRST_MODEL);
    expect(d2.downgraded).toBe(true);

    const d3 = enforceFreeFirstModel({
      requestedModel: "gemini-4-neon",
      taskName: "emit_article",
    });
    expect(d3.model).toBe(FREE_FIRST_MODEL);
    expect(d3.downgraded).toBe(true);

    // Full article drafting remains allowed on standard writer model (gemini-helium).
    const allowedWriter = enforceFreeFirstModel({
      requestedModel: "gemini-helium",
      taskName: "emit_article",
    });
    expect(allowedWriter.model).toBe("gemini-helium");
    expect(allowedWriter.downgraded).toBe(false);
  });

  it("defaults selectTier to lite and pins free-capable tasks even when auto_model_selection is off", () => {
    configureAiCost({ ...DEFAULT_AI_COST, auto_model_selection: false });
    expect(selectTier({ name: "unlisted_task" })).toBe("lite");
    expect(selectTier({ name: "emit_evergreen_quality", complex: true, tier: "standard" })).toBe(
      "lite",
    );
    expect(selectTier({ name: "emit_intake_triage", routine: true, tier: "standard" })).toBe(
      "micro",
    );
  });

  it("routes aiJson free-capable calls to gemini-3.5-flash-lite even when caller passes pro model", async () => {
    mocks.interactionsCreate.mockResolvedValueOnce({
      output_text: '{"ok":true}',
      steps: [],
      usage: { total_input_tokens: 10, total_output_tokens: 5 },
    });

    const out = await aiJson<{ ok: boolean }>({
      name: "emit_consistency_check",
      model: "gemini-4-neon",
      complex: true,
      tier: "standard",
      freeTier: true,
      system: "Check",
      user: "Verify",
      schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    });

    expect(out.ok).toBe(true);
    expect(mocks.interactionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: FREE_FIRST_MODEL }),
      expect.anything(),
    );
  });

  it("defaults geminiGoogleSearch and geminiMultimodalJson to gemini-3.5-flash-lite instead of paid models", async () => {
    mocks.interactionsCreate.mockResolvedValueOnce({
      output_text: "Result",
      steps: [],
    });
    await geminiGoogleSearch({ query: "Kenya inflation 2026" });
    expect(mocks.interactionsCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: FREE_FIRST_MODEL }),
      expect.anything(),
    );

    mocks.interactionsCreate.mockResolvedValueOnce({
      output_text: '{"ok":true}',
      steps: [],
    });
    await geminiMultimodalJson<{ ok: boolean }>({
      system: "Parse",
      parts: [{ type: "text", text: "Hello" }],
    });
    expect(mocks.interactionsCreate.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ model: FREE_FIRST_MODEL }),
    );
  });
});
