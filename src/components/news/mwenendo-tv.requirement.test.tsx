// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  user: null as { id: string } | null,
}));
// An in-memory database that honours the filters the page asks for.
const db = {
  from: (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let remove = false;
    const all = () => state.tables[table] ?? [];
    const rows = () => all().filter((r) => filters.every((f) => f(r)));
    const q = {
      select: () => q,
      eq: (col: string, value: unknown) => {
        filters.push((r) => r[col] === value);
        return q;
      },
      in: (col: string, values: unknown[]) => {
        filters.push((r) => values.includes(r[col]));
        return q;
      },
      not: () => q,
      like: () => q,
      order: () => q,
      limit: () => q,
      delete: () => {
        remove = true;
        return q;
      },
      upsert: async (row: Row) => {
        state.tables[table] = [...all().filter((r) => r["id"] !== row["id"]), row];
        return { error: null };
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => {
        const found = rows();
        if (remove) state.tables[table] = all().filter((r) => !found.includes(r));
        return resolve({ data: found, count: found.length, error: null });
      },
    };
    return q;
  },
  rpc: async (_name: string, args: { _user_id: string; _role: string }) => ({
    data: (state.tables["user_roles"] ?? []).some(
      (r) => r["user_id"] === args._user_id && r["role"] === args._role,
    ),
    error: null,
  }),
};
// Server functions run their real handlers; one that needs sign-in refuses a caller who is signed out.
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => {
    let guarded = false;
    let validate = (d: unknown) => d;
    const b = {
      middleware: () => {
        guarded = true;
        return b;
      },
      inputValidator: (v: (d: unknown) => unknown) => {
        validate = v;
        return b;
      },
      handler: (h: (a: unknown) => unknown) => async (args?: { data?: unknown }) => {
        if (guarded && !state.user) throw new Error("Unauthorized");
        return h({ data: validate(args?.data), context: { userId: state.user?.id, db } });
      },
    };
    return b;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("@/lib/firebase/auth-context", () => ({
  useFirebaseAuth: () => ({
    user: state.user,
    authReady: true,
    isAdmin: Boolean(
      state.user &&
        (state.tables["user_roles"] ?? []).some(
          (r) => r["user_id"] === state.user?.id && r["role"] === "admin",
        ),
    ),
    signInWithGoogle: async () => null,
    signOutUser: async () => {},
  }),
}));
vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: db }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: ReactNode; params?: { slug?: string } }) => (
    <a href={`/${params?.slug ?? ""}`}>{children}</a>
  ),
}));
import { MwenendoTvPage } from "./MwenendoTvPage";
import { setTvPin } from "@/lib/tv.functions";

