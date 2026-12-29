import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const geminiMocks = vi.hoisted(() => ({
  GEMINI_MODELS: {
    text: "gemini-helium",
    hydrogen: "gemini-4-hydrogen",
    pro: "gemini-4-neon",
    lite: "gemini-3.5-flash-lite",
    image: "gemini-3.1-flash-lite-image",
    tts: "gemini-3.8-flash-lite-tts",
    ttsDialogue: "gemini-3.8-flash-tts",
    video: "gemini-omni-1.2-flash",
  },
  geminiJsonWithUsage: vi.fn(),
  hasGeminiApiKey: vi.fn(() => true),
  resolveFallbackModel: vi.fn((m: string) => m),
  noteModelRateLimited: vi.fn(),
  classifyGeminiError: vi.fn((e: unknown) => e),
  GeminiApiError: class GeminiApiError extends Error {
    status: number;
    constructor(status: number, msg: string) {
      super(msg);
      this.status = status;
    }
  },
}));

const gnewsMocks = vi.hoisted(() => ({
  isGoogleNewsLink: vi.fn((url: string) => /news\.google\.com/i.test(url)),
  resolveGoogleNewsUrl: vi.fn(async (url: string) =>
    url.includes("news.google.com")
      ? "https://www.reuters.com/world/africa/kenya-cbk-holds-rate-2026-12-29/"
      : url,
  ),
}));

vi.mock("@/lib/gemini/server", () => geminiMocks);
vi.mock("./gnews-resolve.server", () => gnewsMocks);
vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: { from: vi.fn() },
  isFirestoreQuotaCooldownActive: () => false,
}));
vi.mock("./source-policy.server", () => ({
  filterAllowed: vi.fn(async <T>(rows: T[]) => ({ kept: rows, dropped: [] as T[] })),
  sourceAllowed: vi.fn(async () => true),
}));

import { aiJson, configureAiCost } from "./ai.server";
import { draftArticleFromSources } from "./intake.server";
import { introCitesSource } from "./structure-guard";

const newsWritingSource = readFileSync(
  resolve(process.cwd(), "src/lib/news-writing.functions.ts"),
  "utf8",
);
const intakePanelSource = readFileSync(
  resolve(process.cwd(), "src/components/news/IntakePanel.tsx"),
  "utf8",
);

describe("Write from sources free-tier AI configuration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    geminiMocks.hasGeminiApiKey.mockReturnValue(true);
    geminiMocks.resolveFallbackModel.mockImplementation((m: string) => m);
    configureAiCost({
      enabled: true,
      over_budget_mode: "stop",
      daily_usd_budget: 0.0001,
      daily_call_budget: 1,
    });
  });

  it("uses free-tier GEMINI_MODELS.text instead of paid GEMINI_MODELS.pro across media intake tools", () => {
    expect(newsWritingSource).not.toContain("model: GEMINI_MODELS.pro");
    expect(newsWritingSource).toContain("model: GEMINI_MODELS.text");
  });

  it("allows freeTier aiJson calls to run without daily budget credit blocks", async () => {
    geminiMocks.geminiJsonWithUsage.mockResolvedValueOnce({
      data: { ok: true },
      model: "gemini-3.5-flash-lite",
      promptTokens: 20,
      completionTokens: 10,
    });

    const out = await aiJson<{ ok: boolean }>({
      name: "free_tier_test",
      model: "gemini-3.5-flash-lite",
      freeTier: true,
      system: "Return json",
      user: "Test",
      schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    });

    expect(out.ok).toBe(true);
    expect(geminiMocks.geminiJsonWithUsage).toHaveBeenCalledTimes(1);
  });

  it("drafts a complete journalistic article on the free tier from brief and sources", async () => {
    geminiMocks.geminiJsonWithUsage.mockResolvedValueOnce({
      data: {
        title: "Central Bank of Kenya Holds Lending Rate Steady After Inflation Slows",
        excerpt:
          "Policymakers kept the benchmark rate unchanged as consumer price growth steadied and bank liquidity improved.",
        highlights: [
          "Kenya kept its benchmark lending rate unchanged following the latest policy committee meeting.",
          "Lower food and fuel pressures helped anchor inflation near the midpoint of target ranges.",
          "Commercial banks are expected to maintain current loan pricing through the next quarter.",
        ],
        body_md: [
          "The Central Bank of Kenya held its benchmark lending rate steady on Thursday after inflation remained contained across food and energy categories, giving commercial lenders and borrowers clearer cost visibility heading into the new year.",
          "## Rate decision context\n\nReuters reported that policymakers weighed steady foreign exchange reserves alongside modest private sector credit demand before opting to leave the base rate untouched during the Nairobi review.",
          "Market analysts noted that keeping borrowing costs predictable supports working capital planning for small manufacturers, exporters and households servicing variable-rate mortgages across major Kenyan cities.",
          "## Banking sector outlook\n\nCommercial lenders had anticipated a cautious stance following earlier adjustments, with treasury desks pointing to strong investor participation in short-dated government securities and stable interbank liquidity.",
          "Fixed-income traders said attention now shifts to upcoming Treasury bill auctions and first-quarter tax collections, which will shape government borrowing needs and credit supply for domestic businesses.",
        ].join("\n\n"),
        category: "african-economy",
        region: "KE",
        seo_title: "Central Bank of Kenya Holds Lending Rate Steady",
        seo_description:
          "Central Bank of Kenya held its benchmark rate steady as inflation stayed contained and bank liquidity improved.",
      },
      model: "gemini-helium",
      promptTokens: 600,
      completionTokens: 450,
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          `<html><head><title>CBK Rate Decision</title></head><body><article><p>The Central Bank of Kenya kept its benchmark rate steady on Thursday citing anchored inflation and resilient reserves.</p><p>Commercial banks welcomed policy predictability ahead of the first quarter of the fiscal year as bond yields eased slightly.</p></article></body></html>`,
          { status: 200 },
        ),
    ) as unknown as typeof fetch;

    try {
      const draft = await draftArticleFromSources({
        urls: "https://news.google.com/rss/articles/CBMiTestLink?oc=5",
        notes:
          "Brief: Cover the CBK rate decision calmly and explain what it means for Kenyan borrowers and banks.",
        format: "news-story",
      });

      expect(gnewsMocks.resolveGoogleNewsUrl).toHaveBeenCalled();
      expect(geminiMocks.geminiJsonWithUsage).toHaveBeenCalledWith(
        expect.objectContaining({ model: "gemini-helium" }),
      );
      expect(draft.model_used).toBe("gemini-helium");
      expect(draft.category).toBe("african-economy");
      expect(draft.highlights).toHaveLength(3);
      expect(draft.word_count).toBeGreaterThanOrEqual(100);
      expect(introCitesSource(draft.body)).toBe(false);
      expect(draft.body).toContain(
        "https://www.reuters.com/world/africa/kenya-cbk-holds-rate-2026-12-29/",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("exposes free-tier drafting controls inside the Write from sources IntakePanel", () => {
    expect(intakePanelSource).toContain("Free AI · No credits required");
    expect(intakePanelSource).toContain("Write article now (free AI)");
    expect(intakePanelSource).toContain("Save &amp; open in editor");
  });
});
