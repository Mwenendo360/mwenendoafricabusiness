import { describe, expect, it } from "vitest";
import { AFRICAN_GDP } from "./market-race";
import { marketProjectSchema } from "./market-social";
import {
  draftMarketListicle,
  listicleHooks,
  listicleValue,
  marketRanking,
} from "./market-listicle";
import { checkStructure } from "./structure-guard";
import { reviewEditorialStandards } from "./editorial-standards";
import { wordCount } from "./key-highlights";

const project = marketProjectSchema.parse({
  dataset: AFRICAN_GDP,
  shape: "wide",
  seconds: 60,
  top: 10,
  fps: 30,
  start: 2000,
  end: 2025,
  sound: true,
});
const small = marketProjectSchema.parse({
  dataset: {
    ...AFRICAN_GDP,
    title: "Test shares",
    metric: "Share of homes with power",
    unit: "percent",
    rows: [
      { year: 2000, country: "Alpha", code: "", value: 40 },
      { year: 2000, country: "Beta", code: "", value: 60 },
      { year: 2000, country: "Gamma", code: "", value: 10 },
      { year: 2010, country: "Alpha", code: "", value: 80 },
      { year: 2010, country: "Beta", code: "", value: 70 },
      { year: 2010, country: "Delta", code: "", value: 75 },
    ],
  },
  shape: "wide",
  seconds: 30,
  top: 5,
  fps: 30,
  start: 2000,
  end: 2010,
  sound: true,
});

describe("market listicle", () => {
  it("ranks the final year and compares each entry with the first year", () => {
    const r = marketRanking(small);
    expect(r.entries.map((e) => [e.rank, e.name, e.value, e.startRank])).toEqual([
      [1, "Alpha", 80, 2],
      [2, "Delta", 75, null],
      [3, "Beta", 70, 1],
    ]);
    expect(r.dropped).toEqual([{ name: "Gamma", startRank: 3, rank: null }]);
    expect(r.leaderAtStart).toBe("Beta");
  });

  it("writes every figure from the chart and nothing else", () => {
    const body = draftMarketListicle(small).body;
    expect(body).toContain("## 1. Alpha: 80%");
    expect(body).toContain("That is up from 40% in 2000, a rise of 40 percentage points.");
    expect(body).toContain("No figure was reported for it in 2000.");
    expect(body).toContain(
      "Gamma, third in 2000, is no longer in the top 5: no figure is reported for it in 2010.",
    );
    const allowed = new Set([
      "2000",
      "2010",
      "80",
      "75",
      "70",
      "40",
      "60",
      "10",
      "5",
      "1",
      "2",
      "3",
      "53",
    ]);
    for (const n of body.replace(/\]\([^)]*\)/g, "").match(/\d+(\.\d+)?/g) ?? [])
      expect(allowed.has(n), n).toBe(true);
  });

  it("keeps hooks to one sentence of 12 to 18 words", () => {
    for (const p of [project, small]) {
      const hooks = listicleHooks(marketRanking(p));
      expect(hooks.length).toBeGreaterThan(0);
      for (const h of hooks) {
        expect(wordCount(h)).toBeGreaterThanOrEqual(12);
        expect(wordCount(h)).toBeLessThanOrEqual(18);
      }
    }
  });

  it("drafts a GDP listicle that clears the house structure and standards checks", () => {
    const d = draftMarketListicle(project);
    expect(d.issues).toEqual([]);
    expect(checkStructure({ excerpt: d.excerpt, body: d.body }).blocking).toEqual([]);
    const report = reviewEditorialStandards({
      title: d.title,
      excerpt: d.excerpt,
      body: d.body,
      imageUrl: "https://mwenendoafrica.business/api/public/news-image/x",
      contentType: "listicle",
      category: d.category,
      section: "growth",
      subsection: null,
      sectors: ["economy"],
    });
    expect(
      report.checks
        .filter((c) => !c.ok && c.level === "blocking" && c.id !== "taxonomy")
        .map((c) => c.detail),
    ).toEqual([]);
    expect(d.body).not.toMatch(/\d\.\d{3,}/);
    expect(d.body).not.toContain("—");
  });

  it("prints shilling measures as shillings and warns when the source has no address", () => {
    expect(listicleValue(1_290_000, "number", "Annual net profit, KSh")).toBe("KSh 1.29M");
    expect(listicleValue(1_290_000, "number", "Total population")).toBe("1,290,000");
    const d = draftMarketListicle(
      marketProjectSchema.parse({
        ...small,
        dataset: { ...small.dataset, sourceUrl: "https://mwenendoafrica.business" },
      }),
    );
    expect(d.issues[0]).toContain("no web address for its source");
  });
});
