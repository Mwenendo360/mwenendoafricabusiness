import { describe, it, expect } from "vitest";
import { leadIntro, highlightCount, highlightAdvice } from "./key-highlights";
import { checkStructure } from "./structure-guard";

const s = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ") + ".";

describe("teaser rules", () => {
  it("shows at most three highlights", () => expect(highlightCount("x")).toBe(3));
  it("blocks four highlights", () => {
    expect(
      checkStructure({ excerpt: [s(15), s(15), s(15), s(15)].join("\n") }).blocking.length,
    ).toBeGreaterThan(0);
  });
  it("allows three of 12 to 18 words", () =>
    expect(checkStructure({ excerpt: [s(12), s(15), s(18)].join("\n") }).blocking).toEqual([]));
  it("blocks a 19-word highlight", () => {
    expect(checkStructure({ excerpt: `${s(15)}\n${s(19)}` }).blocking.join()).toMatch(/19 words/);
  });
  it("blocks an 11-word highlight", () => {
    expect(checkStructure({ excerpt: `${s(15)}\n${s(11)}` }).blocking.join()).toMatch(/11 words/);
  });
  it("lead intro is the first sentence only", () =>
    expect(leadIntro("First one. Second one.")).toBe("First one."));
});

describe("highlights are hooks, not the story in miniature", () => {
  const body = [
    "Aliko Dangote says his group is budgeting US$15B for mining investments, with copper and bauxite among the minerals it is considering.",
    "He did not identify specific mines.",
  ].join("\n\n");

  it("advises against a highlight that repeats the opening paragraph", () => {
    const advice = highlightAdvice(
      "Aliko Dangote is budgeting US$15B for mining investments, with copper and bauxite among the minerals under consideration.",
      body,
    );
    expect(advice.join()).toMatch(/Key Highlight 1 repeats the opening paragraph/);
  });

  it("accepts a hook worded differently from the opening paragraph", () => {
    expect(
      highlightAdvice(
        "Africa's richest man is turning from cement and fuel towards the metals that power electric cars.\nNo mine, country or start date has been named, leaving the hardest questions open.",
        body,
      ),
    ).toEqual([]);
  });

  it("advises against stacking more than two figures", () => {
    const advice = highlightAdvice(
      "Lending rose to KSh331.8B from KSh181.2B in a single year as banks changed course.\nGovernment paper purchases fell 40% over the same period, the disclosures show.",
      "Unrelated opening paragraph about something else entirely here.",
    );
    expect(advice.join()).toMatch(/3 figures/);
  });

  it("never refuses or holds an article over it", () => {
    const fullBody = [
      body,
      Array.from({ length: 150 }, (_, i) => `context${i}`).join(" "),
      Array.from({ length: 150 }, (_, i) => `background${i}`).join(" "),
    ].join("\n\n");
    const report = checkStructure({
      excerpt:
        "Aliko Dangote is budgeting US$15B for mining investments, with copper and bauxite among the minerals under consideration.",
      body: fullBody,
    });
    expect(report.blocking).toEqual([]);
    expect(report.holding.join()).not.toMatch(/repeats the opening/);
    expect(report.advice).toHaveLength(1);
  });
});
