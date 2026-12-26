import { describe, expect, it } from "vitest";
import {
  isRunnableLead,
  requeuePrepOrForward,
  selectableLeadStatuses,
} from "./pipeline.server";

describe("prepare backlog safeguards", () => {
  describe("isRunnableLead", () => {
    it("treats documents missing needs_review or attempts as runnable", () => {
      expect(isRunnableLead({})).toBe(true);
      expect(isRunnableLead({ needs_review: null, attempts: null })).toBe(true);
      expect(isRunnableLead({ needs_review: false, attempts: 0 })).toBe(true);
      expect(isRunnableLead({ needs_review: false, attempts: 2 })).toBe(true);
    });

    it("excludes leads flagged for review or at/above retry ceiling", () => {
      expect(isRunnableLead({ needs_review: true, attempts: 0 })).toBe(false);
      expect(isRunnableLead({ needs_review: false, attempts: 3 })).toBe(false);
      expect(isRunnableLead({ needs_review: false, attempts: 4 })).toBe(false);
    });
  });

  describe("requeuePrepOrForward", () => {
    it("returns interrupted preparation stages back to shortlisted", () => {
      expect(requeuePrepOrForward("researching")).toBe("shortlisted");
      expect(requeuePrepOrForward("fact_checking")).toBe("shortlisted");
    });

    it("keeps writing and downstream stages strictly forward-only", () => {
      expect(requeuePrepOrForward("writing")).toBe("writing");
      expect(requeuePrepOrForward("scored")).toBe("writing");
      expect(requeuePrepOrForward("written")).toBe("writing");
      expect(requeuePrepOrForward("publishing")).toBe("writing");
    });
  });

  describe("selectableLeadStatuses", () => {
    it("keeps discovery and preparation intake selectable in agent mode without re-picking writing", () => {
      const statuses = selectableLeadStatuses({ writer_mode: "agent" });
      expect(statuses).toEqual(["discovered", "shortlisted", "scored"]);
      expect(statuses).not.toContain("writing");
    });
  });
});
