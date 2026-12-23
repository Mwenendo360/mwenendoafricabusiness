import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), discover: vi.fn(), ai: vi.fn() }));
vi.mock("@/lib/firebase/db.server", () => ({ firestoreAdmin: { from: mocks.from } }));
vi.mock("./ai.server", () => ({ aiJsonOptional: mocks.ai, clusterKeyFor: vi.fn() }));
vi.mock("./top-stories.server", () => ({ discoverTopStories: mocks.discover }));

import { runEvergreenEngine } from "./evergreen-engine.server";
import { mergeConfig } from "./config";

describe("evergreen generation requires an explicit desk request", () => {
  beforeEach(() => {
    mocks.from.mockReset().mockImplementation(() => {
      const chain = { select: () => chain, in: () => chain, gte: async () => ({ count: 0 }) };
      return chain;
    });
    mocks.discover.mockReset().mockResolvedValue({ headlines: [] });
    mocks.ai.mockReset();
  });

  it("blocks an unsolicited run before any database, discovery or AI call", async () => {
    const result = await runEvergreenEngine(mergeConfig({}));
    expect(result.skipped).toBe("manual_only");
    expect(result.commissioned).toBe(0);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.discover).not.toHaveBeenCalled();
    expect(mocks.ai).not.toHaveBeenCalled();
  });

  it("cannot opt in by supplying only a limit or execution budget", async () => {
    const result = await runEvergreenEngine(mergeConfig({}), { limit: 3, budgetMs: 50_000 });
    expect(result.skipped).toBe("manual_only");
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.ai).not.toHaveBeenCalled();
  });

  it("preserves explicit manual discovery and the existing quality pipeline", async () => {
    const result = await runEvergreenEngine(mergeConfig({}), { trigger: "manual", limit: 1 });
    expect(result.skipped).toBe("no_stories");
    expect(mocks.from).toHaveBeenCalledWith("evergreen_opportunities");
    expect(mocks.discover).toHaveBeenCalledTimes(3);
    expect(mocks.ai).not.toHaveBeenCalled();
  });
});
