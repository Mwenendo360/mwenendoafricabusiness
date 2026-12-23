import { describe, it, expect } from "vitest";
import { sectionsFor } from "@/lib/news-taxonomy";
import { SEED_SOURCES } from "./intelligence/registry.seed";
import { isBannedFeedUrl } from "./banned-sources";

describe("Current Affairs sections and sources", () => {
  it("has exactly the nine requested subsections", () => {
    expect(sectionsFor("african-current-affairs").map((s) => s.label)).toEqual([
      "Governance and Policy",
      "Politics",
      "Elections",
      "Parliament",
      "Judiciary and Courts",
      "Education",
      "Health",
      "Environment and Climate",
      "Geopolitics",
    ]);
  });
  it("monitors opposition and LSK channels", () => {
    const names = SEED_SOURCES.map((s) => s.name).join("|");
    for (const n of ["ODM", "Wiper", "Azimio", "Law Society of Kenya"]) expect(names).toContain(n);
  });
  it("never seeds a banned outlet", () => {
    for (const s of SEED_SOURCES) {
      expect(isBannedFeedUrl(s.url)).toBe(false);
      for (const f of s.feeds) expect(isBannedFeedUrl(f.url)).toBe(false);
    }
  });
});
