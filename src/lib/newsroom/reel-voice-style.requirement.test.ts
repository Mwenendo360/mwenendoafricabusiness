import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown): unknown => data;
    const builder = {
      middleware: () => builder,
      inputValidator: (fn: (data: unknown) => unknown) => {
        validate = fn;
        return builder;
      },
      handler: (fn: (args: unknown) => unknown) => async (data: unknown) =>
        fn({ data: validate(data), context: { userId: "editor" } }),
    };
    return builder;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({ assertAdmin: vi.fn(async () => ({})) }));
vi.mock("./ai.server", () => ({
  overBudget: vi.fn(async () => false),
  meterAiCall: vi.fn(async () => {}),
}));
vi.mock("@/lib/gemini/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini/server")>();
  return {
    ...actual,
    geminiSpeak: vi.fn(async () => ({ base64: "AA==", mimeType: "audio/wav" })),
  };
});

import { geminiSpeak } from "@/lib/gemini/server";
import { narrateReelSlides } from "./reel-narration.functions";

describe("Narration has natural tonal variation without abrupt changes of tone or pitch", () => {
  it("An editor requesting a reading receives voice instructions for natural variation and no abrupt pitch or tone changes", async () => {
    await narrateReelSlides({
      texts: ["The factory opens next month. Local workers will begin production."],
      voice: "onyx",
    } as never);
    const request = vi.mocked(geminiSpeak).mock.calls.at(-1)?.[0];
    expect(request).toMatchObject({
      text: "The factory opens next month. Local workers will begin production.",
      voice: "onyx",
    });
    expect(request?.style ?? "").toMatch(/natural tonal variation/i);
    expect(request?.style ?? "").toMatch(/no abrupt changes of tone or pitch/i);
  });
});
