import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.hoisted(() => vi.fn());

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create: createMock };
  },
}));

import { classifyGeminiError, geminiJsonWithUsage, geminiText } from "./server";

describe("gemini server helpers", () => {
  const prevKey = process.env["GEMINI_API_KEY"];

  beforeEach(() => {
    vi.clearAllMocks();
    process.env["GEMINI_API_KEY"] = "test-key";
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env["GEMINI_API_KEY"];
    else process.env["GEMINI_API_KEY"] = prevKey;
  });

  it("reads numeric status/statusCode and maps timeouts cleanly in classifyGeminiError", () => {
    expect(classifyGeminiError({ status: 429, message: "quota" }).status).toBe(429);
    expect(classifyGeminiError({ statusCode: 403, message: "denied" }).status).toBe(403);
    const timeoutErr = Object.assign(new Error("The operation was aborted"), {
      name: "AbortError",
    });
    expect(classifyGeminiError(timeoutErr).status).toBe(504);
  });

  it("omits tight max_output_tokens on thinking models so reasoning tokens cannot starve output", async () => {
    createMock.mockResolvedValueOnce({
      status: "completed",
      output_text: '{"headline":"CBK Holds Rate Steady"}',
      usage: { total_input_tokens: 10, total_output_tokens: 12 },
    });

    const res = await geminiJsonWithUsage<{ headline: string }>({
      model: "gemini-4-hydrogen",
      system: "Return JSON.",
      user: "Rewrite headline.",
      maxTokens: 80,
      schema: { type: "object", properties: { headline: { type: "string" } } },
    });

    expect(res.data.headline).toBe("CBK Holds Rate Steady");
    const callArgs = createMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(callArgs["generation_config"]).toBeUndefined();
  });

  it("retries once without max_output_tokens when a call returns incomplete", async () => {
    createMock
      .mockResolvedValueOnce({
        status: "incomplete",
        output_text: undefined,
      })
      .mockResolvedValueOnce({
        status: "completed",
        output_text: "Final summary",
      });

    const text = await geminiText({
      model: "gemini-3.5-flash-lite",
      system: "Summarise.",
      user: "Kenya inflation eases.",
      maxTokens: 120,
    });

    expect(text).toBe("Final summary");
    expect(createMock).toHaveBeenCalledTimes(2);
    expect((createMock.mock.calls[0]?.[0] as Record<string, unknown>)["generation_config"]).toEqual(
      { max_output_tokens: 120 },
    );
    expect(
      (createMock.mock.calls[1]?.[0] as Record<string, unknown>)["generation_config"],
    ).toBeUndefined();
  });

  it("extracts text from model_output steps when output_text is omitted", async () => {
    createMock.mockResolvedValueOnce({
      status: "completed",
      output_text: undefined,
      steps: [
        {
          type: "model_output",
          content: [{ type: "text", text: '{"ok":true}' }],
        },
      ],
    });

    const res = await geminiJsonWithUsage<{ ok: boolean }>({
      model: "gemini-4-hydrogen",
      system: "Return JSON.",
      user: "Ping.",
    });

    expect(res.data.ok).toBe(true);
  });
});
