import { describe, it, expect } from "vitest";
import { cardCountryLabel } from "./news-geography";

const footnote =
  "Conversions use the Central Bank of Kenya's indicative rates of KSh 129.96 per dollar.";

describe("picture post country label", () => {
  it("labels a South African company story South Africa, not Kenya", () => {
    expect(
      cardCountryLabel({
        title: "Yoco Lands KSh 13B Credit Line",
        body: `${footnote}\n\nSouth African payments company Yoco raised money.`,
      }),
    ).toBe("South Africa");
  });
  it("never labels Kenya from the currency footnote alone", () => {
    expect(cardCountryLabel({ title: "Global Fund Raises KSh 2B", body: footnote })).toBe(
      "World News",
    );
  });
  it("uses World News when the headline names several countries", () => {
    expect(cardCountryLabel({ title: "Nigeria and Ghana Agree Trade Deal" })).toBe("World News");
  });
  it("keeps Kenya for Kenyan stories", () => {
    expect(cardCountryLabel({ title: "Safaricom Raises M-Pesa Limits in Nairobi" })).toBe("Kenya");
  });
});
