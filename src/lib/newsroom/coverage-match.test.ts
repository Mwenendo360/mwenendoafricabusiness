import { describe, expect, it } from "vitest";
import { assessCoverage, type CoverageRecord } from "./coverage-match";

const rec = (over: Partial<CoverageRecord> & { title: string }): CoverageRecord => ({
  id: over.id ?? "x",
  kind: over.kind ?? "post",
  text: over.text ?? over.title,
  ...over,
});

describe("assessCoverage", () => {
  it("accepts Nigeria September CPI against Kenya August CPI", () => {
    const known = [
      rec({ title: "Kenya's August 2026 inflation hits 6.6 percent", geography: "Kenya" }),
    ];
    const v = assessCoverage(
      rec({
        title: "Nigeria September 2026 inflation eases to 20.1 percent",
        geography: "Nigeria",
        text: "Nigeria inflation, relevant to Kenya traders",
      }),
      known,
    );
    expect(v.verdict).toBe("new");
  });

  it("accepts the November 91-day T-bill against October", () => {
    const known = [rec({ title: "Kenya 91-day T-bill rate rises in October 2026" })];
    expect(
      assessCoverage(rec({ title: "Kenya 91-day T-bill rate rises in November 2026" }), known)
        .verdict,
    ).toBe("new");
  });

  it("refuses Kenya September CPI filed twice with the matched id", () => {
    const known = [rec({ id: "p1", title: "Kenya September 2026 inflation rises to 4.6 percent" })];
    const v = assessCoverage(
      rec({ title: "Kenya's inflation for September 2026 climbs to 4.6 percent" }),
      known,
    );
    expect(v.verdict).toBe("duplicate");
    if (v.verdict !== "new") expect(v.match.id).toBe("p1");
  });

  it("accepts SRC board pay against a T-bill story", () => {
    const known = [
      rec({ title: "Kenya T-bill rates edge up as board sets percent targets in KSh" }),
    ];
    expect(
      assessCoverage(
        rec({ title: "SRC caps Kenya state board members' pay at KSh percent rates" }),
        known,
      ).verdict,
    ).toBe("new");
  });

  it("accepts news against an opinion piece on the same theme", () => {
    const known = [
      rec({
        title: "Kenya's Fuel Stabilisation Fund is failing Brent crude buyers",
        format: "opinion",
      }),
    ];
    expect(
      assessCoverage(
        rec({ title: "Brent crude Fuel Stabilisation Fund Kenya buyers failing" }),
        known,
      ).verdict,
    ).toBe("new");
  });

  it("refuses an identical source URL", () => {
    const known = [
      rec({
        id: "b1",
        kind: "board",
        title: "Something else",
        sourceUrl: "https://www.centralbank.go.ke/x/?utm_source=a",
      }),
    ];
    const v = assessCoverage(
      rec({ title: "CBK releases weekly bulletin", sourceUrl: "https://centralbank.go.ke/x" }),
      known,
    );
    expect(v.verdict).toBe("duplicate");
  });

  it("accepts Nigeria September CPI vs a published August CPI story that the September item cites as its comparison", () => {
    const known = [
      rec({
        id: "aug",
        title: "Nigeria's August 2026 inflation eases to 15.39 percent",
        geography: "Nigeria",
      }),
    ];
    const v = assessCoverage(
      rec({
        title: "Nigeria inflation eases to 14.63% in September from 15.39% in August",
        geography: "Nigeria",
        text: "Comparison period August 2026",
        period: "September 2026",
        figure: "14.63",
      }),
      known,
    );
    expect(v.verdict).toBe("new");
  });

  it("accepts the September item even without structured period when the text cites August as comparison", () => {
    const known = [
      rec({
        title: "Nigeria's August 2026 inflation eases to 15.39 percent",
        geography: "Nigeria",
      }),
    ];
    expect(
      assessCoverage(
        rec({
          title: "Nigeria inflation eases to 14.63% in September 2026 from 15.39% in August",
          geography: "Nigeria",
        }),
        known,
      ).verdict,
    ).toBe("new");
  });
});
