// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => ({
  listSocialQueue: vi.fn(),
  queuePostAction: vi.fn(),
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
  createRepostSchedule: vi.fn(),
  listRepostSchedules: vi.fn(),
  updateRepostSchedule: vi.fn(),
}));
vi.mock("./FacebookPostEditor", () => ({ FacebookPostEditor: () => null }));
vi.mock("./DataCardEditor", () => ({ DataCardEditor: () => null }));
vi.mock("./ReelVideoPreview", () => ({ ReelVideoPreview: () => null }));
import { SocialPublishingQueue } from "./SocialPublishingQueue";
import type { SocialQueueRow } from "@/lib/newsroom/social-control.functions";

afterEach(cleanup);
function open(text: string) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const row = {
    id: "picture-one",
    post_id: "story-one",
    platform: "facebook",
    post_kind: "picture",
    headline: "NSE Share Trading Falls 96% While Bond Deals Jump 55%",
    image_text: "NSE Share Trading Falls 96% While Bond Deals Jump 55%",
    text,
    status: "pending",
    approval_state: "pending",
    control_mode: "auto",
    image_url: "https://example.com/card.webp",
    card_spec: { photoUrl: "https://example.com/trading.jpg" },
    created_at: "2026-11-28T06:00:00Z",
    locked_fields: [],
  } as unknown as SocialQueueRow;
  client.setQueryData(["social-queue", "picture", "all", "all"], { rows: [row] });
  render(
    <QueryClientProvider client={client}>
      <SocialPublishingQueue onPatch={() => {}} />
    </QueryClientProvider>,
  );
}

describe("Photo credits ending in PLC or Ltd do not require manual punctuation edits", () => {
  it("An editor sees all four checks pass with the new Photo label and an unpunctuated real source", () => {
    open(
      "Share trading fell 96% last week while bond deals rose 55%. Full story in comments.\n\nPhoto: Example Markets PLC",
    );
    expect(screen.getByText("4/4 checks")).toBeTruthy();
  });
  it("An editor sees all four checks pass with the AI illustration attribution", () => {
    open(
      "Share trading fell 96% last week while bond deals rose 55%. Full story in comments.\n\nPhoto: Mwenendo AI Illustration",
    );
    expect(screen.getByText("4/4 checks")).toBeTruthy();
  });
  it("An editor sees all four checks pass with an unpunctuated PLC photo credit", () => {
    open(
      "Share trading fell 96% last week while bond deals rose 55%.\n\nPhoto Credit: Example Markets PLC\n\nFull story in comments.",
    );
    expect(screen.getByText("4/4 checks")).toBeTruthy();
  });
  it("An editor sees all four checks pass with an unpunctuated Ltd photo credit", () => {
    open(
      "Share trading fell 96% last week while bond deals rose 55%.\n\nPhoto Credit: Example Markets Ltd",
    );
    expect(screen.getByText("4/4 checks")).toBeTruthy();
  });
  it("An editor still sees a hold when the caption is unfinished before its PLC photo credit", () => {
    open(
      "Share trading fell 96% last week while investors shifted their focus to\n\nPhoto Credit: Example Markets PLC",
    );
    expect(screen.getByText("3/4 checks")).toBeTruthy();
    expect(screen.getByTitle(/the caption ends mid-sentence/)).toBeTruthy();
  });
  it("An editor still sees a hold when ordinary caption text ends in Ltd without punctuation", () => {
    open("Share trading fell 96% last week after a report by Example Markets Ltd");
    expect(screen.getByTitle(/the caption has no closing punctuation/)).toBeTruthy();
  });
});
