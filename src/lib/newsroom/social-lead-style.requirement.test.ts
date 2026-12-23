import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ updates: [] as Record<string, unknown>[] }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (h: (args: unknown) => unknown) => (data: unknown) =>
        h({ data, context: { userId: "editor" } }),
    };
    return b;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({
  assertAdmin: async () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: {
            id: "queue",
            platform: "facebook",
            post_kind: "picture",
            text: "",
            status: "pending",
            control_mode: "hybrid",
            card_spec: {},
            locked_fields: [],
          },
        }),
        update: (p: Record<string, unknown>) => {
          state.updates.push(p);
          return q;
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ error: null }),
      };
      return q;
    },
  }),
}));
import { saveQueuePost } from "./social-control.functions";
import { composeDeliveryBody, composeSocialText } from "./autopost.server";
import { DEFAULT_AUTOPOST } from "./config";
const id = "11111111-1111-4111-8111-111111111111";
describe("Social leads use complete sentences and Mwenendo house style", () => {
  beforeEach(() => {
    state.updates = [];
  });
  it("An editor saving a lead gets British spelling while official institution names stay unchanged", async () => {
    await saveQueuePost({
      id,
      text: "The World Health Organization says local organizations will open a new center.",
    } as never);
    expect(state.updates[0]?.["text"]).toContain(
      "The World Health Organization says local organisations will open a new centre.",
    );
  });
  it("An editor saving a lead gets natural punctuation instead of an em dash and no canned opener", async () => {
    await saveQueuePost({
      id,
      text: "In simple terms, Kenya has approved new bus financing — operators can apply next month.",
    } as never);
    expect(state.updates[0]?.["text"]).toContain(
      "Kenya has approved new bus financing, operators can apply next month.",
    );
    expect(state.updates[0]?.["text"]).not.toContain("In simple terms");
  });
  it("An editor cannot save an unfinished social lead as a complete post", async () => {
    await expect(
      saveQueuePost({ id, text: "Kenya has approved financing for operators with" } as never),
    ).rejects.toThrow(/complete sentence/i);
    expect(state.updates).toHaveLength(0);
  });
  it("A newly composed picture post uses British spelling before it reaches review", () => {
    const text = "Local organizations will open a new center for small businesses next month.";
    expect(
      composeSocialText(
        "facebook",
        { facebook: { text, hashtags: [] } },
        { headline: "", standfirst: text },
        DEFAULT_AUTOPOST,
        null,
        true,
      ),
    ).toContain("Local organisations will open a new centre");
  });
  it("A legacy picture post uses British spelling when it reaches readers", () => {
    expect(
      composeDeliveryBody(
        "facebook",
        "Local organizations will open a new center for small businesses next month.",
        null,
        true,
        "picture",
      ),
    ).toContain("Local organisations will open a new centre");
  });
});
