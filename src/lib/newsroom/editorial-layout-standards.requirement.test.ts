// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    ...rest
  }: {
    to?: string;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => createElement("a", { href: to, ...rest }, children),
}));

import { StoryBody } from "@/components/news/StoryBody";
import { buildCitation } from "@/lib/citation";
import { CANONICAL_ORIGIN } from "@/lib/clean-urls";
import { NEWS_HOST, resolveDomainRedirect, SHORT_HOST, toCanonicalUrl } from "@/lib/domain-routing";
import { weaveAttribution, type SourceCredit } from "@/lib/newsroom/attribution";
import { RIBBON_WORDMARK } from "@/lib/newsroom/card-canvas";
import { reviewEditorialStandards } from "@/lib/newsroom/editorial-standards";
import { ensureIntroBeforeVisuals, formatArticleBody } from "@/lib/newsroom/format";
import { MARKET_DOMAIN } from "@/lib/newsroom/market-race-canvas";
import { ownPagePath } from "@/lib/newsroom/own-links";
import { picturePostCaption } from "@/lib/newsroom/social-lead";
import { getFormat } from "@/lib/news-formats";
import {
  MIN_ARTICLE_PARAGRAPHS,
  MIN_ARTICLE_WORDS,
  articleWordCount,
  checkStructure,
  highlightsCiteSource,
  introCitesSource,
  oversizedSubheadings,
  thinSubheadingSections,
  proseParagraphCount,
  vagueSourceAttributions,
  visualBeforeIntroOrPara2,
} from "@/lib/newsroom/structure-guard";
import { NEWS_SITE_ORIGIN, PUBLIC_SITE_ORIGIN } from "@/lib/social-url";

afterEach(cleanup);

const CLEAN_HIGHLIGHTS = [
  "Kenya has tightened Treasury bill auctions to stabilise domestic borrowing costs this quarter.",
  "Commercial banks are adjusting deposit pricing ahead of the central bank policy meeting.",
].join("\n");

const CLEAN_PARAGRAPH_1 =
  "Kenya has tightened short-term domestic borrowing after yields across weekly Treasury bill auctions edged upward for three consecutive sales, raising funding costs across commercial lenders in Nairobi.";

const CLEAN_PARAGRAPH_2 =
  "Data published by the [Central Bank of Kenya](https://www.centralbank.go.ke/bills-bonds/treasury-bills/) shows investor bids fell to KSh 18.4 billion ($142 million) against a weekly target of KSh 24 billion, extending pressure flagged in earlier [Mwenendo coverage](https://mwenendoafrica.business/kenya-treasury-auction-demand).";

const CLEAN_PARAGRAPH_3 =
  "Lenders expect borrowing costs to remain elevated through next month as the Treasury balances domestic redemptions against external concessional disbursements.";

