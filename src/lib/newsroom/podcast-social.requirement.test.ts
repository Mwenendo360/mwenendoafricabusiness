import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }));
const db = vi.hoisted(() => ({
  from: (table: string) => {
    const all = () => (state.tables[table] ??= []);
    let rows = [...all()];
    let patch: Row | undefined;
    let remove = false;
    const keep = (predicate: (row: Row) => boolean) => {
      rows = rows.filter(predicate);
      return q;
    };
    const settle = () => {
      if (patch) for (const row of rows) Object.assign(row, patch);
      if (remove) state.tables[table] = all().filter((row) => !rows.includes(row));
      return { data: rows.map((row) => ({ ...row })), error: null };
    };
    const q = {
      select: () => q,
      update: (value: Row) => {
        patch = value;
        return q;
      },
      delete: () => {
        remove = true;
        return q;
      },
      insert: (added: Row[]) => {
        all().push(...added.map((row) => ({ ...row })));
        rows = [];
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
      maybeSingle: async () => ({ data: settle().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve(settle()),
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

import { clearPodcastEpisode, publishPodcastEpisode } from "./podcast.functions";

const EPISODE = "33333333-3333-4333-8333-333333333333";
const speakers = [
  {
    id: "a",
    name: "Amina Host",
    title: "Presenter",
    seat: "host",
    voice: "onyx",
    portraitUrl: null,
  },
  {
    id: "b",
    name: "Baraka Guest",
    title: "Markets Analyst",
    seat: "guest",
    voice: "nova",
    portraitUrl: null,
  },
];
const episode = (extra: Row = {}): Row => ({
  id: EPISODE,
  post_id: null,
  title: "Shilling Under Pressure",
  format: "interview",
  shape: "wide",
  speakers,
  status: "ready",
  video_url: "https://media.example/episode.mp4",
  poster_url: "https://media.example/cover.jpg",
  seconds: 120,
  published_at: null,
  ...extra,
});
const posts = () => state.tables["newsroom_social_queue"] ?? [];

describe("Podcast episodes are cleared by an editor before they are published to the social pages", () => {
  beforeEach(() => {
    state.tables = { podcast_episodes: [episode()], newsroom_social_queue: [] };
    vi.stubEnv("BUFFER_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("An editor cannot publish a finished podcast episode that has not been cleared", async () => {
    await expect(publishPodcastEpisode({ id: EPISODE } as never)).rejects.toThrow(
      "Clear the episode before publishing it.",
    );
    expect(state.tables["podcast_episodes"]?.[0]).toMatchObject({ status: "ready" });
  });

  it("An editor cannot clear a podcast episode whose video has not been made", async () => {
    state.tables["podcast_episodes"] = [episode({ status: "draft", video_url: null })];
    await expect(clearPodcastEpisode({ id: EPISODE } as never)).rejects.toThrow(
      "Make and save the episode's video before clearing it.",
    );
    expect(posts()).toHaveLength(0);
  });

  it("An editor clearing a finished podcast episode gets a cleared video post for Facebook, X, LinkedIn and YouTube, and nothing goes out", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await clearPodcastEpisode({ id: EPISODE } as never);
    expect(
      posts()
        .map((row) => row["platform"])
        .sort(),
    ).toEqual(["facebook", "linkedin", "twitter", "youtube"]);
    for (const row of posts()) {
      expect(row).toMatchObject({
        post_kind: "video",
        post_id: null,
        status: "pending",
        approval_state: "approved",
        control_mode: "manual",
        link_url: "https://mwenendoafrica.business/tv",
        card_spec: { podcastEpisodeId: EPISODE, videoUrl: "https://media.example/episode.mp4" },
      });
      expect(String(row["text"])).toContain(
        "Amina Host speaks to Baraka Guest, Markets Analyst, on the Mwenendo Podcast.",
      );
    }
    expect(fetched).not.toHaveBeenCalled();
    expect(state.tables["podcast_episodes"]?.[0]).toMatchObject({ status: "ready" });
  });

  it("An editor pressing Publish now on a cleared podcast episode puts it on Mwenendo TV and sends the video to YouTube and the social pages", async () => {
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
                {
                  id: "x",
                  service: "twitter",
                  name: "Mwenendo360",
                  isDisconnected: false,
                  isLocked: false,
                },
                {
                  id: "li",
                  service: "linkedin",
                  name: "Mwenendo Africa",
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
              post: { id: "post", status: "sent", externalLink: "https://social.example/live" },
            },
          },
        });
      }),
    );
    await clearPodcastEpisode({ id: EPISODE } as never);
    const result = await publishPodcastEpisode({ id: EPISODE } as never);
    expect(state.tables["podcast_episodes"]?.[0]).toMatchObject({ status: "published" });
    expect(sent.map((input) => input["channelId"]).sort()).toEqual(["li", "page", "tv", "x"]);
    for (const input of sent)
      expect(input).toMatchObject({
        mode: "shareNow",
        assets: [{ video: { url: "https://media.example/episode.mp4" } }],
      });
    // A wide episode goes to YouTube as a regular video, never a Short.
    expect(sent.find((input) => input["channelId"] === "tv")).toMatchObject({
      metadata: { youtube: { title: "Shilling Under Pressure", type: "regularVideo" } },
    });
    expect(result.pages.map((page) => page.state)).toEqual(["live", "live", "live", "live"]);
  });

  it("An editor pressing Publish now a second time does not send the episode to a page that already has it", async () => {
    const sent: Row[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        const request = JSON.parse(String(init.body)) as { variables?: { input: Row } };
        if (request.variables?.input) sent.push(request.variables.input);
        return Response.json({ data: {} });
      }),
    );
    state.tables["podcast_episodes"] = [episode({ status: "published" })];
    state.tables["newsroom_social_queue"] = ["facebook", "twitter", "linkedin", "youtube"].map(
      (platform, i) => ({
        id: `4444444${i}-4444-4444-8444-444444444444`,
        platform,
        post_kind: "video",
        channel: "publer",
        status: "published",
        approval_state: "approved",
        permalink: "https://social.example/live",
        card_spec: {
          podcast: true,
          podcastEpisodeId: EPISODE,
          videoUrl: "https://media.example/episode.mp4",
        },
      }),
    );
    const result = await publishPodcastEpisode({ id: EPISODE } as never);
    expect(result.pages).toEqual([]);
    expect(sent).toHaveLength(0);
  });
});
