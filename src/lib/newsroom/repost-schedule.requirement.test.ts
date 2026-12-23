import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  seq: 0,
  delivered: [] as string[][],
}));
// A small in-memory database that honours the filters the schedule code asks for.
const db = vi.hoisted(() => ({
  from: (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: "select" | "insert" | "update" | "delete" = "select";
    let payload: unknown = null;
    let sort: { col: string; asc: boolean } | null = null;
    let lim = 0;
    const run = (): Record<string, unknown>[] => {
      const all = (state.tables[table] ??= []);
      if (mode === "insert") {
        const rows = (Array.isArray(payload) ? payload : [payload]).map((r) => ({
          id: `${table}-${++state.seq}`,
          ...(r as object),
        }));
        all.push(...rows);
        return rows;
      }
      let rows = all.filter((r) => filters.every((f) => f(r)));
      if (mode === "update") {
        rows.forEach((r) => Object.assign(r, payload));
        return rows;
      }
      if (mode === "delete") {
        state.tables[table] = all.filter((r) => !rows.includes(r));
        return rows;
      }
      if (sort) {
        const s = sort;
        rows = [...rows].sort(
          (a, b) => (Number(a[s.col] ?? 0) - Number(b[s.col] ?? 0)) * (s.asc ? 1 : -1),
        );
      }
      return lim ? rows.slice(0, lim) : rows;
    };
    const q = {
      select: () => q,
      insert: (p: unknown) => {
        mode = "insert";
        payload = p;
        return q;
      },
      update: (p: unknown) => {
        mode = "update";
        payload = p;
        return q;
      },
      delete: () => {
        mode = "delete";
        return q;
      },
      eq: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v);
        return q;
      },
      in: (col: string, vs: unknown[]) => {
        filters.push((r) => vs.includes(r[col]));
        return q;
      },
      contains: (col: string, want: Record<string, unknown>) => {
        filters.push((r) =>
          Object.entries(want).every(
            ([k, v]) => (r[col] as Record<string, unknown> | null)?.[k] === v,
          ),
        );
        return q;
      },
      lte: (col: string, v: string) => {
        filters.push((r) => r[col] != null && String(r[col]) <= v);
        return q;
      },
      order: (col: string, o?: { ascending?: boolean }) => {
        if (col === "repost_seq") sort = { col, asc: o?.ascending !== false };
        return q;
      },
      limit: (n: number) => {
        lim = n;
        return q;
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
    };
    return q;
  },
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
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: db }));
vi.mock("./autopost.server", () => ({
  processAutoPostQueue: async (_cfg: unknown, opts: { ids?: string[] }) => {
    state.delivered.push(opts.ids ?? []);
    return {};
  },
}));
import { createRepostSchedule } from "./reposts.functions";
import { processDueReposts } from "./reposts.server";

// 09:00 in Nairobi on 31 January 2027.
const START = "2027-01-31T06:00:00.000Z";
const queue = () => state.tables["newsroom_social_queue"] ?? [];
const reposts = () => queue().filter((r) => Number(r["repost_seq"]) > 0);
const theSchedule = () => (state.tables["newsroom_repost_schedules"] ?? [])[0] as Row;

async function schedule(extra: Row) {
  await createRepostSchedule({
    postId: "story",
    postKind: "picture",
    platforms: ["facebook"],
    startsAt: START,
    ...extra,
  } as never);
}
/** The newsroom's regular pass at a given moment; earlier reposts have gone live by then. */
async function passAt(iso: string) {
  vi.setSystemTime(new Date(iso));
  for (const row of queue()) row["status"] = "published";
  await processDueReposts({} as never);
  return theSchedule()["next_run_at"];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-30T06:00:00.000Z"));
  state.seq = 0;
  state.delivered = [];
  state.tables = {
    news_posts: [{ id: "story", title: "Kenya share market gap", slug: "kenya-share-market-gap" }],
    newsroom_repost_schedules: [],
    newsroom_social_queue: [
      {
        id: "p-fb",
        post_id: "story",
        platform: "facebook",
        post_kind: "picture",
        status: "published",
        repost_seq: 0,
        headline: "Kenya share market gap",
        text: "Social lead",
        image_url: "https://media.example/card.jpg",
        link_url: "https://mwenendo.news/story",
        channel: "publer",
        card_spec: { composed: true },
      },
      ...["facebook", "youtube"].map((platform) => ({
        id: `v-${platform}`,
        post_id: "story",
        platform,
        post_kind: "video",
        status: "published",
        repost_seq: 0,
        headline: "Kenya share market gap",
        text: "Social lead",
        image_url: null,
        link_url: "https://mwenendo.news/story",
        channel: "publer",
        card_spec: { videoUrl: "https://media.example/reel.mp4", videoAssetId: "asset-1" },
      })),
    ],
  };
});
afterEach(() => {
  vi.useRealTimers();
});

