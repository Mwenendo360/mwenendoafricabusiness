import { beforeEach, describe, expect, it, vi } from "vitest";
import { storiesMissingFromQueue } from "./queue-channels";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  written: [] as Record<string, unknown>[],
  order: [] as string[],
  background: [] as Promise<unknown>[],
}));
const editorDb = vi.hoisted(() => ({ rpc: async () => ({ data: true }) }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (h: (v: unknown) => unknown) => (data: unknown) =>
        h({ data, context: { userId: "editor", db: editorDb } }),
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({
    waitUntil: (work: Promise<unknown>) => {
      state.background.push(work);
    },
  }),
  setResponseHeader: () => {},
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./pipeline.server", () => ({
  newsroomTick: async () => {
    state.order.push("cycle");
    throw new Error("The cycle was cut short");
  },
  loadSettings: async () => ({ config: {} }),
}));
vi.mock("./intelligence/engine.server", () => ({
  runIntelligenceCycle: async () => ({ items_seen: 0 }),
}));
vi.mock("./intelligence-feed.server", () => ({ runIntelligenceSweep: async () => ({}) }));
vi.mock("./data-desk.server", () => ({
  runAutonomousDataDesk: async () => ({ cards_created: 0 }),
}));
vi.mock("./lead-retirement.server", () => ({
  retireLeadsForPublishedPosts: async () => 0,
  retireIntelligenceForPublishedPosts: async () => 0,
}));
vi.mock("./agent-clearance.server", () => ({
  autoGenerateMissingPicturePhotos: async () => ({ generated: 0 }),
  autoClearPassingPicturePosts: async () => ({}),
}));
vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: (table: string) => {
      let rows = state.tables[table] ?? [];
      let change: Row | null = null;
      const settle = () => {
        if (change) for (const row of rows) Object.assign(row, change);
        return rows;
      };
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
        gte: () => q,
        order: () => q,
        limit: () => q,
        update: (patch: Row) => {
          change = patch;
          return q;
        },
        upsert: (added: Row[]) => {
          state.written.push(...added);
          return q;
        },
        maybeSingle: async () => ({ data: settle()[0] ?? null, error: null }),
        single: async () => ({ data: settle()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve({ data: settle(), error: null }),
      };
      return q;
    },
  },
}));
vi.mock("./autopost.server", () => ({
  backfillMissingAutoPosts: async () => {
    state.order.push("pictures");
    return { queued: 3 };
  },
  processAutoPostQueue: async () => ({}),
  composeLinkComment: (_platform: string, url: string) => `Full story: ${url}`,
  articleSocialBasics: () => ({
    paused: false,
    platforms: ["facebook", "twitter", "linkedin"],
    breaking: false,
    cardLabel: "AFRICAN ECONOMY",
    country: "Kenya",
    publishedDate: "27 Nov 2026",
    usesComment: () => true,
    lead: () => "A lead written from the article.",
  }),
}));
vi.mock("./publish-guard.server", () => ({
  requirePublishable: async () => ({}),
  articleUrlForSlug: (slug: string) => `https://mwenendo.news/${slug}`,
}));
vi.mock("@/lib/shortlink.server", () => ({
  distributionUrlFor: async (a: { destinationUrl: string }) => a.destinationUrl,
}));

