// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardCard, BoardData } from "@/lib/newsroom/board.server";

const mockBoard: BoardData = {
  role: "editor",
  activeLeadCount: 1,
  columns: {
    draft: {
      total: 1,
      cards: [
        {
          id: "post-draft-1",
          title: "Draft Story",
          slug: null,
          status: "draft",
          desk_stage: "draft",
          priority: 1,
          author_name: "Writer",
          category: "african-business",
          mine: true,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: null,
          kind: "post",
        },
      ],
    },
    in_work: {
      total: 1,
      cards: [
        {
          id: "post-work-1",
          title: "In Work Story",
          slug: null,
          status: "draft",
          desk_stage: "in_work",
          priority: 1,
          author_name: "Writer",
          category: "african-business",
          mine: true,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: null,
          kind: "post",
        },
      ],
    },
    ready: {
      total: 2,
      cards: [
        {
          id: "post-ready-1",
          title: "Ready Story",
          slug: null,
          status: "review",
          desk_stage: "ready",
          priority: 1,
          author_name: "Writer",
          category: "african-business",
          mine: true,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: null,
          kind: "post",
        },
        {
          id: "lead-ready-1",
          title: "Ready Pipeline Lead",
          slug: null,
          status: "needs_review",
          desk_stage: "ready",
          priority: 1,
          author_name: "Pipeline",
          category: "african-markets",
          mine: false,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: null,
          kind: "lead",
          lead_status: "needs_review",
          needs_review: true,
        } satisfies BoardCard,
      ],
    },
    scheduled: {
      total: 1,
      cards: [
        {
          id: "post-sched-1",
          title: "Scheduled Story",
          slug: null,
          status: "scheduled",
          desk_stage: "ready",
          priority: 1,
          author_name: "Editor",
          category: "african-business",
          mine: true,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: "2026-12-22T09:00:00.000Z",
          kind: "post",
        },
      ],
    },
    published: {
      total: 1,
      cards: [
        {
          id: "post-pub-1",
          title: "Published Story",
          slug: "published-story",
          status: "published",
          desk_stage: "published",
          priority: 1,
          author_name: "Editor",
          category: "african-business",
          mine: true,
          updated_at: "2026-12-20T09:00:00.000Z",
          published_at: "2026-12-20T09:00:00.000Z",
          kind: "post",
        },
      ],
    },
  },
};

const mocks = vi.hoisted(() => ({
  getBoard: vi.fn(),
  moveBoardCard: vi.fn(),
  clearBoardColumn: vi.fn(),
  removeBoardDraft: vi.fn(),
  recallBoardArticle: vi.fn(),
  writeLeadWithAiNow: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: (...args: unknown[]) => unknown) => fn,
}));

vi.mock("@/lib/newsroom/board.functions", () => ({
  getBoard: mocks.getBoard,
  moveBoardCard: mocks.moveBoardCard,
  clearBoardColumn: mocks.clearBoardColumn,
  removeBoardDraft: mocks.removeBoardDraft,
  recallBoardArticle: mocks.recallBoardArticle,
}));

vi.mock("@/lib/newsroom/commandcentre.functions", () => ({
  writeLeadWithAiNow: mocks.writeLeadWithAiNow,
}));

vi.mock("@/components/news/PendingEdits", () => ({
  PendingEditBadge: () => null,
  PendingEditsNotice: () => null,
}));

import { EditorialBoard } from "./EditorialBoard";

function renderBoard(role: "editor" | "writer") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <EditorialBoard role={role} />
    </QueryClientProvider>,
  );
}

describe("EditorialBoard return-to-previous-stage and Clear all controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBoard.mockResolvedValue(mockBoard);
    mocks.moveBoardCard.mockResolvedValue({ ok: true, column: "in_work" });
    mocks.clearBoardColumn.mockResolvedValue({ ok: true, cleared: 1 });
  });

  afterEach(cleanup);

  it("shows return controls from Scheduled back to Draft, Recall on Published, and Clear all for Draft/In work/Ready/Scheduled", async () => {
    renderBoard("editor");

    const scheduled = within(await screen.findByRole("group", { name: "Scheduled column" }));
    const ready = within(screen.getByRole("group", { name: "Ready column" }));
    const inWork = within(screen.getByRole("group", { name: "In work column" }));
    const draft = within(screen.getByRole("group", { name: "Draft column" }));
    const published = within(screen.getByRole("group", { name: "Published column" }));

    // Clear all buttons exist for Draft, In work, Ready, and Scheduled — never Published
    expect(draft.getByRole("button", { name: "Clear all Draft items" })).toBeTruthy();
    expect(inWork.getByRole("button", { name: "Clear all In work items" })).toBeTruthy();
    expect(ready.getByRole("button", { name: "Clear all Ready items" })).toBeTruthy();
    expect(scheduled.getByRole("button", { name: "Clear all Scheduled items" })).toBeTruthy();
    expect(published.queryByRole("button", { name: /Clear all/i })).toBeNull();

    // Return-to-previous-stage actions
    fireEvent.click(scheduled.getByRole("button", { name: "Return to ready" }));
    await waitFor(() =>
      expect(mocks.moveBoardCard).toHaveBeenCalledWith({
        data: { id: "post-sched-1", to: "ready", kind: "post" },
      }),
    );

    const readyButtons = ready.getAllByRole("button", { name: "Return to in work" });
    expect(readyButtons).toHaveLength(2); // article + pipeline lead
    fireEvent.click(readyButtons[0]!);
    await waitFor(() =>
      expect(mocks.moveBoardCard).toHaveBeenCalledWith({
        data: { id: "post-ready-1", to: "in_work", kind: "post" },
      }),
    );
    fireEvent.click(readyButtons[1]!);
    await waitFor(() =>
      expect(mocks.moveBoardCard).toHaveBeenCalledWith({
        data: { id: "lead-ready-1", to: "in_work", kind: "lead" },
      }),
    );

    fireEvent.click(inWork.getByRole("button", { name: "Return to draft" }));
    await waitFor(() =>
      expect(mocks.moveBoardCard).toHaveBeenCalledWith({
        data: { id: "post-work-1", to: "draft", kind: "post" },
      }),
    );

    // Published shows Recall
    expect(published.getByRole("button", { name: "Recall Published Story" })).toBeTruthy();

    // Confirm Clear all Scheduled invokes clearBoardColumn with stage: "scheduled"
    fireEvent.click(scheduled.getByRole("button", { name: "Clear all Scheduled items" }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear all Scheduled" }));
    await waitFor(() =>
      expect(mocks.clearBoardColumn).toHaveBeenCalledWith({
        data: { stage: "scheduled", onlyMine: false },
      }),
    );
  });

  it("hides editor-only return and Clear all controls from writers", async () => {
    renderBoard("writer");

    const scheduled = within(await screen.findByRole("group", { name: "Scheduled column" }));
    const ready = within(screen.getByRole("group", { name: "Ready column" }));
    const inWork = within(screen.getByRole("group", { name: "In work column" }));

    expect(inWork.getByRole("button", { name: "Return to draft" })).toBeTruthy();
    expect(inWork.getByRole("button", { name: "Clear all In work items" })).toBeTruthy();
    expect(ready.queryByRole("button", { name: "Return to in work" })).toBeNull();
    expect(ready.queryByRole("button", { name: /Clear all/i })).toBeNull();
    expect(scheduled.queryByRole("button", { name: "Return to ready" })).toBeNull();
    expect(scheduled.queryByRole("button", { name: /Clear all/i })).toBeNull();
  });
});
