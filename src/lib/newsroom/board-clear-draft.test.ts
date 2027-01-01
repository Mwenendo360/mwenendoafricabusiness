import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/public-news/snapshot.json", () => ({
  default: {
    posts: [
      {
        id: "pub-test-001",
        title: "CBK Holds Benchmark Rate Steady Amid Inflation Moderation",
        slug: "cbk-holds-benchmark-rate-steady",
        category: "african-markets",
        author_name: "Mwenendo",
        published_at: "2026-12-20T09:00:00.000Z",
      },
    ],
  },
}));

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

import {
  clearBoardStage,
  clearDraftColumn,
  loadBoard,
  moveCard,
  recallPublished,
} from "./board.server";
import { resetFallbackCommandCentreForTest } from "./commandcentre.functions";

describe("Board stage clearing and return-to-previous-stage actions", () => {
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

  it("returns articles backward from Ready -> In work -> Draft, recalls Published, and blocks writers from Ready/Scheduled clears", async () => {
    const board = await loadBoard("admin-mwenendo", "editor", false);
    const movablePost =
      board.columns.in_work.cards.find((c) => c.kind !== "lead") ??
      board.columns.draft.cards.find((c) => c.kind !== "lead");
    expect(movablePost).toBeDefined();

    await moveCard("admin-mwenendo", "editor", movablePost!.id, "ready");
    let state = await loadBoard("admin-mwenendo", "editor", false);
    expect(state.columns.ready.cards.some((c) => c.id === movablePost!.id)).toBe(true);

    // Return Ready -> In work
    await moveCard("admin-mwenendo", "editor", movablePost!.id, "in_work");
    state = await loadBoard("admin-mwenendo", "editor", false);
    expect(state.columns.in_work.cards.some((c) => c.id === movablePost!.id)).toBe(true);

    // Return In work -> Draft
    await moveCard("admin-mwenendo", "editor", movablePost!.id, "draft");
    state = await loadBoard("admin-mwenendo", "editor", false);
    expect(state.columns.draft.cards.some((c) => c.id === movablePost!.id)).toBe(true);

    // Published cards must be recalled, never moved directly
    const pubCard = state.columns.published.cards[0];
    expect(pubCard).toBeDefined();
    expect(pubCard?.id).toBe("pub-test-001");
    await expect(moveCard("admin-mwenendo", "editor", pubCard!.id, "draft")).rejects.toThrow(
      /recalled/i,
    );

    await recallPublished("editor", pubCard!.id);
    state = await loadBoard("admin-mwenendo", "editor", false);
    expect(state.columns.draft.cards.some((c) => c.id === pubCard!.id)).toBe(true);
    expect(state.columns.published.cards.some((c) => c.id === pubCard!.id)).toBe(false);

    // Writers cannot clear Ready or Scheduled
    await expect(clearBoardStage("writer-1", "writer", "ready", true)).rejects.toThrow(
      /Only an editor/i,
    );
    await expect(clearBoardStage("writer-1", "writer", "scheduled", true)).rejects.toThrow(
      /Only an editor/i,
    );
  });

  it("clears Ready and In work independently without touching Published", async () => {
    const before = await loadBoard("admin-mwenendo", "editor", false);
    const publishedBefore = before.columns.published.total;
    const inWorkBefore = before.columns.in_work.total;
    const readyBefore = before.columns.ready.total;

    const clearedReady = await clearBoardStage("admin-mwenendo", "editor", "ready", false);
    expect(clearedReady.ok).toBe(true);
    let after = await loadBoard("admin-mwenendo", "editor", false);
    expect(after.columns.ready.total).toBe(0);
    if (readyBefore > 0) expect(clearedReady.cleared).toBeGreaterThan(0);
    expect(after.columns.published.total).toBe(publishedBefore);

    const clearedInWork = await clearBoardStage("admin-mwenendo", "editor", "in_work", false);
    expect(clearedInWork.ok).toBe(true);
    after = await loadBoard("admin-mwenendo", "editor", false);
    expect(after.columns.in_work.total).toBe(0);
    if (inWorkBefore > 0) expect(clearedInWork.cleared).toBeGreaterThan(0);
    expect(after.columns.published.total).toBe(publishedBefore);
  });
});
