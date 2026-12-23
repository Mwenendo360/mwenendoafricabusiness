import { describe, it, expect } from "vitest";
import { beaconDue, isBotUserAgent } from "./analytics-filter";

describe("reader telemetry", () => {
  it("reports reading time at 3, 10 and 30 seconds, then every 15", () => {
    const due = Array.from({ length: 61 }, (_, s) => s).filter(beaconDue);
    expect(due).toEqual([3, 10, 15, 30, 45, 60]);
  });

  it("refuses crawlers and scripts but not readers' browsers", () => {
    for (const ua of [
      "",
      "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36 (compatible; Googlebot/2.1)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/147.0.0.0 Safari/537.36",
      "facebookexternalhit/1.1",
    ])
      expect(isBotUserAgent(ua)).toBe(true);
    for (const ua of [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; CUBOT_NOTE_50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 [FBAN/FB4A;FBAV/480.0]",
    ])
      expect(isBotUserAgent(ua)).toBe(false);
  });
});
