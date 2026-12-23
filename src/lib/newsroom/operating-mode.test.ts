import { describe, it, expect } from "vitest";
import { DEFAULT_CONFIG, mergeConfig } from "./config";
import {
  operatingModeStatus,
  approvalFingerprint,
  approvalStillValid,
  manualExceptionRestriction,
} from "./operating-mode";

describe("operating mode", () => {
  it("defaults to autonomous", () => {
    expect(operatingModeStatus(mergeConfig({})).mode).toBe("autonomous");
  });
  it("is fully autonomous with default settings", () => {
    expect(operatingModeStatus(DEFAULT_CONFIG).fullyAutonomous).toBe(true);
  });
  it("is not shown as fully autonomous when Social Review is required", () => {
    const s = operatingModeStatus(mergeConfig({ autopost: { require_social_review: true } }));
    expect(s.fullyAutonomous).toBe(false);
    expect(s.restrictions.map((r) => r.key)).toContain("autopost.require_social_review");
  });
  it("flags auto publish off", () => {
    const s = operatingModeStatus(
      mergeConfig({ publishing: { ...DEFAULT_CONFIG.publishing, auto_publish: false } }),
    );
    expect(s.restrictions.map((r) => r.key)).toContain("publishing.auto_publish");
  });
  it("flags manual queue rows", () => {
    expect(operatingModeStatus(DEFAULT_CONFIG, manualExceptionRestriction(3)).fullyAutonomous).toBe(
      false,
    );
  });
  it("assisted mode is never fully autonomous", () => {
    expect(operatingModeStatus(mergeConfig({ operating_mode: "assisted" })).fullyAutonomous).toBe(
      false,
    );
  });
});

describe("exact-version approval", () => {
  const base = {
    text: "EPRA cuts fuel prices",
    imageUrl: "a.jpg",
    platform: "x",
    destination: "@Mwenendo360",
  };
  it("stays valid for the identical version", async () => {
    expect(await approvalStillValid(await approvalFingerprint(base), base)).toBe(true);
  });
  it("is invalidated by a text edit", async () => {
    const fp = await approvalFingerprint(base);
    expect(await approvalStillValid(fp, { ...base, text: "EPRA raises fuel prices" })).toBe(false);
  });
  it("is invalidated by an image change", async () => {
    const fp = await approvalFingerprint(base);
    expect(await approvalStillValid(fp, { ...base, imageUrl: "b.jpg" })).toBe(false);
  });
  it("is invalidated by a platform change", async () => {
    const fp = await approvalFingerprint(base);
    expect(await approvalStillValid(fp, { ...base, platform: "facebook" })).toBe(false);
  });
});

import { assistedReleaseAllowed } from "./operating-mode";
describe("assisted social release", () => {
  it("autonomous mode never requires a human stamp", () => {
    expect(
      assistedReleaseAllowed(
        { operating_mode: "autonomous" },
        { approval_state: "approved", approved_fingerprint: null },
      ),
    ).toBe(true);
  });
  it("assisted mode holds rows without an editor stamp", () => {
    expect(
      assistedReleaseAllowed(
        { operating_mode: "assisted" },
        { approval_state: "approved", approved_fingerprint: null },
      ),
    ).toBe(false);
    expect(
      assistedReleaseAllowed(
        { operating_mode: "assisted" },
        { approval_state: "pending", approved_fingerprint: "x" },
      ),
    ).toBe(false);
  });
  it("assisted mode releases an editor-stamped current version", () => {
    expect(
      assistedReleaseAllowed(
        { operating_mode: "assisted" },
        { approval_state: "approved", approved_fingerprint: "abc" },
      ),
    ).toBe(true);
  });
});
