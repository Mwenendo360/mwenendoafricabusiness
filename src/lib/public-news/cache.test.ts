import { describe, expect, it } from "vitest";
import { createPublicCache, type CacheStore, type SavedValue } from "./cache.server";
import {
  FRESH_MS,
  RETAIN_MS,
  PUBLIC_CACHE_CONTROL,
  publicPageRequest,
  publicPageHeaders,
} from "./cache-policy";
import { filterSnapshot, type SnapshotPost } from "./snapshot";

function store(): CacheStore {
  const entries = new Map<string, SavedValue<unknown>>();
  return {
    read: async (key) => entries.get(key),
    write: async (key, value) => {
      entries.set(key, value);
    },
  };
}
const unavailable = () => ({ posts: [], unavailable: true });
const fail = async () => {
  throw new Error("database paused");
};

describe("public last-good reads", () => {
  it("serves the previous successful article list during a paused-database outage", async () => {
    let clock = 1;
    const cache = createPublicCache({ store: store(), now: () => clock });
    const value = { posts: [{ id: "published-1" }] };
    await cache.read(
      "list",
      async () => value,
      () => undefined,
      unavailable,
    );
    clock += FRESH_MS + 1;
    const result = await cache.read("list", fail, () => undefined, unavailable);
    expect(result.source).toBe("stale");
    expect(result.value).toEqual(value);
  });
  it("serves the edited article after its saved copy is forgotten, on this server and on another", async () => {
    const entries = new Map<string, SavedValue<unknown>>();
    const shared: CacheStore = {
      read: async (key) => entries.get(key),
      write: async (key, value) => {
        entries.set(key, value);
      },
      remove: async (key) => {
        entries.delete(key);
      },
    };
    let clock = 1;
    let caption = "";
    const live = async () => ({ caption });
    const editor = createPublicCache({ store: shared, now: () => clock });
    const reader = createPublicCache({ store: shared, now: () => clock });
    await editor.read(
      "article:story",
      live,
      () => undefined,
      () => ({ caption: "" }),
    );
    await reader.read(
      "article:story",
      live,
      () => undefined,
      () => ({ caption: "" }),
    );
    caption = "The chairman at the annual meeting.";
    await editor.forget("article:story");
    expect(
      (
        await editor.read(
          "article:story",
          live,
          () => undefined,
          () => ({ caption: "" }),
        )
      ).value.caption,
    ).toBe(caption);
    entries.delete("article:story");
    clock += 31_000;
    expect(
      (
        await reader.read(
          "article:story",
          live,
          () => undefined,
          () => ({ caption: "" }),
        )
      ).value.caption,
    ).toBe(caption);
  });
  it("retains edge copies across an isolate restart", async () => {
    const storage = store();
    const first = createPublicCache({ store: storage, now: () => 1 });
    await first.read(
      "article",
      async () => ({ body: "Verified published article" }),
      () => undefined,
      () => ({ body: "" }),
    );
    const next = createPublicCache({ store: storage, now: () => FRESH_MS + 2 });
    const result = await next.read(
      "article",
      fail,
      () => undefined,
      () => ({ body: "" }),
    );
    expect(result.value.body).toBe("Verified published article");
    expect(result.source).toBe("stale");
  });
  it("uses the bundled copy at a cold edge location when live reads fail", async () => {
    const cache = createPublicCache({ store: store() });
    const result = await cache.read(
      "article",
      fail,
      () => ({ body: "Saved public story" }),
      () => ({ body: "" }),
    );
    expect(result.value.body).toBe("Saved public story");
    expect(result.source).toBe("snapshot");
  });
  it("returns unavailable, not a rejected promise, when no copy has ever existed", async () => {
    const cache = createPublicCache({ store: store() });
    const result = await cache.read("cold", fail, () => undefined, unavailable);
    expect(result.value).toEqual({ posts: [], unavailable: true });
    expect(result.source).toBe("unavailable");
  });
  it("does not overwrite successful data with an unavailable result", async () => {
    let clock = 1;
    const storage = store();
    const cache = createPublicCache({ store: storage, now: () => clock });
    await cache.read(
      "list",
      async () => ({ posts: [{ id: "retained" }] }),
      () => undefined,
      unavailable,
    );
    clock += FRESH_MS + 1;
    await cache.read("list", fail, () => undefined, unavailable);
    expect((await storage.read("list"))?.value).toEqual({ posts: [{ id: "retained" }] });
    expect((await storage.read("list"))?.savedAt).toBe(1);
  });
  it("refreshes on recovery instead of permanently returning the old copy", async () => {
    let clock = 1;
    const cache = createPublicCache({ store: store(), now: () => clock });
    await cache.read(
      "list",
      async () => "old",
      () => undefined,
      () => "unavailable",
    );
    clock += FRESH_MS + 1;
    await cache.read(
      "list",
      fail,
      () => undefined,
      () => "unavailable",
    );
    clock += 30_001;
    const result = await cache.read(
      "list",
      async () => "new",
      () => undefined,
      () => "unavailable",
    );
    expect(result.value).toBe("new");
    expect(result.source).toBe("live");
  });
  it("never serves a cache copy older than seven days", async () => {
    let clock = 1;
    const cache = createPublicCache({ store: store(), now: () => clock });
    await cache.read(
      "list",
      async () => "expired",
      () => undefined,
      () => "unavailable",
    );
    clock += RETAIN_MS + 1;
    const result = await cache.read(
      "list",
      fail,
      () => undefined,
      () => "unavailable",
    );
    expect(result.value).toBe("unavailable");
  });
  it("bounds hung reads and aborts them", async () => {
    const cache = createPublicCache({ store: store(), timeoutMs: 10 });
    let aborted = false;
    const result = await cache.read(
      "hang",
      (signal) => {
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        return new Promise<never>(() => {});
      },
      () => undefined,
      unavailable,
    );
    expect(aborted).toBe(true);
    expect(result.source).toBe("unavailable");
  });
  it("deduplicates concurrent reads and avoids repeat outages within the retry window", async () => {
    const cache = createPublicCache({ store: store() });
    let calls = 0;
    const live = async () => {
      calls++;
      throw new Error("paused");
    };
    await Promise.all(
      Array.from({ length: 10 }, () => cache.read("list", live, () => undefined, unavailable)),
    );
    await cache.read("other-filter", live, () => undefined, unavailable);
    expect(calls).toBe(1);
  });
  it("a successful confirmed absence replaces stale article content", async () => {
    let clock = 1;
    const cache = createPublicCache({ store: store(), now: () => clock });
    await cache.read(
      "article",
      async () => ({ post: "public" as string | null }),
      () => undefined,
      () => ({ post: null }),
    );
    clock += FRESH_MS + 1;
    const result = await cache.read(
      "article",
      async () => ({ post: null }),
      () => undefined,
      () => ({ post: null }),
    );
    expect(result.value.post).toBeNull();
    expect(result.source).toBe("live");
  });
});

