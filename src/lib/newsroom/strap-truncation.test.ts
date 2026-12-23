import { describe, expect, it } from "vitest";
import { stripsWords } from "./image-text.server";

describe("picture post strap truncation gate", () => {
  it("flags a strap that lost words when fitted to the card", () => {
    expect(
      stripsWords(
        "Safaricom Raises M-Pesa Fees for Small Traders Across Kenya",
        "Safaricom Raises M-Pesa Fees",
      ),
    ).toBe(true);
  });
  it("passes a strap that kept every word", () => {
    expect(stripsWords("Safaricom Raises M-Pesa Fees.", "Safaricom Raises M-Pesa Fees")).toBe(
      false,
    );
  });
});
