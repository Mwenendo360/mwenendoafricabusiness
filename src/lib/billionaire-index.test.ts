import { describe, expect, it } from "vitest";
import { africanCountry, dayChange, formatWorth, pickAfricans } from "./billionaire-index";

const person = (over: Record<string, unknown>) => ({
  uri: "a-b",
  personName: "A B",
  finalWorth: 2000,
  estWorthPrev: 2000,
  countryOfCitizenship: "Nigeria",
  rank: 10,
  source: "cement",
  industries: ["Manufacturing"],
  timestamp: 1796623502161,
  ...over,
});

describe("billionaire index", () => {
  it("keeps only African citizens and ranks them by net worth", () => {
    const out = pickAfricans([
      person({ uri: "us-one", countryOfCitizenship: "United States", finalWorth: 900000 }),
      person({ uri: "sa-one", countryOfCitizenship: "South Africa", finalWorth: 3000 }),
      person({ uri: "ng-one", countryOfCitizenship: "Nigeria", finalWorth: 50000 }),
      person({ uri: "sz-one", countryOfCitizenship: "Eswatini (Swaziland)", finalWorth: 19000 }),
    ]);
    expect(out.map((e) => [e.slug, e.africaRank, e.country, e.region])).toEqual([
      ["ng-one", 1, "Nigeria", "west"],
      ["sz-one", 2, "Eswatini", "southern"],
      ["sa-one", 3, "South Africa", "southern"],
    ]);
  });

  it("leaves out rows with no net worth instead of showing zero", () => {
    expect(
      pickAfricans([person({ finalWorth: null }), person({ uri: "ok-one" })]).map((e) => e.slug),
    ).toEqual(["ok-one"]);
  });

  it("does not place non-African countries", () => {
    expect(africanCountry("Guinea")).toEqual({ country: "Guinea", region: "west" });
    expect(africanCountry("Papua New Guinea")).toBeNull();
    expect(africanCountry("")).toBeNull();
  });

  it("writes figures in house notation with at most two decimals", () => {
    expect(formatWorth(53893.018)).toBe("$53.89B");
    expect(formatWorth(1000)).toBe("$1B");
    expect(formatWorth(950.456)).toBe("$950.46M");
  });

  it("reports the day's move, and none for rounding noise", () => {
    expect(dayChange({ netWorthMusd: 10100, prevWorthMusd: 10000 })).toEqual({
      direction: "up",
      amount: "+$100M",
      percent: "+1%",
    });
    expect(dayChange({ netWorthMusd: 9500, prevWorthMusd: 10000 })).toEqual({
      direction: "down",
      amount: "-$500M",
      percent: "-5%",
    });
    expect(dayChange({ netWorthMusd: 10000.004, prevWorthMusd: 10000 })).toBeNull();
    expect(dayChange({ netWorthMusd: 10000, prevWorthMusd: null })).toBeNull();
  });
});
