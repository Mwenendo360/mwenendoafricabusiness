import { describe, expect, it } from "vitest";
import { assessSourceLinks } from "./attribution";
import { checkStructure } from "./structure-guard";
import { reviewEditorialStandards } from "./editorial-standards";
import { verificationDirective, type VerificationSummary } from "./corroborate.server";

describe("primary-source research and attribution policy", () => {
  it("classifies official institutions, press releases, secondary outlets and aggregators accurately", () => {
    const body = `Nairobi lenders adjust rates after the latest policy shift.

According to the [Central Bank of Kenya](https://www.centralbank.go.ke/releases/2026/mpc-statement-june), benchmark rates held steady. [Safaricom](https://www.safaricom.co.ke/investor-relations/results-fy2026) published its full filing, while [Reuters](https://www.reuters.com/world/africa/kenya-rates-decision-2026-06-01/) reported market reactions.

An aggregator link like [Google News](https://news.google.com/rss/articles/abc123) must be blocked, and related [Mwenendo analysis](https://mwenendoafrica.business/african-economy/rates) is excluded from external source counts.`;

    const audit = assessSourceLinks(body);
    expect(audit.hasPrimary).toBe(true);
    expect(audit.secondaryOnly).toBe(false);
    expect(audit.primaryLinks).toHaveLength(2);
    expect(audit.secondaryLinks).toEqual([
      "https://www.reuters.com/world/africa/kenya-rates-decision-2026-06-01/",
    ]);
    expect(audit.aggregatorLinks).toEqual(["https://news.google.com/rss/articles/abc123"]);
  });

  it("never classifies media outlet URLs as primary even with report-like paths", () => {
    const body = `Markets dipped in early trading.

According to [Reuters](https://www.reuters.com/reports/kenya-bond-auction-2026/), yields edged higher after the auction.`;

    const audit = assessSourceLinks(body);
    expect(audit.hasPrimary).toBe(false);
    expect(audit.secondaryOnly).toBe(true);
    expect(audit.primaryLinks).toEqual([]);
  });

  it("flags bare homepages and section pages as non-specific links", () => {
    const body = `Regulators published updated capital guidelines.

Details appear on [the Treasury site](https://treasury.go.ke/) and [Reuters business](https://www.reuters.com/business).`;

    const audit = assessSourceLinks(body);
    expect(audit.nonSpecificLinks).toEqual([
      "https://treasury.go.ke/",
      "https://www.reuters.com/business",
    ]);
  });

  it("blocks aggregator links in checkStructure and reviewEditorialStandards", () => {
    const title = "Central Bank of Kenya Holds Policy Rate Steady at 10.75%";
    const excerpt =
      "Policymakers opted for caution after three consecutive cuts lifted private sector credit across Kenya.";
    const body = `Kenya's benchmark borrowing cost stayed unchanged this week as policymakers assessed currency stability and food prices.

According to [Google News](https://news.google.com/rss/articles/xyz987), the monetary committee cited cooling core inflation in its decision.`;

    const s = checkStructure({ title, excerpt, body });
    expect(s.blocking.some((m) => /aggregator or redirect link/i.test(m))).toBe(true);

    const report = reviewEditorialStandards({ title, excerpt, body });
    const agg = report.checks.find((c) => c.id === "no-aggregator-links");
    expect(agg?.level).toBe("blocking");
    expect(agg?.ok).toBe(false);
    expect(report.ok).toBe(false);
  });

  it("advises checking for a primary source when only secondary media links appear", () => {
    const title = "Equity Group Posts Higher Half-Year Earnings Across East Africa";
    const excerpt =
      "Strong corporate credit growth in regional subsidiaries lifted group revenue despite tighter domestic margins.";
    const body = `Equity Group delivered stronger regional earnings during the first half of the year as cross-border lending expanded.

According to [Bloomberg](https://www.bloomberg.com/news/articles/2026-06-02/equity-group-earnings-rise), net interest income climbed across Rwanda and the Democratic Republic of Congo.`;

    const s = checkStructure({ title, excerpt, body });
    expect(s.advice.some((m) => /primary source/i.test(m))).toBe(true);

    const report = reviewEditorialStandards({ title, excerpt, body });
    const prio = report.checks.find((c) => c.id === "primary-source-priority");
    expect(prio?.level).toBe("advisory");
    expect(prio?.ok).toBe(false);
  });

  it("reinforces primary-source priority and claim-vs-fact separation in verificationDirective", () => {
    const base: VerificationSummary = {
      selected: {
        url: "https://www.reuters.com/world/africa/kenya-policy-2026/",
        publisher: "Reuters",
        title: "Kenya policy update",
      },
      primary: null,
      corroborating: [],
      agreement: [],
      conflicts: [],
      unverified: [],
      recommended_attribution: [],
      classification: "based_on_another_newsroom",
      excluded_disabled: [],
      independent_publishers: 0,
      checked_at: "2026-12-26T00:00:00.000Z",
    };
    const withoutPrimary = verificationDirective(base);
    expect(withoutPrimary).toMatch(/No primary source URL confirmed yet/i);
    expect(withoutPrimary).toMatch(/distinguish official claims\/statements from independently verified facts/i);
    expect(withoutPrimary).toMatch(/Do not reproduce press releases/i);

    const withPrimary = verificationDirective({
      ...base,
      primary: {
        url: "https://www.centralbank.go.ke/releases/2026/mpc-june",
        publisher: "Central Bank of Kenya",
        why: "Official/institutional source of the statement",
      },
    });
    expect(withPrimary).toMatch(/Link directly to this original source/i);
  });
});
