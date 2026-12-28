import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  signedUrlOverride: null as string | null,
  failUpdateTable: null as string | null,
}));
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
      if (patch && state.failUpdateTable === table) {
        return { data: null, error: { message: "write blocked" } };
      }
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
  storage: {
    from: () => ({
      createSignedUrl: async (path: string) => ({
        data: { signedUrl: state.signedUrlOverride ?? `https://media.example/${path}` },
        error: null,
      }),
      upload: async () => ({ error: null }),
    }),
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

vi.mock("@/lib/shortlink.server", () => ({
  distributionUrlFor: async (args: { destinationUrl: string }) => args.destinationUrl,
}));

import { clearMarketChart, linkMarketListicle, publishMarketChart } from "./market-race.functions";

const CHART = "55555555-5555-4555-8555-555555555555";
const chart = {
  id: CHART,
  title: "Africa’s largest economies",
  metric: "Nominal GDP, current US Dollars",
  sourceName: "World Bank · World Development Indicators",
  shape: "wide",
  top: 10,
  start: 2000,
  end: 2025,
  seconds: 60,
};
const made = (extra: Row = {}) => ({
  chart,
  video_path: `editor/market/${CHART}/chart-1.mp4`,
  poster_base64: `data:image/jpeg;base64,${"A".repeat(200)}`,
  ...extra,
});
const posts = () => state.tables["newsroom_social_queue"] ?? [];

describe("Animated market charts are cleared by an editor before they are published to the social pages", () => {
  beforeEach(() => {
    state.tables = { newsroom_social_queue: [] };
    state.signedUrlOverride = null;
    state.failUpdateTable = null;
    vi.stubEnv("BUFFER_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("An editor cannot publish a market chart that has not been cleared", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await expect(publishMarketChart({ id: CHART } as never)).rejects.toThrow(
      "Clear the chart before publishing it.",
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  it("An editor cannot clear a chart video saved in another person’s folder", async () => {
    await expect(
      clearMarketChart(made({ video_path: `someone-else/market/${CHART}/chart-1.mp4` }) as never),
    ).rejects.toThrow("not in your own folder");
    expect(posts()).toHaveLength(0);
  });

  it("An editor clearing a market chart gets a cleared video post for Facebook, X, LinkedIn and YouTube, and nothing goes out", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await clearMarketChart(made() as never);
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
        link_url: "https://mwenendoafrica.business/",
        card_spec: { marketChart: true, marketChartId: CHART, videoWide: true, videoSeconds: 60 },
      });
      expect(String(row["text"])).toContain(
        "Africa’s largest economies: the top 10 ranked year by year, 2000 to 2025.\n\nNominal GDP, current US Dollars, World Bank data.",
      );
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("An editor clearing a changed chart a second time replaces the waiting posts instead of adding more", async () => {
    await clearMarketChart(made() as never);
    await clearMarketChart(
      made({
        chart: { ...chart, title: "Africa’s ten largest economies" },
        video_path: `editor/market/${CHART}/chart-2.mp4`,
      }) as never,
    );
    expect(posts()).toHaveLength(4);
    for (const row of posts())
      expect(row).toMatchObject({
        headline: "Africa’s ten largest economies",
        card_spec: { videoUrl: expect.stringContaining("chart-2.mp4") },
      });
  });

  it("An editor pressing Publish now on a cleared market chart sends the video to YouTube and the social pages", async () => {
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
    await clearMarketChart(made() as never);
    const result = await publishMarketChart({ id: CHART } as never);
    expect(sent.map((input) => input["channelId"]).sort()).toEqual(["li", "page", "tv", "x"]);
    for (const input of sent) {
      expect(input).toMatchObject({
        mode: "shareNow",
        assets: [{ video: { url: expect.stringContaining("chart-1.mp4") } }],
      });
      expect(String(input["text"])).toContain(
        "Africa’s largest economies: the top 10 ranked year by year, 2000 to 2025.",
      );
    }
    expect(sent.find((input) => input["channelId"] === "tv")).toMatchObject({
      metadata: { youtube: { title: "Africa’s largest economies", type: "regularVideo" } },
    });
    expect(result.pages.map((page) => page.state)).toEqual(["live", "live", "live", "live"]);
  });

  it("An editor pressing Publish now a second time does not send the chart to a page that already has it", async () => {
    const sent: Row[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        const request = JSON.parse(String(init.body)) as { variables?: { input: Row } };
        if (request.variables?.input) sent.push(request.variables.input);
        return Response.json({ data: {} });
      }),
    );
    state.tables["newsroom_social_queue"] = ["facebook", "twitter", "linkedin", "youtube"].map(
      (platform, i) => ({
        id: `6666666${i}-6666-4666-8666-666666666666`,
        platform,
        post_kind: "video",
        channel: "publer",
        status: "published",
        approval_state: "approved",
        permalink: "https://social.example/live",
        card_spec: {
          marketChart: true,
          marketChartId: CHART,
          videoUrl: "https://media.example/chart.mp4",
        },
      }),
    );
    const result = await publishMarketChart({ id: CHART } as never);
    expect(result.pages).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  it("An editor clearing a chart whose stored video returns a relative proxy path still gets cleared HTTPS posts", async () => {
    state.signedUrlOverride = "/api/public/news-image/editor-chart-proxy";
    const result = await clearMarketChart(made() as never);
    expect(result.videoUrl).toBe(
      "https://mwenendoafrica.business/api/public/news-image/editor-chart-proxy",
    );
    expect(posts()).toHaveLength(4);
    for (const row of posts()) {
      expect(row["approval_state"]).toBe("approved");
      expect((row["card_spec"] as Row)["videoUrl"]).toBe(
        "https://mwenendoafrica.business/api/public/news-image/editor-chart-proxy",
      );
    }
  });

  it("Clearing a chart reports an error when saving the cleared chart record fails", async () => {
    state.tables["market_charts"] = [{ id: CHART, title: chart.title, status: "draft" }];
    state.failUpdateTable = "market_charts";
    await expect(clearMarketChart(made() as never)).rejects.toThrow(
      "The cleared chart could not be saved.",
    );
  });
});

describe("A chart video links to its listicle article in the comments", () => {
  const ARTICLE = "77777777-7777-4777-8777-777777777777";
  const STORY = "https://mwenendoafrica.business/news/africas-largest-economies-ranked";
  const withListicle = (status: string) => {
    state.failUpdateTable = null;
    state.signedUrlOverride = null;
    state.tables = {
      newsroom_social_queue: [],
      market_charts: [{ id: CHART, title: chart.title, status: "draft", article_id: ARTICLE }],
      news_posts: [
        {
          id: ARTICLE,
          title: "Africa’s Largest Economies, Ranked",
          slug: "africas-largest-economies-ranked",
          status,
          visibility: "public",
        },
      ],
    };
  };
  const byPage = (platform: string) => posts().find((row) => row["platform"] === platform) as Row;

  it("A chart cleared after its listicle is published carries the article link as the first comment on Facebook and LinkedIn", async () => {
    withListicle("published");
    await clearMarketChart(made() as never);
    for (const platform of ["facebook", "linkedin"]) {
      expect(byPage(platform)).toMatchObject({
        link_url: STORY,
        link_in_comment: true,
        comment_status: "pending",
      });
      expect(String(byPage(platform)["comment_text"])).toContain(
        "Full story: https://mwenendoafrica.business/news/africas-largest-economies-ranked",
      );
    }
    for (const row of posts()) expect(row["link_url"]).toBe(STORY);
  });

  it("A chart whose listicle is still a draft keeps sending people to the front page", async () => {
    withListicle("draft");
    await clearMarketChart(made() as never);
    for (const row of posts()) expect(row["link_url"]).toBe("https://mwenendoafrica.business/");
  });

  it("A listicle published after the chart was cleared replaces the link on the posts that have not gone out", async () => {
    withListicle("draft");
    await clearMarketChart(made() as never);
    (state.tables["news_posts"]?.[0] as Row)["status"] = "published";
    const sentPage = byPage("twitter");
    sentPage["status"] = "published";
    const result = await linkMarketListicle({ id: CHART } as never);
    expect(result.relinked).toBe(3);
    expect(String(byPage("facebook")["comment_text"])).toContain(
      "africas-largest-economies-ranked",
    );
    expect(byPage("youtube")["link_url"]).toBe(STORY);
    expect(sentPage["link_url"]).toBe("https://mwenendoafrica.business/");
  });
});
