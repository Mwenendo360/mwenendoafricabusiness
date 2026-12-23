// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Row[] }));
// An in-memory queue that honours the filters the desk asks for.
const db = {
  from: () => {
    let rows = [...state.rows];
    const q = {
      select: () => q,
      eq: (col: string, value: unknown) => {
        rows = rows.filter((r) => r[col] === value);
        return q;
      },
      in: (col: string, values: unknown[]) => {
        rows = rows.filter((r) => values.includes(r[col]));
        return q;
      },
      order: () => q,
      range: (from: number, to: number) => {
        rows = rows.slice(from, to + 1);
        return q;
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  },
};
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => {
    const b = {
      middleware: () => b,
      handler: (h: (a: unknown) => unknown) => () => h({ context: { userId: "editor" } }),
      inputValidator: (v: (d: unknown) => unknown) => ({
        handler: (h: (a: unknown) => unknown) => (arg: { data: unknown }) =>
          h({ data: v(arg.data), context: { userId: "editor" } }),
      }),
    };
    return b;
  },
}));
vi.mock("@/lib/newsroom/admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
import { PublishedSocialPosts } from "./PublishedSocialPosts";

const reel = {
  videoUrl: "https://media.example/reel.mp4",
  videoPosterUrl: "https://media.example/reel-cover.jpg",
  videoAssetId: "asset-1",
};
const base = {
  post_id: "story-1",
  slug: "story-1",
  text: "Social lead",
  link_url: "https://mwenendo.news/story-1",
  repost_seq: 0,
  published_at: "2026-11-26T09:00:00Z",
  updated_at: "2026-11-26T09:00:00Z",
};
function show(kind: "picture" | "video") {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PublishedSocialPosts kind={kind} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  state.rows = [
    {
      ...base,
      id: "v-fb",
      post_kind: "video",
      status: "published",
      platform: "facebook",
      headline: "Share market reel",
      permalink: "https://facebook.example/reel",
      image_url: null,
      card_spec: reel,
    },
    {
      ...base,
      id: "v-x",
      post_kind: "video",
      status: "published",
      platform: "twitter",
      headline: "Share market reel",
      permalink: "https://x.example/reel",
      image_url: null,
      card_spec: reel,
    },
    {
      ...base,
      id: "v-draft",
      post_kind: "video",
      status: "pending",
      platform: "facebook",
      headline: "Unsent draft reel",
      permalink: null,
      image_url: null,
      card_spec: { ...reel, videoAssetId: "asset-2" },
    },
    {
      ...base,
      id: "p-fb",
      post_kind: "picture",
      status: "published",
      platform: "facebook",
      headline: "Share market picture post",
      permalink: "https://facebook.example/picture",
      image_url: "https://media.example/card.jpg",
      card_spec: {},
    },
    {
      ...base,
      id: "p-wait",
      post_kind: "picture",
      status: "pending",
      platform: "facebook",
      headline: "Picture post awaiting clearance",
      permalink: null,
      image_url: "https://media.example/wait.jpg",
      card_spec: {},
    },
  ];
});
afterEach(cleanup);

describe("Published picture posts and published videos are kept in separate lists under Published", () => {
  it("An editor opening the videos list sees a published video once, ready to replay, download and open on each network", async () => {
    const { container } = show("video");
    expect(await screen.findAllByText("Share market reel")).toHaveLength(1);
    const player = container.querySelector("video");
    expect(player?.getAttribute("src")).toBe(reel.videoUrl);
    expect(player?.getAttribute("poster")).toBe(reel.videoPosterUrl);
    expect(screen.getByRole("link", { name: /download video/i }).getAttribute("href")).toBe(
      reel.videoUrl,
    );
    expect(screen.getByRole("link", { name: /view on facebook/i }).getAttribute("href")).toBe(
      "https://facebook.example/reel",
    );
    expect(screen.getByRole("link", { name: /view on x/i }).getAttribute("href")).toBe(
      "https://x.example/reel",
    );
  });
  it("An editor opening the videos list sees no picture posts and no unpublished videos", async () => {
    show("video");
    await screen.findByText("Share market reel");
    expect(screen.queryByText("Share market picture post")).toBeNull();
    expect(screen.queryByText("Unsent draft reel")).toBeNull();
  });
  it("An editor opening the picture posts list sees published picture posts only, never videos or posts awaiting clearance", async () => {
    const { container } = show("picture");
    await screen.findByText("Share market picture post");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://media.example/card.jpg",
    );
    expect(screen.queryByText("Share market reel")).toBeNull();
    expect(screen.queryByText("Picture post awaiting clearance")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
  });
  it("An editor sees a plain note when no video has been published yet", async () => {
    state.rows = state.rows.filter((r) => r["post_kind"] !== "video");
    show("video");
    expect(await screen.findByText("No published videos yet.")).toBeTruthy();
  });
});
