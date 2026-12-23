import { describe, expect, it } from "vitest";
import { checkOriginality } from "./originality-guard";

const source =
  "The Central Bank of Kenya on Tuesday lowered its benchmark lending rate by twenty five basis points to nine point two five percent citing easing inflation and a stable shilling against the dollar over the past quarter while warning of risks from global oil prices and tighter financing conditions for frontier markets in the coming months.";

describe("originality guard", () => {
  it("refuses an article copied from its source", () => {
    expect(
      checkOriginality(source, [{ label: "cbk.go.ke", text: source }]).violations.length,
    ).toBeGreaterThan(0);
  });
  it("allows the same wording inside quotation marks", () => {
    const quoted = `Governor Kamau Thugge said: "${source}" Lenders are expected to review loan pricing within weeks as households wait for cheaper credit.`;
    expect(checkOriginality(quoted, [{ label: "cbk.go.ke", text: source }]).violations).toEqual([]);
  });
  it("passes original wording", () => {
    const own =
      "Borrowers in Kenya could see cheaper loans after the regulator trimmed its key rate, with banks now under pressure to pass the cut on to households and small firms quickly.";
    expect(checkOriginality(own, [{ label: "cbk.go.ke", text: source }]).violations).toEqual([]);
  });
});
