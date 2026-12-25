import { beforeEach, describe, expect, it, vi } from "vitest";

const { processLeadMock, exportClusterAsLeadMock, buildStoryClusterMock, dbFromMock } = vi.hoisted(
  () => ({
    processLeadMock: vi.fn(),
    exportClusterAsLeadMock: vi.fn(),
    buildStoryClusterMock: vi.fn(),
    dbFromMock: vi.fn(),
  }),
);

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown) => data;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => async (input: { data: unknown }) =>
        fn({
          data: validate(input?.data ?? input),
          context: {
            userId: "admin-mwenendo",
            claims: { email: "mwenendo360@gmail.com" },
            db: { from: dbFromMock },
          },
        }),
    };
    return chain;
  },
}));

vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));

vi.mock("./coverage.server", () => ({
  buildStoryCluster: buildStoryClusterMock,
  exportClusterAsLead: exportClusterAsLeadMock,
}));

vi.mock("./pipeline.server", () => ({
  loadSettings: vi.fn(async () => ({
    config: { operating_mode: "autonomous", writer_mode: "agent" },
  })),
  processLead: processLeadMock,
}));

import { publishTopStoryDirect } from "./coverage.functions";

describe("publishTopStoryDirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buildStoryClusterMock.mockResolvedValue({
      cluster_key: "ck-1",
      title: "CBK Keeps Benchmark Lending Rate Steady",
      topic: "african-economy",
      region: "KE",
      seed_url: "https://www.centralbank.go.ke/mpc-decision",
      sources: [
        {
          url: "https://www.centralbank.go.ke/mpc-decision",
          title: "CBK Keeps Benchmark Lending Rate Steady",
          publisher: "CBK",
          domain: "centralbank.go.ke",
          published_at: "2026-12-24T09:00:00Z",
          snippet: "MPC held the rate steady.",
          tier: 1,
          primary_source: true,
          match: 1,
          origin: "seed",
        },
      ],
      publishers: ["CBK"],
      earliest: "2026-12-24T09:00:00Z",
      latest: "2026-12-24T09:00:00Z",
      primary_sources: 1,
      credible_sources: 1,
      photo: null,
    });
  });

  it("uses exported lead fallback when re-read returns null and runs internal AI writer", async () => {
    const insertedLead = {
      id: "lead-new-uuid",
      title: "CBK Keeps Benchmark Lending Rate Steady",
      status: "shortlisted",
      attempts: 0,
    };
    exportClusterAsLeadMock.mockResolvedValue({
      lead_id: "lead-new-uuid",
      lead: insertedLead,
      duplicate: false,
      sources: 1,
      independent_sources: 1,
      fast_track: true,
    });
    processLeadMock.mockResolvedValue({ outcome: "published", slug: "cbk-keeps-rate-steady" });

    dbFromMock.mockImplementation((table: string) => {
      const state = { cols: "*" };
      const q = {
        select: (cols = "*") => {
          state.cols = cols;
          return q;
        },
        eq: () => q,
        maybeSingle: async () => {
          if (table === "newsroom_leads" && state.cols === "*") {
            return { data: null, error: null };
          }
          if (table === "newsroom_leads") {
            return {
              data: { status: "monitoring", post_id: "post-1", review_reason: null, last_error: null },
              error: null,
            };
          }
          if (table === "news_posts") {
            return { data: { slug: "cbk-keeps-rate-steady" }, error: null };
          }
          return { data: null, error: null };
        },
      };
      return q;
    });

    const res = await publishTopStoryDirect({
      data: {
        headline: "CBK Keeps Benchmark Lending Rate Steady",
        url: "https://www.centralbank.go.ke/mpc-decision",
      },
    } as never);

    expect(processLeadMock).toHaveBeenCalledWith(
      insertedLead,
      expect.objectContaining({ operating_mode: "autonomous", writer_mode: "internal" }),
    );
    expect(res).toMatchObject({
      duplicate: false,
      lead_id: "lead-new-uuid",
      outcome: "published",
      status: "monitoring",
      slug: "cbk-keeps-rate-steady",
    });
  });
});
