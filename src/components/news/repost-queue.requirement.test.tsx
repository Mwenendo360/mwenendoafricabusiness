// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => ({
  listSocialQueue: vi.fn(),
  queuePostAction: vi.fn(async () => ({ ok: true })),
  setQueueControlMode: vi.fn(),
}));
vi.mock("@/lib/newsroom/commandcentre.functions", () => ({
  deleteAutoPostItem: vi.fn(),
  sendAutoPostItemNow: vi.fn(),
}));
vi.mock("@/lib/newsroom/video-posts.functions", () => ({
  clearQueueVideo: vi.fn(),
  publishQueueVideo: vi.fn(),
}));
vi.mock("@/lib/newsroom/reposts.functions", () => ({
  createRepostSchedule: vi.fn(async () => ({ ok: true, id: "schedule-one" })),
  listRepostSchedules: vi.fn(),
  updateRepostSchedule: vi.fn(async () => ({ ok: true })),
}));
vi.mock("./FacebookPostEditor", () => ({ FacebookPostEditor: () => null }));
vi.mock("./DataCardEditor", () => ({ DataCardEditor: () => null }));
vi.mock("./ReelVideoPreview", () => ({ ReelVideoPreview: () => null }));
import { SocialPublishingQueue } from "./SocialPublishingQueue";
import { createRepostSchedule, updateRepostSchedule } from "@/lib/newsroom/reposts.functions";
import { queuePostAction, type SocialQueueRow } from "@/lib/newsroom/social-control.functions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function open(status: "published" | "pending", schedules: unknown[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const out = status === "published";
  const row = {
    id: "picture-one",
    post_id: "story-one",
    platform: "facebook",
    post_kind: "picture",
    headline: "Tea Exports Rise 12% As Mombasa Auction Prices Recover",
    image_text: "Tea Exports Rise 12% As Mombasa Auction Prices Recover",
    text: "Tea exports rose 12% in October.",
    status,
    approval_state: out ? "approved" : "pending",
    control_mode: "auto",
    image_url: "https://example.com/card.webp",
    card_spec: { photoUrl: "https://example.com/tea.jpg" },
    published_at: out ? "2026-11-28T07:00:00Z" : null,
    created_at: "2026-11-28T06:00:00Z",
    locked_fields: [],
  } as unknown as SocialQueueRow;
  client.setQueryData(["social-queue", "picture", "all", "all"], { rows: [row] });
  client.setQueryData(["newsroom-repost-schedules"], {
    schedules,
    runs: [],
    articles: [],
    error: null,
  });
  render(
    <QueryClientProvider client={client}>
      <SocialPublishingQueue onPatch={() => {}} />
    </QueryClientProvider>,
  );
  if (out) fireEvent.click(screen.getByRole("button", { name: /^Published/ }));
}

describe("A published post can be set to go out again daily, weekly, bi-weekly, monthly, bi-monthly, yearly or on custom timing", () => {
  it("An editor rescheduling a published post from the queue saves a weekly repeat schedule for that post", async () => {
    open("published");
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    fireEvent.change(screen.getByLabelText("Repeat"), { target: { value: "weekly" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(createRepostSchedule).toHaveBeenCalled());
    const sent = vi.mocked(createRepostSchedule).mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(sent.data).toMatchObject({
      postId: "story-one",
      postKind: "picture",
      frequency: "weekly",
      platforms: ["facebook"],
    });
    expect(queuePostAction).not.toHaveBeenCalled();
  });
  it("An editor rescheduling a published post from the queue for one date saves that single date", async () => {
    open("published");
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    fireEvent.change(screen.getByLabelText("Goes out again on"), {
      target: { value: "2027-01-15T09:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(createRepostSchedule).toHaveBeenCalled());
    const sent = vi.mocked(createRepostSchedule).mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(sent.data).toMatchObject({
      frequency: "custom",
      runDates: [new Date("2027-01-15T09:30").toISOString()],
    });
  });
  it("An editor sees in the queue that a published post repeats every two months", () => {
    open("published", [
      {
        id: "schedule-one",
        post_id: "story-one",
        post_kind: "picture",
        status: "active",
        frequency: "bimonthly",
        custom_every: null,
        custom_unit: null,
        run_dates: null,
        next_run_at: "2027-01-28T07:00:00Z",
      },
    ]);
    expect(screen.getByText(/Goes out again: every two months/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change schedule" })).toBeTruthy();
  });
  it("An editor pressing Stop on a published post that repeats cancels its repeat schedule", async () => {
    open("published", [
      {
        id: "schedule-one",
        post_id: "story-one",
        post_kind: "picture",
        status: "active",
        frequency: "weekly",
        custom_every: null,
        custom_unit: null,
        run_dates: null,
        next_run_at: "2027-01-28T07:00:00Z",
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(updateRepostSchedule).toHaveBeenCalledWith({
        data: { id: "schedule-one", status: "cancelled" },
      }),
    );
  });
  it("An editor moving a post that has not gone out yet changes its time without creating a repeat schedule", async () => {
    open("pending");
    fireEvent.change(screen.getByLabelText("New date and time"), {
      target: { value: "2027-01-15T09:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(queuePostAction).toHaveBeenCalled());
    const sent = vi.mocked(queuePostAction).mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(sent.data).toMatchObject({
      id: "picture-one",
      action: "reschedule",
      scheduled_at: new Date("2027-01-15T09:30").toISOString(),
    });
    expect(createRepostSchedule).not.toHaveBeenCalled();
  });
});
