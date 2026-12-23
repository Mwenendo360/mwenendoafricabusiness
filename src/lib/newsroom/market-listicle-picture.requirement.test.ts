import { beforeEach, describe, expect, it, vi } from "vitest";
import { AFRICAN_GDP } from "./market-race";
import { marketProjectSchema } from "./market-social";
import { draftMarketListicle } from "./market-listicle";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, cover: vi.fn() }));
const db = vi.hoisted(() => ({
  from: (table: string) => {
    const all = () => (state.tables[table] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let patch: Row | null = null;
    let added: Row | null = null;
    const settle = () => {
      const rows = added ? [added] : all().filter((r) => filters.every((f) => f(r)));
      if (added && !all().includes(added)) all().push(added);
      if (patch) for (const row of rows) Object.assign(row, patch);
      return { data: rows, error: null };
    };
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => {
        filters.push((r) => r[key] === value);
        return q;
      },
      insert: (row: Row) => {
        added = { id: "77777777-7777-4777-8777-777777777777", ...row };
        return q;
      },
      update: (row: Row) => {
        patch = row;
        return q;
      },
      maybeSingle: async () => ({ data: settle().data[0] ?? null, error: null }),
      single: async () => ({ data: settle().data[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve(settle()),
    };
    return q;
  },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (h: (args: unknown) => unknown) => (data: unknown) =>
        h({ data, context: { userId: "editor", db } }),
    };
    return b;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("./pipeline.server", () => ({ loadSettings: async () => ({}) }));
vi.mock("./cover.server", () => ({
  generateNewsroomCover: state.cover,
  withManualImageGeneration: (fn: () => unknown) => fn(),
  lastCoverBlock: () => null,
}));
import { saveMarketListicle } from "./market-race.functions";
const CHART = "55555555-5555-4555-8555-555555555555";
const POSTER = "https://media.example/chart-screenshot.jpg";
const PHOTO = "https://media.example/editorial-photo.jpg";
const project = marketProjectSchema.parse({
  dataset: AFRICAN_GDP,
  shape: "vertical",
  seconds: 60,
  top: 10,
  fps: 30,
  start: 2000,
  end: 2025,
  sound: true,
});
const draft = draftMarketListicle(project);
const request = () =>
  saveMarketListicle({
    chart_id: CHART,
    title: draft.title,
    excerpt: draft.excerpt,
    body: draft.body,
    category: "african-economy",
  } as never);
const article = () => state.tables["news_posts"]?.[0];

describe("Listicle preview pictures use the normal article picture workflow, never a video screenshot", () => {
  beforeEach(() => {
    state.tables = {
      market_charts: [{ id: CHART, project, poster_url: POSTER, article_id: null }],
      news_posts: [],
    };
    state.cover.mockReset();
    state.cover.mockResolvedValue({
      url: PHOTO,
      alt: "People working in an African factory",
      path: "photo.jpg",
    });
  });
  it("An editor saves a new listicle with an editorial photograph instead of the video screenshot", async () => {
    await request();
    expect(article()?.["cover_image_url"]).toBe(PHOTO);
    expect(state.cover).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "article-preview",
        headline: draft.title,
        articleBody: expect.any(String),
      }),
    );
  });
  it("An editor saving an older screenshot-covered draft gets a normal editorial picture", async () => {
    state.tables["news_posts"] = [
      { id: "article-1", slug: "ranking", status: "draft", cover_image_url: POSTER },
    ];
    const chart = state.tables["market_charts"]?.[0];
    if (chart) chart["article_id"] = "article-1";
    await request();
    expect(article()?.["cover_image_url"]).toBe(PHOTO);
  });
  it("An editor resaving a listicle retains its existing editorial picture without generating another", async () => {
    state.tables["news_posts"] = [
      {
        id: "article-1",
        slug: "ranking",
        status: "draft",
        cover_image_url: PHOTO,
        image_type: "ai",
      },
    ];
    const chart = state.tables["market_charts"]?.[0];
    if (chart) chart["article_id"] = "article-1";
    await request();
    expect(article()?.["cover_image_url"]).toBe(PHOTO);
    expect(state.cover).not.toHaveBeenCalled();
  });
  it("An editor whose picture cannot be acquired never gets the screenshot as a fallback", async () => {
    state.cover.mockResolvedValue(null);
    await expect(request()).rejects.toThrow(/picture/i);
    expect(article()?.["cover_image_url"]).not.toBe(POSTER);
  });
  it("An editor can save an editorially illustrated listicle before the chart has a screenshot", async () => {
    const chart = state.tables["market_charts"]?.[0];
    if (chart) chart["poster_url"] = null;
    await request();
    expect(article()?.["cover_image_url"]).toBe(PHOTO);
  });
  it("An editor cannot accidentally replace the picture on a published article by resaving its listicle", async () => {
    state.tables["news_posts"] = [
      { id: "article-1", slug: "ranking", status: "published", cover_image_url: PHOTO },
    ];
    const chart = state.tables["market_charts"]?.[0];
    if (chart) chart["article_id"] = "article-1";
    await expect(request()).rejects.toThrow("already live");
    expect(article()?.["cover_image_url"]).toBe(PHOTO);
    expect(state.cover).not.toHaveBeenCalled();
  });
});
