import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase/env.server", () => ({
  hasFirestoreAdmin: () => false,
  isFallbackDb: () => true,
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown) => data;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => async (data: unknown) =>
        fn({
          data: validate(data),
          context: {
            userId: "admin-mwenendo",
            claims: { email: "mwenendo360@gmail.com" },
            db: null,
          },
        }),
    };
    return chain;
  },
}));

vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));

import { clearDraftColumn, loadBoard, moveCard } from "./board.server";
import { resetFallbackCommandCentreForTest } from "./commandcentre.functions";

describe("Draft column Clear all backlog action", () => {
  beforeEach(() => {
    resetFallbackCommandCentreForTest();
  });

  it("clears both Draft articles and Draft-stage pipeline leads while keeping later stages untouched", async () => {
    const before = await loadBoard("admin-mwenendo", "editor", false);
    const initialDraftCount = before.columns.draft.total;
    expect(initialDraftCount).toBeGreaterThan(0);

    // Move one draft into In work so we can verify Clear all does not touch In work/Published.
    const firstDraftPost = before.columns.draft.cards.find((c) => c.kind !== "lead");
    expect(firstDraftPost).toBeDefined();
    await moveCard("admin-mwenendo", "editor", firstDraftPost!.id, "in_work");

    const beforeClear = await loadBoard("admin-mwenendo", "editor", false);
    expect(beforeClear.columns.in_work.total).toBeGreaterThan(0);
    const inWorkBefore = beforeClear.columns.in_work.total;
    const publishedBefore = beforeClear.columns.published.total;

    const cleared = await clearDraftColumn("admin-mwenendo", "editor", false);
    expect(cleared.ok).toBe(true);
    expect(cleared.cleared).toBeGreaterThan(0);

    const after = await loadBoard("admin-mwenendo", "editor", false);
    expect(after.columns.draft.total).toBe(0);
    expect(after.columns.draft.cards).toHaveLength(0);
    expect(after.columns.in_work.total).toBe(inWorkBefore);
    expect(after.columns.published.total).toBe(publishedBefore);
  });
});
