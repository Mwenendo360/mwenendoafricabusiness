import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

const gnewsMocks = vi.hoisted(() => ({
  resolveGoogleNewsUrl: vi.fn(async (url: string) =>
    url.includes("news.google.com")
      ? "https://www.reuters.com/world/africa/kenya-treasury-bond-demand-2026-12-27/"
      : url,
  ),
  resolveGoogleNewsUrls: vi.fn(async (urls: string[]) => {
    const out = new Map<string, string | null>();
    for (const u of urls) {
      out.set(
        u,
        u.includes("news.google.com")
          ? "https://www.nation.africa/kenya/business/kenya-treasury-bond-demand-2026"
          : u,
      );
    }
    return out;
  }),
  isGoogleNewsLink: vi.fn((url: string) => /news\.google\.com/i.test(url)),
}));

vi.mock("./gnews-resolve.server", () => gnewsMocks);

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: { from: vi.fn() },
  isFirestoreQuotaCooldownActive: () => false,
}));

vi.mock("./source-policy.server", () => ({
  accessDecision: vi.fn(async () => ({
    allowed: true,
    primary: false,
    domain: "nation.africa",
    reason: "ok",
  })),
  decide: vi.fn((_policy: unknown, url: string) => {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "news.google.com") {
      return { allowed: true, primary: false, domain: host, reason: "transport" };
    }
    return { allowed: true, primary: false, domain: host, reason: "ok" };
  }),
  filterAllowed: vi.fn(async <T>(rows: T[]) => ({ kept: rows, dropped: [] as T[] })),
  isPrimaryOfficialHost: vi.fn(() => false),
  registryName: vi.fn(async (url: string) =>
    url.includes("nation.africa") ? "Daily Nation" : "Reuters",
  ),
  registryTier: vi.fn(async () => 1),
  sourceAllowed: vi.fn(async () => true),
  sourcePolicy: vi.fn(async () => ({ blockedDomains: [], enabledDomains: [] })),
}));

vi.mock("./extract.server", () => ({
  extractUrl: vi.fn(async (url: string) => ({
    url,
    title: "Kenya Treasury bond sale draws strong investor bids",
    text: "Kenya's National Treasury raised Sh42 billion in its December bond sale after commercial banks and pension funds submitted bids above target.",
    provider: "crawl4ai",
  })),
}));

import { DEFAULT_CONFIG, mergeConfig } from "./config";
import { corroborateStory } from "./corroborate.server";
import { reviewEditorialStandards } from "./editorial-standards";
import { ensureInlineSourceLinks } from "./inline-links";
import { isInternalWriter, selectableLeadStatuses } from "./pipeline.server";
import { scrapePage } from "./ai.server";
import { introCitesSource } from "./structure-guard";

const newsroomSource = readFileSync(
  resolve(process.cwd(), "src/components/news/UnifiedNewsroom.tsx"),
  "utf8",
);

describe("article read, write and publish pipeline defaults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults writer_mode to internal so autonomous mode drafts and publishes by default", () => {
    expect(DEFAULT_CONFIG.writer_mode).toBe("internal");
    expect(mergeConfig({}).writer_mode).toBe("internal");
    expect(isInternalWriter({})).toBe(true);
    expect(selectableLeadStatuses({})).toEqual(expect.arrayContaining(["writing", "written"]));

    // Explicit external agent mode still pauses for agent writing
    expect(isInternalWriter({ writer_mode: "agent" })).toBe(false);
    expect(selectableLeadStatuses({ writer_mode: "agent" })).not.toContain("writing");
  });

  it("keeps fallback inline attribution links out of the intro paragraph so articles pass editorial standards", () => {
    const body = [
      "The Central Bank of Kenya lowered its benchmark lending rate by 50 basis points on Thursday after headline inflation slowed to a multi-year low of 2.8 per cent, giving commercial lenders room to ease credit costs for households and businesses across Nairobi and regional trade hubs.",
      "Reuters reported that bond traders and currency desks immediately repriced short-dated Treasury bills while fixed-income analysts pointed to steadier foreign exchange reserves supported by diaspora remittances and tea export receipts over recent months.",
      "Commercial lenders welcomed the move, with banking executives noting that gradual rate easing could restore private sector credit growth alongside lower fuel import bills and stable domestic food supplies through the first quarter.",
    ].join("\n\n");

    const linked = ensureInlineSourceLinks(body, [
      {
        url: "https://www.reuters.com/world/africa/central-bank-kenya-rate-cut-2026-12-27/",
        domain: "reuters.com",
        title: "Central Bank of Kenya lowers benchmark rate",
      },
    ]);

    expect(introCitesSource(linked)).toBe(false);
    expect(linked).toContain(
      "[Reuters](https://www.reuters.com/world/africa/central-bank-kenya-rate-cut-2026-12-27/)",
    );

    const review = reviewEditorialStandards({
      title: "Central Bank of Kenya Cuts Benchmark Rate After Inflation Slows",
      body: linked,
      excerpt: "The Central Bank of Kenya lowered its benchmark lending rate by 50 basis points.",
      category: "african-economy",
      imageUrl: "https://cdn.mwenendo.news/covers/cbk-nairobi-hq.jpg",
      seoTitle: "Central Bank of Kenya Cuts Benchmark Rate After Inflation Slows",
      seoDescription:
        "Central Bank of Kenya lowers benchmark rate after inflation slows to 2.8 per cent.",
    });

    const blockingIds = review.checks
      .filter((c) => c.level === "blocking" && !c.ok)
      .map((c) => c.id);
    expect(blockingIds).not.toContain("intro-attribution");
  });

  it("unwraps Google News wrapper URLs before scraping and corroborating sources", async () => {
    const gnewsUrl =
      "https://news.google.com/rss/articles/CBMiWmh0dHBzOi8vd3d3LnJldXRlcnMuY29t?oc=5";

    const scraped = await scrapePage(gnewsUrl);
    expect(gnewsMocks.resolveGoogleNewsUrl).toHaveBeenCalledWith(gnewsUrl, 4_000);
    expect(scraped).toContain("Sh42 billion");

    const result = await corroborateStory({
      title: "Kenya Treasury raises Sh42 billion in December infrastructure bond sale",
      url: "https://www.businessdailyafrica.com/bd/markets/kenya-treasury-bond-sale",
      publisher: "Business Daily",
      excerpt:
        "Kenya's National Treasury raised Sh42 billion from commercial banks and pension funds.",
      known: [
        {
          url: "https://news.google.com/rss/articles/CBMiOtherCorroboratingReport?oc=5",
          title: "Kenya Treasury raises Sh42 billion in December bond sale as banks bid heavily",
          publisher: "Google News",
          excerpt: "Commercial banks and pension funds submitted bids for Kenya's Treasury bond.",
        },
      ],
    });

    expect(gnewsMocks.resolveGoogleNewsUrls).toHaveBeenCalled();
    expect(
      result.sources.some((s) => s.domain === "nation.africa" && s.role === "corroborating"),
    ).toBe(true);
  });

  it("exposes Write now with AI and autonomous activation directly on Stage 1 leads in UnifiedNewsroom", () => {
    expect(newsroomSource).toContain("Enable autonomous read, write &amp; publish");
    expect(newsroomSource.replace(/\s+/g, " ")).toContain(
      'stage.id === "prepare" && [ "discovered", "shortlisted", "researching", "fact_checking", ].includes(l.status)',
    );
  });
});
