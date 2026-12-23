import { describe, expect, it } from "vitest";
import { headlineViolations, opensWithQuestionWord, stripLabelPrefix } from "./style-guide.server";
import { cardCategoryLabel } from "./classification";
import { cardStrap, DEFAULT_CARD_SPEC } from "./card-canvas";
import { buildCardTemplate } from "./fb-template";
import { defaultKicker } from "./reel-script";
import { labelSocialCopy } from "./format-label";
import { reviewEditorialStandards } from "./editorial-standards";

const FACT_CHECKS = [
  "TRUE OR FALSE? Fact-Checking Claims About Kenya's Fuel Prices",
  "BEHIND THE NUMBERS: Fact-Checking the Government's Latest Jobs Figures",
  "WHAT DOES THE EVIDENCE SAY? Fact-Checking Claims About Kenya's Economy",
];
const OPINIONS = [
  "A NECESSARY DEBATE: Is Kenya's Education System Failing Its Children?",
  "THE CASE FOR CHANGE: Why Africa Must Rethink Its Economic Priorities",
  "A DIFFERENT PERSPECTIVE: Is Kenya's Debt Debate Missing the Point?",
];

describe("Fact Check and Opinion headlines name what they are without a generic prefix", () => {
  it.each(FACT_CHECKS)('A fact-check filed as "%s" is accepted', (headline) => {
    expect(headlineViolations(headline, "fact-check")).toEqual([]);
  });

  it.each(OPINIONS)('An opinion piece filed as "%s" is accepted', (headline) => {
    expect(headlineViolations(headline, "opinion")).toEqual([]);
  });

  it('A fact-check headline that opens with "FACT CHECK:" is refused', () => {
    const issues = headlineViolations(
      "FACT CHECK: Did Kenya Really Lose KSh 2 Billion in One Day?",
      "fact-check",
    );
    expect(issues.join(" ")).toMatch(/bare "FACT CHECK:"/);
  });

  it('An opinion headline that opens with "OPINION:" is refused', () => {
    const issues = headlineViolations(
      "OPINION: Kenya Cannot Build Its Future on Borrowed Money",
      "opinion",
    );
    expect(issues.join(" ")).toMatch(/bare "OPINION:"/);
  });

  it("A fact-check headline that never says it is a fact-check is refused", () => {
    const issues = headlineViolations(
      "Kenya Did Not Lose KSh 2 Billion in One Day, Treasury Records Show",
      "fact_check",
    );
    expect(issues.join(" ")).toMatch(/must say it is a fact-check/);
  });

  it("An opinion headline with no framing phrase is refused", () => {
    const issues = headlineViolations(
      "Kenya Cannot Build Its Future on Borrowed Money",
      "editorial",
    );
    expect(issues.join(" ")).toMatch(/framing phrase/);
  });

  it('The automatic clean-up removes a bare "Fact Check:" prefix', () => {
    expect(stripLabelPrefix("Fact Check: Fuel Prices Did Not Double in May")).toBe(
      "Fuel Prices Did Not Double in May",
    );
  });

  it("A debate question is allowed in an opinion headline", () => {
    expect(opensWithQuestionWord(OPINIONS[0], "opinion")).toBe(false);
  });

  it("The editor's publishing checklist does not block a fact-check headline that opens on an inquiry", () => {
    const article = { title: FACT_CHECKS[2], excerpt: "", body: "", category: "african-economy" };
    const asNews = reviewEditorialStandards({ ...article, contentType: "news_story" }).checks.find(
      (c) => c.id === "headline",
    );
    const asFactCheck = reviewEditorialStandards({
      ...article,
      contentType: "fact_check",
    }).checks.find((c) => c.id === "headline");
    expect(asNews?.detail).toMatch(/opens with "WHAT"/);
    expect(asFactCheck?.detail ?? "").not.toMatch(/opens with/);
  });

  it("The editor's publishing checklist points out an opinion headline with a bare OPINION: prefix", () => {
    const report = reviewEditorialStandards({
      title: "OPINION: Kenya Cannot Build Its Future on Borrowed Money",
      excerpt: "",
      body: "",
      category: "african-economy",
      contentType: "opinion",
    });
    expect(report.checks.find((c) => c.id === "format-label")?.ok).toBe(false);
  });

  it("A straight news headline that asks a question is still refused", () => {
    expect(
      headlineViolations("Is Kenya's Education System Failing Its Children?", "news-story"),
    ).toContain("question-word headline opening");
    expect(headlineViolations("Why Africa Must Rethink Its Economic Priorities")).toContain(
      "question-word headline opening",
    );
  });
});

