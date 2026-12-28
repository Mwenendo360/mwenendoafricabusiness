import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchFeed: vi.fn(),
  googleNews: vi.fn(),
  bingNews: vi.fn(),
  loadSourceRegistry: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: { from: mocks.from },
}));

vi.mock("./source-registry.server", () => ({
  loadSourceRegistry: mocks.loadSourceRegistry,
}));

vi.mock("./ai.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ai.server")>();
  return {
    ...actual,
    fetchFeed: mocks.fetchFeed,
    googleNews: mocks.googleNews,
    bingNews: mocks.bingNews,
  };
});

import { discoverTopStories } from "./top-stories.server";

function mockDb(outlets: unknown[]) {
  mocks.from.mockImplementation((table: string) => {
    if (table === "newsroom_sources") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({ data: outlets }),
      };
      return chain;
    }
    const cacheChain = {
      select: () => cacheChain,
      eq: () => cacheChain,
      maybeSingle: async () => ({ data: null }),
      upsert: async () => ({ error: null }),
    };
    return cacheChain;
  });
}

describe("discoverTopStories publish-ready gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadSourceRegistry.mockResolvedValue({ publishers: [], social: [] });
    mocks.googleNews.mockResolvedValue([]);
    mocks.bingNews.mockResolvedValue([]);
  });

  it("accepts credible aggregator headlines, prefers 2+ independent credible sources first, and still rejects uncredited or short stories", async () => {
    const nowIso = new Date(Date.now() - 30 * 60_000).toISOString();
    mockDb([
      {
        id: "1",
        name: "Standard",
        domain: "standardmedia.co.ke",
        url: "https://standardmedia.co.ke/rss/business.xml",
        kind: "rss",
        tier: 2,
        topics: ["business", "general"],
        regions: ["KE"],
        consecutive_failures: 0,
      },
      {
        id: "2",
        name: "Citizen Digital",
        domain: "citizen.digital",
        url: "https://citizen.digital/rss/business.xml",
        kind: "rss",
        tier: 2,
        topics: ["business", "general"],
        regions: ["KE"],
        consecutive_failures: 0,
      },
      {
        id: "3",
        name: "Business Daily",
        domain: "businessdailyafrica.com",
        url: "https://businessdailyafrica.com/rss.xml",
        kind: "rss",
        tier: 2,
        topics: ["business", "general"],
        regions: ["KE"],
        consecutive_failures: 0,
      },
      {
        id: "4",
        name: "Nation Africa",
        domain: "nation.africa",
        url: "https://nation.africa/rss.xml",
        kind: "rss",
        tier: 2,
        topics: ["business", "general"],
        regions: ["KE"],
        consecutive_failures: 0,
      },
    ]);

    mocks.fetchFeed.mockImplementation(async (feedUrl: string) => {
      if (feedUrl.includes("standardmedia")) {
        return [
          {
            title:
              "Central Bank of Kenya holds benchmark lending rate steady amid cooling inflation",
            url: "https://standardmedia.co.ke/business/article/cbk-holds-rate-steady",
            snippet: "The monetary policy committee cited easing food prices.",
            source: "Standard",
            publishedAt: nowIso,
          },
          {
            title: "Single source exclusive report on Nairobi port expansion financing talks",
            url: "https://standardmedia.co.ke/business/article/single-source-port",
            snippet: "Only one outlet reported this story.",
            source: "Standard",
            publishedAt: nowIso,
          },
          {
            title: "CBK holds key rate steady",
            url: "https://standardmedia.co.ke/business/article/short-headline",
            snippet: "Too short to be substantive.",
            source: "Standard",
            publishedAt: nowIso,
          },
          {
            title:
              "Kenya Treasury plans domestic bond buyback next quarter to ease debt refinancing",
            url: "https://standardmedia.co.ke/business/article/treasury-bond-buyback",
            snippet: "Finance ministry briefed primary dealers.",
            source: "Standard",
            publishedAt: nowIso,
          },
        ];
      }
      if (feedUrl.includes("citizen.digital")) {
        return [
          {
            title:
              "Central Bank of Kenya holds benchmark lending rate steady as food inflation eases",
            url: "https://citizen.digital/business/cbk-holds-lending-rate-steady-1234",
            snippet: "Commercial banks are expected to maintain current rates.",
            source: "Citizen Digital",
            publishedAt: nowIso,
          },
          {
            title: "CBK holds key rate steady",
            url: "https://citizen.digital/business/short-headline-5678",
            snippet: "Too short even with two sources.",
            source: "Citizen Digital",
            publishedAt: nowIso,
          },
          {
            title:
              "Kenya Treasury plans domestic bond buyback next quarter to ease debt refinancing",
            url: "https://citizen.digital/business/treasury-bond-buyback-copy",
            snippet: "Verbatim syndicated copy should not count as a second independent source.",
            source: "Citizen Digital",
            publishedAt: nowIso,
          },
        ];
      }
      if (feedUrl.includes("businessdailyafrica")) {
        return [
          {
            title:
              "Kenya telecom tower lease renewal agreement lifts regional infrastructure stocks",
            url: "https://businessdailyafrica.com/bd/corporate/telecom-tower-lease",
            snippet: "Same owner group as Nation Africa.",
            source: "Business Daily",
            publishedAt: nowIso,
          },
        ];
      }
      if (feedUrl.includes("nation.africa")) {
        return [
          {
            title:
              "Kenya telecom tower lease renewal agreement draws fresh investor interest in Nairobi",
            url: "https://nation.africa/kenya/business/telecom-tower-lease",
            snippet: "Same owner group as Business Daily.",
            source: "Nation Africa",
            publishedAt: nowIso,
          },
        ];
      }
      return [];
    });

    mocks.googleNews.mockResolvedValue([
      {
        title: "Kenya coffee auction volumes surge on strong European export demand",
        url: "https://news.google.com/rss/articles/coffee-auction-1",
        snippet: "Credible publisher behind aggregator wrapper.",
        source: "Standard",
        publishedAt: nowIso,
      },
      {
        title: "Kenya coffee auction volumes surge as European export demand climbs",
        url: "https://news.google.com/rss/articles/coffee-auction-2",
        snippet: "Second independent credible publisher behind aggregator wrapper.",
        source: "Citizen Digital",
        publishedAt: nowIso,
      },
      {
        title: "Kenya aviation fuel tariff shift sparks unverified market chatter today",
        url: "https://news.google.com/rss/articles/uncredited-agg",
        snippet: "Aggregator wrapper with no credible source.",
        source: "Google News",
        publishedAt: nowIso,
      },
    ]);

    const res = await discoverTopStories({
      region: "Kenya",
      category: "business",
      freshness: "h24",
      count: 10,
    });

    // 2-source credible stories (direct CBK + credible-aggregator coffee) come first.
    expect(res.headlines.slice(0, 2).map((h) => h.source_count)).toEqual([2, 2]);
    expect(res.headlines.slice(0, 2).every((h) => h.corroborated)).toBe(true);
    const cbk = res.headlines.find((h) => h.headline.includes("Central Bank of Kenya"));
    const coffee = res.headlines.find((h) => h.headline.includes("coffee auction"));
    expect(cbk?.url).toMatch(/^https:\/\/(standardmedia\.co\.ke|citizen\.digital)\//);
    expect(cbk?.related_sources).toHaveLength(1);
    expect(coffee?.via_aggregator).toBe(true);
    expect(coffee?.related_sources).toHaveLength(1);

    // Credible single-source stories are accepted after corroborated ones and flagged.
    expect(res.headlines.slice(2).every((h) => h.source_count === 1 && h.single_source)).toBe(true);
    expect(res.headlines.some((h) => h.headline.includes("Nairobi port expansion"))).toBe(true);

    // Short headline and uncredited Google News aggregator headline are filtered out.
    expect(res.headlines.some((h) => h.headline === "CBK holds key rate steady")).toBe(false);
    expect(res.headlines.some((h) => h.headline.includes("unverified market chatter"))).toBe(false);
    expect(res.diagnostics.corroboratedCount).toBe(2);
    expect(res.diagnostics.singleSourceCount).toBe(3);
    expect(res.diagnostics.filteredUnready).toBe(2);

    // Explicit minCredibleSources: 2 keeps only the two 2+ source stories (including aggregator-backed).
    const strict = await discoverTopStories({
      region: "Kenya",
      category: "business",
      freshness: "h24",
      count: 10,
      minCredibleSources: 2,
    });
    expect(strict.headlines).toHaveLength(2);
    expect(strict.headlines.every((h) => h.source_count >= 2)).toBe(true);
  });
});
