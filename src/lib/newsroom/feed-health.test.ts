import { beforeEach, describe, expect, it, vi } from "vitest";

type MockRow = Record<string, any>;

const mockState = vi.hoisted(() => ({
  rows: [] as MockRow[],
  upserts: [] as Array<{ payload: MockRow; opts: any }>,
  deletes: [] as Array<{ column: string; value: any }>,
}));

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: () => {
      const filters: Array<(row: MockRow) => boolean> = [];
      let mode: "select" | "upsert" | "delete" = "select";
      let payload: any = null;
      let opts: any = null;

      const query: any = {
        select: () => query,
        eq: (col: string, val: any) => {
          filters.push((row) => row[col] === val);
          return query;
        },
        order: () => query,
        limit: () => query,
        upsert: (p: any, o: any) => {
          mode = "upsert";
          payload = p;
          opts = o;
          mockState.upserts.push({ payload: p, opts: o });
          return Promise.resolve({ data: [p], error: null });
        },
        delete: () => {
          mode = "delete";
          return query;
        },
        then: (resolve: any, reject?: any) => {
          if (mode === "delete") {
            for (const f of filters) {
              // Capture deleted IDs from filter matching.
              const matched = mockState.rows.filter(f);
              for (const m of matched) {
                mockState.deletes.push({ column: "id", value: m["id"] });
              }
            }
            return Promise.resolve({ data: null, error: null }).then(resolve, reject);
          }
          const filtered = mockState.rows.filter((row) => filters.every((f) => f(row)));
          return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  },
}));

import { dedupeFeedChannels, feedHealth, recordFeedDelivery } from "./feed-health.server";

describe("feed-health deduplication", () => {
  beforeEach(() => {
    mockState.rows = [];
    mockState.upserts = [];
    mockState.deletes = [];
  });

  it("collapses duplicate signals rows while keeping freshest attempt, success, and max total", () => {
    const out = dedupeFeedChannels([
      {
        channel: "signals",
        label: null,
        last_attempt_at: "2026-12-26T08:00:00.000Z",
        last_success_at: null,
        last_status: "no_new",
        last_error: null,
        last_items: 0,
        total_items: 5,
        consecutive_failures: 0,
      },
      {
        channel: "signals",
        label: "Scheduled retrieval (fallback)",
        last_attempt_at: "2026-12-26T07:00:00.000Z",
        last_success_at: "2026-12-26T07:00:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 3,
        total_items: 12,
        consecutive_failures: 0,
      },
      {
        channel: "mcp:chatgpt",
        label: null,
        last_attempt_at: "2026-12-26T08:05:00.000Z",
        last_success_at: "2026-12-26T08:05:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 2,
        total_items: 20,
        consecutive_failures: 0,
      },
    ]);

    expect(out.map((c) => c.channel)).toEqual(["mcp:chatgpt", "signals"]);
    const signals = out[1]!;
    expect(signals.last_attempt_at).toBe("2026-12-26T08:00:00.000Z");
    expect(signals.last_success_at).toBe("2026-12-26T07:00:00.000Z");
    expect(signals.total_items).toBe(12);
    expect(signals.label).toBe("Scheduled retrieval (fallback)");
  });

  it("feedHealth returns unique channels when duplicate docs exist", async () => {
    mockState.rows = [
      {
        id: "uuid-1",
        channel: "signals",
        label: "Scheduled retrieval (fallback)",
        last_attempt_at: "2026-12-26T08:00:00.000Z",
        last_success_at: "2026-12-26T08:00:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 2,
        total_items: 8,
        consecutive_failures: 0,
      },
      {
        id: "uuid-2",
        channel: "signals",
        label: "Scheduled retrieval (fallback)",
        last_attempt_at: "2026-12-26T07:30:00.000Z",
        last_success_at: "2026-12-26T07:30:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 1,
        total_items: 6,
        consecutive_failures: 0,
      },
    ];

    const health = await feedHealth();
    expect(health.channels).toHaveLength(1);
    expect(health.channels[0]?.channel).toBe("signals");
  });

  it("recordFeedDelivery upserts under deterministic id and cleans up legacy duplicates", async () => {
    mockState.rows = [
      {
        id: "legacy-a",
        channel: "signals",
        label: "Scheduled retrieval (fallback)",
        last_attempt_at: "2026-12-26T07:00:00.000Z",
        last_success_at: "2026-12-26T07:00:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 2,
        total_items: 10,
        consecutive_failures: 0,
      },
      {
        id: "legacy-b",
        channel: "signals",
        label: "Scheduled retrieval (fallback)",
        last_attempt_at: "2026-12-26T06:00:00.000Z",
        last_success_at: "2026-12-26T06:00:00.000Z",
        last_status: "delivered",
        last_error: null,
        last_items: 1,
        total_items: 4,
        consecutive_failures: 2,
      },
    ];

    await recordFeedDelivery("signals", { ok: true, items: 3 });

    expect(mockState.upserts).toHaveLength(1);
    expect(mockState.upserts[0]?.opts).toEqual({ onConflict: "id" });
    expect(mockState.upserts[0]?.payload["id"]).toBe("signals");
    expect(mockState.upserts[0]?.payload["channel"]).toBe("signals");
    expect(mockState.upserts[0]?.payload["total_items"]).toBe(13);
    expect(mockState.upserts[0]?.payload["consecutive_failures"]).toBe(0);
    expect(mockState.deletes.map((d) => d.value).sort()).toEqual(["legacy-a", "legacy-b"]);
  });

  it("formats clean labels for Gemini, known MCP models, future models, and webhooks", () => {
    const base = {
      label: null,
      last_attempt_at: "2026-12-26T08:00:00.000Z",
      last_success_at: "2026-12-26T08:00:00.000Z",
      last_status: "delivered" as const,
      last_error: null,
      last_items: 1,
      total_items: 1,
      consecutive_failures: 0,
    };
    const out = dedupeFeedChannels([
      { ...base, channel: "mcp:gemini" },
      { ...base, channel: "mcp:chatgpt" },
      { ...base, channel: "mcp:claude" },
      { ...base, channel: "mcp:grok" },
      { ...base, channel: "mcp:perplexity" },
      { ...base, channel: "webhook" },
    ]);
    const byChannel = Object.fromEntries(out.map((c) => [c.channel, c.label]));
    expect(byChannel["mcp:gemini"]).toBe("Gemini (MCP)");
    expect(byChannel["mcp:chatgpt"]).toBe("ChatGPT (MCP)");
    expect(byChannel["mcp:claude"]).toBe("Claude (MCP)");
    expect(byChannel["mcp:grok"]).toBe("Grok (MCP)");
    expect(byChannel["mcp:perplexity"]).toBe("Perplexity (MCP)");
    expect(byChannel["webhook"]).toBe("External push (webhook)");
  });
});
