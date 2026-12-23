import { describe, it, expect } from "vitest";
import { classifyRevision } from "./revision-outcome";

describe("classifyRevision", () => {
  it("assisted hold: live fields reverted means pending_approval, never published", () => {
    const r = classifyRevision({
      parentStatus: "published",
      patch: { body: "new body", excerpt: "new" },
      saved: { status: "published", body: "old body", excerpt: "old" },
    });
    expect(r.revisionStatus).toBe("pending_approval");
    expect(r.liveChanged).toBe(false);
    expect(r.heldFields).toEqual(["excerpt", "body"]);
  });
  it("autonomous: saved fields match the patch means published", () => {
    const r = classifyRevision({
      parentStatus: "published",
      patch: { body: "new body" },
      saved: { status: "published", body: "new body" },
    });
    expect(r.revisionStatus).toBe("published");
    expect(r.liveChanged).toBe(true);
  });
  it("a partially held revision is still pending_approval", () => {
    const r = classifyRevision({
      parentStatus: "published",
      patch: { title: "T", body: "new" },
      saved: { title: "T", body: "old" },
    });
    expect(r.revisionStatus).toBe("pending_approval");
  });
  it("draft parent is saved but not reported as published", () => {
    const r = classifyRevision({
      parentStatus: "draft",
      patch: { body: "x" },
      saved: { body: "x" },
    });
    expect(r.revisionStatus).toBe("saved_unpublished");
    expect(r.liveChanged).toBe(false);
  });
});
