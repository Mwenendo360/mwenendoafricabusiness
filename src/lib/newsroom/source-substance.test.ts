import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkContentAuthenticity } from "./content-authenticity";
import { hasSubstantiveSourceExcerpt, isBareHomepageUrl } from "./pipeline.server";

const pipelineSource = readFileSync(
  resolve(process.cwd(), "src/lib/newsroom/pipeline.server.ts"),
  "utf8",
);

const discoverySource = readFileSync(
  resolve(process.cwd(), "src/lib/newsroom/discovery.server.ts"),
  "utf8",
);

describe("source substance and meta-article rejection", () => {
  it("rejects the headline-only meta-article that apologizes for missing source text", () => {
    const res = checkContentAuthenticity({
      title: "Missing Full Details: US Innovation Lessons for Kenya Headline Lacks Supporting Text",
      excerpt:
        "A headline promising United States innovation lessons for Kenya has appeared without any readable report.\nWithout full text, figures, or named evidence, readers cannot verify what practical ideas are proposed.\nAny real comparison linking innovation policy to Kenyan prosperity awaits published proof and primary records.",
      body: `A headline entry dated 27 December 2026 points to a discussion about lessons Kenya could draw from the innovation journey of the United States. However, the retrieved public listing provides only that title and a publication timestamp, with no readable article text, supporting figures, named speakers, or policy proposals attached.

In a listing carrying the name of The Standard, the headline reads "From independence to prosperity: Lessons for Kenya from US innovation journey". The supplied web address points to a feed-redirect link rather than opening the original article page or a primary institution statement.

## What remains unverified?

Several basic building blocks of a news report are absent from the supplied record. Treating an unreadable title as established economic analysis would risk misleading readers.

## Why primary evidence matters

A headline stub alone cannot stand in for those original records.`,
      requireHeadline: true,
    });

    expect(res.ok).toBe(false);
    expect(res.flags).toContain("directive_headline");
    expect(res.flags).toContain("operational_document");
  });

  it("still accepts genuine reporting even when a document is not yet published", () => {
    const res = checkContentAuthenticity({
      title: "Kenya Treasury Delays Draft Tax Bill Amid Business Lobby Talks",
      excerpt:
        "Manufacturers and small-business associations asked for extra consultation before parliament reviews new excise proposals.\nOfficials said revised revenue targets will accompany the updated finance schedule next month.",
      body: `Kenya's National Treasury has pushed back the tabling of revised tax measures following meetings with manufacturing lobbies and county representatives in Nairobi.

According to the [National Treasury](https://www.treasury.go.ke/), officials agreed to hold two additional technical sessions covering excise duties and digital services levies before submitting the bill to the National Assembly. The full draft annex has not yet been posted online, though industry delegates shared briefing notes confirming the main thresholds remain under review.

Business leaders warned that abrupt duty changes raise retail prices and slow hiring across consumer-goods suppliers. Economists say clearer transition timelines help companies plan quarterly budgets and borrowing commitments.`,
      requireHeadline: true,
    });

    expect(res.ok).toBe(true);
  });

  it("detects bare homepage URLs vs real article pages", () => {
    expect(isBareHomepageUrl("https://standardmedia.co.ke")).toBe(true);
    expect(isBareHomepageUrl("https://standardmedia.co.ke/")).toBe(true);
    expect(isBareHomepageUrl("")).toBe(true);
    expect(
      isBareHomepageUrl("https://standardmedia.co.ke/business/article/cbk-holds-rate"),
    ).toBe(false);
    expect(isBareHomepageUrl("https://www.centralbank.go.ke/uploads/mpc-statement.pdf")).toBe(
      false,
    );
  });

  it("rejects headline-only stubs and timestamp listings as non-substantive evidence", () => {
    const title = "From independence to prosperity: Lessons for Kenya from US innovation journey";
    expect(hasSubstantiveSourceExcerpt("", title, title)).toBe(false);
    expect(hasSubstantiveSourceExcerpt(title, title, title)).toBe(false);
    expect(
      hasSubstantiveSourceExcerpt(
        `${title} · The Standard · Sun, 27 Dec 2026 05:45:00 GMT · https://news.google.com/rss/articles/xyz`,
        title,
        title,
      ),
    ).toBe(false);

    const realExcerpt =
      "Kenya's Central Bank kept its benchmark lending rate unchanged at 10.75 percent on Tuesday, citing steadier inflation expectations and improved foreign exchange reserves of $9.4 billion. Governor Kamau Thugge told reporters in Nairobi that commercial banks have started trimming average lending rates gradually after earlier easing moves.";
    expect(hasSubstantiveSourceExcerpt(realExcerpt, title, title)).toBe(true);
  });

  it("enforces substantive sourcing in researchLead, fast-track, drafting, and vettedSourcing", () => {
    expect(pipelineSource).not.toContain("isAggregatorUrl(c.url) ? `https://${outlet.domain}` : c.url");
    expect(pipelineSource).toContain("if (isAggregatorUrl(c.url) || isBareHomepageUrl(c.url)) continue;");
    expect(pipelineSource).toContain("NO META-ARTICLES OR EMPTY FILLER");
    expect(pipelineSource).toContain("No readable article text or substantive source snippet available");
    expect(pipelineSource).toContain("hasSubstantiveEvidence &&");
    expect(pipelineSource).toContain("Draft rejected as non-journalistic content");
    expect(discoverySource).toContain("hasDirectArticle && bestSnippetLen >= 60");
  });
});
