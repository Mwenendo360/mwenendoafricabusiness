import { describe, expect, it } from "vitest";
import { isBannedFeedUrl } from "./banned-sources";

describe("banned feed sources", () => {
  it("rejects Kenyans.co.ke while allowing explicitly requested PDF sources", () => {
    expect(isBannedFeedUrl("https://www.kenyans.co.ke/news/1")).toBe(true);
    expect(isBannedFeedUrl("https://www.the-star.co.ke/news/x")).toBe(false);
    expect(isBannedFeedUrl("https://www.tuko.co.ke/a")).toBe(false);
    expect(isBannedFeedUrl("https://www.standardmedia.co.ke/business/1")).toBe(false);
  });
  it("keeps primary sources", () => {
    expect(isBannedFeedUrl("https://www.president.go.ke/speech")).toBe(false);
    expect(isBannedFeedUrl("https://www.treasury.go.ke/x")).toBe(false);
  });
});
