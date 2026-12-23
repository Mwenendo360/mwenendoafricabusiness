import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AFRICAN_GDP } from "./market-race";
import { flagCode } from "./market-flags";

describe("Country flags on animated market charts", () => {
  it("Finds a flag picture for every economy in the African GDP dataset", () => {
    const countries = [...new Set(AFRICAN_GDP.rows.map((r) => r.country))];
    const missing = countries.filter((c) => {
      const code = flagCode(c);
      return !code || !existsSync(`public/flags/${code}.svg`);
    });
    expect(missing).toEqual([]);
    expect(new Set(countries.map(flagCode)).size).toBe(countries.length);
  });
  it("Tells the two Congos apart and reads names as sources write them", () => {
    expect(flagCode("DR Congo")).toBe("cd");
    expect(flagCode("Republic of Congo")).toBe("cg");
    expect(flagCode("Côte d’Ivoire")).toBe("ci");
    expect(flagCode("The Gambia")).toBe("gm");
    expect(flagCode("Kenya")).toBe("ke");
    expect(flagCode("United States")).toBe("us");
  });
  it("Leaves a company or an unknown name without a flag", () => {
    expect(flagCode("Safaricom")).toBeNull();
    expect(flagCode("")).toBeNull();
  });
});
