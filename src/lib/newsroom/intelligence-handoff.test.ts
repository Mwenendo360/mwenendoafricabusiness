import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  intelligence: [] as Array<Record<string, unknown>>,
  leads: [] as Array<Record<string, unknown>>,
  posts: [] as Array<Record<string, unknown>>,
  writes: [] as Array<{ table: string; patch: Record<string, unknown> }>,
}));

const database = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: database }));
vi.mock("../mcp/firebase", () => ({ dbForUser: () => database }));
vi.mock("./dedupe", () => ({
  fingerprint: () => "fp",
  sameCoveredStory: () => false,
  similarity: () => 0,
}));
vi.mock("./format-selector.server", () => ({
  decideFormat: async () => ({
    cover: true,
    format: "news-story",
    shelf: "major_leads",
    angle: null,
    reason: "Sourced",
    priority: 4,
  }),
  shelfFor: () => "major_leads",
}));
vi.mock("./feed-health.server", () => ({ recordFeedDelivery: vi.fn() }));
vi.mock("./heuristics", () => ({
  hasSubstantiveSource: ({ url }: { url: string }) => url?.startsWith("https://primary.test/"),
  isObviousJunk: () => true,
}));
vi.mock("./african-angle", () => ({
  deskRelevance: () => ({ keep: false }),
  macroThemeKey: () => null,
}));
vi.mock("./story-match", () => ({
  sameStory: (a: { title: string }, b: { title: string }) => a.title === b.title,
}));

import {
  briefBoard,
  commissionDue,
  commissionItem,
  runIntelligenceSweep,
} from "./intelligence-feed.server";
import { DEFAULT_CONFIG } from "./config";
import writingTool from "../mcp/tools/list-writing-tasks";

const item = (id: string, headline = "Kenya Supreme Court rules on landowners' appeal") => ({
  id,
  headline,
  fingerprint: id,
  status: "triaged",
  lead_id: null,
  source_url: `https://primary.test/${id}`,
  supporting_urls: [],
  source_name: "Supreme Court",
  category: "african-current-affairs",
  geography: "Kenya",
  importance: 90,
  confidence: 95,
  origin: "mcp:writer",
  suggested_format: "news-story",
  breaking: false,
  companies: [],
  people: [],
  created_at: new Date().toISOString(),
  shelf: "major_leads",
});

beforeEach(() => {
  state.intelligence = [];
  state.leads = [];
  state.posts = [];
  state.writes = [];
  database.from.mockImplementation((table: string) => {
    let patch: Record<string, unknown> | null = null;
    let inserting = false;
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let max = Infinity;
    const result = () => {
      let rows =
        table === "newsroom_intelligence"
          ? state.intelligence
          : table === "newsroom_leads"
            ? state.leads
            : table === "news_posts"
              ? state.posts
              : [];
      rows = rows.filter((row) => filters.every((filter) => filter(row))).slice(0, max);
      if (table === "newsroom_feed_health") rows = [{ last_success_at: new Date().toISOString() }];
      if (patch) {
        state.writes.push({ table, patch });
        if (inserting) {
          const lead = {
            ...patch,
            id: `lead-${state.leads.length}`,
            created_at: new Date().toISOString(),
            risk_flags: [],
          };
          state.leads.push(lead);
          rows = [lead];
        } else rows.forEach((row) => Object.assign(row, patch));
      }
      return { data: rows, error: null, count: rows.length };
    };
    const chain = {
      select: () => chain,
      eq: (key: string, value: unknown) => {
        filters.push((row) => row[key] === value);
        return chain;
      },
      in: (key: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[key]));
        return chain;
      },
      is: (key: string, value: unknown) => {
        filters.push((row) => (row[key] ?? null) === value);
        return chain;
      },
      not: () => chain,
      gte: () => chain,
      lt: () => chain,
      order: () => chain,
      limit: (value: number) => {
        max = value;
        return chain;
      },
      update: (value: Record<string, unknown>) => {
        patch = value;
        return chain;
      },
      insert: (value: Record<string, unknown>) => {
        patch = value;
        inserting = true;
        return chain;
      },
      delete: () => chain,
      maybeSingle: async () => {
        const response = result();
        return { ...response, data: response.data[0] ?? null };
      },
      then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
        Promise.resolve(result()).then(resolve),
    };
    return chain;
  });
});

describe("intelligence hand-off", () => {
  it("creates a writing task with the shared four-hour agent deadline and links the board", async () => {
    state.intelligence.push(item("court"));
    const before = Date.now();
    const result = await commissionItem("court");
    expect(result.leadId).toBe("lead-0");
    expect(state.leads[0]?.["status"]).toBe("writing");
    const deadline = Date.parse(String(state.leads[0]?.["write_deadline_at"]));
    expect(deadline - before).toBeGreaterThanOrEqual(240 * 60_000);
    expect(deadline - before).toBeLessThan(240 * 60_000 + 1000);
    expect(state.intelligence[0]?.["lead_id"]).toBe("lead-0");
    expect(state.intelligence[0]?.["status"]).toBe("commissioned");
    expect(state.writes.some((write) => write.table === "news_posts")).toBe(false);
  });

  it("does not let a covered item consume the configured two-task commissioning allowance", async () => {
    state.intelligence.push(
      item("covered", "Already published"),
      item("court"),
      item("moyale", "Moyale households need water"),
      item("extra"),
    );
    state.posts.push({
      title: "Already published",
      status: "published",
      source_article_url: "https://primary.test/covered",
    });
    expect(await commissionDue(DEFAULT_CONFIG)).toBe(2);
    expect(state.leads.map((lead) => lead["title"])).toEqual([
      "Kenya Supreme Court rules on landowners' appeal",
      "Moyale households need water",
    ]);
  });

  it("triages and commissions an existing filing even when this hour's retrieval is deferred", async () => {
    state.intelligence.push({ ...item("court"), status: "new" });
    const result = await runIntelligenceSweep(DEFAULT_CONFIG);
    expect(result["commissioned"]).toBe(1);
    expect(result["pull_deferred"]).toBeDefined();
    expect(state.leads[0]?.["status"]).toBe("writing");
  });

  it("reading the board never dismisses an eligible item before commissioning", async () => {
    state.intelligence.push({
      ...item("court"),
      created_at: new Date(Date.now() - 4 * 3_600_000).toISOString(),
    });
    expect((await briefBoard()).total).toBe(1);
    expect(state.writes).toEqual([]);
  });

  it("returns the existing assignment when commissioning is retried", async () => {
    state.intelligence.push(item("court"));
    const first = await commissionItem("court");
    expect(await commissionItem("court")).toEqual(first);
    expect(state.leads).toHaveLength(1);
  });

  it("returns commissioned assignments despite keyword filters but still refuses source-less work", async () => {
    state.intelligence.push(item("court"));
    await commissionItem("court");
    state.leads.push({
      ...state.leads[0],
      id: "unsourced",
      title: "Missing evidence",
      url: null,
      evidence: [],
    });
    if (!writingTool.handler) throw new Error("Writing tool missing");
    const result = await writingTool.handler({ limit: 10, origin: "all" }, {
      isAuthenticated: () => true,
    } as Parameters<NonNullable<typeof writingTool.handler>>[1]);
    const content = result.structuredContent as { tasks: Array<{ task_id: string }> };
    expect(content.tasks.map((task) => task.task_id)).toEqual(["lead-0"]);
  });
});
