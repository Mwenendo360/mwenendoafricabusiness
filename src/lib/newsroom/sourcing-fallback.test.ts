import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  filterAllowed: vi.fn(async <T>(rows: T[]) => ({ kept: rows, dropped: [] as T[] })),
  sourceAllowed: vi.fn(async () => true),
}));

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: { from: vi.fn() },
  isFirestoreQuotaCooldownActive: () => false,
}));

vi.mock("./source-policy.server", () => ({
  filterAllowed: mocks.filterAllowed,
  sourceAllowed: mocks.sourceAllowed,
}));

import { parseRss, webSearch } from "./ai.server";
import { extractHtmlArticleText, extractUrl } from "./extract.server";

describe("sourcing fallback chain", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.filterAllowed.mockImplementation(async <T>(rows: T[]) => ({
      kept: rows,
      dropped: [] as T[],
    }));
    mocks.sourceAllowed.mockResolvedValue(true);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("unwraps Bing News apiclick redirect URLs and preserves News:Source in parseRss", () => {
    const target = "https://www.businessdailyafrica.com/bd/markets/cbk-holds-rate-4821900";
    const xml = `<?xml version="1.0" encoding="utf-8" ?>
      <rss version="2.0" xmlns:News="http://www.bing.com/news/search">
        <channel>
          <item>
            <title>CBK Holds Benchmark Lending Rate Steady at 10.75%</title>
            <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=123&amp;url=${encodeURIComponent(target)}&amp;c=99&amp;mkt=en-us</link>
            <description>The Central Bank of Kenya Monetary Policy Committee held the base rate steady at 10.75 percent citing stable food inflation and foreign reserves.</description>
            <pubDate>Sun, 27 Dec 2026 05:00:00 GMT</pubDate>
            <News:Source>Business Daily</News:Source>
          </item>
        </channel>
      </rss>`;

    const items = parseRss(xml);
    expect(items).toHaveLength(1);
    expect(items[0]?.url).toBe(target);
    expect(items[0]?.source).toBe("Business Daily");
    expect(items[0]?.snippet).toContain("Monetary Policy Committee");
  });

  it("parks Jina Search on 401 and falls back cleanly to Bing News RSS with direct publisher articles", async () => {
    const publisherUrl = "https://www.businessdailyafrica.com/bd/corporate/uba-kenya-clears-sh5bn";
    const bingRss = `<?xml version="1.0" encoding="utf-8" ?>
      <rss version="2.0" xmlns:News="http://www.bing.com/news/search">
        <channel>
          <item>
            <title>UBA Kenya Clears Sh5 Billion Minimum Core Capital Threshold Early</title>
            <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(publisherUrl)}&amp;mkt=en-us</link>
            <description>UBA Kenya Bank says its shareholders injected fresh capital ahead of the Central Bank of Kenya deadline, pushing core capital well above Sh5 billion.</description>
            <pubDate>Sun, 27 Dec 2026 04:30:00 GMT</pubDate>
            <News:Source>Business Daily</News:Source>
          </item>
        </channel>
      </rss>`;

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith("https://s.jina.ai/")) {
        return new Response("Authentication required", { status: 401 });
      }
      if (url.startsWith("https://www.bing.com/news/search")) {
        return new Response(bingRss, { status: 200 });
      }
      return new Response("", { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await webSearch("UBA Kenya Clears Sh5 Billion", 5);
    expect(first).toHaveLength(1);
    expect(first[0]?.url).toBe(publisherUrl);
    expect(first[0]?.domain).toBe("businessdailyafrica.com");
    expect(first[0]?.snippet.length).toBeGreaterThan(100);

    // Second search should skip s.jina.ai during circuit cooldown.
    const jinaCallsBefore = fetchMock.mock.calls.filter(([u]) =>
      String(u).startsWith("https://s.jina.ai/"),
    ).length;
    const second = await webSearch("Kenya banking capital rules", 5);
    const jinaCallsAfter = fetchMock.mock.calls.filter(([u]) =>
      String(u).startsWith("https://s.jina.ai/"),
    ).length;
    expect(second).toHaveLength(1);
    expect(jinaCallsAfter).toBe(jinaCallsBefore);
  });

  it("extracts article prose cleanly while stripping nav, footer, and aside chrome", () => {
    const html = `<!doctype html>
      <html>
        <head><title>Kenya Treasury Bond Auction Draws Strong Bids</title></head>
        <body>
          <nav>Home Markets Opinion Tech Podcasts Sign In Subscribe</nav>
          <main>
            <article>
              <p>Kenya's National Treasury raised Sh42 billion in its latest infrastructure bond tap sale after commercial banks and pension funds submitted bids well above the initial Sh30 billion target.</p>
              <p>Market analysts said investors locked in tax-free yields ahead of next month's Monetary Policy Committee meeting in Nairobi, helping steady secondary market turnover across tenors.</p>
              <p>Weighted average yields settled at 14.2 percent, slightly lower than December's reopening as domestic liquidity improved following maturity redemptions earlier in the week.</p>
            </article>
          </main>
          <aside>Related newsletters and advertisements</aside>
          <footer>Copyright 2026 Publisher Group</footer>
        </body>
      </html>`;

    const extracted = extractHtmlArticleText(html);
    expect(extracted.title).toBe("Kenya Treasury Bond Auction Draws Strong Bids");
    expect(extracted.text).toContain("raised Sh42 billion");
    expect(extracted.text).toContain("Weighted average yields settled at 14.2 percent");
    expect(extracted.text).not.toContain("Sign In Subscribe");
    expect(extracted.text).not.toContain("Related newsletters");
  });

  it("preserves www. and trailing slashes in extractUrl fetches and parks Jina Reader on 401 without retries", async () => {
    const targetUrl = "https://www.businessdailyafrica.com/bd/markets/afcon-dividends-test/";
    const articleHtml = `<html><head><title>AFCON Dividends Lift East African Counters</title></head><body><article>
      <p>Listed regional brewers and telecom operators posted stronger quarterly revenue after regional tournament sponsorships lifted advertising and mobile data consumption across Kenya, Uganda, and Tanzania.</p>
      <p>Analysts tracked by Business Daily noted that dividend guidance improved as foreign exchange volatility eased and cross-border mobile money settlements reached record monthly volumes during the quarter.</p>
      <p>Fund managers at the Nairobi Securities Exchange said institutional inflows focused on cash-generative consumer stocks with clear payout ratios and disciplined capital expenditure plans for the coming fiscal year.</p>
    </article></body></html>`;

    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith("https://r.jina.ai/")) {
        return new Response("AuthenticationRequiredError", { status: 401 });
      }
      if (url === targetUrl) {
        return new Response(articleHtml, { status: 200 });
      }
      return new Response("", { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const extracted = await extractUrl(targetUrl);
    expect(extracted).not.toBeNull();
    expect(extracted?.provider).toBe("crawl4ai");
    expect(extracted?.text).toContain("regional brewers and telecom operators");
    expect(seenUrls).toContain(`https://r.jina.ai/${targetUrl}`);
    expect(seenUrls).toContain(targetUrl);
    expect(seenUrls.filter((u) => u.startsWith("https://r.jina.ai/"))).toHaveLength(1);
  });
});
