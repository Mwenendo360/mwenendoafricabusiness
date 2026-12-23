import { describe, expect, it } from "vitest";
import { getFormatGuidance } from "@/lib/news-formats";
import {
  FACT_CHECK_FORMAT_DIRECTIVE,
  FORMAT_LABELLING_DIRECTIVE,
  socialStyleGuide,
} from "./style-guide.server";

const VERDICTS = [
  "Claim is True",
  "Claim is False",
  "Claim is Partially True",
  "Claim is Partially False",
];
const brief = () => getFormatGuidance("fact-check");

describe("A fact check is written as a claim, the facts and a verdict", () => {
  it("A writer commissioned for a fact check is told to set it out as the claim, then the facts, then the verdict", () => {
    const structure =
      brief()
        .split("\n")
        .find((line) => line.startsWith("STRUCTURE:")) ?? "";
    const claim = structure.indexOf("The Claim");
    const facts = structure.indexOf("The Facts");
    const verdict = structure.indexOf("The Verdict");
    expect(claim).toBeGreaterThan(-1);
    expect(facts).toBeGreaterThan(claim);
    expect(verdict).toBeGreaterThan(facts);
  });

  it.each(VERDICTS)('A writer may close a fact check with the verdict "%s"', (verdict) => {
    expect(brief()).toContain(verdict);
    expect(FACT_CHECK_FORMAT_DIRECTIVE).toContain(verdict);
  });

  it.each(["Mostly True", "Mostly False", "Mixed"])(
    'A writer is no longer offered the verdict "%s"',
    (verdict) => {
      expect(brief()).not.toContain(verdict);
      expect(FACT_CHECK_FORMAT_DIRECTIVE).not.toContain(verdict);
    },
  );

  it("A writer is told a fact check is not written as a news report or an analysis", () => {
    expect(FACT_CHECK_FORMAT_DIRECTIVE).toMatch(/not written as a regular news report/i);
    expect(FACT_CHECK_FORMAT_DIRECTIVE).toMatch(/analysis/i);
  });

  it('A writer is no longer told to open a fact-check headline with a bare "Fact check:" label', () => {
    expect(brief()).not.toMatch(/'Fact check:'|Lead the headline with 'Fact check'/i);
    expect(brief()).toMatch(/HEADLINE:.*(?:claim|statement)/i);
  });

  it("A headline writer is told the fact-check headline must say what is being checked", () => {
    expect(FORMAT_LABELLING_DIRECTIVE).toMatch(
      /headline[^.]*exactly what is being (?:fact[- ])?checked/i,
    );
  });

  it("The social desk is told a fact-check picture post and social lead state the claim and the verdict", () => {
    const rule =
      socialStyleGuide.split("\n").find((line) => line.startsWith("- FACT CHECK POSTS")) ?? "";
    expect(rule).toMatch(/picture[- ]post/i);
    expect(rule).toMatch(/social lead/i);
    expect(rule).toMatch(/claim/i);
    for (const verdict of VERDICTS) expect(rule).toContain(verdict);
  });
});
