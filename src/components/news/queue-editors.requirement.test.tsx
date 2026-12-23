// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => {
  const names = [
    "saveQueueCardVideo",
    "saveQueueCardImage",
    "saveQueueReelPhotos",
    "saveQueueReelClip",
    "regenerateQueuePhoto",
    "resetQueuePostToAi",
    "rewriteQueueCaption",
    "rewriteQueueCardHeadline",
    "suggestQueueCardHeadlines",
    "saveQueuePost",
    "setQueueControlMode",
    "setQueueEditHold",
  ];
  return {
    ...Object.fromEntries(names.map((n) => [n, vi.fn(async () => ({ ok: true }))])),
    draftQueueReelSlides: vi.fn(async () => ({ slides: [] })),
  };
});
vi.mock("@/lib/inline-images.functions", () => ({
  listImageLibrary: vi.fn(async () => ({ items: [] })),
  uploadInlineImage: vi.fn(),
  importExternalImage: vi.fn(),
}));
vi.mock("@/lib/newsroom/video-posts.functions", () => ({
  listQueueVideos: vi.fn(async () => ({ rows: [] })),
  recoverQueueVideo: vi.fn(),
  clearQueueVideo: vi.fn(),
  publishQueueVideo: vi.fn(),
}));
vi.mock("@/lib/newsroom/video-script.functions", () => ({ rewriteQueueVideoScript: vi.fn() }));
vi.mock("@/lib/newsroom/reel-narration.functions", () => ({
  narrateReelSlides: vi.fn(async () => ({ clips: [], mime: "", error: null })),
}));
vi.mock("@/lib/newsroom/reel-clips.functions", () => ({
  searchReelStockClips: vi.fn(),
  importReelStockClip: vi.fn(),
  startReelAiClip: vi.fn(),
  collectReelAiClip: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { FacebookPostEditor } from "./FacebookPostEditor";
import type { SocialQueueRow } from "@/lib/newsroom/social-control.functions";

afterEach(cleanup);
const open = (post_kind: "picture" | "video") => {
  const row = {
    id: "q1",
    post_id: "story",
    platform: "facebook",
    post_kind,
    headline: "Fuel Levy Plan",
    text: "Social lead",
    status: "pending",
    approval_state: "pending",
    control_mode: "manual",
    link_url: "https://mwenendo.news/fuel-levy-plan",
    link_in_comment: true,
    image_url: null,
    card_spec: null,
    locked_fields: [],
  } as unknown as SocialQueueRow;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FacebookPostEditor rows={[row]} open onOpenChange={() => {}} onSaved={() => {}} />
    </QueryClientProvider>,
  );
};

describe("Every published story reaches the video queue and the Picture Post queue independently", () => {
  it("An editor opening a post from the Picture Post queue gets no video-making tools", () => {
    open("picture");
    expect(screen.getByText("Picture Post Editor")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Make video/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Slide 1 headline" })).toBeNull();
  });
  it("An editor opening a post from the Videos queue gets the video editor with its story script and video maker", () => {
    open("video");
    expect(screen.getByText("Video Editor")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Make video/ })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Story script" })).toBeTruthy();
  });
});