describe("Every Fact Check and Opinion picture post carries its own label", () => {
  it.each(["fact-check", "fact_check", "factcheck"])(
    "A story filed as %s gets the FACT CHECK label",
    (contentType) => {
      expect(
        cardCategoryLabel({ category: "african-economy", contentType, headline: FACT_CHECKS[0] }),
      ).toBe("FACT CHECK");
    },
  );

  it.each(["opinion", "editorial", "commentary"])(
    "A story filed as %s gets the OPINION label",
    (contentType) => {
      expect(
        cardCategoryLabel({ category: "african-economy", contentType, headline: OPINIONS[0] }),
      ).toBe("OPINION");
    },
  );

  it("A breaking fact-check is still labelled FACT CHECK", () => {
    expect(
      cardCategoryLabel({ category: "african-economy", contentType: "fact-check", breaking: true }),
    ).toBe("FACT CHECK");
  });

  it("The picture post prints FACT CHECK on its strap in its own colours", () => {
    const news = cardStrap({ ...DEFAULT_CARD_SPEC, category: "ECONOMY WATCH" });
    const fact = cardStrap({ ...DEFAULT_CARD_SPEC, category: "FACT CHECK", breaking: true });
    expect(news.label).toBe("MWENENDO");
    expect(fact.label).toBe("FACT CHECK");
    expect(fact.fill).not.toBe(news.fill);
  });

  it("The picture post prints OPINION on its strap, distinct from news and from a fact-check", () => {
    const news = cardStrap({ ...DEFAULT_CARD_SPEC, category: "ECONOMY WATCH" });
    const fact = cardStrap({ ...DEFAULT_CARD_SPEC, category: "FACT CHECK" });
    const opinion = cardStrap({ ...DEFAULT_CARD_SPEC, category: "Opinion" });
    expect(opinion.label).toBe("OPINION");
    expect(opinion.fill).not.toBe(news.fill);
    expect(opinion.fill).not.toBe(fact.fill);
  });

  it("The generated card template keeps the format label instead of the brand name", () => {
    expect(
      buildCardTemplate({ imageText: "Fuel Prices Did Not Double in May", category: "FACT CHECK" })
        .category,
    ).toBe("FACT CHECK");
    expect(
      buildCardTemplate({
        imageText: "Kenya Must Stop Borrowing to Pay Salaries",
        category: "OPINION",
        breaking: true,
      }).category,
    ).toBe("OPINION");
    expect(
      buildCardTemplate({ imageText: "Safaricom Profit Rises", category: "MARKET WATCH" }).category,
    ).toBe("MWENENDO");
  });

  it("A fact-check or opinion video opens with its format as the label", () => {
    expect(
      defaultKicker({
        breaking: false,
        category: "FACT CHECK",
        country: "Kenya",
        headline: FACT_CHECKS[1],
      }),
    ).toBe("FACT CHECK");
    expect(
      defaultKicker({
        breaking: true,
        category: "OPINION",
        country: "Kenya",
        headline: OPINIONS[1],
      }),
    ).toBe("OPINION");
  });

  it("Social copy for a fact-check says it is a fact check", () => {
    expect(
      labelSocialCopy("Fuel prices did not double in May, EPRA records show.", "fact-check"),
    ).toBe("FACT CHECK | Fuel prices did not double in May, EPRA records show.");
  });

  it("Social copy for an opinion piece says it is opinion, and is not labelled twice", () => {
    expect(labelSocialCopy("Kenya cannot keep borrowing to pay salaries.", "editorial")).toBe(
      "OPINION | Kenya cannot keep borrowing to pay salaries.",
    );
    expect(
      labelSocialCopy(
        "In this opinion piece, our columnist argues Kenya must stop borrowing.",
        "opinion",
      ),
    ).toBe("In this opinion piece, our columnist argues Kenya must stop borrowing.");
  });

  it("Social copy for a news story is left as written", () => {
    expect(labelSocialCopy("Safaricom profit rose 12% in the half year.", "news-story")).toBe(
      "Safaricom profit rose 12% in the half year.",
    );
  });
});
