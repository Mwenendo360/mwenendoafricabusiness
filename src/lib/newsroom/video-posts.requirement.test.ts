import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  strict: false,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (h: (v: unknown) => unknown) => (data: unknown) =>
        h({ data, context: { userId: "editor", db } }),
    };
    return b;
  },
}));
const db = {
  from: () => {
    let rows = state.rows;
    const keep = (test: (row: Record<string, unknown>) => boolean) => {
      if (state.strict) rows = rows.filter(test);
      return q;
    };
    const q = {
      select: () => q,
      eq: (col: string, value: unknown) => keep((row) => row[col] === value),
      in: (col: string, values: unknown[]) => keep((row) => values.includes(row[col])),
      order: () => q,
      maybeSingle: async () => ({ data: rows[0] }),
      insert: (added: Record<string, unknown>[]) => {
        state.inserted.push(...added);
        return q;
      },
      update: (p: Record<string, unknown>) => {
        state.updates.push(p);
        return q;
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  },
  storage: {
    from: () => ({
      upload: async () => ({ error: null }),
      createSignedUrl: async (path: string) => ({
        data: {
          signedUrl: path.endsWith(".jpg")
            ? "https://media.example/title.jpg"
            : "https://media.example/reel.mp4",
        },
        error: null,
      }),
    }),
  },
};
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
import {
  draftQueueReelSlides,
  saveQueueCardVideo,
  saveQueuePost,
} from "./social-control.functions";
import { publishQueueVideo } from "./video-posts.functions";
const slides = [
  {
    headline: "A SMALL STAKE",
    explainer: "Ordinary investors hold only a fraction of the shares on offer.",
  },
  {
    headline: "THE OWNERSHIP GAP",
    explainer: "Large institutions continue to dominate the listed market.",
  },
  {
    headline: "THE ROAD AHEAD",
    explainer: "Broader participation would give households a greater share of company returns.",
  },
];
describe("Videos go to YouTube in addition to the usual platforms", () => {
  it("An editor saving a reel gets a YouTube video alongside Facebook, X and LinkedIn", async () => {
    state.strict = true;
    state.inserted = [];
    state.updates = [];
    state.rows = ["facebook", "twitter", "linkedin"].map((platform, i) => ({
      id: `11111111-1111-4111-8111-11111111111${i}`,
      post_id: "story",
      platform,
      headline: "Story",
      text: "Social lead",
      status: "pending",
      link_url: "https://mwenendo.news/story",
      post_kind: "video",
      card_spec: {},
    }));
    try {
      const result = await saveQueueCardVideo({
        ids: state.rows.map((row) => String(row["id"])),
        data_base64: btoa("video".repeat(50)),
        mime: "video/mp4",
        slides,
        card_spec: { reelHeadline: "Kenya share market gap" },
      } as never);
      expect(result.ids).toHaveLength(4);
      expect(state.inserted).toHaveLength(1);
      expect(state.inserted[0]).toMatchObject({
        platform: "youtube",
        post_kind: "video",
        approval_state: "pending",
        paused: true,
        link_in_comment: false,
      });
      expect(state.updates).toHaveLength(3);
    } finally {
      state.strict = false;
    }
  });
  it("An editor re-making a video from the YouTube post alone has the same video attached to the Facebook, X and LinkedIn posts", async () => {
    state.strict = true;
    state.inserted = [];
    state.updates = [];
    state.rows = ["youtube", "facebook", "twitter", "linkedin"].map((platform, i) => ({
      id: `11111111-1111-4111-8111-11111111111${i}`,
      post_id: "story",
      platform,
      headline: "Story",
      text: "Social lead",
      status: "pending",
      link_url: "https://mwenendo.news/story",
      post_kind: "video",
      card_spec: { videoAssetId: platform === "youtube" ? "asset-tv" : "asset-pages" },
    }));
    try {
      const result = await saveQueueCardVideo({
        ids: ["11111111-1111-4111-8111-111111111110"],
        data_base64: btoa("video".repeat(50)),
        mime: "video/mp4",
        slides,
        card_spec: { reelHeadline: "Kenya share market gap" },
      } as never);
      expect(result.ids).toHaveLength(4);
      expect(state.inserted).toEqual([]);
      expect(state.updates).toHaveLength(4);
      const assets = state.updates.map(
        (u) => (u["card_spec"] as Record<string, unknown>)["videoAssetId"],
      );
      expect(new Set(assets).size).toBe(1);
      for (const update of state.updates)
        expect(update["card_spec"]).toMatchObject({ videoUrl: "https://media.example/reel.mp4" });
    } finally {
      state.strict = false;
    }
  });
  it("An editor pressing Save after making a video keeps the saved video on the Facebook post", async () => {
    state.inserted = [];
    state.updates = [];
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        post_id: "story",
        platform: "facebook",
        headline: "Story",
        text: "Social lead",
        status: "pending",
        approval_state: "pending",
        control_mode: "manual",
        link_url: "https://mwenendo.news/story",
        post_kind: "video",
        locked_fields: [],
        card_spec: {
          headline: "Story",
          videoUrl: "https://media.example/reel.mp4",
          videoPosterUrl: "https://media.example/title.jpg",
          videoAssetId: "asset-new",
          videoSeconds: 48,
        },
      },
    ];
    await saveQueuePost({
      id: "11111111-1111-4111-8111-111111111111",
      text: "A reworded social lead",
      card_spec: { headline: "Story", videoAssetId: "asset-old" },
    } as never);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.["card_spec"]).toMatchObject({
      videoUrl: "https://media.example/reel.mp4",
      videoPosterUrl: "https://media.example/title.jpg",
      videoAssetId: "asset-new",
      videoSeconds: 48,
    });
  });
});
describe("Reel slides fill in from the article and never overwrite the editor's own text", () => {
  it("An editor gets each article highlight on its matching slide even when the first overlaps the Picture Post title", async () => {
    const highlights = [
      "Kenya's share market is drawing new investors at speed.",
      "Official figures show individual Kenyans hold only a small slice of listed shares.",
      "Large institutions own most shares, limiting household participation in company returns.",
    ];
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        post_id: "story",
        headline: "Kenya Share Market Draws New Investors",
        title: "Kenya Share Market Draws New Investors",
        excerpt: highlights.join("\n"),
        body: "",
        card_spec: {},
      },
    ];
    const result = await draftQueueReelSlides({
      id: "11111111-1111-4111-8111-111111111111",
      count: 3,
      ai: false,
    } as never);
    expect(result.slides.map((slide) => slide.explainer)).toEqual(highlights);
  });
});
describe("Videos are fresh independent posts, not duplicate Picture Posts", () => {
  beforeEach(() => {
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        post_id: "story",
        platform: "facebook",
        headline: "Story",
        text: "Social lead",
        status: "published",
        link_url: "https://mwenendo.news/story",
        post_kind: "picture",
        card_spec: {},
      },
    ];
    state.inserted = [];
    state.updates = [];
  });
  it("An editor saving a video for a published Picture Post creates a fresh manually cleared video without changing the picture", async () => {
    await saveQueueCardVideo({
      ids: ["11111111-1111-4111-8111-111111111111"],
      data_base64: btoa("video".repeat(50)),
      mime: "video/mp4",
      slides,
      card_spec: { reelHeadline: "Kenya share market gap" },
    } as never);
    expect(state.inserted).toHaveLength(2);
    expect(state.inserted[0]).toMatchObject({
      post_kind: "video",
      status: "pending",
      approval_state: "pending",
      control_mode: "manual",
      attempts: 0,
      published_at: null,
      link_url: "https://mwenendo.news/story",
    });
    expect(state.inserted[0]?.["id"]).not.toBe(state.rows[0]?.["id"]);
    expect(state.updates).toEqual([]);
    expect((state.inserted[0]?.["card_spec"] as Record<string, unknown>)?.["reelSlides"]).toEqual(
      slides,
    );
  });
});

