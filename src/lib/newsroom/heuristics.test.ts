import { describe, expect, it } from "vitest";
import { hasSubstantiveSource, isAggregatorHost, isAggregatorName } from "./heuristics";

describe("heuristics aggregator source acceptance", () => {
  it("still flags aggregator hosts and aggregator display names", () => {
    expect(isAggregatorHost("https://news.google.com/rss/articles/abc")).toBe(true);
    expect(isAggregatorHost("https://standardmedia.co.ke/business/story")).toBe(false);
    expect(isAggregatorName("Google News")).toBe(true);
    expect(isAggregatorName("news.google.com")).toBe(true);
    expect(isAggregatorName("Business Daily")).toBe(false);
  });

  it("accepts direct substantive publisher URLs", () => {
    expect(
      hasSubstantiveSource({
        url: "https://standardmedia.co.ke/business/article/cbk-holds-rate",
      }),
    ).toBe(true);
  });

  it("accepts aggregator headlines when backed by a credible news source", () => {
    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        source: "Standard",
      }),
    ).toBe(true);

    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        evidence: [
          {
            url: "https://news.google.com/rss/articles/abc123",
            domain: "businessdailyafrica.com",
            credible: true,
          },
        ],
      }),
    ).toBe(true);

    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        sourceUrl: "https://citizen.digital/",
        credibleDomains: ["citizen.digital", "standardmedia.co.ke"],
      }),
    ).toBe(true);
  });

  it("rejects unattributed, source-less, disabled, or non-allowlisted aggregator headlines", () => {
    expect(hasSubstantiveSource({ url: null, evidence: [] })).toBe(false);
    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        source: "Google News",
      }),
    ).toBe(false);
    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        evidence: [
          {
            url: "https://news.google.com/rss/articles/abc123",
            publisher: "Unknown Blog",
            credible: false,
          },
        ],
      }),
    ).toBe(false);
    expect(
      hasSubstantiveSource({
        url: "https://news.google.com/rss/articles/abc123",
        domain: "unapproved-blog.example",
        credibleDomains: ["standardmedia.co.ke", "citizen.digital"],
      }),
    ).toBe(false);
  });
});
