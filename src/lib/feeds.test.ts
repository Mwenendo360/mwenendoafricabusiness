import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: {} }));

import { buildNewsSitemapXml, buildRssXml, type FeedItem } from "./feeds.server";

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  headline: "Safaricom & M-Pesa <update>",
  url: "https://mwenendo.news/safaricom-update",
  summary: "Opt-ins passed 3.7 million.",
  category_label: "Corporate Watch",
  author: "Mwenendo",
  published_at: "2026-11-27T08:00:00.000Z",
  updated_at: null,
  image_url: "https://cdn.example.com/a.png",
  tags: [],
  ...over,
});

describe("feeds", () => {
  it("writes an RSS item with an escaped headline, link, date and picture", () => {
    const xml = buildRssXml([item()], {
      title: "Mwenendo",
      description: "d",
      selfUrl: "https://mwenendo.news/rss.xml",
      link: "https://mwenendo.news/",
    });
    expect(xml).toContain("<title>Safaricom &amp; M-Pesa &lt;update&gt;</title>");
    expect(xml).toContain('<guid isPermaLink="true">https://mwenendo.news/safaricom-update</guid>');
    expect(xml).toContain("<pubDate>Fri, 27 Nov 2026 08:00:00 GMT</pubDate>");
    expect(xml).toContain(
      '<media:content url="https://cdn.example.com/a.png" medium="image" type="image/png" />',
    );
  });

  it("keeps only stories from the last 48 hours in the news sitemap", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const xml = buildNewsSitemapXml(
      [
        item(),
        item({ url: "https://mwenendo.news/old", published_at: "2026-11-24T08:00:00.000Z" }),
      ],
      now,
    );
    expect(xml).toContain("<loc>https://mwenendo.news/safaricom-update</loc>");
    expect(xml).not.toContain("https://mwenendo.news/old");
    expect(xml).toContain("<news:name>Mwenendo</news:name>");
  });
});
