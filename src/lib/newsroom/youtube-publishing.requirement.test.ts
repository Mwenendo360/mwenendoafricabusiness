import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Row[] }));
const db = vi.hoisted(() => ({
  from: () => {
    let rows = [...state.rows];
    let patch: Row | undefined;
    const keep = (predicate: (row: Row) => boolean) => {
      rows = rows.filter(predicate);
      return q;
    };
    const q = {
      select: () => q,
      update: (value: Row) => {
        patch = value;
        return q;
      },
      eq: (key: string, value: unknown) => keep((row) => row[key] === value),
      in: (key: string, values: unknown[]) => keep((row) => values.includes(row[key])),
      is: (key: string, value: unknown) => keep((row) => (row[key] ?? null) === value),
      not: (key: string, _operator: string, value: unknown) =>
        keep((row) => (row[key] ?? null) !== value),
      lt: (key: string, value: string | number) =>
        keep((row) => row[key] != null && String(row[key]) < String(value)),
      gte: (key: string, value: string) =>
        keep((row) => row[key] != null && String(row[key]) >= value),
      like: (key: string, value: string) =>
        keep((row) => String(row[key] ?? "").startsWith(value.replace(/%$/, ""))),
      contains: (key: string, value: Row) =>
        keep((row) =>
          Object.entries(value).every(
            ([field, expected]) => (row[key] as Row | undefined)?.[field] === expected,
          ),
        ),
      or: () => q,
      order: () => q,
      limit: () => q,
      then: (resolve: (value: unknown) => unknown) => {
        if (patch) for (const row of rows) Object.assign(row, patch);
        return resolve({ data: rows.map((row) => ({ ...row })), error: null });
      },
    };
    return q;
  },
}));
vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: db }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: (value: unknown) => unknown) => (data: unknown) =>
        handler({ data, context: { userId: "editor", db } }),
    };
    return builder;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("./pipeline.server", () => ({
  loadSettings: async () => ({
    config: { operating_mode: "autonomous", autopost: { enabled: true } },
  }),
}));
vi.mock("@/lib/publer.server", () => ({
  publerFetch: async () => [],
  resolveFetchableUrl: async (url: string) => url,
}));
vi.mock("./ai.server", () => ({ aiJson: vi.fn() }));
vi.mock("./cover.server", () => ({ generateNewsroomCover: vi.fn() }));

import { publishQueueVideo } from "./video-posts.functions";

describe("Videos go to YouTube in addition to the usual platforms", () => {
  beforeEach(() => {
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        post_id: "story",
        platform: "youtube",
        channel: "publer",
        post_kind: "video",
        status: "pending",
        approval_state: "approved",
        control_mode: "manual",
        paused: false,
        attempts: 0,
        text: "Households hold a small share.",
        headline: "Kenya share market gap",
        link_url: "https://mwenendo.news/story",
        link_in_comment: false,
        card_spec: {
          reelHeadline: "Kenya share market gap",
          videoUrl: "https://media.example/reel.mp4",
        },
        created_at: new Date().toISOString(),
      },
    ];
    vi.stubEnv("BUFFER_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("An editor publishing a cleared video sends it through Buffer to YouTube and gets its live link back", async () => {
    const sent: Row[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        const request = JSON.parse(String(init.body)) as {
          query: string;
          variables?: { input: Row };
        };
        if (request.query.includes("organizations"))
          return Response.json({ data: { account: { organizations: [{ id: "org" }] } } });
        if (request.query.includes("Channels"))
          return Response.json({
            data: {
              channels: [
                {
                  id: "tv",
                  service: "youtube",
                  name: "MwenendoTV",
                  isDisconnected: false,
                  isLocked: false,
                },
              ],
            },
          });
        if (request.variables?.input) sent.push(request.variables.input);
        return Response.json({
          data: {
            createPost: {
              post: {
                id: "post",
                status: "sent",
                externalLink: "https://www.youtube.com/shorts/example",
              },
            },
          },
        });
      }),
    );
    const result = await publishQueueVideo({
      ids: ["11111111-1111-4111-8111-111111111111"],
    } as never);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      channelId: "tv",
      mode: "shareNow",
      needsApproval: false,
      assets: [{ video: { url: "https://media.example/reel.mp4" } }],
      metadata: {
        youtube: {
          title: "Kenya share market gap",
          privacy: "public",
          type: "short",
          madeForKids: false,
        },
      },
    });
    expect(result.rows[0]).toMatchObject({
      platform: "youtube",
      status: "published",
      permalink: "https://www.youtube.com/shorts/example",
    });
  });
  it("An editor publishing a video already live on YouTube sends it to the Facebook page without posting it to YouTube again", async () => {
    const live: Row = {
      ...state.rows[0]!,
      status: "published",
      approval_state: "in_review",
      permalink: "https://www.youtube.com/watch?v=live",
      publer_post_id: "buffer:tv-post",
    };
    const page: Row = {
      ...state.rows[0]!,
      id: "22222222-2222-4222-8222-222222222222",
      platform: "facebook",
      link_in_comment: true,
    };
    state.rows = [live, page];
    const sent: Row[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        const request = JSON.parse(String(init.body)) as {
          query: string;
          variables?: { input: Row };
        };
        if (request.query.includes("organizations"))
          return Response.json({ data: { account: { organizations: [{ id: "org" }] } } });
        if (request.query.includes("Channels"))
          return Response.json({
            data: {
              channels: [
                {
                  id: "tv",
                  service: "youtube",
                  name: "MwenendoTV",
                  isDisconnected: false,
                  isLocked: false,
                },
                {
                  id: "page",
                  service: "facebook",
                  name: "Mwenendo News",
                  isDisconnected: false,
                  isLocked: false,
                },
              ],
            },
          });
        if (request.variables?.input) sent.push(request.variables.input);
        return Response.json({
          data: {
            createPost: {
              post: {
                id: "post",
                status: "sent",
                externalLink: "https://www.facebook.com/example",
              },
            },
          },
        });
      }),
    );
    // A fresh copy of the app, so the list of connected pages is read again for this case.
    vi.resetModules();
    const { publishQueueVideo: publish } = await import("./video-posts.functions");
    const result = await publish({ ids: [String(live["id"]), String(page["id"])] } as never);
    expect(result.rows.find((row) => row.platform === "facebook")?.last_error ?? null).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      channelId: "page",
      assets: [{ video: { url: "https://media.example/reel.mp4" } }],
    });
    expect(result.rows.find((row) => row.platform === "facebook")).toMatchObject({
      status: "published",
    });
    expect(result.rows.find((row) => row.platform === "youtube")).toMatchObject({
      status: "published",
      permalink: "https://www.youtube.com/watch?v=live",
    });
  });
});
