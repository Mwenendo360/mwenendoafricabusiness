import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  feeds: vi.fn(),
  sweep: vi.fn(),
  dataDesk: vi.fn(),
  tick: vi.fn(),
  photos: vi.fn(),
  clearance: vi.fn(),
  delivery: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        insert: () => chain,
        maybeSingle: async () => ({ data: { enabled: true, emergency_stop: false, config: {} } }),
        then: (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null }),
      };
      return chain;
    },
  },
}));
vi.mock("@/lib/newsroom/pipeline.server", () => ({
  newsroomTick: mocks.tick,
  loadSettings: async () => ({ config: {} }),
}));
vi.mock("@/lib/newsroom/intelligence/engine.server", () => ({
  runIntelligenceCycle: mocks.feeds,
}));
vi.mock("@/lib/newsroom/intelligence-feed.server", () => ({ runIntelligenceSweep: mocks.sweep }));
vi.mock("@/lib/newsroom/data-desk.server", () => ({
  runAutonomousDataDesk: mocks.dataDesk,
}));
vi.mock("@/lib/newsroom/lead-retirement.server", () => ({
  retireLeadsForPublishedPosts: async () => 0,
  retireIntelligenceForPublishedPosts: async () => 0,
}));
vi.mock("@/lib/newsroom/agent-clearance.server", () => ({
  autoGenerateMissingPicturePhotos: mocks.photos,
  autoClearPassingPicturePosts: mocks.clearance,
}));
vi.mock("@/lib/newsroom/autopost.server", () => ({ processAutoPostQueue: mocks.delivery }));
vi.mock("@/lib/newsroom/queue-channels.server", () => ({
  channelPublishedStories: async () => ({ video: { queued: 0 } }),
}));

import { Route } from "@/routes/api/public/hooks/newsroom-tick";
const handlers = (
  Route as unknown as {
    server: { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } };
  }
).server.handlers;

describe("autonomous 8-stage newsroom loop", () => {
  beforeEach(() => {
    mocks.order = [];
    mocks.feeds.mockReset().mockImplementation(async () => {
      mocks.order.push("feeds");
      return { items_seen: 4 };
    });
    mocks.sweep.mockReset().mockImplementation(async () => {
      mocks.order.push("commission");
      return { commissioned: 2 };
    });
    mocks.dataDesk.mockReset().mockImplementation(async () => {
      mocks.order.push("data_desk");
      return { cards_created: 1, stock_moves_detected: 1, macro_card_created: true };
    });
    mocks.tick.mockReset().mockImplementation(async () => {
      mocks.order.push("pipeline");
      return { ok: true, stats: { processed: ["published"], discovery: { items: 4, shortlisted: 2 } } };
    });
    mocks.photos.mockReset().mockImplementation(async () => {
      mocks.order.push("photos");
      return { generated: 1 };
    });
    mocks.clearance.mockReset().mockImplementation(async () => {
      mocks.order.push("clearance");
      return { cleared: 1 };
    });
    mocks.delivery.mockReset().mockImplementation(async () => {
      mocks.order.push("delivery");
      return { sent: 1 };
    });
  });

  it("executes feeds -> radar/triage -> data_desk -> pipeline -> image_fill -> clearance -> Buffer delivery", async () => {
    const response = await handlers.POST({
      request: new Request("https://mwenendo.news/api/public/hooks/newsroom-tick"),
    });
    expect(response.status).toBe(200);
    expect(mocks.order).toEqual([
      "feeds",
      "commission",
      "data_desk",
      "pipeline",
      "photos",
      "clearance",
      "delivery",
    ]);
    const body = await response.json();
    expect(body.summary).toMatchObject({
      items_fetched: 4,
      leads_created: 2,
      articles_published: 1,
      data_cards_created: 1,
      photos_generated: 1,
      social_cleared: 1,
      social_sent: 1,
      stage_failures: 0,
    });
  });

  it("can verify commissioning without invoking writing or publication", async () => {
    const response = await handlers.POST({
      request: new Request(
        "https://mwenendo.news/api/public/hooks/newsroom-tick?only=intelligence",
      ),
    });
    expect((await response.json()).intelligence.commissioned).toBe(2);
    expect(mocks.tick).not.toHaveBeenCalled();
  });

  it("retries transient stage failures once and never stalls subsequent stages", async () => {
    mocks.feeds
      .mockRejectedValueOnce(new Error("ETIMEDOUT temporary RSS failure"))
      .mockImplementationOnce(async () => {
        mocks.order.push("feeds");
        return { items_seen: 3 };
      });
    mocks.photos.mockRejectedValue(new Error("Gemini rate limit"));
    const response = await handlers.POST({
      request: new Request("https://mwenendo.news/api/public/hooks/newsroom-tick"),
    });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(mocks.feeds).toHaveBeenCalledTimes(2);
    expect(result.summary.stage_failures).toBe(1);
    expect(mocks.clearance).toHaveBeenCalledTimes(1);
    expect(mocks.delivery).toHaveBeenCalledWith({}, { limit: 6 });
  });
});
