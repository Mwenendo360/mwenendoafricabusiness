import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock("@/lib/firebase/db.server", () => ({
  isFirestoreQuotaCooldownActive: () => false,
  firestoreAdmin: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: database.insert,
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            data: table === "user_roles" ? [{ role: "admin" }] : [],
            error: null,
          }),
      };
      return query;
    },
  },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown): unknown => data;
    const builder = {
      middleware: () => builder,
      inputValidator: (validator: (data: unknown) => unknown) => {
        validate = validator;
        return builder;
      },
      handler: (handler: (input: unknown) => unknown) => (input: { data: unknown }) =>
        handler({ data: validate(input.data), context: { userId: "editor" } }),
    };
    return builder;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));

import { configureAiCost } from "./ai.server";
import { startPodcastPresenterClip } from "./podcast-presenter.functions";

describe("D-ID presenter estimates match the US$5.90 plan with 10 minutes per month", () => {
  beforeEach(() => {
    database.insert.mockReset();
    database.insert.mockResolvedValue({ error: null });
    configureAiCost({ enabled: false });
    vi.stubEnv("DID_API_KEY", "test-credential");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ url: "https://media.example/turn.mp3" }))
        .mockResolvedValueOnce(Response.json({ id: "tlk_testclip" })),
    );
  });
  afterEach(() => {
    configureAiCost(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("An editor creating a one-minute presenter clip records US$0.59 of estimated usage", async () => {
    const result = await startPodcastPresenterClip({
      data: {
        source_url: "s3://d-id-images-prod/presenter.jpg",
        audio_base64: btoa("a".repeat(120)),
        seconds: 60,
      },
    } as never);
    expect(result).toEqual({ ok: true, talkId: "tlk_testclip" });
    expect(database.insert).toHaveBeenCalledWith(
      expect.objectContaining({ name: "podcast_presenter", est_usd: 0.59 }),
    );
  });

  it("An editor creating a two-minute presenter clip records US$1.18 of estimated usage", async () => {
    await startPodcastPresenterClip({
      data: {
        source_url: "s3://d-id-images-prod/presenter.jpg",
        audio_base64: btoa("a".repeat(120)),
        seconds: 120,
      },
    } as never);
    expect(database.insert).toHaveBeenCalledWith(
      expect.objectContaining({ name: "podcast_presenter", est_usd: 1.18 }),
    );
  });
});
