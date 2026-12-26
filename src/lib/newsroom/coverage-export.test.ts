import { beforeEach, describe, expect, it, vi } from "vitest";

type MockRow = Record<string, any>;

const state = vi.hoisted(() => ({
  posts: [] as MockRow[],
  leads: [] as MockRow[],
  events: [] as MockRow[],
  updates: [] as Array<{ id: string; patch: MockRow }>,
  inserts: [] as MockRow[],
}));

vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: (table: string) => {
      let mode: "select" | "insert" | "update" = "select";
      let payload: any = null;
      const filters: Array<(row: MockRow) => boolean> = [];

      const q: any = {
        select: () => q,
        in: (col: string, vals: unknown[]) => {
          filters.push((row) => vals.includes(row[col]));
          return q;
        },
        eq: (col: string, val: unknown) => {
          filters.push((row) => row[col] === val);
          return q;
        },
        gte: (col: string, val: string) => {
          filters.push((row) => String(row[col] ?? "") >= val);
          return q;
        },
        limit: () => q,
        insert: (row: MockRow) => {
          mode = "insert";
          payload = row;
          if (table === "newsroom_leads") {
            const created = { id: `lead-${state.inserts.length + 1}`, ...row };
            state.inserts.push(created);
            state.leads.push(created);
            payload = created;
          } else if (table === "newsroom_events") {
            state.events.push(row);
          }
          return q;
        },
        update: (patch: MockRow) => {
          mode = "update";
          payload = patch;
          return q;
        },
        maybeSingle: async () => {
          if (mode === "insert") {
            return { data: payload, error: null };
          }
          if (mode === "update") {
            const matched = state.leads.find((r) => filters.every((f) => f(r)));
            if (!matched) return { data: null, error: null };
            Object.assign(matched, payload);
            state.updates.push({ id: matched["id"], patch: payload });
            return { data: matched, error: null };
          }
          const rows =
            table === "news_posts"
              ? state.posts
              : table === "newsroom_leads"
                ? state.leads
                : [];
          const hit = rows.find((r) => filters.every((f) => f(r))) ?? null;
          return { data: hit, error: null };
        },
        then: (resolve: any, reject?: any) => {
          if (mode === "insert") {
            return Promise.resolve({ data: [payload], error: null }).then(resolve, reject);
          }
          const rows =
            table === "news_posts"
              ? state.posts
              : table === "newsroom_leads"
                ? state.leads
                : [];
          const filtered = rows.filter((r) => filters.every((f) => f(r)));
          return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  },
}));

vi.mock("./photos.server", () => ({
  harvestClusterPhoto: vi.fn(async () => null),
}));

vi.mock("./source-policy.server", () => ({
  filterAllowed: vi.fn(async (items: any[]) => ({ kept: items, blocked: [] })),
}));

import { DEFAULT_CONFIG } from "./config";
import { clusterKeyFor } from "./ai.server";
import { fingerprint } from "./dedupe";
import { exportClusterAsLead, type StoryCluster } from "./coverage.server";

function makeCluster(title = "CBK Holds Benchmark Lending Rate Steady at 10.5%"): StoryCluster {
  return {
    cluster_key: clusterKeyFor(title),
    title,
    topic: "african-economy",
    region: "KE",
    seed_url: "https://www.centralbank.go.ke/mpc-rate",
    sources: [
      {
        url: "https://www.centralbank.go.ke/mpc-rate",
        title,
        publisher: "Central Bank of Kenya",
        domain: "centralbank.go.ke",
        published_at: "2026-12-26T07:00:00Z",
        snippet: "Monetary Policy Committee kept the rate unchanged.",
        tier: 1,
        primary_source: true,
        match: 1,
        origin: "seed",
      },
    ],
    publishers: ["Central Bank of Kenya"],
    earliest: "2026-12-26T07:00:00Z",
    latest: "2026-12-26T07:00:00Z",
    primary_sources: 1,
    credible_sources: 1,
    photo: null,
  };
}

describe("exportClusterAsLead duplicate detection", () => {
  beforeEach(() => {
    state.posts = [];
    state.leads = [];
    state.events = [];
    state.updates = [];
    state.inserts = [];
  });

  it("promotes an unpublished or stalled lead instead of claiming Mwenendo already carries it when direct=true", async () => {
    const cluster = makeCluster();
    state.leads = [
      {
        id: "lead-old-1",
        title: cluster.title,
        title_fingerprint: fingerprint(cluster.title),
        cluster_key: cluster.cluster_key,
        status: "discovered",
        post_id: null,
        discovered_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const res = await exportClusterAsLead(cluster, DEFAULT_CONFIG, { direct: true });
    expect(res.duplicate).toBe(false);
    expect(res.lead_id).toBe("lead-old-1");
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]?.patch["status"]).toBe("shortlisted");
    expect(state.updates[0]?.patch["needs_review"]).toBe(false);
  });

  it("returns duplicate_kind='published' with slug only when a live or scheduled post exists", async () => {
    const cluster = makeCluster();
    state.posts = [
      {
        id: "post-1",
        slug: "cbk-holds-benchmark-lending-rate",
        title: cluster.title,
        status: "published",
        created_at: new Date().toISOString(),
        published_at: new Date().toISOString(),
      },
    ];

    const res = await exportClusterAsLead(cluster, DEFAULT_CONFIG, { direct: true });
    expect(res.duplicate).toBe(true);
    if (res.duplicate) {
      expect(res.duplicate_kind).toBe("published");
      expect(res.slug).toBe("cbk-holds-benchmark-lending-rate");
    }
  });

  it("returns duplicate_kind='in_progress' when a matching lead is actively writing", async () => {
    const cluster = makeCluster();
    state.leads = [
      {
        id: "lead-writing-1",
        title: cluster.title,
        title_fingerprint: fingerprint(cluster.title),
        cluster_key: cluster.cluster_key,
        status: "writing",
        post_id: null,
        discovered_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const res = await exportClusterAsLead(cluster, DEFAULT_CONFIG, { direct: true });
    expect(res.duplicate).toBe(true);
    if (res.duplicate) {
      expect(res.duplicate_kind).toBe("in_progress");
      expect(res.slug).toBeNull();
    }
  });
});
