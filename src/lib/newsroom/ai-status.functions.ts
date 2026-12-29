// Whether AI help is currently available.
//
// The newsroom is designed to keep running without it: writing, editing,
// images, picture posts, link posts, review, scheduling and publishing through
// Publer are all ordinary application logic and never touch the AI gateway.
// This status is advisory only: it tells the desk which buttons will not work
// so nobody waits on a call that is going to be refused.

import { createServerFn } from "@tanstack/react-start";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";

export type AiStatus = {
  available: boolean;
  /** Plain explanation shown to the desk when AI help is paused. */
  reason: string;
  /** 402 = credits exhausted, 403 = blocked by policy, 429/5xx = provider. */
  status: number;
  resumesAt: string | null;
};

export const getAiStatus = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async (): Promise<AiStatus> => {
    const { aiBreakerState, overBudget } = await import("./ai.server");
    const state = aiBreakerState();
    if (!state.open) {
      // The daily spending cap silently switches AI writing off too, so the
      // desk is told rather than left wondering why the copy looks templated.
      const capped = await overBudget().catch(() => false);
      if (capped) {
        return {
          available: false,
          reason: "The daily AI spending limit has been reached. AI writing resumes tomorrow.",
          status: 402,
          resumesAt: null,
        };
      }
      return { available: true, reason: "", status: 0, resumesAt: null };
    }
    return {
      available: false,
      reason:
        state.status === 402
          ? "AI credits are exhausted."
          : state.status === 403
            ? "AI access is blocked by workspace policy."
            : "The AI service is not responding.",
      status: state.status,
      resumesAt: state.resumesAt,
    };
  });

export const recheckAiStatus = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async (): Promise<AiStatus> => {
    const [{ resetAiBreaker, overBudget }, { GEMINI_MODELS, geminiText, classifyGeminiError }] =
      await Promise.all([import("./ai.server"), import("@/lib/gemini/server")]);

    resetAiBreaker();
    try {
      await geminiText({
        model: GEMINI_MODELS.lite,
        system: "Reply with OK.",
        user: "OK",
        timeoutMs: 12_000,
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      return {
        available: false,
        reason: classified.message,
        status: classified.status,
        resumesAt: null,
      };
    }

    const capped = await overBudget().catch(() => false);
    if (capped) {
      return {
        available: false,
        reason: "The daily AI spending limit has been reached. AI writing resumes tomorrow.",
        status: 402,
        resumesAt: null,
      };
    }
    return { available: true, reason: "", status: 0, resumesAt: null };
  });
