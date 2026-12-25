import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown) => data;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => async (data: unknown) =>
        fn({
          data: validate(data),
          context: {
            userId: "admin-mwenendo",
            claims: { email: "mwenendo360@gmail.com" },
            db: null,
          },
        }),
    };
    return chain;
  },
}));

vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("@/lib/firebase/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/firebase/env.server")>();
  return {
    ...actual,
    hasFirestoreAdmin: () => false,
    isFallbackDb: () => true,
  };
});

import {
  clearWriteStage,
  getFeedHealth,
  getNewsroomOverview,
  resetFallbackCommandCentreForTest,
  runNewsroomNow,
  saveNewsroomSettings,
  updateLeadStatus,
  writeLeadWithAiNow,
} from "./commandcentre.functions";
import { mergeConfig } from "./config";
import { extractVerifiedEvidence, newsroomTick, selectableLeadStatuses } from "./pipeline.server";
import { admitForPublication } from "./publication-queue.server";
import { forwardStatus } from "./workflow";

describe("Newsroom 3-part Automation Engine (Autonomous / Hybrid / Manual)", () => {
  beforeEach(() => {
    resetFallbackCommandCentreForTest();
  });

  it("blocks automatic publication queue admission in manual mode and holds unapproved entries in hybrid mode", async () => {
    const manualRes = await admitForPublication(
      {
        leadId: "lead-1",
        storyId: null,
        headline: "Manual mode test headline",
        formatSlug: "news-story",
        category: "african-business",
        priority: 1,
        breaking: false,
        confidence: 90,
      },
      mergeConfig({ operating_mode: "manual" }),
    );
    expect(manualRes.admitted).toBe(false);
    expect(manualRes.reason).toMatch(/Manual mode/i);

    const hybridBlocked = await admitForPublication(
      {
        leadId: "lead-2",
        storyId: null,
        headline: "Hybrid mode unapproved headline",
        formatSlug: "news-story",
        category: "african-business",
        priority: 1,
        breaking: false,
        confidence: 90,
      },
      mergeConfig({ operating_mode: "hybrid" }),
    );
    expect(hybridBlocked.admitted).toBe(false);
    expect(hybridBlocked.reason).toMatch(/Hybrid mode/i);
  });

  it("skips scheduled pipeline ticks in manual mode unless forced", async () => {
    const manualSkipped = await newsroomTick({
      settingsOverride: {
        enabled: true,
        emergency_stop: false,
        config: mergeConfig({ operating_mode: "manual" }),
      },
    });
    expect((manualSkipped as { skipped?: string }).skipped).toBe("manual_mode");
  });

  it("runs autonomous, hybrid, and manual flows accurately through Command Centre fallback", async () => {
    // 1. Manual mode skips automated cycles
    await saveNewsroomSettings({ config: { operating_mode: "manual" } } as never);
    const manualRun = (await runNewsroomNow({} as never)) as { result?: { skipped?: string; mode?: string } };
    expect(manualRun.result?.skipped).toBe("manual_mode");

    // 2. Hybrid mode holds discovered leads for editorial review instead of publishing directly
    await saveNewsroomSettings({ config: { operating_mode: "hybrid" } } as never);
    const hybridRun = (await runNewsroomNow({} as never)) as {
      result?: { mode?: string; held_for_approval?: number; published?: number };
    };
    expect(hybridRun.result?.mode).toBe("hybrid");
    expect(hybridRun.result?.held_for_approval).toBeGreaterThan(0);
    expect(hybridRun.result?.published).toBe(0);

    const overviewHybrid = await getNewsroomOverview({} as never);
    expect(overviewHybrid.leads.some((l) => l.status === "needs_review")).toBe(true);

    // 3. Autonomous mode publishes eligible leads cleanly
    resetFallbackCommandCentreForTest();
    await saveNewsroomSettings({ config: { operating_mode: "autonomous" } } as never);
    const autoRun = (await runNewsroomNow({} as never)) as {
      result?: { mode?: string; published?: number };
    };
    expect(autoRun.result?.mode).toBe("autonomous");
    expect(autoRun.result?.published).toBeGreaterThan(0);

    // 4. Emergency stop blocks any run
    await saveNewsroomSettings({ emergency_stop: true } as never);
    const stoppedRun = (await runNewsroomNow({} as never)) as { result?: { skipped?: string } };
    expect(stoppedRun.result?.skipped).toBe("emergency_stop");
  });

  it("supports editor actions (hold, approve, publish, delete, clearWriteStage) and feed health in fallback mode", async () => {
    const overview = await getNewsroomOverview({} as never);
    const lead = overview.leads[0];
    expect(lead).toBeDefined();

    await updateLeadStatus({ id: lead.id, action: "hold" } as never);
    const afterHold = await getNewsroomOverview({} as never);
    expect(afterHold.leads.find((l) => l.id === lead.id)?.status).toBe("needs_review");

    await updateLeadStatus({ id: lead.id, action: "publish" } as never);
    const afterPub = await getNewsroomOverview({} as never);
    expect(afterPub.leads.find((l) => l.id === lead.id)?.status).toBe("published");

    const cleared = await clearWriteStage({} as never);
    expect(typeof cleared.cleared).toBe("number");

    const health = await getFeedHealth({} as never);
    expect(health.health.status).toBe("healthy");
    expect(health.agentTasks.total).toBeGreaterThan(0);
  });

  it("supports internal AI writer mode, pre-verified writing leads, and writeLeadWithAiNow", async () => {
    expect(forwardStatus("written", "researching")).toBe("writing");
    expect(forwardStatus("written", "publishing")).toBe("publishing");
    expect(selectableLeadStatuses({ writer_mode: "internal" })).toEqual(
      expect.arrayContaining(["writing", "written"]),
    );
    expect(selectableLeadStatuses({ writer_mode: "agent" })).not.toContain("writing");
    expect(selectableLeadStatuses({ writer_mode: "agent" })).not.toContain("written");

    const extracted = extractVerifiedEvidence({
      evidence: {
        "0": {
          url: "https://centralbank.go.ke/rate-decision",
          domain: "centralbank.go.ke",
          title: "CBK holds policy rate",
          excerpt: "MPC keeps CBR unchanged.",
        },
        "1": { url: "not-a-url", title: "Ignore invalid" },
      },
    } as never);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.url).toBe("https://centralbank.go.ke/rate-decision");

    const overview = await getNewsroomOverview({} as never);
    const targetLead = overview.leads[0];
    expect(targetLead).toBeDefined();

    await updateLeadStatus({ id: targetLead.id, action: "approve" } as never);
    await saveNewsroomSettings({ config: { writer_mode: "internal", operating_mode: "autonomous" } } as never);

    const written = (await writeLeadWithAiNow({ id: targetLead.id } as never)) as {
      outcome?: string;
    };
    expect(written.outcome).toBe("published");

    const afterWrite = await getNewsroomOverview({} as never);
    const updated = afterWrite.leads.find((l) => l.id === targetLead.id);
    expect(updated?.status).toBe("published");
    expect(updated?.last_error).toBeNull();
  });
});