const video = (id: string, platform: string, more: Row = {}): Row => ({
  id,
  post_id: "story-1",
  post_kind: "video",
  platform,
  status: "published",
  headline: "Kenya share market gap",
  published_at: "2026-11-28T09:00:00Z",
  updated_at: "2026-11-28T09:00:00Z",
  video_url: "https://media.example/reel.mp4",
  poster_url: "https://media.example/cover.jpg",
  kicker: "MARKETS",
  aspect: "1200x1416",
  seconds: "95",
  ...more,
});
async function open() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MwenendoTvPage />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Mwenendo TV" });
}
beforeEach(() => {
  state.user = null;
  state.tables = {
    news_posts: [{ id: "story-1", slug: "kenya-share-market-gap", status: "published" }],
  };
  // The old Grok desk still answers with a broadcast of its own.
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify([
            { id: "desk-1", title: "Grok desk broadcast", embedPath: "/embed/desk-1" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Mwenendo TV shows only our own videos", () => {
  it("A reader sees a story video once even though it went out on Facebook, X, LinkedIn and YouTube", async () => {
    state.tables["newsroom_social_queue"] = ["facebook", "twitter", "linkedin", "youtube"].map(
      (p) => video(`v-${p}`, p),
    );
    await open();
    expect(
      await screen.findAllByRole("button", { name: "Play Kenya share market gap" }),
    ).toHaveLength(1);
  });
  it("A reader sees a data infographic video once, in its own Data infographics section, even though it went out on four pages", async () => {
    state.tables["newsroom_social_queue"] = [
      video("v-yt", "youtube"),
      ...["facebook", "twitter", "linkedin", "youtube"].map((p) =>
        video(`c-${p}`, p, {
          post_id: null,
          chart_id: "chart-1",
          headline: "Largest economies race",
          published_at: "2026-11-20T09:00:00Z",
        }),
      ),
    ];
    await open();
    expect(
      await screen.findAllByRole("button", { name: "Play Largest economies race" }),
    ).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Data infographics" })).getByRole("button", {
        name: "Play Largest economies race",
      }),
    ).toBeTruthy();
  });
  it("A reader sees a podcast episode once, in its own Podcasts section, even though it went out on four pages", async () => {
    state.tables["podcast_episodes"] = [
      {
        id: "ep-1",
        post_id: null,
        title: "Wealth talk",
        shape: "wide",
        status: "published",
        video_url: "https://media.example/ep.mp4",
        poster_url: null,
        seconds: 200,
        published_at: "2026-11-20T09:00:00Z",
      },
    ];
    state.tables["newsroom_social_queue"] = [
      video("v-yt", "youtube"),
      ...["facebook", "twitter", "linkedin", "youtube"].map((p) =>
        video(`p-${p}`, p, {
          post_id: null,
          episode_id: "ep-1",
          headline: "Wealth talk",
          published_at: "2026-11-20T09:00:00Z",
        }),
      ),
    ];
    await open();
    expect(await screen.findAllByRole("button", { name: "Play Wealth talk" })).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Podcasts" })).getByRole("button", {
        name: "Play Wealth talk",
      }),
    ).toBeTruthy();
  });
  it("A reader pressing Play on a published story video gets that video and a link to its story", async () => {
    state.tables["newsroom_social_queue"] = [video("v-yt", "youtube")];
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Play Kenya share market gap" }));
    expect(document.querySelector("video")?.getAttribute("src")).toContain("reel.mp4");
    expect(screen.getByRole("link", { name: "Read the story" }).getAttribute("href")).toBe(
      "/kenya-share-market-gap",
    );
  });
  it("A reader does not see a video that is still waiting to be published", async () => {
    state.tables["newsroom_social_queue"] = [
      video("v-wait", "youtube", { status: "pending", headline: "Fuel levy plan" }),
    ];
    await open();
    expect(await screen.findByText("No videos yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Play Fuel levy plan" })).toBeNull();
  });
  it("A reader sees a video an editor uploaded to Mwenendo TV", async () => {
    state.tables["ready_video_uploads"] = [
      {
        id: "u1",
        title: "Budget day special",
        public_url: "https://media.example/upload.mp4",
        format_preset: "wide",
        created_at: "2026-11-20T09:00:00Z",
      },
    ];
    await open();
    expect(await screen.findByRole("button", { name: "Play Budget day special" })).toBeTruthy();
  });
  it("A reader sees nothing from the Grok app: no broadcast from its desk and no embedded page", async () => {
    state.tables["newsroom_social_queue"] = [video("v-yt", "youtube")];
    await open();
    await screen.findByRole("button", { name: "Play Kenya share market gap" });
    expect(screen.queryByText("Grok desk broadcast")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

const newer = () => video("v-new", "youtube");
const older = () =>
  video("v-old", "youtube", {
    post_id: "story-2",
    headline: "Fuel levy plan",
    published_at: "2026-11-20T09:00:00Z",
    updated_at: "2026-11-20T09:00:00Z",
  });
const featured = async () => within(await screen.findByRole("region", { name: "Featured" }));
const signInAs = (id: string, role: string) => {
  state.user = { id };
  state.tables["user_roles"] = [{ user_id: id, role }];
};

describe("Website chart and podcast videos use landscape, while other videos keep their shape", () => {
  it("A reader plays a vertical podcast in a 16:9 TV player with the original file", async () => {
    state.tables["podcast_episodes"] = [
      {
        id: "ep-1",
        title: "Debt discussion",
        shape: "tall",
        status: "published",
        video_url: "https://media.example/podcast.mp4",
        published_at: "2026-12-05T10:00:00Z",
      },
    ];
    await open();
    const play = await screen.findByRole("button", { name: "Play Debt discussion" });
    expect(play.parentElement?.style.aspectRatio).toBe("16 / 9");
    fireEvent.click(play);
    expect(document.querySelector("video")?.getAttribute("src")).toContain("podcast.mp4");
    expect(document.querySelector("video")?.parentElement?.style.aspectRatio).toBe("16 / 9");
  });
  it("A reader plays a vertical data infographic in a 16:9 TV shelf with the original file", async () => {
    state.tables["newsroom_social_queue"] = [
      video("v-1", "youtube"),
      video("c-1", "facebook", {
        post_id: null,
        chart_id: "chart-1",
        chart_shape: "vertical",
        aspect: "1080x1920",
        headline: "GDP ranking",
        video_url: "https://media.example/chart.mp4",
        published_at: "2026-11-20T09:00:00Z",
      }),
    ];
    await open();
    const region = await screen.findByRole("region", { name: "Data infographics" });
    const play = within(region).getByRole("button", { name: "Play GDP ranking" });
    expect(play.parentElement?.style.aspectRatio).toBe("16 / 9");
    fireEvent.click(play);
    expect(region.querySelector("video")?.getAttribute("src")).toContain("chart.mp4");
    expect(region.querySelector("video")?.parentElement?.style.aspectRatio).toBe("16 / 9");
  });
  it("A reader still sees an ordinary vertical story video in its original 9:16 player", async () => {
    state.tables["newsroom_social_queue"] = [video("v-1", "youtube", { aspect: "1080x1920" })];
    await open();
    const play = await screen.findByRole("button", { name: "Play Kenya share market gap" });
    expect(play.parentElement?.style.aspectRatio).toBe("9 / 16");
  });
  it("A reader still sees a vertical editor upload in its original 9:16 player", async () => {
    state.tables["ready_video_uploads"] = [
      {
        id: "u1",
        title: "Budget special",
        public_url: "https://media.example/upload.mp4",
        format_preset: "vertical",
        created_at: "2026-12-05T10:00:00Z",
      },
    ];
    await open();
    const play = await screen.findByRole("button", { name: "Play Budget special" });
    expect(play.parentElement?.style.aspectRatio).toBe("9 / 16");
  });
});

describe("Only an admin can pin a video to the top of Mwenendo TV", () => {
  beforeEach(() => {
    state.tables["newsroom_social_queue"] = [newer(), older()];
  });

  it("A visitor sees one featured video, the newest, and no pin control", async () => {
    await open();
    expect(await (await featured()).findAllByRole("button", { name: /^Play / })).toHaveLength(1);
    expect(
      (await featured()).getByRole("button", { name: "Play Kenya share market gap" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /pin/i })).toBeNull();
  });
  it("A visitor sees the video an admin pinned as the featured video, ahead of a newer one", async () => {
    state.tables["tv_featured"] = [{ id: "default", video_id: "story-story-2" }];
    await open();
    expect(
      await (await featured()).findByRole("button", { name: "Play Fuel levy plan" }),
    ).toBeTruthy();
    expect(
      (await featured()).queryByRole("button", { name: "Play Kenya share market gap" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /pin/i })).toBeNull();
  });
  it("An admin pinning an older video makes it the featured video", async () => {
    signInAs("admin-1", "admin");
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Pin Fuel levy plan to the top" }));
    expect(
      await (await featured()).findByRole("button", { name: "Play Fuel levy plan" }),
    ).toBeTruthy();
  });
  it("An admin unpinning the featured video puts the newest video back on top", async () => {
    signInAs("admin-1", "admin");
    state.tables["tv_featured"] = [{ id: "default", video_id: "story-story-2" }];
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Unpin Fuel levy plan" }));
    expect(
      await (await featured()).findByRole("button", { name: "Play Kenya share market gap" }),
    ).toBeTruthy();
  });
  it("An editor who is not an admin sees no pin control and cannot pin a video", async () => {
    signInAs("editor-1", "moderator");
    await open();
    await (await featured()).findByRole("button", { name: "Play Kenya share market gap" });
    expect(screen.queryByRole("button", { name: /pin/i })).toBeNull();
    await expect(setTvPin({ data: { id: "story-story-2" } })).rejects.toThrow("Only an admin");
    expect(state.tables["tv_featured"] ?? []).toHaveLength(0);
  });
  it("A visitor who is not signed in cannot pin a video", async () => {
    await expect(setTvPin({ data: { id: "story-story-2" } })).rejects.toThrow();
    expect(state.tables["tv_featured"] ?? []).toHaveLength(0);
  });
});

const story = (n: number, day: string, headline: string) =>
  video(`v-${n}`, "youtube", {
    post_id: `story-${n}`,
    headline,
    published_at: `2026-11-${day}T09:00:00Z`,
    updated_at: `2026-11-${day}T09:00:00Z`,
  });
const five = () => [
  story(1, "28", "Kenya share market gap"),
  story(2, "27", "Fuel levy plan"),
  story(3, "26", "Tea auction prices"),
  story(4, "25", "Shilling holds steady"),
  story(5, "24", "Port fees review"),
];
const six = () => [...five(), story(6, "23", "Maize flour prices")];
const playNames = (el: HTMLElement) =>
  within(el)
    .getAllByRole("button", { name: /^Play / })
    .map((b) => b.getAttribute("aria-label"));

describe("Mwenendo TV lists the four most recent videos beside the featured video", () => {
  it("A visitor sees the four newest videos after the featured one, newest first, and not again under More videos", async () => {
    state.tables["newsroom_social_queue"] = six();
    await open();
    const latest = await screen.findByRole("region", { name: "Latest videos" });
    expect(playNames(latest)).toEqual([
      "Play Fuel levy plan",
      "Play Tea auction prices",
      "Play Shilling holds steady",
      "Play Port fees review",
    ]);
    expect(playNames(screen.getByRole("region", { name: "More videos" }))).toEqual([
      "Play Maize flour prices",
    ]);
  });
  it("A visitor sees the four newest videos in the list when an admin has pinned an older video as featured", async () => {
    state.tables["newsroom_social_queue"] = six();
    state.tables["tv_featured"] = [{ id: "default", video_id: "story-story-5" }];
    await open();
    const latest = await screen.findByRole("region", { name: "Latest videos" });
    expect(playNames(latest)).toEqual([
      "Play Kenya share market gap",
      "Play Fuel levy plan",
      "Play Tea auction prices",
      "Play Shilling holds steady",
    ]);
    expect((await featured()).getByRole("button", { name: "Play Port fees review" })).toBeTruthy();
  });
  it("A visitor pressing a video in the list gets that video in the main player", async () => {
    state.tables["newsroom_social_queue"] = five();
    await open();
    fireEvent.click(
      within(await screen.findByRole("region", { name: "Latest videos" })).getByRole("button", {
        name: "Play Tea auction prices",
      }),
    );
    const playing = await screen.findByRole("region", { name: "Now playing" });
    expect(playing.querySelector("video")).toBeTruthy();
    expect(within(playing).getByRole("heading", { name: "Tea auction prices" })).toBeTruthy();
  });
  it("A visitor sees no list when the featured video is the only video", async () => {
    state.tables["newsroom_social_queue"] = [story(1, "28", "Kenya share market gap")];
    await open();
    await (await featured()).findByRole("button", { name: "Play Kenya share market gap" });
    expect(screen.queryByRole("region", { name: "Latest videos" })).toBeNull();
  });
});

describe("The featured video on Mwenendo TV shows no headline below it, only the Read the story link", () => {
  it("A visitor sees the Read the story link under the featured video and no headline there", async () => {
    state.tables["newsroom_social_queue"] = five();
    await open();
    const region = await featured();
    await region.findByRole("button", { name: "Play Kenya share market gap" });
    expect(region.queryByRole("heading", { name: "Kenya share market gap" })).toBeNull();
    expect(region.getByRole("link", { name: "Read the story" }).getAttribute("href")).toBe(
      "/kenya-share-market-gap",
    );
  });
  it("A visitor sees no headline under a featured video that an admin pinned", async () => {
    state.tables["newsroom_social_queue"] = five();
    state.tables["tv_featured"] = [{ id: "default", video_id: "story-story-5" }];
    state.tables["news_posts"] = [{ id: "story-5", slug: "port-fees-review", status: "published" }];
    await open();
    const region = await featured();
    await region.findByRole("button", { name: "Play Port fees review" });
    expect(region.queryByRole("heading", { name: "Port fees review" })).toBeNull();
    expect(region.getByRole("link", { name: "Read the story" })).toBeTruthy();
  });
});