describe("Mwenendo article images, source attribution, formatting and domain standards", () => {
  describe("1. Article image attribution", () => {
    it("credits AI-generated social picture posts strictly as Photo: Mwenendo AI", () => {
      const caption = picturePostCaption(
        "facebook",
        "Domestic borrowing costs ticked up after investors demanded higher yields.\n\nPhoto: Mwenendo AI Illustration",
        {
          imageType: "ai",
          photoCredit: "Illustration: Mwenendo AI",
        },
      );
      expect(caption).toContain("Photo: Mwenendo AI");
      expect(caption).not.toMatch(/Illustration:\s*Mwenendo|Mwenendo AI Illustration/i);
    });
  });

  describe("2. Source attribution standards", () => {
    it("rejects vague aggregator attributions such as Recent reporting via Google News", () => {
      const vagueBody = `${CLEAN_PARAGRAPH_1}\n\nRecent reporting via Google News shows bids dropped sharply.\n\n${CLEAN_PARAGRAPH_3}`;
      expect(vagueSourceAttributions(vagueBody).length).toBeGreaterThan(0);

      const structure = checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: vagueBody });
      expect(structure.blocking.some((msg) => /vague source attribution/i.test(msg))).toBe(true);

      const standards = reviewEditorialStandards({
        title: "Kenya Treasury Bill Yields Climb as Weekly Auction Bids Fall",
        excerpt: CLEAN_HIGHLIGHTS,
        body: vagueBody,
        imageUrl: "https://cdn.mwenendoafrica.business/covers/treasury.webp",
        category: "african-economy",
        section: "interest-rates",
        sectors: ["banking"],
      });
      expect(standards.ok).toBe(false);
      expect(standards.blocking.some((msg) => /vague source attribution/i.test(msg))).toBe(true);
    });

    it("forbids attributing sources in Key Highlights or the introduction paragraph", () => {
      const sourcedHighlights = [
        "According to Reuters, Kenya has tightened Treasury bill auctions to steady yields.",
        "Banks are adjusting deposit rates ahead of the central bank policy meeting.",
      ].join("\n");
      expect(highlightsCiteSource(sourcedHighlights)).toBe(true);
      const hlCheck = checkStructure({
        excerpt: sourcedHighlights,
        body: `${CLEAN_PARAGRAPH_1}\n\n${CLEAN_PARAGRAPH_2}`,
      });
      expect(
        hlCheck.blocking.some((msg) =>
          /Key Highlights must not mention or attribute sources/i.test(msg),
        ),
      ).toBe(true);

      const sourcedIntroBody = [
        "According to the [Central Bank of Kenya](https://www.centralbank.go.ke/bills-bonds/treasury-bills/), domestic borrowing tightened this week as Treasury bill bids dropped.",
        CLEAN_PARAGRAPH_2,
      ].join("\n\n");
      expect(introCitesSource(sourcedIntroBody)).toBe(true);

      const introStructure = checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: sourcedIntroBody });
      expect(introStructure.holding.some((msg) => /second paragraph onward/i.test(msg))).toBe(true);

      const standards = reviewEditorialStandards({
        title: "Kenya Treasury Bill Yields Climb as Weekly Auction Bids Fall",
        excerpt: CLEAN_HIGHLIGHTS,
        body: sourcedIntroBody,
        imageUrl: "https://cdn.mwenendoafrica.business/covers/treasury.webp",
        category: "african-economy",
        section: "interest-rates",
        sectors: ["banking"],
      });
      expect(standards.ok).toBe(false);
      expect(standards.blocking.some((msg) => /second paragraph onward/i.test(msg))).toBe(true);
    });

    it("weaves uncredited source attribution into paragraph two onwards, leaving the introduction untouched", () => {
      const credits: SourceCredit[] = [
        {
          name: "Reuters",
          domain: "reuters.com",
          url: "https://www.reuters.com/world/africa/kenya-treasury-bids-2026-12-20/",
          tier: "tier1_media",
          linkable: true,
        },
      ];
      const rawBody = [
        CLEAN_PARAGRAPH_1,
        "Commercial bankers in Nairobi adjusted treasury desk bids after consecutive auctions fell short of weekly issuance targets across shorter maturities.",
        CLEAN_PARAGRAPH_3,
      ].join("\n\n");
      const { body, added } = weaveAttribution(rawBody, credits);
      const [para1, para2] = body.split("\n\n");
      expect(added).toEqual(["Reuters"]);
      expect(para1).toBe(CLEAN_PARAGRAPH_1);
      expect(para2).toContain(
        "[Reuters](https://www.reuters.com/world/africa/kenya-treasury-bids-2026-12-20/)",
      );
    });

    it("accepts clean highlights, clean opening paragraph, and primary attribution from paragraph two onward", () => {
      const extraParagraph =
        "Treasury officials plan to lengthen average debt maturities through benchmark infrastructure bond reopenings later in the financial year while managing liquidity pressures across commercial banks and pension funds in East Africa. Institutional asset managers have largely favoured short-dated securities until clarity emerges on regional fiscal targets, external bilateral inflows, and upcoming revenue collection performance across key sectors of the economy. Those portfolio choices have kept demand concentrated at the shorter end of the yield curve, forcing debt managers to balance refinancing risk against investor appetite for immediate coupon income.";
      const contextParagraph =
        "Over the past two quarters, domestic debt service commitments have absorbed a growing share of ordinary tax receipts, narrowing the fiscal space available for county transfers and capital projects. Economists tracking East African sovereign markets note that local liquidity swings tend to mirror seasonal corporate tax deadlines alongside central bank open market operations aimed at anchoring headline inflation near the midpoint of the official target band.";
      const closingParagraph =
        "Fixed-income traders in Nairobi noted that secondary bond turnover held steady during morning sessions as local insurers and pension administrators rebalanced holdings toward five-year paper while awaiting next week's auction notice from fiscal authorities. Smaller tier-two lenders also reviewed lending margins for corporate borrowers, signalling that higher sovereign benchmarks could filter gradually into working-capital overdrafts and commercial property facilities over the coming quarter.";
      const cleanBody = [
        CLEAN_PARAGRAPH_1,
        "## Auction demand slows",
        CLEAN_PARAGRAPH_2.replace("Data published by the", "Figures released according to the"),
        CLEAN_PARAGRAPH_3,
        extraParagraph,
        contextParagraph,
        closingParagraph,
      ].join("\n\n");
      expect(articleWordCount(cleanBody)).toBeGreaterThanOrEqual(MIN_ARTICLE_WORDS);
      expect(proseParagraphCount(cleanBody)).toBeGreaterThanOrEqual(MIN_ARTICLE_PARAGRAPHS);
      const structure = checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: cleanBody });
      expect(structure.blocking).toEqual([]);
      expect(structure.holding).toEqual([]);

      const standards = reviewEditorialStandards({
        title: "Kenya Treasury Bill Yields Climb as Weekly Auction Bids Fall",
        excerpt: CLEAN_HIGHLIGHTS,
        body: cleanBody,
        imageUrl: "https://cdn.mwenendoafrica.business/covers/treasury.webp",
        category: "african-economy",
        section: "interest-rates",
        sectors: ["banking"],
      });
      expect(standards.blocking).toEqual([]);
      expect(standards.ok).toBe(true);
    });
  });

  describe("3. Article layout and formatting", () => {
    const TABLE = "| Tenor | Yield |\n| --- | --- |\n| 91-day | 11.4% |";

    it("rejects tables, charts and infographics placed before the introduction or second paragraph", () => {
      const tableFirst = [TABLE, CLEAN_PARAGRAPH_1, CLEAN_PARAGRAPH_2].join("\n\n");
      const infoAfterPara1 = [CLEAN_PARAGRAPH_1, "[[infographic:0]]", CLEAN_PARAGRAPH_2].join(
        "\n\n",
      );

      expect(visualBeforeIntroOrPara2(tableFirst)).toBe(true);
      expect(visualBeforeIntroOrPara2(infoAfterPara1)).toBe(true);
      expect(checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: tableFirst }).blocking).toContain(
        "Move tables, charts and infographics below the introduction and second paragraph.",
      );
      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: infoAfterPara1 }).blocking,
      ).toContain(
        "Move tables, charts and infographics below the introduction and second paragraph.",
      );
    });

    it("repositions early tables and infographics after the second prose paragraph when formatting", () => {
      const rearranged = ensureIntroBeforeVisuals(
        [TABLE, CLEAN_PARAGRAPH_1, "[[infographic:0]]", CLEAN_PARAGRAPH_2, CLEAN_PARAGRAPH_3].join(
          "\n\n",
        ),
      );
      expect(visualBeforeIntroOrPara2(rearranged)).toBe(false);
      const formatted = formatArticleBody(
        [TABLE, CLEAN_PARAGRAPH_1, CLEAN_PARAGRAPH_2].join("\n\n"),
      );
      expect(visualBeforeIntroOrPara2(formatted)).toBe(false);
    });

    it("renders the introduction paragraph before the cover image and following sections in StoryBody", () => {
      const { container } = render(
        createElement(StoryBody, {
          slug: "kenya-treasury-auction",
          body: [CLEAN_PARAGRAPH_1, "## Auction demand slows", CLEAN_PARAGRAPH_2].join("\n\n"),
          cover: createElement("figure", { "data-testid": "article-cover" }, "Cover"),
        }),
      );
      const text = container.textContent ?? "";
      const introOffset = text.indexOf("Kenya has tightened short-term domestic borrowing");
      const coverOffset = text.indexOf("Cover");
      const para2Offset = text.indexOf("Central Bank of Kenya");
      expect(introOffset).toBeGreaterThanOrEqual(0);
      expect(coverOffset).toBeGreaterThan(introOffset);
      expect(para2Offset).toBeGreaterThan(coverOffset);
    });

    it("enforces subheadings of four words or fewer while allowing ranked listicle headings", () => {
      const longHeadingBody = [
        CLEAN_PARAGRAPH_1,
        "## Why Kenyan Treasury yields keep climbing this year",
        CLEAN_PARAGRAPH_2,
      ].join("\n\n");
      expect(oversizedSubheadings(longHeadingBody, 4)).toEqual([
        "Why Kenyan Treasury yields keep climbing this year",
      ]);
      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: longHeadingBody }).blocking.some((m) =>
          /four words or fewer/i.test(m),
        ),
      ).toBe(true);

      const listicleBody = [
        CLEAN_PARAGRAPH_1,
        "## 1. Central Bank: KSh 18.4B",
        CLEAN_PARAGRAPH_2,
      ].join("\n\n");
      expect(oversizedSubheadings(listicleBody, 4)).toEqual([]);
    });

    it("enforces at least 2 prose paragraphs after every subheading", () => {
      const oneParagraphBody = [
        CLEAN_PARAGRAPH_1,
        CLEAN_PARAGRAPH_2,
        "## Market reaction",
        "Traders repriced short-dated bills after the auction cleared below last week's yield.",
        "## Treasury plans",
        "The ministry said domestic borrowing would continue on schedule through June.",
        "| Metric | Value |\n| --- | --- |\n| Yield | 11.2% |",
      ].join("\n\n");
      expect(thinSubheadingSections(oneParagraphBody)).toEqual([
        { heading: "Market reaction", paragraphs: 1 },
        { heading: "Treasury plans", paragraphs: 1 },
      ]);
      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: oneParagraphBody }).blocking.some((m) =>
          /at least 2 prose paragraphs after every subheading/i.test(m),
        ),
      ).toBe(true);
      const check = reviewEditorialStandards({
        title: "Kenya Treasury Bill Yields Ease After Heavy Investor Demand",
        excerpt: CLEAN_HIGHLIGHTS,
        body: oneParagraphBody,
      }).checks.find((c) => c.id === "subhead-paragraphs");
      expect(check?.ok).toBe(false);
      expect(check?.level).toBe("blocking");

      const twoParagraphBody = [
        CLEAN_PARAGRAPH_1,
        CLEAN_PARAGRAPH_2,
        "## Market reaction",
        "Traders repriced short-dated bills after the auction cleared below last week's yield.",
        "Commercial banks kept bids elevated as excess liquidity stayed concentrated at the short end.",
      ].join("\n\n");
      expect(thinSubheadingSections(twoParagraphBody)).toEqual([]);
      expect(
        reviewEditorialStandards({
          title: "Kenya Treasury Bill Yields Ease After Heavy Investor Demand",
          excerpt: CLEAN_HIGHLIGHTS,
          body: twoParagraphBody,
        }).checks.find((c) => c.id === "subhead-paragraphs")?.ok,
      ).toBe(true);
    });
  });

  describe("4. Official domain standardisation (mwenendoafrica.business)", () => {
    it("exposes mwenendoafrica.business across canonical constants, cards, charts and citations", () => {
      expect(CANONICAL_ORIGIN).toBe("https://mwenendoafrica.business");
      expect(PUBLIC_SITE_ORIGIN).toBe("https://mwenendoafrica.business");
      expect(NEWS_SITE_ORIGIN).toBe("https://mwenendoafrica.business");
      expect(NEWS_HOST).toBe("mwenendoafrica.business");
      expect(SHORT_HOST).toBe("go.mwenendoafrica.business");
      expect(RIBBON_WORDMARK).toBe("mwenendoafrica.business");
      expect(MARKET_DOMAIN).toBe("mwenendoafrica.business");

      const citation = buildCitation({
        title: "Kenya Treasury Bill Yields Climb",
        slug: "kenya-treasury-yields",
        publishedAt: "2026-12-20T09:00:00Z",
      });
      expect(citation.url).toBe("https://mwenendoafrica.business/kenya-treasury-yields");
      expect(citation.text).toContain("https://mwenendoafrica.business/kenya-treasury-yields");
    });

    it("redirects legacy hosts cleanly to mwenendoafrica.business and never recognises mwenendo.today", () => {
      expect(toCanonicalUrl("https://www.mwenendo.news/news/kenya-rates")).toBe(
        "https://mwenendoafrica.business/kenya-rates",
      );
      expect(resolveDomainRedirect("https://mwenendo.news/kenya-rates")).toBe(
        "https://mwenendoafrica.business/kenya-rates",
      );
      expect(resolveDomainRedirect("https://www.mwenendoafrica.business/news/kenya-rates")).toBe(
        "https://mwenendoafrica.business/kenya-rates",
      );
      expect(ownPagePath("https://mwenendoafrica.business/kenya-rates")).toBe("/kenya-rates");
      expect(ownPagePath("https://mwenendo.today/kenya-rates")).toBeNull();
    });
  });

  describe("5. Minimum article length and background context", () => {
    const baseMeta = {
      title: "Kenya Treasury Bill Yields Climb as Weekly Auction Bids Fall",
      excerpt: CLEAN_HIGHLIGHTS,
      imageUrl: "https://cdn.mwenendoafrica.business/covers/treasury.webp",
      category: "african-economy",
      section: "interest-rates",
      sectors: ["banking"],
    };

    it("enforces at least 300 words across breaking-news format and strips URLs or markers from counts", () => {
      expect(MIN_ARTICLE_WORDS).toBe(300);
      expect(MIN_ARTICLE_PARAGRAPHS).toBe(3);
      expect(getFormat("breaking-news").length.min).toBeGreaterThanOrEqual(300);

      const urlPaddedBody = [
        CLEAN_PARAGRAPH_1,
        "[[infographic:0]]",
        "[Source](https://example.org/" + "very-long-tracking-segment-".repeat(25) + ")",
      ].join("\n\n");
      expect(articleWordCount(urlPaddedBody)).toBeLessThan(60);
    });

    it("blocks 100-word and 299-word stubs in both checkStructure and reviewEditorialStandards", () => {
      const stub100 = [CLEAN_PARAGRAPH_1, CLEAN_PARAGRAPH_2, CLEAN_PARAGRAPH_3].join("\n\n");
      expect(articleWordCount(stub100)).toBeLessThan(150);

      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: stub100 }).blocking.some((m) =>
          /300 words/i.test(m),
        ),
      ).toBe(true);
      const stub100Standards = reviewEditorialStandards({ ...baseMeta, body: stub100 });
      expect(stub100Standards.ok).toBe(false);
      expect(stub100Standards.blocking.some((m) => /300 words/i.test(m))).toBe(true);

      const words299 = Array.from({ length: 299 }, (_, i) => `word${i}`).join(" ");
      const stub299 = [
        words299.split(" ").slice(0, 99).join(" "),
        words299.split(" ").slice(99, 199).join(" "),
        words299.split(" ").slice(199).join(" "),
      ].join("\n\n");
      expect(articleWordCount(stub299)).toBe(299);
      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: stub299 }).blocking.some((m) =>
          /300 words/i.test(m),
        ),
      ).toBe(true);
      expect(
        reviewEditorialStandards({ ...baseMeta, body: stub299 }).blocking.some((m) =>
          /300 words/i.test(m),
        ),
      ).toBe(true);
    });

    it("blocks a 320-word article collapsed into fewer than three prose paragraphs", () => {
      const twoParaBody = [
        Array.from({ length: 160 }, (_, i) => `alpha${i}`).join(" "),
        Array.from({ length: 160 }, (_, i) => `beta${i}`).join(" "),
      ].join("\n\n");
      expect(articleWordCount(twoParaBody)).toBe(320);
      expect(proseParagraphCount(twoParaBody)).toBe(2);

      expect(
        checkStructure({ excerpt: CLEAN_HIGHLIGHTS, body: twoParaBody }).blocking.some((m) =>
          /background and context|prose paragraphs/i.test(m),
        ),
      ).toBe(true);
      const standards = reviewEditorialStandards({ ...baseMeta, body: twoParaBody });
      expect(standards.ok).toBe(false);
      expect(
        standards.blocking.some((m) => /background and context|prose paragraphs/i.test(m)),
      ).toBe(true);
    });
  });
});