describe("A published post can be set to go out again daily, weekly, bi-weekly, monthly, bi-monthly, yearly or on custom timing", () => {
  it("A post an editor sets to repeat is not sent again before the first date chosen", async () => {
    await schedule({ frequency: "daily" });
    await passAt("2027-01-31T05:00:00.000Z");
    expect(reposts()).toEqual([]);
  });
  it("A post an editor sets to repeat daily goes out on the chosen date and is due again the next day", async () => {
    await schedule({ frequency: "daily" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-01T06:00:00.000Z");
    expect(reposts()).toHaveLength(1);
    expect(reposts()[0]).toMatchObject({
      platform: "facebook",
      post_kind: "picture",
      status: "pending",
      repost_seq: 1,
      image_url: "https://media.example/card.jpg",
      link_url: "https://mwenendo.news/story",
    });
    expect(state.delivered).toEqual([[String(reposts()[0]?.["id"])]]);
  });
  it("A post an editor sets to repeat weekly is due again seven days later", async () => {
    await schedule({ frequency: "weekly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-07T06:00:00.000Z");
  });
  it("A post an editor sets to repeat bi-weekly is due again two weeks later", async () => {
    await schedule({ frequency: "biweekly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-14T06:00:00.000Z");
  });
  it("A post an editor sets to repeat monthly from 31 January is due on 28 February and then on 31 March", async () => {
    await schedule({ frequency: "monthly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-28T06:00:00.000Z");
    expect(await passAt("2027-02-28T06:02:00.000Z")).toBe("2027-03-31T06:00:00.000Z");
    expect(reposts()).toHaveLength(2);
  });
  it("A post an editor sets to repeat bi-monthly is due again two months later", async () => {
    await schedule({ frequency: "bimonthly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-03-31T06:00:00.000Z");
  });
  it("A post an editor sets to repeat quarterly is due again three months later", async () => {
    await schedule({ frequency: "quarterly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-04-30T06:00:00.000Z");
  });
  it("A post an editor sets to repeat yearly is due again on the same date a year later", async () => {
    await schedule({ frequency: "yearly" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2028-01-31T06:00:00.000Z");
  });
  it("A post an editor sets to repeat on a custom gap of every three days is due again three days later", async () => {
    await schedule({ frequency: "custom", customEvery: 3, customUnit: "days" });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-03T06:00:00.000Z");
  });
  it("A post an editor sets to repeat on chosen dates goes out on each of those dates and then stops", async () => {
    await schedule({
      frequency: "custom",
      runDates: ["2027-04-01T06:00:00.000Z", START, "2027-02-10T06:00:00.000Z"],
    });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-10T06:00:00.000Z");
    expect(await passAt("2027-02-10T06:02:00.000Z")).toBe("2027-04-01T06:00:00.000Z");
    expect(await passAt("2027-04-01T06:02:00.000Z")).toBeNull();
    expect(theSchedule()["status"]).toBe("completed");
    await passAt("2027-05-01T06:00:00.000Z");
    expect(reposts()).toHaveLength(3);
  });
  it("A daily repeat an editor limits to two reposts stops after the second", async () => {
    await schedule({ frequency: "daily", maxRuns: 2 });
    await passAt("2027-01-31T06:02:00.000Z");
    await passAt("2027-02-01T06:02:00.000Z");
    await passAt("2027-02-02T06:02:00.000Z");
    expect(reposts()).toHaveLength(2);
    expect(theSchedule()["status"]).toBe("completed");
  });
  it("A video an editor sets to repeat goes out again as the same saved video on each chosen page, YouTube included", async () => {
    await schedule({ frequency: "weekly", postKind: "video", platforms: ["facebook", "youtube"] });
    await passAt("2027-01-31T06:02:00.000Z");
    expect(
      reposts()
        .map((r) => r["platform"])
        .sort(),
    ).toEqual(["facebook", "youtube"]);
    for (const row of reposts()) {
      expect(row).toMatchObject({
        post_kind: "video",
        approval_state: "approved",
        card_spec: { videoUrl: "https://media.example/reel.mp4" },
      });
    }
  });
  it("A published market chart an editor sets to repeat monthly goes out again as the same video, without its old air time", async () => {
    queue().push(
      ...["facebook", "youtube"].map((platform) => ({
        id: `c-${platform}`,
        post_id: null,
        platform,
        post_kind: "video",
        status: "published",
        repost_seq: 0,
        headline: "Africa’s largest economies",
        text: "Caption",
        image_url: null,
        link_url: "https://mwenendo.news/",
        channel: "publer",
        card_spec: {
          marketChart: true,
          marketChartId: "chart",
          videoUrl: "https://media.example/chart.mp4",
          airAt: "2027-01-20T06:00:00.000Z",
        },
      })),
    );
    await createRepostSchedule({
      chartId: "chart",
      platforms: ["facebook", "youtube"],
      startsAt: START,
      frequency: "monthly",
    } as never);
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-28T06:00:00.000Z");
    expect(
      reposts()
        .map((r) => r["platform"])
        .sort(),
    ).toEqual(["facebook", "youtube"]);
    for (const row of reposts()) {
      expect(row).toMatchObject({
        post_id: null,
        post_kind: "video",
        approval_state: "approved",
        card_spec: { marketChartId: "chart", videoUrl: "https://media.example/chart.mp4" },
      });
      expect(row["card_spec"]).not.toHaveProperty("airAt");
    }
  });
  it("A published podcast episode an editor sets to repeat weekly goes out again as the same episode video on each chosen page", async () => {
    queue().push(
      ...["facebook", "youtube"].map((platform) => ({
        id: `e-${platform}`,
        post_id: null,
        platform,
        post_kind: "video",
        status: "published",
        repost_seq: 0,
        headline: "Shilling Under Pressure",
        text: "Caption",
        image_url: null,
        link_url: "https://mwenendo.news/tv",
        channel: "publer",
        card_spec: {
          podcast: true,
          podcastEpisodeId: "episode",
          videoUrl: "https://media.example/episode.mp4",
          airAt: "2027-01-20T06:00:00.000Z",
        },
      })),
    );
    await createRepostSchedule({
      episodeId: "episode",
      platforms: ["facebook", "youtube"],
      startsAt: START,
      frequency: "weekly",
    } as never);
    expect(theSchedule()).toMatchObject({
      podcast_episode_id: "episode",
      post_id: null,
      post_kind: "video",
      headline: "Shilling Under Pressure",
    });
    expect(await passAt("2027-01-31T06:02:00.000Z")).toBe("2027-02-07T06:00:00.000Z");
    expect(
      reposts()
        .map((r) => r["platform"])
        .sort(),
    ).toEqual(["facebook", "youtube"]);
    for (const row of reposts()) {
      expect(row).toMatchObject({
        post_id: null,
        post_kind: "video",
        approval_state: "approved",
        link_url: "https://mwenendo.news/tv",
        card_spec: { podcastEpisodeId: "episode", videoUrl: "https://media.example/episode.mp4" },
      });
      expect(row["card_spec"]).not.toHaveProperty("airAt");
    }
  });
  it("A podcast episode that has not been published to a social page cannot be set to repeat", async () => {
    await expect(
      createRepostSchedule({
        episodeId: "unsent-episode",
        platforms: ["facebook"],
        startsAt: START,
        frequency: "weekly",
      } as never),
    ).rejects.toThrow("Publish the episode before setting it to repeat.");
  });
  it("A market chart that has not been published cannot be set to repeat", async () => {
    await expect(
      createRepostSchedule({
        chartId: "unsent-chart",
        platforms: ["facebook"],
        startsAt: START,
        frequency: "weekly",
      } as never),
    ).rejects.toThrow("Publish the chart before setting it to repeat.");
  });
});
