import { describe, expect, it } from "vitest";
import { sameStory } from "./story-match";

describe("sameStory", () => {
  it("catches the same GDP release under rewritten headlines", () => {
    expect(
      sameStory(
        {
          title:
            "Kenya's Economy Grows 5.1% in Q2: Power, Telecoms and Finance Outrun Slower Farming",
        },
        { title: "Kenya's Growth Slows to 5.1%: Economy Shrugs Off Iran War Shock and Weak Rains" },
      ),
    ).toBe(true);
  });
  it("catches the same CBK rate hold written two ways", () => {
    expect(
      sameStory(
        { title: "CBK Holds Benchmark Rate at 8.75% as Inflation Eases" },
        { title: "Central Bank of Kenya Keeps Rate at 8.75% for Second Meeting" },
      ),
    ).toBe(true);
  });
  it("treats the same primary source link as the same story", () => {
    expect(
      sameStory(
        {
          title: "Treasury Extends Fuel Relief",
          url: "https://www.treasury.go.ke/press/fuel-vat?x=1",
        },
        {
          title: "Ruto Keeps 8% Fuel VAT for 90 Days",
          url: "https://treasury.go.ke/press/fuel-vat/",
        },
      ),
    ).toBe(true);
  });
  it("keeps different stories that share only a figure", () => {
    expect(
      sameStory(
        { title: "Safaricom Profit Rises 12% on M-Pesa Growth" },
        { title: "Nigeria Inflation Eases to 12% in September" },
      ),
    ).toBe(false);
  });
  it("keeps different stories about the same company", () => {
    expect(
      sameStory(
        { title: "Dangote Breaks Ground on $16B Lamu Refinery" },
        { title: "Uganda Opens Dangote Refinery IPO to Domestic Investors" },
      ),
    ).toBe(false);
  });
});
