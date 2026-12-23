import { describe, expect, it } from "vitest";
import { linesMatchHeadline, mergeCardSpec } from "./card-canvas";

describe("picture post headline lines", () => {
  it("drops stale chopped lines that do not match the cleared headline", () => {
    const spec = mergeCardSpec({
      headline: "Ruto Says African Lenders Will Fund KSh 2.08T Kenya Refinery",
      headlineLines: [
        "Ruto Says African Lenders",
        "Will Fund Almost All of",
        "KSh 2.08T East Africa",
      ],
    });
    expect(spec.headlineLines).toEqual([]);
  });

  it("keeps manual lines that carry the full headline", () => {
    const lines = ["Ruto Says African Lenders", "Will Fund KSh 2.08T", "Kenya Refinery"];
    expect(
      linesMatchHeadline(lines, "Ruto Says African Lenders Will Fund KSh 2.08T Kenya Refinery"),
    ).toBe(true);
  });
});
