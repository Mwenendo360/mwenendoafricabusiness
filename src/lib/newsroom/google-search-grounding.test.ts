import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  clearGoogleSearchCooldownForTest,
  clearModelRateLimitsForTest,
  extractGoogleSearchCitations,
  geminiGoogleSearch,
  isGoogleSearchCooldownActive,
} from "@/lib/gemini/server";
import { googleWebSearch, webSearch } from "./ai.server";

describe("Google Search grounding integration", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    clearGoogleSearchCooldownForTest();
    clearModelRateLimitsForTest();
    process.env.GEMINI_API_KEY = "test-gemini-key";
    mocks.filterAllowed.mockImplementation(async <T>(rows: T[]) => ({
      kept: rows,
      dropped: [] as T[],
    }));
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  });

  it("extracts deduplicated http url_citation entries with context snippets", () => {
    const citations = extractGoogleSearchCitations({
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "text",
              text: "Kenya's Central Bank kept the base lending rate at 10.75% citing anchored inflation expectations.",
              annotations: [
                {
                  type: "url_citation",
                  url: "https://www.centralbank.go.ke/mpc-statement-2026",
                  title: "CBK Monetary Policy Statement",
                  start_index: 0,
                  end_index: 62,
                },
                {
                  type: "url_citation",
                  url: "https://www.centralbank.go.ke/mpc-statement-2026",
                  title: "Duplicate URL",
                },
                {
                  type: "url_citation",
                  url: "javascript:alert(1)",
                  title: "Unsafe",
                },
              ],
            },
          ],
        },
      ],
    });

    expect(citations).toHaveLength(1);
    expect(citations[0]).toMatchObject({
      url: "https://www.centralbank.go.ke/mpc-statement-2026",
      title: "CBK Monetary Policy Statement",
    });
    expect(citations[0]?.snippet).toContain("Central Bank");
  });

  it("opens the cooldown breaker on HTTP 402 without retrying", async () => {
    mocks.interactionsCreate.mockRejectedValueOnce(
      Object.assign(new Error("402 Your prepayment credits are depleted."), { status: 402 }),
    );

    const first = await googleWebSearch("CBK rate decision Kenya", 5);
    expect(first.results).toEqual([]);
    expect(first.error).toContain("prepayment credits");
    expect(isGoogleSearchCooldownActive()).toBe(true);
    expect(mocks.interactionsCreate).toHaveBeenCalledTimes(1);

    // Second call skips Gemini cleanly during cooldown.
    const second = await googleWebSearch("Kenya inflation", 5);
    expect(second.results).toEqual([]);
    expect(mocks.interactionsCreate).toHaveBeenCalledTimes(1);
  });

  it("returns grounded citations through webSearch when Jina is unavailable", async () => {
    mocks.interactionsCreate.mockResolvedValueOnce({
      output_text: "The Treasury released the 2026 budget review.",
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "text",
              text: "The Treasury released the 2026 budget review detailing Sh4.2 trillion spending.",
              annotations: [
                {
                  type: "url_citation",
                  url: "https://www.treasury.go.ke/budget-review-2026",
                  title: "National Treasury Budget Review",
                  start_index: 0,
                  end_index: 44,
                },
              ],
            },
          ],
        },
      ],
    });

    globalThis.fetch = vi.fn(async () => new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch;

    const res = await webSearch("Kenya Treasury budget review 2026", 5);
    expect(res).toHaveLength(1);
    expect(res[0]?.url).toBe("https://www.treasury.go.ke/budget-review-2026");
    expect(res[0]?.domain).toBe("treasury.go.ke");
  });

  it("passes tools: [{ type: 'google_search' }] and store: false to ai.interactions.create", async () => {
    mocks.interactionsCreate.mockResolvedValueOnce({
      output_text: "Grounded answer.",
      steps: [],
    });

    await geminiGoogleSearch({ query: "East Africa trade surplus 2026" });
    expect(mocks.interactionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        input: "East Africa trade surplus 2026",
        tools: [{ type: "google_search" }],
        store: false,
      }),
      expect.any(Object),
    );
  });
});
