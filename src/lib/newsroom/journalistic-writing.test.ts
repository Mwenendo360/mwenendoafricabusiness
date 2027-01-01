import { describe, expect, it } from "vitest";
import { weaveAttribution, type SourceCredit } from "./attribution";
import { ensureInlineSourceLinks } from "./inline-links";
import { scrubHouseStyle } from "./style-guide.server";
import { reviewEditorialStandards } from "./editorial-standards";

describe("human journalistic citations and common-person plain English", () => {
  it("weaves uncredited source links naturally without tacking on ', according to [Source].'", () => {
    const credits: SourceCredit[] = [
      {
        name: "Reuters",
        domain: "reuters.com",
        url: "https://www.reuters.com/world/africa/kenya-banks-cut-dollar-lending-2026-12-20/",
        tier: "tier1_media",
        linkable: true,
      },
    ];
    const intro =
      "Kenyan commercial banks are scaling back dollar credit lines for importers after repayment delays mounted this quarter.";
    const para2 =
      "Commercial lenders trimmed short-term trade facilities across Nairobi and Mombasa over the past three weeks. Borrowers now face higher upfront cash deposits on new orders.";
    const { body, added } = weaveAttribution([intro, para2].join("\n\n"), credits);
    const [outIntro, outPara2] = body.split("\n\n");

    expect(added).toEqual(["Reuters"]);
    expect(outIntro).toBe(intro);
    expect(outPara2).toContain(
      "[Reuters](https://www.reuters.com/world/africa/kenya-banks-cut-dollar-lending-2026-12-20/)",
    );
    expect(outPara2).not.toMatch(/according to/i);
  });

  it("skips already-attributed sentences inside a paragraph when weaving another credit", () => {
    const credits: SourceCredit[] = [
      {
        name: "Bloomberg",
        domain: "bloomberg.com",
        url: "https://www.bloomberg.com/news/articles/2026-12-20/kenya-bond-sales",
        tier: "tier1_media",
        linkable: true,
      },
    ];
    const body = [
      "Treasury auction demand cooled sharply at this week's bond sale across Nairobi.",
      "Central Bank figures show investor bids fell to KSh 18.4 billion ($142 million) on Thursday. Foreign funds also pared holdings across longer-dated notes ahead of the budget vote.",
    ].join("\n\n");

    const { body: next, added } = weaveAttribution(body, credits);
    expect(added).toEqual(["Bloomberg"]);
    expect(next).toContain(
      "Central Bank figures show investor bids fell to KSh 18.4 billion ($142 million) on Thursday.",
    );
    expect(next).toMatch(
      /\[Bloomberg\]\(https:\/\/www\.bloomberg\.com\/news\/articles\/2026-12-20\/kenya-bond-sales\)[\s\S]*foreign funds also pared holdings/i,
    );
    expect(next).not.toMatch(/according to/i);
  });

  it("simplifies dense finance/policy jargon and stiff attribution wrappers without altering URLs or verbatim quotes", () => {
    const raw =
      'As indicated in a [Reuters](https://www.reuters.com/fiscal-consolidation-monetary-policy-liquidity-2026) report, the central bank kept its restrictive monetary policy stance despite disinflationary pressures and raised cash buffers by 50 basis points. The governor said, "We are monitoring monetary policy and liquidity carefully." Macroeconomic headwinds and fiscal consolidation continue in order to support market capitalisation.';
    const cleaned = scrubHouseStyle(raw);

    // Robotic attribution wrapper becomes natural journalism
    expect(cleaned).toContain(
      "[Reuters](https://www.reuters.com/fiscal-consolidation-monetary-policy-liquidity-2026) reported that",
    );
    // URL stays completely untouched
    expect(cleaned).toContain(
      "https://www.reuters.com/fiscal-consolidation-monetary-policy-liquidity-2026",
    );
    // Direct speech inside quotes stays verbatim
    expect(cleaned).toContain('"We are monitoring monetary policy and liquidity carefully."');
    // Unquoted prose jargon becomes everyday language
    expect(cleaned).toContain("tight borrowing policy");
    expect(cleaned).toContain("slowing price rises");
    expect(cleaned).toContain("0.5 percentage points");
    expect(cleaned).toContain("Wider economic pressures");
    expect(cleaned).toContain("government spending cuts and belt-tightening");
    expect(cleaned).toContain("total share value");
    expect(cleaned).not.toContain("in order to");
  });

  it("links institutions even when prose omits leading 'the' in ensureInlineSourceLinks", () => {
    const body = [
      "Kenyan households paid more for cooking fuel this month after global crude prices climbed.",
      "",
      "Figures published by Central Bank of Kenya show import bills rose 6.4% in November.",
    ].join("\n");
    const linked = ensureInlineSourceLinks(body, [
      {
        url: "https://www.centralbank.go.ke/releases/2026/november-import-bill",
        domain: "centralbank.go.ke",
      },
    ]);
    expect(linked).toContain(
      "[Central Bank of Kenya](https://www.centralbank.go.ke/releases/2026/november-import-bill)",
    );
  });

  it("passes editorial standards with natural journalistic verbs instead of forcing 'according to'", () => {
    const filler = Array.from({ length: 80 }, (_, i) => `sector${i}`).join(" ");
    const body = [
      `Kenyan fuel importers cut orders in Nairobi this week as retail pump demand cooled across major towns following consecutive price adjustments for petrol and diesel.`,
      "",
      `Treasury [budget papers](https://www.treasury.go.ke/publications/fuel-levy-2026) show collections reached KSh 14.2 billion ($110 million), while [Reuters](https://www.reuters.com/world/africa/kenya-fuel-imports-2026-12-20/) reported that regional suppliers trimmed shipping slots. Previous reporting in [Mwenendo coverage](https://mwenendoafrica.business/fuel-levy-impact) tracked wholesale margin shifts across depots. ${filler}`,
      "",
      `Small transport operators across Kiambu and Nakuru say higher depot charges have narrowed daily take-home earnings for matatu crews. ${filler} ${filler} ${filler}`,
    ].join("\n");

    const report = reviewEditorialStandards({
      title: "Kenyan Fuel Importers Trim Orders as Pump Demand Cools Across Towns",
      excerpt:
        "Fuel importers scaled back new cargo bookings this week as higher pump prices dampened everyday commuter demand.",
      body,
      imageUrl: "https://cdn.mwenendoafrica.business/covers/fuel.webp",
      category: "african-business",
      section: "energy",
      sectors: ["energy"],
    });
    expect(report.blocking).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
