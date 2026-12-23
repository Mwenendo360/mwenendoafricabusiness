import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFirestoreDbClient,
  isFirestoreQuotaCooldownActive,
  resetFirestoreCacheForTests,
} from "./db.server";
import {
  readBillionaireIndex,
  resetBillionaireIndexCacheForTests,
} from "../billionaire-index.server";

function makeDoc(collection: string, id: string, fields: Record<string, unknown>) {
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "number") {
      mapped[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    } else if (v === null) {
      mapped[k] = { nullValue: null };
    } else {
      mapped[k] = { stringValue: String(v) };
    }
  }
  return {
    document: {
      name: `projects/test/databases/(default)/documents/${collection}/${id}`,
      fields: mapped,
    },
  };
}

describe("db.server quota efficiency & caching", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetFirestoreCacheForTests();
    resetBillionaireIndexCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("coalesces concurrent identical reads and caches subsequent reads", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify([makeDoc("site_settings", "default", { site_name: "Mwenendo" })]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-1", userId: "u1" });
    const [a, b, c] = await Promise.all([
      db.from("site_settings").select("*"),
      db.from("site_settings").select("*"),
      db.from("site_settings").select("*"),
    ]);

    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
    expect(c.error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const d = await db.from("site_settings").select("*");
    expect(d.error).toBeNull();
    expect(d.data).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("pushes safe limit and maybeSingle(1) down into Firestore structuredQuery", async () => {
    const limits: number[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: { limit?: number };
      };
      limits.push(parsed.structuredQuery?.limit ?? -1);
      return new Response(JSON.stringify([makeDoc("tv_featured", "item-1", { title: "Clip" })]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient();
    await db.from("tv_featured").select("*").limit(7);
    await db.from("site_settings").select("*").maybeSingle();

    expect(limits).toEqual([7, 1]);
  });

  it("hoists conflict scan in bulk upsert and invalidates read cache on write", async () => {
    let runQueryCount = 0;
    let patchCount = 0;
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      if (href.includes(":runQuery")) {
        runQueryCount++;
        return new Response(
          JSON.stringify([makeDoc("app_settings", "cfg-1", { key: "africa", value: "Africa" })]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (init?.method === "PATCH") {
        patchCount++;
        return new Response(
          JSON.stringify(
            makeDoc("app_settings", "cfg-1", { key: "africa", value: "Africa" }).document,
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    await db.from("app_settings").select("*");
    expect(runQueryCount).toBe(1);

    await db.from("app_settings").upsert(
      [
        { key: "africa", value: "Africa Updated" },
        { key: "markets", value: "Markets" },
        { key: "tech", value: "Tech" },
      ],
      { onConflict: "key" },
    );
    // 1 initial select + 1 hoisted conflict scan across all 3 items (not 3 separate scans).
    expect(runQueryCount).toBe(2);
    expect(patchCount).toBe(3);

    // Cache was invalidated by upsert, so the next read fetches fresh state once.
    await db.from("app_settings").select("*");
    expect(runQueryCount).toBe(3);
  });

  it("activates 429 quota cooldown, avoids repeat network reads, and falls back cleanly in Billionaire Index", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const forbesRows = Array.from({ length: 12 }, (_, idx) => ({
      uri: `african-${idx + 1}`,
      personName: `African Leader ${idx + 1}`,
      finalWorth: 20000 - idx * 500,
      estWorthPrev: 19900 - idx * 500,
      countryOfCitizenship: idx % 2 === 0 ? "Nigeria" : "South Africa",
      rank: 50 + idx,
      source: "Industry",
      industries: ["Finance"],
      timestamp: 1796623502161,
    }));
    const worldPadding = Array.from({ length: 500 }, (_, idx) => ({
      uri: `global-${idx}`,
      personName: `Global ${idx}`,
      finalWorth: 1500,
      estWorthPrev: 1500,
      countryOfCitizenship: "United States",
      rank: 100 + idx,
      source: "Tech",
      industries: ["Technology"],
      timestamp: 1796623502161,
    }));

    let firestoreCalls = 0;
    let forbesCalls = 0;
    const fetchMock = vi.fn(async (url: unknown) => {
      const href = String(url);
      if (href.includes("firestore.googleapis.com")) {
        firestoreCalls++;
        return new Response(
          JSON.stringify([
            { error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } },
          ]),
          { status: 429, headers: { "Content-Type": "application/json" } },
        );
      }
      if (href.includes("forbes.com")) {
        forbesCalls++;
        return new Response(
          JSON.stringify({ personList: { personsLists: [...forbesRows, ...worldPadding] } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await readBillionaireIndex();
    expect(first.unavailable).toBe(false);
    expect(first.entries).toHaveLength(12);
    expect(isFirestoreQuotaCooldownActive()).toBe(true);
    expect(firestoreCalls).toBe(1);
    expect(forbesCalls).toBe(1);
    // Clean 429 fallback does not emit console.warn JSON noise.
    expect(warnSpy).not.toHaveBeenCalled();

    // Second call uses cached fallback with zero Firestore or Forbes calls.
    const second = await readBillionaireIndex();
    expect(second.entries).toHaveLength(12);
    expect(firestoreCalls).toBe(1);
    expect(forbesCalls).toBe(1);

    // Direct DB read during cooldown fails fast with code 429 without hitting Firestore network.
    const db = createFirestoreDbClient();
    const res = await db.from("newsroom_leads").select("*");
    expect(res.error?.code).toBe("429");
    expect(firestoreCalls).toBe(1);
  });

  it("supports nested JSON path filters/projections, object contains, OR/AND/IN/OV, and storage.list()", async () => {
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("firebasestorage.googleapis.com")) {
        return new Response(JSON.stringify({ items: [{ name: "uid123/news/cover-1.png" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (href.includes(":runQuery")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          structuredQuery?: { from?: Array<{ collectionId?: string }> };
        };
        const col = body.structuredQuery?.from?.[0]?.collectionId;
        if (col === "newsroom_social_queue") {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: "projects/test/databases/(default)/documents/newsroom_social_queue/q1",
                  fields: {
                    post_kind: { stringValue: "video" },
                    status: { stringValue: "published" },
                    placements: { arrayValue: { values: [{ stringValue: "breaking" }] } },
                    card_spec: {
                      mapValue: {
                        fields: {
                          marketChart: { booleanValue: true },
                          marketChartId: { stringValue: "chart-1" },
                          videoUrl: {
                            stringValue: "https://mwenendo.news/api/public/news-image/abc",
                          },
                          marketChartMeta: {
                            mapValue: { fields: { shape: { stringValue: "wide" } } },
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                document: {
                  name: "projects/test/databases/(default)/documents/newsroom_social_queue/q2",
                  fields: {
                    post_kind: { stringValue: "video" },
                    status: { stringValue: "processing" },
                    lease_until: { stringValue: "2025-01-01T00:00:00.000Z" },
                    card_spec: { mapValue: { fields: { marketChart: { booleanValue: false } } } },
                  },
                },
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok", userId: "uid123" });
    const projected = await db
      .from("newsroom_social_queue")
      .select("id, video_url:card_spec->>videoUrl, shape:card_spec->marketChartMeta->>shape")
      .contains("card_spec", { marketChart: true, marketChartId: "chart-1" })
      .not("card_spec->>videoUrl", "is", null)
      .or("status.eq.published,placements.ov.{breaking}")
      .single();
    expect(projected.error).toBeNull();
    expect(projected.data).toEqual({
      id: "q1",
      video_url: "https://mwenendo.news/api/public/news-image/abc",
      shape: "wide",
    });

    const staleOr = await db
      .from("newsroom_social_queue")
      .select("id")
      .or("status.eq.pending,and(status.eq.processing,lease_until.lt.2026-01-01)")
      .order("status", { ascending: true });
    expect(staleOr.data).toEqual([{ id: "q2" }]);

    const missing = await db
      .from("newsroom_social_queue")
      .select("id")
      .eq("id", "does-not-exist")
      .single();
    expect(missing.error?.code).toBe("NOT_FOUND");

    const listed = await db.storage
      .from("news-media")
      .list("uid123/news", { search: "cover-1.png", limit: 5 });
    expect(listed.error).toBeNull();
    expect(listed.data).toEqual([{ name: "cover-1.png" }]);
  });
});
