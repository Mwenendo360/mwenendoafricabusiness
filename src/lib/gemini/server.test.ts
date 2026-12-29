import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.hoisted(() => vi.fn());

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create: createMock };
  },
}));

import {
  classifyGeminiError,
  clearModelRateLimitsForTest,
  GEMINI_MODELS,
  geminiGenerateImage,
  geminiJsonWithUsage,
  geminiText,
  isModelRateLimited,
} from "./server";

describe("gemini server helpers", () => {
  const prevKey = process.env["GEMINI_API_KEY"];

  beforeEach(() => {
    vi.clearAllMocks();
    clearModelRateLimitsForTest();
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

  it("falls back immediately to lite on 429 and caches cooldown for subsequent calls", async () => {
    createMock
      .mockRejectedValueOnce(
        Object.assign(new Error("429 Rate limit exceeded (limit: 20 requests per day)"), {
          status: 429,
        }),
      )
      .mockResolvedValueOnce({
        status: "completed",
        output_text: '{"headline":"Fallback Draft"}',
        usage: { total_input_tokens: 15, total_output_tokens: 10 },
      })
      .mockResolvedValueOnce({
        status: "completed",
        output_text: '{"headline":"Direct Lite Call"}',
        usage: { total_input_tokens: 12, total_output_tokens: 8 },
      });

    const first = await geminiJsonWithUsage<{ headline: string }>({
      model: GEMINI_MODELS.text,
      system: "Return JSON.",
      user: "Draft 1.",
    });

    expect(first.model).toBe(GEMINI_MODELS.lite);
    expect(first.data.headline).toBe("Fallback Draft");
    expect(isModelRateLimited(GEMINI_MODELS.text)).toBe(true);
    expect(createMock.mock.calls[0]?.[1]).toEqual({ maxRetries: 0 });

    const second = await geminiJsonWithUsage<{ headline: string }>({
      model: GEMINI_MODELS.text,
      system: "Return JSON.",
      user: "Draft 2.",
    });

    expect(second.model).toBe(GEMINI_MODELS.lite);
    expect(second.data.headline).toBe("Direct Lite Call");
    expect(createMock).toHaveBeenCalledTimes(3);
    expect((createMock.mock.calls[2]?.[0] as Record<string, unknown>)["model"]).toBe(
      GEMINI_MODELS.lite,
    );
  });

  it("disables hidden retries and cools down geminiGenerateImage on 429", async () => {
    createMock.mockRejectedValueOnce(
      Object.assign(new Error("429 RESOURCE_EXHAUSTED: check your billing tier"), { status: 429 }),
    );

    await expect(
      geminiGenerateImage({ prompt: "Editorial illustration", aspectRatio: "3:2" }),
    ).rejects.toMatchObject({ status: 429 });

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0]?.[1]).toEqual({ maxRetries: 0 });
    expect(isModelRateLimited(GEMINI_MODELS.image)).toBe(true);

    // Follow-up call must short-circuit during cooldown without hitting the API.
    await expect(
      geminiGenerateImage({ prompt: "Second illustration", aspectRatio: "3:2" }),
    ).rejects.toMatchObject({ status: 429 });
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("falls back immediately on 503 high demand and sets temporary cooldown", async () => {
    createMock
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            "503 gemini-4-hydrogen is currently experiencing high demand, spikes in demand are usually temporary. Please try again later.",
          ),
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce({
        status: "completed",
        output_text: '{"headline":"Resilient Draft"}',
        usage: { total_input_tokens: 15, total_output_tokens: 10 },
      });

    const res = await geminiJsonWithUsage<{ headline: string }>({
      model: "gemini-4-hydrogen",
      system: "Return JSON.",
      user: "Draft under surge.",
    });

    expect(res.model).toBe(GEMINI_MODELS.text);
    expect(res.data.headline).toBe("Resilient Draft");
    expect(isModelRateLimited("gemini-4-hydrogen")).toBe(true);
  });

  it("reports depleted prepayment credits clearly on 402 errors", async () => {
    createMock.mockRejectedValueOnce(
      Object.assign(new Error("402 Your prepayment credits are depleted."), { status: 402 }),
    );

    await expect(
      geminiJsonWithUsage<{ headline: string }>({
        model: GEMINI_MODELS.text,
        system: "Return JSON.",
        user: "Draft.",
      }),
    ).rejects.toMatchObject({
      status: 402,
      message: expect.stringMatching(/prepayment credits are depleted/i),
    });
  });

  it("forwards thinking_level and safely upgrades minimal to low on gemini-4 models", async () => {
    createMock
      .mockResolvedValueOnce({
        status: "completed",
        output_text: '{"ok":true}',
        usage: { total_input_tokens: 10, total_output_tokens: 5 },
      })
      .mockResolvedValueOnce({
        status: "completed",
        output_text: '{"ok":true}',
        usage: { total_input_tokens: 10, total_output_tokens: 5 },
      });

    await geminiJsonWithUsage<{ ok: boolean }>({
      model: GEMINI_MODELS.text,
      system: "Return JSON.",
      user: "Ping.",
      thinkingLevel: "minimal",
    });
    await geminiJsonWithUsage<{ ok: boolean }>({
      model: GEMINI_MODELS.hydrogen,
      system: "Return JSON.",
      user: "Ping.",
      thinkingLevel: "minimal",
    });

    expect((createMock.mock.calls[0]?.[0] as Record<string, unknown>)["generation_config"]).toEqual(
      { thinking_level: "minimal" },
    );
    expect((createMock.mock.calls[1]?.[0] as Record<string, unknown>)["generation_config"]).toEqual(
      { thinking_level: "low" },
    );
  });
});
