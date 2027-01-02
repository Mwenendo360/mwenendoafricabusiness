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

  it("uses direct single-document PATCH/DELETE for eq('id', ...) without scanning the collection and handles 404", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      const method = init?.method ?? "GET";
      calls.push({ url: href, method });
      if (href.includes("/newsroom_sources/missing") && method === "PATCH") {
        return new Response(
          JSON.stringify({
            error: { code: 404, message: "Document not found", status: "NOT_FOUND" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (href.includes("/newsroom_sources/src-1") && method === "PATCH") {
        return new Response(
          JSON.stringify(makeDoc("newsroom_sources", "src-1", { name: "Updated Source" }).document),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (href.includes("/newsroom_sources/src-1") && method === "DELETE") {
        return new Response("{}", { status: 200 });
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });

    const upd = await db
      .from("newsroom_sources")
      .update({ name: "Updated Source" })
      .eq("id", "src-1");
    expect(upd.error).toBeNull();

    const del = await db.from("newsroom_sources").delete().eq("id", "src-1");
    expect(del.error).toBeNull();

    const missingList = await db
      .from("newsroom_sources")
      .update({ name: "Ghost" })
      .eq("id", "missing");
    expect(missingList.error).toBeNull();
    expect(missingList.data).toEqual([]);

    const missingSingle = await db
      .from("newsroom_sources")
      .update({ name: "Ghost" })
      .eq("id", "missing")
      .single();
    expect(missingSingle.error?.code).toBe("NOT_FOUND");

    // Zero full-collection :runQuery scans for direct-ID updates or deletes.
    expect(calls.some((c) => c.url.includes(":runQuery"))).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(["PATCH", "DELETE", "PATCH", "PATCH"]);
  });

  it("activates 429 cooldown on write/update/delete errors and short-circuits subsequent mutations", async () => {
    let networkCalls = 0;
    const fetchMock = vi.fn(async () => {
      networkCalls++;
      return new Response(
        JSON.stringify({
          error: { code: 429, message: "Quota exceeded.", status: "RESOURCE_EXHAUSTED" },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });

    const firstUpdate = await db
      .from("newsroom_sources")
      .update({ enabled: true })
      .eq("id", "src-1");
    expect(firstUpdate.error?.code).toBe("429");
    expect(isFirestoreQuotaCooldownActive()).toBe(true);
    expect(networkCalls).toBe(1);

    // Subsequent upsert, update, and delete fail fast during cooldown without network calls.
    const nextUpsert = await db
      .from("newsroom_sources")
      .upsert({ id: "src-2", name: "Test" }, { onConflict: "id" });
    const nextUpdate = await db
      .from("newsroom_sources")
      .update({ enabled: false })
      .eq("id", "src-2");
    const nextDelete = await db.from("newsroom_sources").delete().eq("id", "src-2");

    expect(nextUpsert.error?.code).toBe("429");
    expect(nextUpdate.error?.code).toBe("429");
    expect(nextDelete.error?.code).toBe("429");
    expect(networkCalls).toBe(1);
  });

  it("caches authenticated newsroom_sources reads for 30m and invalidates immediately on mutation", async () => {
    const baseTime = Date.parse("2026-12-24T10:00:00.000Z");
    vi.spyOn(Date, "now").mockReturnValue(baseTime);

    let runQueryCount = 0;
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      if (href.includes(":runQuery")) {
        runQueryCount++;
        return new Response(
          JSON.stringify([
            makeDoc("newsroom_sources", "src-1", { name: "CBK", domain: "centralbank.go.ke" }),
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (init?.method === "PATCH") {
        return new Response(
          JSON.stringify(
            makeDoc("newsroom_sources", "src-1", { name: "CBK", domain: "centralbank.go.ke" })
              .document,
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });

    const first = await db.from("newsroom_sources").select("*");
    expect(first.error).toBeNull();
    expect(first.data).toHaveLength(1);
    expect(runQueryCount).toBe(1);

    // 20 minutes later: still served from 30-minute cache with zero extra reads.
    vi.spyOn(Date, "now").mockReturnValue(baseTime + 20 * 60_000);
    const second = await db.from("newsroom_sources").select("*");
    expect(second.error).toBeNull();
    expect(second.data).toHaveLength(1);
    expect(runQueryCount).toBe(1);

    // Explicit mutation invalidates cache immediately so next read fetches fresh state.
    await db.from("newsroom_sources").update({ name: "CBK Updated" }).eq("id", "src-1");
    const afterMutation = await db.from("newsroom_sources").select("*");
    expect(afterMutation.error).toBeNull();
    expect(runQueryCount).toBe(2);
  });

  it("serves stale backup docs for newsroom_sources up to 24h during 429 cooldown", async () => {
    const baseTime = Date.parse("2026-12-24T10:00:00.000Z");
    vi.spyOn(Date, "now").mockReturnValue(baseTime);

    let callCount = 0;
    const fetchMock = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify([
            makeDoc("newsroom_sources", "src-1", {
              name: "Treasury",
              domain: "treasury.go.ke",
            }),
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify([
          { error: { code: 429, message: "Quota exceeded.", status: "RESOURCE_EXHAUSTED" } },
        ]),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const initial = await db.from("newsroom_sources").select("*");
    expect(initial.data).toHaveLength(1);
    expect(callCount).toBe(1);

    // Advance 6 hours (past 30m fresh TTL, well inside 24h stale backup window).
    vi.spyOn(Date, "now").mockReturnValue(baseTime + 6 * 60 * 60_000);
    const onQuotaHit = await db.from("newsroom_sources").select("*");
    expect(isFirestoreQuotaCooldownActive()).toBe(true);
    expect(onQuotaHit.error).toBeNull();
    expect(onQuotaHit.data).toHaveLength(1);
    expect(callCount).toBe(2);

    // Subsequent call during cooldown serves the same stale backup with zero network calls.
    const duringCooldown = await db.from("newsroom_sources").select("*");
    expect(duringCooldown.error).toBeNull();
    expect(duringCooldown.data).toHaveLength(1);
    expect(callCount).toBe(2);
  });

  it("uses direct single-document GET for select with eq('id', ...) without scanning :runQuery", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      const method = init?.method ?? "GET";
      calls.push({ url: href, method });
      if (href.includes("/newsroom_leads/lead-beyond-500") && method === "GET") {
        return new Response(
          JSON.stringify(
            makeDoc("newsroom_leads", "lead-beyond-500", {
              title: "Top Story Ready",
              status: "shortlisted",
            }).document,
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (href.includes("/newsroom_leads/missing-lead") && method === "GET") {
        return new Response(
          JSON.stringify({ error: { code: 404, message: "Not found", status: "NOT_FOUND" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const found = await db
      .from("newsroom_leads")
      .select("*")
      .eq("id", "lead-beyond-500")
      .maybeSingle();
    expect(found.error).toBeNull();
    expect(found.data).toMatchObject({
      id: "lead-beyond-500",
      title: "Top Story Ready",
      status: "shortlisted",
    });

    const absent = await db
      .from("newsroom_leads")
      .select("*")
      .eq("id", "missing-lead")
      .maybeSingle();
    expect(absent.error).toBeNull();
    expect(absent.data).toBeNull();

    expect(calls.some((c) => c.url.includes(":runQuery"))).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  it("pushes composite AND filters, falls back gracefully on FAILED_PRECONDITION, and short-circuits empty IN()", async () => {
    const queries: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: Record<string, unknown>;
      };
      const sq = body.structuredQuery ?? {};
      queries.push(sq);

      // Simulate missing composite index on the first query (status + published_at range).
      if (queries.length === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: "The query requires an index.",
              status: "FAILED_PRECONDITION",
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      // Fallback single-equality query succeeds.
      return new Response(
        JSON.stringify([
          makeDoc("articles", "post-older", {
            status: "published",
            published_at: "2026-12-01T00:00:00.000Z",
          }),
          makeDoc("articles", "post-recent", {
            status: "published",
            published_at: "2026-12-25T00:00:00.000Z",
          }),
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });

    // Empty .in() must return [] immediately without hitting Firestore.
    const empty = await db.from("newsroom_leads").select("*").in("status", []);
    expect(empty.error).toBeNull();
    expect(empty.data).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(0);

    const res = await db
      .from("news_posts")
      .select("id, status, published_at")
      .eq("status", "published")
      .gte("published_at", "2026-12-24T00:00:00.000Z");
    expect(res.error).toBeNull();
    expect(res.data).toEqual([
      { id: "post-recent", status: "published", published_at: "2026-12-25T00:00:00.000Z" },
    ]);
    expect(queries[0]?.["where"]).toMatchObject({
      compositeFilter: { op: "AND" },
    });
    expect(queries[1]?.["where"]).toMatchObject({
      fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL" },
    });
    expect(queries[1]?.["limit"]).toBe(1000);
  });

  it("paginates unfiltered range queries past 500 documents via __name__ cursor", async () => {
    const queries: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: Record<string, unknown>;
      };
      const sq = body.structuredQuery ?? {};
      queries.push(sq);

      const isPage2 = Boolean(sq["startAt"]);
      const docs = isPage2
        ? Array.from({ length: 5 }, (_, i) =>
            makeDoc("articles", `a-${String(1000 + i).padStart(4, "0")}`, {
              status: "published",
              title: `Post ${1000 + i}`,
            }),
          )
        : Array.from({ length: 1000 }, (_, i) =>
            makeDoc("articles", `a-${String(i).padStart(4, "0")}`, {
              status: "published",
              title: `Post ${i}`,
            }),
          );
      return new Response(JSON.stringify(docs), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const paged = await db.from("news_posts").select("id").order("id").range(1000, 1004);
    expect(paged.error).toBeNull();
    expect(paged.data).toEqual([
      { id: "a-1000" },
      { id: "a-1001" },
      { id: "a-1002" },
      { id: "a-1003" },
      { id: "a-1004" },
    ]);
    expect(queries.length).toBe(2);
    expect(queries[0]?.["orderBy"]).toEqual([
      { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
    ]);
    expect(queries[1]?.["startAt"]).toBeTruthy();
  });

  it("uses direct single-document PATCH on news_posts without clobbering author_uid or created_at_ts", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify(
          makeDoc("articles", "post-beyond-500", {
            status: "published",
            visibility: "public",
          }).document,
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const upd = await db
      .from("news_posts")
      .update({
        status: "published",
        visibility: "public",
        author_uid: "should-not-overwrite",
        created_at_ts: "should-not-overwrite",
      })
      .eq("id", "post-beyond-500");

    expect(upd.error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(capturedUrl).toContain("/articles/post-beyond-500?");
    expect(capturedUrl).not.toContain("author_uid");
    expect(capturedUrl).not.toContain("created_at_ts");
    const fields = (capturedBody["fields"] ?? {}) as Record<string, unknown>;
    expect(fields["author_uid"]).toBeUndefined();
    expect(fields["created_at_ts"]).toBeUndefined();
    expect(fields["status"]).toEqual({ stringValue: "published" });
  });

  it("omits forbidden timestamp fields when upserting newsroom_media_chunks and newsroom_media_objects", async () => {
    const writes: Array<{ url: string; fieldKeys: string[] }> = [];
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { fields?: Record<string, unknown> };
      writes.push({
        url: String(url),
        fieldKeys: Object.keys(body.fields ?? {}).sort(),
      });
      return new Response(
        JSON.stringify({
          name: "projects/test/databases/(default)/documents/newsroom_media_chunks/obj_0",
          fields: body.fields ?? {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    await db.from("newsroom_media_chunks").upsert(
      {
        id: "m_abc_0",
        object_id: "m_abc",
        chunk_index: 0,
        data_b64: "AAAA",
      },
      { onConflict: "id" },
    );
    await db.from("newsroom_media_objects").upsert(
      {
        id: "m_abc",
        path: "admin-1/market/c1/chart-1.mp4",
        bucket: "news-media",
        content_type: "video/mp4",
        byte_length: 100,
        storage_backend: "firestore_chunks",
        download_token: null,
        chunk_count: 1,
        updated_at: "2026-12-27T00:00:00.000Z",
      },
      { onConflict: "id" },
    );

    expect(writes[0]?.fieldKeys).toEqual(["chunk_index", "data_b64", "object_id"]);
    expect(writes[1]?.fieldKeys).toEqual([
      "bucket",
      "byte_length",
      "chunk_count",
      "content_type",
      "download_token",
      "path",
      "storage_backend",
      "updated_at",
    ]);
  });

  it("pushes limit=1 and field projection for authenticated maybeSingle, while anon public reads still match slugs", async () => {
    const authQueries: Array<Record<string, unknown>> = [];
    const anonLimits: number[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const hasAuth = Boolean(headers["Authorization"] || headers["authorization"]);
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: Record<string, unknown>;
      };
      const sq = body.structuredQuery ?? {};
      if (hasAuth) {
        authQueries.push(sq);
        return new Response(
          JSON.stringify([
            makeDoc("articles", "post-1", {
              slug: "nairobi-rate-decision",
              title: "CBK holds rate",
              status: "published",
              visibility: "public",
            }),
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      anonLimits.push(Number(sq["limit"] ?? 0));
      return new Response(
        JSON.stringify([
          makeDoc("articles", "post-other", {
            slug: "other-story",
            title: "Other story",
            status: "published",
            visibility: "public",
          }),
          makeDoc("articles", "post-target", {
            slug: "nairobi-rate-decision",
            title: "Target story",
            status: "published",
            visibility: "public",
          }),
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const authDb = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const authRes = await authDb
      .from("news_posts")
      .select("id, title")
      .eq("slug", "nairobi-rate-decision")
      .maybeSingle();
    expect(authRes.error).toBeNull();
    expect(authRes.data).toEqual({ id: "post-1", title: "CBK holds rate" });
    expect(authQueries[0]?.["limit"]).toBe(1);
    expect(authQueries[0]?.["select"]).toEqual({
      fields: [
        { fieldPath: "desk_stage" },
        { fieldPath: "slug" },
        { fieldPath: "status" },
        { fieldPath: "title" },
        { fieldPath: "visibility" },
      ],
    });

    const anonDb = createFirestoreDbClient();
    const anonRes = await anonDb
      .from("news_posts")
      .select("id, title")
      .eq("slug", "nairobi-rate-decision")
      .maybeSingle();
    expect(anonRes.error).toBeNull();
    expect(anonRes.data).toEqual({ id: "post-target", title: "Target story" });
    expect(anonLimits[0]).toBe(500);
  });

  it("pushes single-field orderBy + limit and runs exact head counts via runAggregationQuery", async () => {
    const urls: string[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      urls.push(u);
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(parsed);
      if (u.endsWith(":runAggregationQuery")) {
        return new Response(
          JSON.stringify([{ result: { aggregateFields: { count: { integerValue: "42" } } } }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify([
          makeDoc("newsroom_runs", "run-2", { started_at: "2027-01-01T02:00:00Z", status: "ok" }),
          makeDoc("newsroom_runs", "run-1", { started_at: "2027-01-01T01:00:00Z", status: "ok" }),
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const latestRuns = await db
      .from("newsroom_runs")
      .select("id, started_at, status")
      .order("started_at", { ascending: false })
      .limit(10);
    expect(latestRuns.error).toBeNull();
    expect(latestRuns.data).toHaveLength(2);
    const sq = (bodies[0]?.["structuredQuery"] ?? {}) as Record<string, unknown>;
    expect(sq["limit"]).toBe(10);
    expect(sq["orderBy"]).toEqual([
      { field: { fieldPath: "started_at" }, direction: "DESCENDING" },
    ]);

    const headCount = await db
      .from("newsroom_leads")
      .select("id", { count: "exact", head: true })
      .eq("status", "open");
    expect(headCount.error).toBeNull();
    expect(headCount.count).toBe(42);
    expect(headCount.data).toBeNull();
    expect(urls[1]).toContain(":runAggregationQuery");
  });

  it("uses batchGet for .in('id', ids) and chunks large .in() filters by 30 without full scan", async () => {
    const batchUrls: string[] = [];
    const inChunkSizes: number[] = [];
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith(":batchGet")) {
        batchUrls.push(u);
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { documents?: string[] };
        const found = (parsed.documents ?? []).map((docName) => ({
          found: {
            name: docName,
            fields: { headline: { stringValue: `Headline for ${docName.split("/").pop()}` } },
          },
        }));
        return new Response(JSON.stringify(found), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: {
          where?: { fieldFilter?: { value?: { arrayValue?: { values?: unknown[] } } } };
        };
      };
      const vals = parsed.structuredQuery?.where?.fieldFilter?.value?.arrayValue?.values ?? [];
      inChunkSizes.push(vals.length);
      return new Response(
        JSON.stringify([
          makeDoc("newsroom_event_signals", `sig-${inChunkSizes.length}`, {
            signal_key: `key-${inChunkSizes.length}`,
          }),
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const byIds = await db
      .from("newsroom_events")
      .select("id, headline")
      .in("id", ["ev-1", "ev-2"]);
    expect(byIds.error).toBeNull();
    expect(byIds.data).toEqual([
      { id: "ev-1", headline: "Headline for ev-1" },
      { id: "ev-2", headline: "Headline for ev-2" },
    ]);
    expect(batchUrls).toHaveLength(1);

    const fortyFiveKeys = Array.from({ length: 45 }, (_, i) => `k-${i}`);
    const byKeys = await db
      .from("newsroom_event_signals")
      .select("id, signal_key")
      .in("signal_key", fortyFiveKeys);
    expect(byKeys.error).toBeNull();
    expect(inChunkSizes).toEqual([30, 15]);
  });

  it("preserves stale backup across writes so 429 cooldown still serves fallback data and skips known missing indexes", async () => {
    let callCount = 0;
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      callCount++;
      const method = (init?.method ?? "GET").toUpperCase();
      const u = String(url);
      if (method === "PATCH") {
        return new Response(
          JSON.stringify(makeDoc("site_settings", "default", { site_name: "Updated" }).document),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith(":runQuery") && callCount === 1) {
        return new Response(
          JSON.stringify([makeDoc("site_settings", "default", { site_name: "Cached" })]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith(":runQuery") && callCount === 3) {
        return new Response("RESOURCE_EXHAUSTED: Quota exceeded", { status: 429 });
      }
      if (u.endsWith(":runQuery") && callCount === 4) {
        return new Response("FAILED_PRECONDITION: The query requires an index", { status: 400 });
      }
      return new Response(
        JSON.stringify([makeDoc("articles", "p1", { status: "draft", desk_stage: "draft" })]),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const db = createFirestoreDbClient({ idToken: "tok-admin", userId: "admin-1" });
    const first = await db.from("site_settings").select("id, site_name").limit(1);
    expect(first.data).toEqual([{ id: "default", site_name: "Cached" }]);

    // Write invalidates live cache, then subsequent read hits 429 and falls back to preserved stale backup
    await db.from("site_settings").update({ site_name: "Updated" }).eq("id", "default");
    const after429 = await db.from("site_settings").select("id, site_name").limit(1);
    expect(after429.error).toBeNull();
    expect(after429.data).toEqual([{ id: "default", site_name: "Cached" }]);
  });
});
