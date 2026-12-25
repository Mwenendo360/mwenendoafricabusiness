import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("pipeline writing & publishing bottleneck guards", () => {
  it("wraps autonomous cover generation with withAutonomousImageGeneration in publishLead", () => {
    const src = read("src/lib/newsroom/pipeline.server.ts");
    expect(src).toMatch(
      /import\s*\{[^}]*withAutonomousImageGeneration[^}]*\}\s*from\s*"\.\/cover\.server"/,
    );
    const wrappedCalls = src.match(/withAutonomousImageGeneration\(\(\) =>\s*generateNewsroomCover\(/g) ?? [];
    expect(wrappedCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("never retries deterministic publish blocks and uses valid 'rejected' lead status", () => {
    const src = read("src/lib/newsroom/pipeline.server.ts");
    expect(src).toContain("export class NonRetryablePublishError extends Error");
    expect(src).toContain("if (isDeterministicPublishError(e)) throw e;");
    expect(src).not.toMatch(/status:\s*"dismissed"/);
    expect(src).toMatch(/score\.band === "reject"\s*\?\s*\{\s*status:\s*"rejected"/);
  });

  it("syncs lead.attempts in memory and checkpoints drafted & verified stages to publish_payload", () => {
    const src = read("src/lib/newsroom/pipeline.server.ts");
    expect(src).toContain("lead.attempts = nextAttempt;");
    expect(src).toContain('stage: "drafted"');
    expect(src).toContain('stage: "verified"');
    expect(src).toContain("hasDraftCheckpoint");
    expect(src).toContain("hasVerifiedCheckpoint");
  });

  it("reuses existing lead.story_id and lead.post_id in publishLead to avoid duplicate drafts", () => {
    const src = read("src/lib/newsroom/pipeline.server.ts");
    expect(src).toMatch(/if\s*\(lead\.story_id\)\s*\{[\s\S]*?\.from\("news_stories"\)\s*\.update\(/);
    expect(src).toMatch(/if\s*\(lead\.post_id\)\s*\{[\s\S]*?\.from\("news_posts"\)\s*\.update\(/);
  });

  it("yields intelligence scan to runnable writing queue and caps concurrent writing leads", () => {
    const src = read("src/lib/newsroom/pipeline.server.ts");
    expect(src).toContain('stats.intelligence = { skipped: "yielded_to_writing_queue" }');
    expect(src).toContain("const maxConcurrent = hasActiveWriting ? Math.min(queue.length, 2) : queue.length;");
  });

  it("short-circuits cover image retries when Gemini hits 429 quota/rate limits", () => {
    const coverSrc = read("src/lib/newsroom/cover.server.ts");
    const pipeSrc = read("src/lib/newsroom/pipeline.server.ts");
    expect(coverSrc).toContain("if (lastCoverBlock() !== null) return null;");
    expect(coverSrc).toContain("err instanceof GeminiApiError && err.status === 429");
    expect(coverSrc).toContain("status: 429,");
    expect(pipeSrc).toContain("if (!cover && !lastCoverBlock())");
  });
});
