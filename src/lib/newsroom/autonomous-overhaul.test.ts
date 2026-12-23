import { describe, expect, it } from "vitest";
import { formatNairobiDateTime, formatNairobiTime } from "./time";
import { DAILY_REQUIRED_FORMATS, maxFreshnessHoursFor } from "./config";
import { checkStructure } from "./structure-guard";
import { normaliseHeadlineKeepWords } from "./overlay-fit";
import { composeFullFramePreview } from "./collage";

describe("Mwenendo News Desk overhaul invariants", () => {
  it("formats timestamps in 12-hour Nairobi time (EAT)", () => {
    // 2026-12-01T11:30:00Z == 2:30 pm EAT (UTC+3)
    const time = formatNairobiTime("2026-12-01T11:30:00Z");
    const dateTime = formatNairobiDateTime("2026-12-01T11:30:00Z");
    expect(time).toMatch(/2:30\s*(?:pm|p\.m\.|PM)/i);
    expect(time).toContain("EAT");
    expect(dateTime).toContain("EAT");
  });

  it("enforces <12h freshness for markets/economy/business and <=24h for general current affairs", () => {
    expect(maxFreshnessHoursFor("african-markets")).toBe(12);
    expect(maxFreshnessHoursFor("african-economy")).toBe(12);
    expect(maxFreshnessHoursFor("african-business")).toBe(12);
    expect(maxFreshnessHoursFor("african-entrepreneurs")).toBe(12);
    expect(maxFreshnessHoursFor("african-billionaires")).toBe(12);
    expect(maxFreshnessHoursFor("african-current-affairs")).toBe(24);
    expect(DAILY_REQUIRED_FORMATS).toEqual(["explainer", "opinion", "editorial", "analysis"]);
  });

  it("blocks banned AI cliché phrasing and intro source citations while allowing paragraph-2 attribution", () => {
    const badIntro = [
      "According to CBK, inflation eased to 4.1% after food costs dropped.",
      "",
      "The figure matters because household food budgets remain tight across Nairobi.",
    ].join("\n");
    const badIssues = checkStructure({ body: badIntro });
    expect(
      badIssues.holding.some((msg) =>
        /Opening intro cites a source|second paragraph onward/i.test(msg),
      ),
    ).toBe(true);
    expect(badIssues.holding.some((msg) => /canned AI|matters because/i.test(msg))).toBe(true);

    const goodBody = [
      "Borrowing costs for small businesses are shifting as consumer prices cool across major towns.",
      "",
      "Data published by the Kenya National Bureau of Statistics shows inflation eased to 4.1% this month following lower maize prices.",
    ].join("\n");
    const cleanIssues = checkStructure({ body: goodBody });
    expect(
      cleanIssues.holding.some((msg) =>
        /Opening intro cites a source|second paragraph onward/i.test(msg),
      ),
    ).toBe(false);
    expect(cleanIssues.holding.some((msg) => /canned AI|matters because/i.test(msg))).toBe(false);
  });

  it("never truncates headlines with an ellipsis", () => {
    const headline =
      "Safaricom Expands M-Pesa Merchant Credit Across East Africa Ahead of Quarter Close";
    const normalised = normaliseHeadlineKeepWords(headline);
    expect(normalised).toBe(headline);
    expect(normalised.endsWith("...")).toBe(false);
  });

  it("places the Mwenendo brand mark on the TOP RIGHT of article preview visuals", () => {
    const photoPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const logoPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const b64 = composeFullFramePreview({
      imageBase64: photoPngBase64,
      logoBase64: logoPngBase64,
      width: 1600,
      height: 900,
    });
    expect(b64).toBeTruthy();
    const svg = Buffer.from(b64!, "base64").toString("utf8");
    expect(svg).toContain('data-mwenendo-logo-count="1"');
    const escapedLogo = logoPngBase64.replace(/[+/=]/g, "\\$&");
    const match = new RegExp(
      `<image href="data:image/png;base64,${escapedLogo}" x="(\\d+)" y="(\\d+)"`,
    ).exec(svg);
    expect(match).toBeTruthy();
    expect(Number(match![1])).toBeGreaterThan(1300);
    expect(Number(match![2])).toBeLessThan(120);
  });
});
