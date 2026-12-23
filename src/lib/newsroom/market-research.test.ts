import { describe, expect, it } from "vitest";
import {
  rankResearch,
  researchDataset,
  researchScale,
  researchUnit,
  type ResearchRecord,
  type ResearchSeries,
} from "./market-research";

const record = (key: string, name: string, about = ""): ResearchRecord => ({
  key,
  source: "World Bank",
  collection: "World Development Indicators",
  name,
  about,
  unit: researchUnit(name),
});
const codes = ["KEN", "NGA", "ZAF", "EGY", "GHA", "ETH", "TZA", "UGA", "RWA", "SEN", "MAR", "DZA"];
const economies = Object.fromEntries(codes.map((c) => [c, `Country ${c}`]));
const series = (
  observations: ResearchSeries["observations"],
  more: Partial<ResearchSeries> = {},
): ResearchSeries => ({
  record: record("wb:X", "Exports of goods (current US$)"),
  sourceName: "World Bank · World Development Indicators",
  sourceUrl: "https://data.worldbank.org/indicator/X",
  updated: "2026-10-01",
  caution: "A caution.",
  scale: 1,
  observations,
  ...more,
});
const year = (y: number, value: (i: number) => number | null, list = codes) =>
  list.map((code, i) => ({ code, year: y, value: value(i) }));

describe("chart research", () => {
  it("reads the unit from the record name", () => {
    expect(researchUnit("GDP (current US$)")).toBe("usd");
    expect(researchUnit("Access to electricity (% of population)")).toBe("percent");
    expect(researchUnit("Population, total")).toBe("number");
    expect(researchUnit("GDP per capita, PPP (current international $)")).toBe("number");
    expect(researchUnit("GDP, current prices", "Billions of U.S. dollars")).toBe("usd");
    expect(researchScale("Billions of U.S. dollars")).toBe(1e9);
  });

  it("finds records by plain words, in either spelling, and requires every word", () => {
    const all = [
      record("wb:1", "Market capitalization of listed domestic companies (current US$)"),
      record("wb:2", "Inflation, consumer prices (annual %)"),
      record("wb:3", "Labor force, total", "People who supply labor."),
    ];
    expect(rankResearch("market capitalisation", all).map((r) => r.key)).toEqual(["wb:1"]);
    expect(rankResearch("labour force", all).map((r) => r.key)).toEqual(["wb:3"]);
    expect(rankResearch("Africa's highest inflation", all).map((r) => r.key)).toEqual(["wb:2"]);
    expect(rankResearch("inflation housing", all)).toEqual([]);
  });

  it("keeps only reported figures: missing ones are left out, never set to zero", () => {
    const { dataset } = researchDataset(
      series([...year(2023, (i) => (i === 0 ? null : 100 + i)), ...year(2024, (i) => 200 + i)]),
      economies,
      "africa",
      "2026-12-05",
    );
    expect(
      dataset.rows.find((r) => r.year === 2023 && r.country === "Country KEN"),
    ).toBeUndefined();
    expect(dataset.rows.find((r) => r.year === 2024 && r.country === "Country KEN")?.value).toBe(
      200,
    );
    expect(dataset.rows.every((r) => r.value > 0)).toBe(true);
  });

  it("drops a source's forecast years, thinly reported years and economies outside the comparison", () => {
    const { dataset } = researchDataset(
      series([
        ...year(2023, (i) => i + 1),
        ...year(2024, (i) => i + 1),
        ...year(2025, (i) => i + 1, codes.slice(0, 3)),
        ...year(2030, (i) => i + 1),
        { code: "WLD", year: 2024, value: 9 },
      ]),
      economies,
      "africa",
      "2026-12-05",
    );
    expect([...new Set(dataset.rows.map((r) => r.year))]).toEqual([2023, 2024]);
    expect(dataset.rows.some((r) => r.code === "WLD")).toBe(false);
  });

  it("turns figures published in billions into single units and counts the negatives it leaves out", () => {
    const { dataset, negatives } = researchDataset(
      series([...year(2023, (i) => (i === 1 ? -4 : 2)), ...year(2024, () => 3)], { scale: 1e9 }),
      economies,
      "africa",
      "2026-12-05",
    );
    expect(dataset.rows.find((r) => r.year === 2024)?.value).toBe(3e9);
    expect(negatives).toBe(1);
    expect(dataset.note).toContain("1 figure below zero");
    expect(dataset.title).toBe("Exports of goods");
  });

  it("refuses a series too few economies report", () => {
    expect(() =>
      researchDataset(
        series(year(2024, () => 1, codes.slice(0, 4))),
        economies,
        "africa",
        "2026-12-05",
      ),
    ).toThrow(/Too few/);
  });
});
