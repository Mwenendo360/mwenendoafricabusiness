import { describe, expect, it } from "vitest";
import { checkContentAuthenticity } from "./content-authenticity";
import { checkStructure } from "./structure-guard";
import { reviewEditorialStandards } from "./editorial-standards";

describe("content authenticity gate", () => {
  it("rejects editorial standards and publishing guideline documents", () => {
    const res = checkContentAuthenticity({
      title: "Mwenendo: Strict Content Authenticity and Publishing Standards",
      excerpt:
        "Never publish prompts, instructions, editorial guidelines, internal communications or workflow descriptions as articles.",
      body: `**Before publishing, enforce a strict content validation check:**
- Confirm that the submission is an actual article, not a prompt, instruction or description of how the newsroom operates.
- Verify that it has a clear subject, headline, substantive content and legitimate editorial purpose.
- Reject internal workflow notes, AI-generated task descriptions, production instructions and empty or superficial content.
- Never convert operational instructions into news stories simply to fill the publishing queue.

If a submission fails this test, reject it and flag it for editorial review.

**Core principle:** Publish journalism, not newsroom machinery.`,
    });
    expect(res.ok).toBe(false);
    expect(res.reasons.length).toBeGreaterThan(0);
    expect(res.flags).toContain("directive_headline");
  });

  it("rejects formatting and image standards memos", () => {
    const res = checkContentAuthenticity({
      title: "Mwenendo: Article Images, Source Attribution and Formatting Standards",
      excerpt: "Apply the following requirements consistently to all articles.",
      body: `**1. Article Images**
- Use the in-app AI image generator to create relevant documentary images.
- Credit all AI-generated images exactly as: **Photo: Mwenendo AI**.

**2. Source Attribution**
- Never use vague attributions such as "Recent reporting via Google News".
- Never mention or attribute sources in the introduction paragraph or key highlights.
- Begin source attribution from the second paragraph onwards.

**4. Official Domain**
- Use **mwenendoafrica.business** consistently as Mwenendo's official domain.`,
    });
    expect(res.ok).toBe(false);
    expect(res.category).toBe("workflow_or_guideline");
  });

  it("rejects AI metadata blocks and CSS selector instructions", () => {
    const res = checkContentAuthenticity({
      title: "Safaricom Quarterly Earnings Rise Across East Africa",
      excerpt: "Revenue climbed in Kenya and Ethiopia during the half-year period.",
      body: `Safaricom posted stronger half-year revenue in Nairobi.

[AIS_METADATA_SECTION_START]
CSS selector 1: div:nth-of-type(1) > main > textarea#body
CSS 1: {}
[AIS_METADATA_SECTION_END]`,
    });
    expect(res.ok).toBe(false);
    expect(res.flags).toContain("ai_metadata_block");
    expect(res.flags).toContain("css_selector_directive");
  });

  it("rejects system prompts, agent tool commands and AI chat wrappers", () => {
    expect(
      checkContentAuthenticity({
        title: "Write an article about Kenyan banks",
        body: "You are a senior journalist. Call `submit_article` after drafting the story.",
      }).ok,
    ).toBe(false);

    expect(
      checkContentAuthenticity({
        title: "Kenyan Shilling Holds Steady Ahead of Policy Vote",
        body: "Certainly! Here is the requested article about the Kenyan shilling.",
      }).ok,
    ).toBe(false);

    expect(
      checkContentAuthenticity({
        title: "Internal memo: update writing queue rules",
        body: "System prompt: focus only on newsroom_leads documents.",
      }).ok,
    ).toBe(false);
  });

  it("rejects empty or placeholder-only submissions", () => {
    expect(checkContentAuthenticity({ title: "", excerpt: "", body: "" }).ok).toBe(false);
    expect(
      checkContentAuthenticity({
        title: "Draft headline awaiting review",
        body: "TBD placeholder text",
      }).ok,
    ).toBe(false);
  });

  it("allows genuine journalism even when stories mention AI prompts or guidelines", () => {
    const res = checkContentAuthenticity({
      title: "Central Bank of Kenya Issues New Banking Guidelines for Digital Lenders",
      excerpt:
        "Digital credit providers face stricter capital and governance disclosure requirements starting next quarter.\nRegulators aim to curb hidden fees and protect small borrowers across urban and rural markets.",
      body: `Kenya's digital lending sector faces its most comprehensive regulatory reset in three years as new supervision standards take effect for licensed credit providers.

According to the [Central Bank of Kenya](https://www.centralbank.go.ke/), lenders must publish effective annual borrowing rates, appoint independent board directors and maintain minimum liquidity buffers before rolling out new mobile loan products. The regulator said compliance audits will begin in Nairobi and extend to regional operators within six months.

The report also found that earlier reforms forced dozens of informal apps to exit the market, while compliant fintech companies shifted toward small-business working capital and merchant financing. Separately, several global software firms have discussed AI prompts and automated editorial standards in industry conferences this year, highlighting growing scrutiny over transparency in digital communications.

Related coverage on [Mwenendo](https://mwenendoafrica.business/african-markets) tracks how tighter oversight is reshaping East Africa's fintech funding pipeline.`,
    });
    expect(res.ok).toBe(true);
    expect(res.reasons).toEqual([]);
  });

  it("integrates as a blocking check in checkStructure and reviewEditorialStandards", () => {
    const title = "Mwenendo: Strict Content Authenticity and Publishing Standards";
    const excerpt = "Never publish prompts or internal workflow notes as articles.";
    const body =
      "Apply the following requirements consistently to all articles. Reject internal workflow notes and flag it for editorial review.";

    const s = checkStructure({ title, excerpt, body });
    expect(s.blocking.some((m) => /non-journalistic|directive|policy|authenticity|prompts/i.test(m))).toBe(true);

    const report = reviewEditorialStandards({ title, excerpt, body });
    const authCheck = report.checks.find((c) => c.id === "authenticity");
    expect(authCheck).toBeDefined();
    expect(authCheck?.level).toBe("blocking");
    expect(authCheck?.ok).toBe(false);
    expect(report.ok).toBe(false);
  });

  it("allows normal news lead headlines in lead mode", () => {
    const lead = checkContentAuthenticity({
      title: "Equity Group Reports 14% Jump in Regional Lending Revenue",
      excerpt: "Strong corporate credit demand in DRC and Rwanda lifted half-year earnings.",
      isLead: true,
    });
    expect(lead.ok).toBe(true);
  });
});