describe("Videos can be cleared manually before direct publishing", () => {
  it("An editor cannot send a video that is still awaiting manual clearance", async () => {
    state.rows = [
      {
        id: "v1",
        post_kind: "video",
        approval_state: "pending",
        text: "Social lead",
        link_url: "https://mwenendo.news/story",
        card_spec: { videoUrl: "https://media.example/reel.mp4" },
      },
    ];
    await expect(publishQueueVideo({ ids: ["v1"] } as never)).rejects.toThrow(
      "Clear the video manually before publishing.",
    );
  });
});

describe("Viewers see the opening slide title before playing a video", () => {
  it("An editor saving a reel keeps its title-bearing cover with the independent video", async () => {
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        post_kind: "picture",
        platform: "facebook",
        text: "Social lead",
        card_spec: {},
      },
    ];
    state.inserted = [];
    await saveQueueCardVideo({
      ids: ["11111111-1111-4111-8111-111111111111"],
      data_base64: btoa("video".repeat(50)),
      poster_base64: btoa("cover".repeat(50)),
      mime: "video/mp4",
      slides,
      card_spec: { reelHeadline: "Kenya share market gap" },
    } as never);
    expect(state.inserted[0]?.["card_spec"]).toMatchObject({
      videoPosterUrl: "https://media.example/title.jpg",
      videoUrl: "https://media.example/reel.mp4",
    });
  });
});

describe("Changes to a video already created are saved, not refused", () => {
  const picture = {
    id: "11111111-1111-4111-8111-111111111111",
    post_id: "story",
    platform: "facebook",
    headline: "Story",
    text: "Social lead",
    status: "published",
    link_url: "https://mwenendo.news/story",
    post_kind: "picture",
    repost_seq: 0,
    card_spec: {},
  };
  const video = {
    ...picture,
    id: "22222222-2222-4222-8222-222222222222",
    post_kind: "video",
    status: "pending",
    approval_state: "approved",
    card_spec: { videoUrl: "https://media.example/old.mp4", reelSlides: slides },
  };
  const save = () =>
    saveQueueCardVideo({
      ids: [picture.id],
      data_base64: btoa("video".repeat(50)),
      mime: "video/mp4",
      slides,
      card_spec: { reelHeadline: "Kenya share market gap" },
    } as never);
  beforeEach(() => {
    state.inserted = [];
    state.updates = [];
    state.strict = true;
  });
  afterEach(() => {
    state.strict = false;
  });
  it("An editor re-making a video that has not gone out replaces it in place and sends it back for clearance", async () => {
    state.rows = [picture, video];
    const saved = await save();
    expect(state.inserted.map((row) => row["platform"])).toEqual(["youtube"]);
    expect(saved.ids).toContain(video.id);
    expect(saved.ids).toHaveLength(2);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]).toMatchObject({
      approval_state: "pending",
      status: "pending",
      card_spec: { videoUrl: "https://media.example/reel.mp4" },
    });
  });
  it("An editor re-making a video that was already published gets a new video post and the published one is left alone", async () => {
    state.rows = [picture, { ...video, status: "published" }];
    await save();
    expect(state.updates).toEqual([]);
    expect(state.inserted).toHaveLength(2);
    expect(state.inserted[0]).toMatchObject({
      post_kind: "video",
      status: "pending",
      repost_seq: 1,
    });
  });
});
