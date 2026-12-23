import { describe, expect, it } from "vitest";
import {
  AFRICAN_GDP,
  marketCsv,
  marketDatasetSchema,
  marketFrame,
  marketValue,
  marketYears,
  readMarketCsv,
} from "./market-race";

describe("Animated market dataset and frames", () => {
  it("Loads all 26 sourced annual periods and preserves the World Bank observation", () => {
    expect(marketDatasetSchema.safeParse(AFRICAN_GDP).success).toBe(true);
    expect(marketYears(AFRICAN_GDP)).toEqual(Array.from({ length: 26 }, (_, i) => i + 2000));
    const kenya = AFRICAN_GDP.rows.find((r) => r.country === "Kenya" && r.year === 2025);
    expect(kenya?.value).toBeGreaterThan(135_000_000_000);
    expect(kenya?.value).toBeLessThan(136_000_000_000);
  });
  it("Round-trips quoted country names and exact source values", () => {
    const rows = readMarketCsv(marketCsv(AFRICAN_GDP));
    expect(rows.map(({ code: _, ...r }) => r)).toEqual(
      AFRICAN_GDP.rows.map(({ code: _, ...r }) => r),
    );
    expect(
      readMarketCsv('year,country,value\n2000,"Congo, Republic",100\n2001,"Congo, Republic",200')[0]
        ?.country,
    ).toBe("Congo, Republic");
  });
  it("Interpolates value and rank between actual observations and reaches the last year", () => {
    const data = {
      ...AFRICAN_GDP,
      rows: [
        { year: 2000, country: "Kenya", code: "KEN", value: 100 },
        { year: 2001, country: "Kenya", code: "KEN", value: 300 },
        { year: 2000, country: "Ghana", code: "GHA", value: 200 },
        { year: 2001, country: "Ghana", code: "GHA", value: 100 },
      ],
    };
    const half = marketFrame(data, [2000, 2001], 0.5).bars.find((r) => r.country === "Kenya");
    expect(half?.value).toBe(200);
    expect(half?.rank).toBe(0.5);
    expect(marketFrame(data, [2000, 2001], 1).bars[0]?.country).toBe("Kenya");
    expect(marketFrame(data, [2000, 2001], 1).year).toBe(2001);
  });
  it("Excludes missing observations rather than inventing zeroes", () => {
    const data = {
      ...AFRICAN_GDP,
      rows: [
        { year: 2000, country: "Kenya", code: "KEN", value: 100 },
        { year: 2000, country: "Ghana", code: "GHA", value: 200 },
        { year: 2001, country: "Ghana", code: "GHA", value: 300 },
      ],
    };
    expect(marketFrame(data, [2000, 2001], 0.5).bars.map((r) => r.country)).toEqual(["Ghana"]);
    expect(() => readMarketCsv("year,country,value\n2000,Kenya,")).toThrow("omit missing");
  });
  it("Reports duplicate country-year rows and limits display precision", () => {
    const row = { year: 2000, country: "Kenya", code: "KEN", value: 100 };
    expect(
      marketDatasetSchema.safeParse({ ...AFRICAN_GDP, rows: [row, row, { ...row, year: 2001 }] })
        .success,
    ).toBe(false);
    expect(marketValue(451_847_600_000)).toBe("$451.85B");
    expect(marketValue(3_500_000_000)).toBe("$3.5B");
  });
});
