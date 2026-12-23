import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  advertisingAllowed,
  CONSENT_NOTICES,
  parseTraceRegion,
  readConsent,
  requiresConsent,
  saveConsent,
} from "./ad-consent";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    crypto: { randomUUID: () => "test-visitor" },
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal(
    "CustomEvent",
    class {
      constructor(public type: string) {}
    },
  );
});

describe("advertising consent safeguards", () => {
  it("retains the accepted notice and date when advertising consent is withdrawn", () => {
    saveConsent("granted", "GB");
    const accepted = readConsent();
    saveConsent("denied", "GB");
    const history = JSON.parse(storage.get("mwenendo_ad_consent") ?? "{}");
    expect(history.choices).toHaveLength(2);
    expect(history.choices[0]).toEqual(accepted);
    expect(history.choices[0].noticeText).toBe(CONSENT_NOTICES["2026-10-30"]);
    expect(history.choices[0].visitorId).toBe(history.choices[1].visitorId);
    expect(readConsent()?.advertising).toBe("denied");
    expect(advertisingAllowed("KE")).toBe(false);
  });
  it("preserves legacy acceptance when migrating to consent history", () => {
    const legacy = {
      advertising: "granted",
      at: "2026-10-24T05:00:00Z",
      notice: "2026-10-24",
      region: "GB",
    };
    storage.set("mwenendo_ad_consent", JSON.stringify(legacy));
    expect(readConsent()).toEqual(legacy);
    saveConsent("denied", "GB");
    const history = JSON.parse(storage.get("mwenendo_ad_consent") ?? "{}");
    expect(history.choices[0].at).toBe("2026-10-24T05:00:00Z");
    expect(history.choices[0].noticeText).toBe(CONSENT_NOTICES["2026-10-24"]);
  });
  it("accepts geography only when the trace host matches this website", () => {
    expect(parseTraceRegion("h=mwenendo.news\nloc=KE\n", "mwenendo.news")).toBe("KE");
    expect(parseTraceRegion("h=proxy.example\nloc=KE\n", "mwenendo.news")).toBe("");
    expect(parseTraceRegion("loc=KE\n", "mwenendo.news")).toBe("");
  });
  it("requires consent for EEA, UK, Switzerland and unresolved regions", () => {
    for (const region of ["DE", "GB", "CH", "", "XX", "T1"]) {
      expect(requiresConsent(region)).toBe(true);
      expect(advertisingAllowed(region)).toBe(false);
    }
    expect(advertisingAllowed("KE")).toBe(true);
  });
  it("never treats malformed stored data as advertising acceptance", () => {
    storage.set("mwenendo_ad_consent", JSON.stringify({ advertising: "granted" }));
    expect(readConsent()).toBeNull();
    expect(advertisingAllowed("GB")).toBe(false);
  });
});
