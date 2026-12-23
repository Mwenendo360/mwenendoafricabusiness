import { describe, expect, it } from "vitest";
import {
  podcastTitleIssue,
  punchyLength,
  quickPodcastTitle,
  tidyPodcastTitle,
} from "./podcast-title";

const HEADLINE =
  "Kenya's EPRA Leaves Fuel Pump Prices Unchanged for the Third Consecutive Month as Shilling Holds";

describe("podcast episode title", () => {
  it("cuts a long headline down to a short line instead of copying it", () => {
    const title = quickPodcastTitle(HEADLINE);
    expect(punchyLength(title)).toBe(true);
    expect(title).not.toBe(HEADLINE);
    expect(title.startsWith("Kenya's EPRA Leaves Fuel")).toBe(true);
  });
  it("never ends the short line on a linking word", () => {
    expect(
      quickPodcastTitle(
        "Safaricom Profit Rises to KSh 69.80B as M-Pesa Revenue Climbs Again in the Half Year",
      ),
    ).toBe("Safaricom Profit Rises to KSh 69.80B");
  });
  it("uses the headline's own hook rather than an idea cut off half way", () => {
    expect(
      quickPodcastTitle("A KSh5.79B Payout: Kenya Pipeline Shareholders Approve First Dividend"),
    ).toBe("A KSh5.79B Payout");
  });
  it("keeps a headline that is already short", () => {
    expect(quickPodcastTitle("Fuel Prices Hold Steady")).toBe("Fuel Prices Hold Steady");
  });
  it("accepts a short fresh line from the title writer", () => {
    expect(podcastTitleIssue("The Fuel Price Freeze", HEADLINE)).toBeNull();
  });
  it("refuses a written title that is too long", () => {
    expect(
      podcastTitleIssue(
        "The Reason Kenya's Fuel Pump Prices Have Refused to Move This Month",
        HEADLINE,
      ),
    ).toContain("too long");
  });
  it("refuses a written title that opens on a question word", () => {
    expect(podcastTitleIssue("Why Fuel Prices Won't Budge", HEADLINE)).toContain("question word");
  });
  it("refuses a written title that is the headline cut short", () => {
    expect(podcastTitleIssue("EPRA Leaves Fuel Pump Prices Unchanged", HEADLINE)).toContain(
      "copies",
    );
  });
  it("refuses a written title with a figure the story does not give", () => {
    expect(
      podcastTitleIssue("Fuel Frozen at KSh 250", HEADLINE, "Petrol stays at KSh 184.52 a litre."),
    ).toContain("250");
  });
  it("tidies quotation marks, the em dash and a closing full stop", () => {
    expect(tidyPodcastTitle("“Fuel \u2014 Frozen.”")).toBe("Fuel, Frozen");
  });
});
