// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  list: vi.fn(),
  clear: vi.fn(async () => ({ ok: true, pages: 4 })),
  publish: vi.fn(async () => ({ status: "published", pages: [] })),
  air: vi.fn(async (a: { data: { air_at: string | null } }) => ({ airAt: a.data.air_at })),
  schedule: vi.fn(async () => ({ ok: true, id: "schedule-one" })),
  stop: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/podcast.functions", () => ({
  listPodcastDesk: calls.list,
  clearPodcastEpisode: calls.clear,
  publishPodcastEpisode: calls.publish,
  unpublishPodcastEpisode: vi.fn(),
  deletePodcastEpisode: vi.fn(),
  setPodcastAirTime: calls.air,
}));
vi.mock("@/lib/newsroom/reposts.functions", () => ({
  createRepostSchedule: calls.schedule,
  updateRepostSchedule: calls.stop,
}));
vi.mock("./PodcastStudio", () => ({ PodcastStudio: () => null }));
vi.mock("./ReelVideoPreview", () => ({ ReelVideoPreview: () => null }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { PodcastQueue } from "./PodcastQueue";

const episode = (extra: Record<string, unknown>) => ({
  id: "e1",
  postId: null,
  storyTitle: null,
  title: "Shilling Under Pressure",
  topicNotes: "",
  format: "interview",
  shape: "wide",
  length: "standard",
  speakers: [],
  script: "Amina Host: Welcome.",
  status: "ready",
  videoUrl: "https://media.example/episode.mp4",
  posterUrl: null,
  seconds: 120,
  publishedAt: null,
  updatedAt: "2026-12-04T10:00:00Z",
  cleared: false,
  social: [],
  ...extra,
});
const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PodcastQueue />
    </QueryClientProvider>,
  );
const clearedPages = ["facebook", "twitter", "linkedin", "youtube"].map((platform) => ({
  platform,
  label: platform,
  state: "cleared",
  permalink: null,
  error: null,
}));

afterEach(cleanup);
describe("Podcast episodes are cleared by an editor before they are published to the social pages", () => {
  beforeEach(() => {
    calls.clear.mockClear();
    calls.publish.mockClear();
  });

  it("An editor looking at a finished episode that is waiting for clearance is offered Clear and not Publish now", async () => {
    calls.list.mockResolvedValue({ episodes: [episode({})], characters: [] });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Waiting clearance/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
    await waitFor(() => expect(calls.clear).toHaveBeenCalledWith({ data: { id: "e1" } }));
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(calls.publish).not.toHaveBeenCalled();
  });

  it("An editor looking at a cleared episode is offered Publish now, which publishes that episode", async () => {
    calls.list.mockResolvedValue({
      episodes: [episode({ cleared: true, social: clearedPages })],
      characters: [],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Cleared, awaiting publication/ }));
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(calls.publish).toHaveBeenCalledWith({ data: { id: "e1" } }));
  });
});

describe("An air time is a plan shown on the Mwenendo TV ticker and nothing is posted when it arrives", () => {
  beforeEach(() => {
    calls.air.mockClear();
    calls.publish.mockClear();
  });

  it("An editor setting an air time on a cleared episode saves the time and publishes nothing", async () => {
    calls.list.mockResolvedValue({
      episodes: [episode({ cleared: true, social: clearedPages, airAt: null })],
      characters: [],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Cleared, awaiting publication/ }));
    const soon = new Date(Date.now() + 3 * 60 * 60_000);
    const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 16);
    fireEvent.change(await screen.findByLabelText("Air time"), { target: { value: local } });
    fireEvent.click(screen.getByRole("button", { name: "Set air time" }));
    await waitFor(() => expect(calls.air).toHaveBeenCalledTimes(1));
    expect(calls.air.mock.calls[0]?.[0]).toEqual({
      data: { id: "e1", air_at: new Date(local).toISOString() },
    });
    expect(calls.publish).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Publish now" })).toBeTruthy();
  });

  it("An editor looking at an episode that is not cleared is not offered an air time", async () => {
    calls.list.mockResolvedValue({ episodes: [episode({})], characters: [] });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Waiting clearance/ }));
    await screen.findByRole("button", { name: "Clear" });
    expect(screen.queryByLabelText("Air time")).toBeNull();
  });

  it("An editor cannot set an air time that has already passed", async () => {
    calls.list.mockResolvedValue({
      episodes: [episode({ cleared: true, social: clearedPages, airAt: null })],
      characters: [],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Cleared, awaiting publication/ }));
    fireEvent.change(await screen.findByLabelText("Air time"), {
      target: { value: "2020-01-01T10:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set air time" }));
    expect(calls.air).not.toHaveBeenCalled();
  });
});

describe("A published post can be set to go out again daily, weekly, bi-weekly, monthly, bi-monthly, yearly or on custom timing", () => {
  const livePages = ["facebook", "youtube"].map((platform) => ({
    platform,
    label: platform,
    state: "live",
    permalink: null,
    error: null,
  }));
  beforeEach(() => {
    calls.schedule.mockClear();
    calls.stop.mockClear();
  });

  it("An editor scheduling a published podcast episode saves a weekly repeat for that episode on the pages it reached", async () => {
    calls.list.mockResolvedValue({
      episodes: [episode({ status: "published", cleared: true, social: livePages, repeat: null })],
      characters: [],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Published/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Schedule" }));
    fireEvent.change(await screen.findByLabelText("Repeat"), { target: { value: "weekly" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(calls.schedule).toHaveBeenCalled());
    const sent = (
      calls.schedule.mock.calls as unknown as Array<[{ data: Record<string, unknown> }]>
    )[0]![0];
    expect(sent.data).toMatchObject({
      episodeId: "e1",
      postKind: "video",
      frequency: "weekly",
      platforms: ["facebook", "youtube"],
    });
  });

  it("An editor pressing Stop on a published podcast episode that repeats monthly cancels its repeat schedule", async () => {
    calls.list.mockResolvedValue({
      episodes: [
        episode({
          status: "published",
          cleared: true,
          social: livePages,
          repeat: {
            id: "schedule-one",
            cadence: "Every month",
            nextRunAt: "2027-01-28T07:00:00Z",
            paused: false,
          },
        }),
      ],
      characters: [],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: /Published/ }));
    expect(await screen.findByText(/Goes out again: every month/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change schedule" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(calls.stop).toHaveBeenCalledWith({
        data: { id: "schedule-one", status: "cancelled" },
      }),
    );
  });
});
