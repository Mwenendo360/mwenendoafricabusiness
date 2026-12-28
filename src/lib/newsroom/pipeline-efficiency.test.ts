import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { shouldRecoverParkedLead } from "./pipeline.server";

const pipelineSource = readFileSync(
  resolve(process.cwd(), "src/lib/newsroom/pipeline.server.ts"),
  "utf8",
);

const newsroomSource = readFileSync(
  resolve(process.cwd(), "src/components/news/UnifiedNewsroom.tsx"),
  "utf8",
);

describe("shouldRecoverParkedLead", () => {
  const now = Date.parse("2026-12-27T10:00:00.000Z");

  it("recovers cycle-window timeouts even when last_error is null after the 2-minute cooldown", () => {
    const tooSoon = shouldRecoverParkedLead(
      {
        review_reason: "Automated processing window ended — editorial decision required",
        last_error: null,
        updated_at: "2026-12-27T09:59:00.000Z",
        signals: [],
      },
      now,
    );
    expect(tooSoon.recover).toBe(false);

    const ready = shouldRecoverParkedLead(
      {
        review_reason: "Automated processing window ended — editorial decision required",
        last_error: null,
        updated_at: "2026-12-27T09:57:00.000Z",
        signals: [],
      },
      now,
    );
    expect(ready).toEqual({
      recover: true,
      knownSignalsCrash: false,
      nextRecovery: 1,
    });
  });

  it("recovers transient processing limit and pipeline failure rows after 10 minutes", () => {
    const processingLimit = shouldRecoverParkedLead(
      {
        review_reason: "Hit processing limit during write",
        last_error: "timed out",
        updated_at: "2026-12-27T09:49:00.000Z",
        signals: [],
      },
      now,
    );
    expect(processingLimit.recover).toBe(true);
    expect(processingLimit.nextRecovery).toBe(1);

    const pipelineFailed = shouldRecoverParkedLead(
      {
        review_reason: "Pipeline failed unexpectedly",
        last_error: null,
        updated_at: "2026-12-27T09:49:00.000Z",
        signals: [],
      },
      now,
    );
    expect(pipelineFailed.recover).toBe(true);

    const waiting = shouldRecoverParkedLead(
      {
        review_reason: "Pipeline failed unexpectedly",
        last_error: null,
        updated_at: "2026-12-27T09:55:00.000Z",
        signals: [],
      },
      now,
    );
    expect(waiting.recover).toBe(false);
  });

  it("never recovers editorial blocks or recalled leads", () => {
    const editorialReasons = [
      "Held by editor for verification",
      "Flagged for editorial review",
      "Content authenticity check failed",
      "Sources contradict headline figure",
      "Attribution missing primary source",
      "Low confidence score",
      "Publishability score below pass mark",
      "Duplicate coverage of existing story",
    ];

    for (const review_reason of editorialReasons) {
      expect(
        shouldRecoverParkedLead(
          {
            review_reason,
            last_error: "Automated processing window ended",
            updated_at: "2026-12-27T09:00:00.000Z",
            signals: [],
          },
          now,
        ).recover,
      ).toBe(false);
    }

    expect(
      shouldRecoverParkedLead(
        {
          recalled_at: "2026-12-27T09:00:00.000Z",
          review_reason: "Automated processing window ended",
          last_error: "timed out",
          updated_at: "2026-12-27T09:00:00.000Z",
          signals: [],
        },
        now,
      ).recover,
    ).toBe(false);
  });

  it("stops auto-recovering once MAX_AUTO_RECOVERIES (2) is reached", () => {
    const exhausted = shouldRecoverParkedLead(
      {
        review_reason: "Automated processing window ended — retrying automatically",
        last_error: "Automated processing window ended",
        updated_at: "2026-12-27T09:00:00.000Z",
        signals: [{ kind: "recovery_meta", auto_recoveries: 2 }],
      },
      now,
    );
    expect(exhausted.recover).toBe(false);
  });
});

describe("autonomous pipeline efficiency safeguards", () => {
  it("checkpoints prepared evidence and yields cleanly between stages", () => {
    expect(pipelineSource).toContain("hasPreparedCheckpoint");
    expect(pipelineSource).toContain('stage: "prepared"');
    expect(pipelineSource).toContain("deferBetweenStages");
    expect(pipelineSource).toContain('"prepared_for_writing"');
    expect(pipelineSource).toContain('"drafted_awaiting_audit"');
    expect(pipelineSource).toContain('"verified_awaiting_publish"');
    expect(pipelineSource).toContain("processLead(lead, cfg, { deferBetweenStages: true })");
  });

  it("rescues completed article drafts in flagExhaustedLeads instead of failing them", () => {
    const fnStart = pipelineSource.indexOf("async function flagExhaustedLeads");
    const fnEnd = pipelineSource.indexOf("const MAX_AUTO_RECOVERIES");
    const fnBody = pipelineSource.slice(fnStart, fnEnd);

    expect(fnBody).toContain("publish_payload?.article");
    expect(fnBody).toContain("publish_payload.article.body_md");
    expect(fnBody).toContain("attempts: 0");
    expect(fnBody).toContain("needs_review: false");
    expect(fnBody).toContain('forwardStatus(row.status, "scored")');
  });

  it("reads fresh publish_payload on StageBudgetError and preserves last_error when parking", () => {
    const tickStart = pipelineSource.indexOf("if (e instanceof StageBudgetError) {");
    const tickSnippet = pipelineSource.slice(tickStart - 2200, tickStart + 1800);

    expect(tickSnippet).toContain('.select("status, publish_payload")');
    expect(tickSnippet).toContain("latestPayload");
    expect(tickSnippet).toContain("requeuePrepOrForward(stage || lead.status)");
    expect(tickSnippet).toContain("last_error: msg");
    expect(tickSnippet).toContain("Automated processing window ended — retrying automatically");
  });

  it("offers the Write now with AI action on stalled Write column statuses", () => {
    expect(newsroomSource.replace(/\s+/g, " ")).toContain(
      '["writing", "written", "scored", "needs_review", "failed"].includes( l.status, )',
    );
  });
});
