import { describe, expect, it } from "vitest";
import { AFRICAN_GDP, marketValue } from "./market-race";
import { marketCues, marketEntrantCues, marketSoundSummary } from "./market-sound";
import { marketProjectSchema } from "./market-social";
import { MARKET_TOPICS, worldBankDataset } from "./market-topics";

const topic = MARKET_TOPICS.find((t) => t.id === "population")!;
const obs = (code: string, year: number, value: number | null) => ({
  countryiso3code: code,
  date: String(year),
  value,
});
const TEN = ["KEN", "NGA", "ZAF", "EGY", "GHA", "ETH", "TZA", "UGA", "MAR", "DZA", "SEN"];

describe("Chart topics fetched from the World Bank", () => {
  it("Keeps reported African figures only and leaves missing ones out", () => {
    const list = [2022, 2023].flatMap((y) =>
      TEN.map((c, i) => obs(c, y, c === "GHA" && y === 2023 ? null : 1000 * (i + 1) + y)),
    );
    const data = worldBankDataset(
      topic,
      [
        { lastupdated: "2026-11-11" },
        [...list, obs("WLD", 2022, 9e9), obs("USA", 2023, 3e8), obs("KEN", 2024, 5)],
      ],
      "2026-12-05",
    );
    expect(data.rows).toHaveLength(21);
    expect(data.rows.some((r) => r.country === "Ghana" && r.year === 2023)).toBe(false);
    expect(new Set(data.rows.map((r) => r.year))).toEqual(new Set([2022, 2023]));
    expect(data.unit).toBe("number");
    expect(data.sourceUpdated).toBe("2026-11-11");
    expect(data.sourceUrl).toBe("https://data.worldbank.org/indicator/SP.POP.TOTL");
  });
  it("Refuses a series too thinly reported to rank", () => {
    expect(() =>
      worldBankDataset(topic, [{}, [obs("KEN", 2022, 1), obs("KEN", 2023, 2)]], "2026-12-05"),
    ).toThrow("Too few");
    expect(() => worldBankDataset(topic, [{ message: "error" }], "2026-12-05")).toThrow(
      "no figures",
    );
  });
  it("Writes counts in full and shares with a per cent sign, to two decimal places", () => {
    expect(marketValue(232_679_478, "number")).toBe("232,679,478");
    expect(marketValue(43.128, "percent")).toBe("43.13%");
    expect(marketValue(451_847_600_000, "usd")).toBe("$451.85B");
  });
});

describe("Chart sound cues", () => {
  const row = (year: number, country: string, value: number) => ({
    year,
    country,
    code: "",
    value,
  });
  const data = {
    ...AFRICAN_GDP,
    rows: [
      row(2000, "Kenya", 3),
      row(2000, "Ghana", 2),
      row(2000, "Togo", 1),
      row(2001, "Kenya", 3),
      row(2001, "Togo", 2),
      row(2001, "Ghana", 1),
      row(2002, "Togo", 5),
      row(2002, "Kenya", 3),
      row(2002, "Ghana", 1),
      row(2003, "Togo", 6),
      row(2003, "Kenya", 4),
      row(2003, "Ghana", 2),
    ],
  };
  it("Ticks at each year, sweeps on an overtake, chimes on a new leader and closes once", () => {
    expect(marketCues(data, [2000, 2001, 2002, 2003], 3, 30)).toEqual([
      { at: 5, kind: "overtake" },
      { at: 10, kind: "year" },
      { at: 15, kind: "lead" },
      { at: 20, kind: "year" },
      { at: 28.6, kind: "finish" },
    ]);
  });
  it("Ignores changes below the ranking shown", () => {
    expect(marketCues(data, [2000, 2001], 1, 10).map((c) => c.kind)).toEqual(["finish"]);
  });
  it("Detects new entrants breaking into the top ranking and summarises all cues", () => {
    const withEntrant = {
      ...AFRICAN_GDP,
      rows: [
        row(2000, "Kenya", 10),
        row(2000, "Ghana", 8),
        row(2000, "Togo", 1),
        row(2001, "Kenya", 10),
        row(2001, "Togo", 9),
        row(2001, "Ghana", 8),
      ],
    };
    const cues = marketCues(withEntrant, [2000, 2001], 2, 10);
    const entrants = marketEntrantCues(withEntrant, [2000, 2001], 2, 10);
    expect(entrants).toEqual([{ at: 6.5, kind: "enter", count: 1 }]);
    expect(marketSoundSummary(cues, entrants)).toEqual({
      years: 0,
      overtakes: 1,
      leads: 0,
      entrants: 1,
    });
  });
  it("Accepts projects both with and without sound style and volume settings", () => {
    const base = {
      dataset: AFRICAN_GDP,
      shape: "wide" as const,
      seconds: 30,
      top: 10 as const,
      fps: 30 as const,
      start: 2000,
      end: 2025,
      sound: true,
    };
    expect(marketProjectSchema.safeParse(base).success).toBe(true);
    const styled = marketProjectSchema.parse({ ...base, soundStyle: "pulse", soundVolume: 0.6 });
    expect(styled.soundStyle).toBe("pulse");
    expect(styled.soundVolume).toBe(0.6);
    expect(marketProjectSchema.safeParse({ ...base, soundVolume: 1.5 }).success).toBe(false);
  });
});
