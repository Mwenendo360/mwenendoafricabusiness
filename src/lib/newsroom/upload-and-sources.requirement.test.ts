import { afterEach, describe, expect, it, vi } from "vitest";
import { createFirestoreDbClient, readMediaManifestAndBytes } from "@/lib/firebase/db.server";
import { isBannedFeedUrl } from "@/lib/newsroom/banned-sources";
import { SEED_SOURCES } from "@/lib/newsroom/intelligence/registry.seed";
import { SEED_SOCIAL_ACCOUNTS } from "@/lib/newsroom/intelligence/social-accounts.seed";

describe("Newsroom media uploads & Firestore fallback", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uses Firebase Authorization header and saves download token on primary bucket upload", async () => {
    const store = new Map<string, Record<string, unknown>>();
    const capturedHeaders: Array<Record<string, string>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("firebasestorage.googleapis.com") && method === "POST") {
        capturedHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
        return new Response(JSON.stringify({ downloadTokens: "tok-abc-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("firestore.googleapis.com") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          fields?: Record<string, unknown>;
        };
        const key = url.split("/documents/")[1]?.split("?")[0] ?? "";
        store.set(key, body.fields ?? {});
        return new Response(
          JSON.stringify({ name: `projects/x/documents/${key}`, fields: body.fields }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      if (url.includes("firestore.googleapis.com") && method === "GET") {
        const key = url.split("/documents/")[1]?.split("?")[0] ?? "";
        const fields = store.get(key);
        if (!fields) return new Response("Not found", { status: 404 });
        return new Response(JSON.stringify({ name: `projects/x/documents/${key}`, fields }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not mocked", { status: 500 });
    }) as typeof fetch;

    const db = createFirestoreDbClient({
      idToken: "id-tok-xyz",
      userId: "user-1",
      email: "editor@mwenendo.news",
    });
    const up = await db.storage
      .from("news-media")
      .upload("newsroom/test-cover.png", new Uint8Array([1, 2, 3, 4]), {
        contentType: "image/png",
        upsert: true,
      });

    expect(up.error).toBeNull();
    expect(up.data?.path).toBe("newsroom/test-cover.png");
    expect(capturedHeaders[0]?.authorization).toBe("Firebase id-tok-xyz");

    const signed = await db.storage
      .from("news-media")
      .createSignedUrl("newsroom/test-cover.png", 3600);
    expect(signed.error).toBeNull();
    expect(signed.data?.signedUrl).toContain("token=tok-abc-123");
  });

  it("falls back transparently to chunked Firestore media objects when Cloud Storage returns 403", async () => {
    const store = new Map<string, Record<string, unknown>>();
    const sample = new Uint8Array(64).map((_, i) => i % 256);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("firebasestorage.googleapis.com")) {
        return new Response(
          JSON.stringify({ error: { code: 403, message: "Permission denied." } }),
          {
            status: 403,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      if (url.includes("firestore.googleapis.com") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          fields?: Record<string, unknown>;
        };
        const key = url.split("/documents/")[1]?.split("?")[0] ?? "";
        store.set(key, body.fields ?? {});
        return new Response(
          JSON.stringify({ name: `projects/x/documents/${key}`, fields: body.fields }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      if (url.includes("firestore.googleapis.com") && method === "GET") {
        const key = url.split("/documents/")[1]?.split("?")[0] ?? "";
        const fields = store.get(key);
        if (!fields) return new Response("Not found", { status: 404 });
        return new Response(JSON.stringify({ name: `projects/x/documents/${key}`, fields }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const db = createFirestoreDbClient({
      idToken: "id-tok-xyz",
      userId: "user-1",
      email: "editor@mwenendo.news",
    });
    const up = await db.storage.from("news-media").upload("user-1/podcast-hero.jpg", sample, {
      contentType: "image/jpeg",
      upsert: true,
    });
    expect(up.error).toBeNull();

    const manifest = await readMediaManifestAndBytes("user-1/podcast-hero.jpg", null);
    expect(manifest?.storageBackend).toBe("firestore_chunks");
    expect(manifest?.contentType).toBe("image/jpeg");
    expect(Array.from(manifest?.bytes ?? [])).toEqual(Array.from(sample));

    const dl = await db.storage.from("news-media").download("user-1/podcast-hero.jpg");
    expect(dl.error).toBeNull();
    expect(dl.data).not.toBeNull();
    const downloadedBytes = new Uint8Array(await dl.data!.arrayBuffer());
    expect(Array.from(downloadedBytes)).toEqual(Array.from(sample));
  });
});

describe("Credible official, political & news source seed registries", () => {
  it("contains broad unique web sources covering presidencies, ministries, agencies, parties and wires", () => {
    expect(SEED_SOURCES.length).toBeGreaterThanOrEqual(70);

    const domains = SEED_SOURCES.map((s) => s.domain.toLowerCase());
    expect(new Set(domains).size).toBe(domains.length);

    for (const s of SEED_SOURCES) {
      expect(s.name.trim().length).toBeGreaterThan(2);
      expect(s.feeds.length).toBeGreaterThanOrEqual(1);
      expect(isBannedFeedUrl(s.url)).toBe(false);
      for (const f of s.feeds) expect(isBannedFeedUrl(f.url)).toBe(false);
    }

    const categories = new Set(SEED_SOURCES.map((s) => s.category));
    expect(categories.has("official")).toBe(true);
    expect(categories.has("regulator")).toBe(true);
    expect(categories.has("wire")).toBe(true);
    expect(categories.has("business-press")).toBe(true);

    // Presidencies, ministries, regulators, political parties
    expect(domains).toContain("president.go.ke");
    expect(domains).toContain("treasury.go.ke");
    expect(domains).toContain("centralbank.go.ke");
    expect(domains).toContain("uda.ke");
    expect(domains).toContain("odm.co.ke");
  });

  it("contains unique monitored social accounts spanning presidents, political leaders, ministries, agencies and public figures", () => {
    expect(SEED_SOCIAL_ACCOUNTS.length).toBeGreaterThanOrEqual(65);

    const keys = SEED_SOCIAL_ACCOUNTS.map(
      (a) => `${a.platform.toLowerCase()}:${a.handle.replace(/^@/, "").toLowerCase()}`,
    );
    expect(new Set(keys).size).toBe(keys.length);

    const accountTypes = new Set(SEED_SOCIAL_ACCOUNTS.map((a) => a.account_type));
    expect(accountTypes.has("government")).toBe(true);
    expect(accountTypes.has("agency")).toBe(true);
    expect(accountTypes.has("official")).toBe(true);
    expect(accountTypes.has("public_figure")).toBe(true);

    const handles = new Set(SEED_SOCIAL_ACCOUNTS.map((a) => a.handle));
    expect(handles.has("WilliamsRuto")).toBe(true);
    expect(handles.has("StateHouseKenya")).toBe(true);
    expect(handles.has("CBKKenya")).toBe(true);
    expect(handles.has("UDAKenya")).toBe(true);
    expect(handles.has("TheODMparty")).toBe(true);
  });

  it("supports .catch() and .finally() on FirestoreTableQuery upserts and fast-paths onConflict: 'id' without scanning the collection", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string }> = [];

    try {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method });
        if (url.includes("firestore.googleapis.com") && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            fields?: Record<string, unknown>;
          };
          const key = url.split("/documents/")[1]?.split("?")[0] ?? "";
          return new Response(
            JSON.stringify({ name: `projects/x/documents/${key}`, fields: body.fields }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        return new Response("Unexpected call", { status: 500 });
      }) as typeof fetch;

      const db = createFirestoreDbClient({
        idToken: "id-tok-xyz",
        userId: "user-1",
        email: "mwenendo360@gmail.com",
      });

      let finallyRan = false;
      const result = await db
        .from("newsroom_settings")
        .upsert(
          { id: "default", config: { sources_registry_version: "2026-12-v2" } },
          { onConflict: "id" },
        )
        .catch(() => ({ data: null, error: { message: "caught" } }))
        .finally(() => {
          finallyRan = true;
        });

      expect(finallyRan).toBe(true);
      expect(result.error).toBeNull();
      expect(calls.some((c) => c.url.includes(":runQuery"))).toBe(false);
      expect(calls.length).toBe(1);
      expect(calls[0]?.method).toBe("PATCH");
      expect(calls[0]?.url).toContain("updateMask.fieldPaths=config");
    } finally {
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  });

  it("turns source discovery on by default and honors limits up to 1000 for source listings", async () => {
    const { DEFAULT_CONFIG, mergeConfig } = await import("@/lib/newsroom/config");
    expect(DEFAULT_CONFIG.autonomous_mode).toBe("full_news");
    expect(mergeConfig({}).autonomous_mode).toBe("full_news");

    const originalFetch = globalThis.fetch;
    const bodies: Array<Record<string, unknown>> = [];

    try {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes(":runQuery") && init?.body) {
          bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      const db = createFirestoreDbClient({
        idToken: "id-tok-xyz",
        userId: "user-1",
        email: "mwenendo360@gmail.com",
      });

      await db.from("newsroom_sources").select("id, name, domain").order("tier").limit(1000);
      const queryPayload = bodies[0]?.structuredQuery as Record<string, unknown> | undefined;
      expect(queryPayload?.limit).toBe(1000);
    } finally {
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  });
});