describe("shared-cache safety", () => {
  const request = (path = "/", headers: Record<string, string> = {}) =>
    new Request(`https://mwenendo.news${path}`, { headers: { accept: "text/html", ...headers } });
  it("allows public pages but never newsroom, auth, TV, RPC or API requests", () => {
    for (const path of ["/", "/news", "/a-public-story", "/category/african-business"])
      expect(publicPageRequest(request(path))).toBe(true);
    for (const path of [
      "/newsroom",
      "/auth",
      "/tv",
      "/news/tv",
      "/_serverFn/read",
      "/api/public/v1/news/latest",
      "/newsroom/story/123",
    ])
      expect(publicPageRequest(request(path))).toBe(false);
  });
  it("never shares requests containing session cookies or bearer tokens", () => {
    expect(publicPageRequest(request("/", { cookie: "session=test" }))).toBe(false);
    expect(publicPageRequest(request("/", { authorization: "Bearer test" }))).toBe(false);
    const response = publicPageHeaders(
      request("/", { cookie: "session=test" }),
      new Response("public", { headers: { "content-type": "text/html" } }),
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("adds stale-if-error only to successful public HTML", () => {
    const response = publicPageHeaders(
      request(),
      new Response("news", { headers: { "content-type": "text/html" } }),
    );
    expect(response.headers.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(response.headers.get("vary")).toContain("Cookie");
    expect(
      publicPageHeaders(request(), new Response("error", { status: 500 })).headers.get(
        "cache-control",
      ),
    ).not.toBe(PUBLIC_CACHE_CONTROL);
  });
  it("does not cache a cold-cache unavailable page as fresh news", () => {
    const response = publicPageHeaders(
      request(),
      new Response("unavailable", {
        headers: { "content-type": "text/html", "x-mwenendo-fallback": "unavailable" },
      }),
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});

it("snapshot filtering excludes private and future articles and preserves exact category, geography and pagination", () => {
  const row = {
    id: "public",
    title: "Public news",
    slug: "public-news",
    visibility: "public",
    published_at: "2026-11-24T10:00:00Z",
    category: "african-business",
    section: "banking",
    sectors: ["finance"],
    geographies: ["kenya"],
    surfaces: ["news"],
    priority: 1,
  } as SnapshotPost;
  const rows = [
    row,
    { ...row, id: "private", visibility: "private" },
    { ...row, id: "future", published_at: "2027-01-01T00:00:00Z" },
    { ...row, id: "other", category: "african-markets" },
  ];
  const now = Date.parse("2026-11-24T15:00:00Z");
  expect(
    filterSnapshot(
      rows,
      {
        category: "african-business",
        geography: "kenya",
        sector: "finance",
        section: "banking",
        surface: "news",
        limit: 1,
      },
      now,
    ).map((p) => p.id),
  ).toEqual(["public"]);
  expect(filterSnapshot(rows, { geography: "uganda" }, now)).toEqual([]);
  expect(filterSnapshot(rows, { before: "2026-11-24T09:00:00Z" }, now)).toEqual([]);
});
