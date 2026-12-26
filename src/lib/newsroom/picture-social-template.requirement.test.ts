import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ imageType: "real", credit: "AfDB", platform: "facebook" }));
const LEAD =
  "Transport operators are being offered financing for cleaner buses, but fleet costs will shape the switch.";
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
vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { config: {} } }),
      };
      return q;
    },
  },
}));
vi.mock("./admin.server", () => ({
  assertAdmin: async () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data:
            table === "news_posts"
              ? {
                  title: "African Operators Gain Financing for Cleaner Buses",
                  excerpt: LEAD,
                  body: LEAD,
                  category: "african-business",
                  image_type: state.imageType,
                  image_credit: state.credit,
                }
              : {
                  id: "queue",
                  post_id: "story",
                  platform: state.platform,
                  post_kind: "picture",
                  link_in_comment: true,
                },
        }),
      };
      return q;
    },
  }),
}));
vi.mock("./ai.server", async (original) => ({
  ...(await original<typeof import("./ai.server")>()),
  aiJson: async () => ({
    [state.platform]: {
      text: LEAD,
      hashtags: [],
      image_text: "AfDB Funds Cleaner Buses as Operators Face Rising Fleet Costs",
    },
  }),
}));

import { rewriteQueueCaption } from "./social-control.functions";
import { composeDeliveryBody, composeSocialText } from "./autopost.server";
import { DEFAULT_AUTOPOST } from "./config";

describe("Picture post leads end with Full story in comments, then a separate Photo attribution", () => {
  beforeEach(() => {
    state.imageType = "real";
    state.credit = "AfDB";
    state.platform = "facebook";
  });
  it("An editor rewriting a real-photo lead receives the comments sentence followed by Photo: AfDB", async () => {
    const result = await rewriteQueueCaption({
      id: "11111111-1111-4111-8111-111111111111",
    } as never);
    expect(result.text).toBe(`${LEAD} Full story in comments.\n\nPhoto: AfDB`);
  });
  it("An editor rewriting an AI-image lead receives Photo: Mwenendo AI instead of a real source", async () => {
    state.imageType = "ai";
    const result = await rewriteQueueCaption({
      id: "11111111-1111-4111-8111-111111111111",
    } as never);
    expect(result.text).toBe(`${LEAD} Full story in comments.\n\nPhoto: Mwenendo AI`);
  });
  it("A newly composed picture post places its real photo source after the lead and comments sentence", () => {
    expect(
      composeSocialText(
        "facebook",
        { facebook: { text: LEAD, hashtags: [] } },
        { headline: "", standfirst: LEAD },
        DEFAULT_AUTOPOST,
        "https://mwenendoafrica.business/buses",
        true,
        "AfDB",
      ),
    ).toBe(`${LEAD} Full story in comments.\n\nPhoto: AfDB`);
  });
  it("A queued legacy picture post retains its photo source when prepared for delivery", () => {
    expect(
      composeDeliveryBody(
        "facebook",
        `${LEAD}\n\nPhoto Credit: AfDB\n\nFull story in comments.`,
        "https://mwenendoafrica.business/buses",
        true,
        "picture",
      ),
    ).toBe(`${LEAD} Full story in comments.\n\nPhoto: AfDB`);
  });
  it("An editor rewriting an X picture lead receives the same attribution template", async () => {
    state.platform = "twitter";
    const result = await rewriteQueueCaption({
      id: "11111111-1111-4111-8111-111111111111",
    } as never);
    expect(result.text).toBe(`${LEAD} Full story in comments.\n\nPhoto: AfDB`);
  });
  it("An editor rewriting a WhatsApp picture lead receives the same attribution template", async () => {
    state.platform = "whatsapp";
    const result = await rewriteQueueCaption({
      id: "11111111-1111-4111-8111-111111111111",
    } as never);
    expect(result.text).toBe(`${LEAD} Full story in comments.\n\nPhoto: AfDB`);
  });
  it("A picture post with unknown image provenance is not labelled as an AI illustration", () => {
    const result = composeSocialText(
      "facebook",
      { facebook: { text: LEAD, hashtags: [] } },
      { headline: "", standfirst: LEAD },
      DEFAULT_AUTOPOST,
      null,
      true,
    );
    expect(result).toBe(`${LEAD} Full story in comments.`);
  });
  it("An AI picture post ignores a stale real photo credit", () => {
    const result = composeSocialText(
      "facebook",
      { facebook: { text: LEAD, hashtags: [] } },
      { headline: "", standfirst: LEAD },
      DEFAULT_AUTOPOST,
      null,
      true,
      "AfDB",
      null,
      "ai",
    );
    expect(result).toBe(`${LEAD} Full story in comments.\n\nPhoto: Mwenendo AI`);
  });
  it("An X picture post retains its article link because X cannot deliver a first comment", () => {
    const result = composeDeliveryBody(
      "twitter",
      `${LEAD}\n\nPhoto: AfDB`,
      "https://go.mwenendoafrica.business/buses",
      false,
      "picture",
    );
    expect(result).toContain(
      `${LEAD} Full story in comments.\n\nhttps://go.mwenendoafrica.business/buses`,
    );
    expect(result).toMatch(/\n\nPhoto: AfDB$/);
  });
});
