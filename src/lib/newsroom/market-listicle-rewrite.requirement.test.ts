import { beforeEach, describe, expect, it, vi } from "vitest";
import { AFRICAN_GDP } from "./market-race";
import { marketProjectSchema } from "./market-social";
import { draftMarketListicle } from "./market-listicle";
const state = vi.hoisted(() => ({ ai: vi.fn(), project: {} as unknown }));
const db = vi.hoisted(() => ({
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { project: state.project }, error: null }) }),
    }),
  }),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: (value: unknown) => unknown) => (data: unknown) =>
        handler({ data, context: { userId: "editor", db } }),
    };
    return builder;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("./pipeline.server", () => ({ loadSettings: async () => ({}) }));
vi.mock("./ai.server", () => ({ aiStructured: state.ai }));
import { rewriteMarketListicle } from "./market-race.functions";
const project = marketProjectSchema.parse({
  dataset: AFRICAN_GDP,
  shape: "wide",
  seconds: 60,
  top: 10,
  fps: 30,
  start: 2000,
  end: 2025,
  sound: true,
});
const request = () =>
  rewriteMarketListicle({ id: "55555555-5555-4555-8555-555555555555" } as never);
const reply = (user: string) => {
  const input = JSON.parse(user) as { paragraphs: Array<{ masked: string }> };
  return { paragraphs: input.paragraphs.map((p) => p.masked.replace("leads the", "tops the")) };
};
describe("AI rewrites keep the chart's figures", () => {
  beforeEach(() => {
    state.project = project;
    state.ai.mockReset();
    state.ai.mockImplementation(async (args: { user: string }) => reply(args.user));
  });
  it("An editor receives polished wording with the original country rankings, values and source links", async () => {
    const result = await request();
    const original = draftMarketListicle(project).body;
    expect(result.body).not.toBe(original);
    expect(result.body.match(/\d[\d,.]*[%MBT]?/g)).toEqual(original.match(/\d[\d,.]*[%MBT]?/g));
    expect(result.body).toContain("## 1. South Africa: $427.18B");
    expect(result.body).toContain(
      "[World Bank](https://data.worldbank.org/indicator/NY.GDP.MKTP.CD)",
    );
  });
  it("An editor cannot receive an AI rewrite that adds an unsupported figure", async () => {
    state.ai.mockImplementation(async (args: { user: string }) => {
      const r = reply(args.user);
      r.paragraphs[0] += " The total is 999 billion.";
      return r;
    });
    await expect(request()).rejects.toThrow("changed or added chart figures");
  });
  it("An editor cannot receive an AI rewrite that removes a chart figure", async () => {
    state.ai.mockImplementation(async (args: { user: string }) => {
      const r = reply(args.user);
      r.paragraphs[0] = (r.paragraphs[0] ?? "").replace("[[F1]]", "a different year");
      return r;
    });
    await expect(request()).rejects.toThrow("changed or added chart figures");
  });
  it("An editor cannot receive an AI rewrite that swaps a country and its figure", async () => {
    state.ai.mockImplementation(async (args: { user: string }) => {
      const r = reply(args.user);
      r.paragraphs[0] = (r.paragraphs[0] ?? "")
        .replace("[[F0]]", "[[TEMP]]")
        .replace("[[F1]]", "[[F0]]")
        .replace("[[TEMP]]", "[[F1]]");
      return r;
    });
    await expect(request()).rejects.toThrow("changed or added chart figures");
  });
});