import { channelStoriesToVideoQueue } from "./video-channel.server";
import { setPostStatus } from "@/lib/news-posts.functions";
import { Route as tickRoute } from "@/routes/api/public/hooks/newsroom-tick";
const tick = (
  tickRoute as unknown as {
    server: { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;

const story = {
  id: "story-1",
  slug: "fuel-levy-plan",
  title: "Fuel Levy Plan Puts KSh12 From Every Litre Behind New Loans",
  excerpt:
    "The Treasury plans to borrow against the fuel levy.\nMotorists pay KSh12 a litre into the fund.\nRoad agencies would receive the money sooner.",
  body: "",
  category: "african-economy",
  content_type: "news_story",
  cover_image_url: "https://media.example/cover.jpg",
  status: "published",
  published_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
  geographies: ["Kenya"],
  geo_scope: null,
  image_type: "ai",
  image_credit: null,
};
const run = () => channelStoriesToVideoQueue({} as never);

describe("Every published story reaches the video queue and the Picture Post queue independently", () => {
  beforeEach(() => {
    state.tables = {
      news_posts: [{ ...story }],
      newsroom_social_queue: [],
      newsroom_social_deleted: [],
    };
    state.written = [];
    state.order = [];
    state.background = [];
  });

  it("A published story with no Picture Posts still gets a video post on each network, held until an editor makes and clears it", async () => {
    await run();
    expect(state.written.map((r) => r["platform"])).toEqual([
      "facebook",
      "twitter",
      "linkedin",
      "youtube",
    ]);
    for (const row of state.written) {
      expect(row).toMatchObject({
        post_id: "story-1",
        post_kind: "video",
        status: "pending",
        approval_state: "pending",
        control_mode: "manual",
        paused: true,
      });
      const spec = row["card_spec"] as Row;
      expect(spec["videoUrl"]).toBeUndefined();
      expect((spec["reelSlides"] as unknown[]).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("A story that already has Picture Posts gets separate video posts and its Picture Posts are left untouched", async () => {
    state.tables["newsroom_social_queue"] = [
      {
        id: "p1",
        post_id: "story-1",
        platform: "facebook",
        post_kind: "picture",
        status: "published",
        text: "The social editor's lead.",
      },
    ];
    await run();
    expect(state.written).toHaveLength(4);
    expect(state.written.every((r) => r["post_kind"] === "video")).toBe(true);
    expect(state.written.find((r) => r["platform"] === "facebook")?.["text"]).toBe(
      "The social editor's lead.",
    );
  });

  it("A story already in the video queue is not sent to it a second time", async () => {
    state.tables["newsroom_social_queue"] = ["facebook", "twitter", "linkedin", "youtube"].map(
      (platform) => ({
        id: platform,
        post_id: "story-1",
        platform,
        post_kind: "video",
        status: "pending",
        text: "Lead",
        card_spec: {},
      }),
    );
    await run();
    expect(state.written).toEqual([]);
  });

  it("A story queued on the usual networks receives only its missing YouTube video, sharing the saved reel and waiting for clearance", async () => {
    state.tables["newsroom_social_queue"] = ["facebook", "twitter", "linkedin"].map((platform) => ({
      id: platform,
      post_id: "story-1",
      platform,
      post_kind: "video",
      status: "published",
      text: "Lead",
      card_spec: { videoAssetId: "asset-one", videoUrl: "https://media.example/reel.mp4" },
    }));
    await run();
    expect(state.written).toHaveLength(1);
    expect(state.written[0]).toMatchObject({
      platform: "youtube",
      approval_state: "pending",
      paused: true,
      link_in_comment: false,
      card_spec: { videoAssetId: "asset-one", videoUrl: "https://media.example/reel.mp4" },
    });
  });

  it("A story whose video an editor deleted is not sent back to the video queue", async () => {
    state.tables["newsroom_social_deleted"] = [{ post_id: "story-1", post_kind: "video" }];
    await run();
    expect(state.written).toEqual([]);
  });

  it("A story whose Picture Post an editor deleted still reaches the video queue", async () => {
    state.tables["newsroom_social_deleted"] = [{ post_id: "story-1", post_kind: "picture" }];
    await run();
    expect(state.written).toHaveLength(4);
  });

  it("A story whose video an editor deleted still counts as missing from the Picture Post queue", () => {
    const missing = storiesMissingFromQueue(
      "picture",
      [story],
      [{ post_id: "story-1", post_kind: "video" }],
      [{ post_id: "story-1", post_kind: "video" }],
    );
    expect(missing.map((s) => s.id)).toEqual(["story-1"]);
  });

  it("An editor publishing a story sends it to the video queue and the Picture Post queue straight away, without waiting for the next scheduled run", async () => {
    state.tables["news_posts"] = [
      { ...story, status: "review", published_at: null, surfaces: ["news"] },
    ];
    await setPostStatus({ id: "story-1", status: "published" } as never);
    await Promise.all(state.background);
    expect(state.written.map((r) => r["platform"])).toEqual([
      "facebook",
      "twitter",
      "linkedin",
      "youtube",
    ]);
    expect(state.order).toEqual(["pictures"]);
  });

  it("A scheduled run sends a published story to both queues before its publishing cycle, so a cycle that is cut short cannot hold them back", async () => {
    await tick({ request: new Request("https://mwenendo.news/api/public/hooks/newsroom-tick") });
    expect(state.written.map((r) => r["platform"])).toEqual([
      "facebook",
      "twitter",
      "linkedin",
      "youtube",
    ]);
    expect(state.order).toEqual(["pictures", "cycle"]);
  });
});
