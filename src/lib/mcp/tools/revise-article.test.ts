import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  patch: {} as Record<string, unknown>,
  denied: false,
  publish: vi.fn(() => {
    throw new Error("Current Affairs is capped at 40% of daily output");
  }),
}));

vi.mock("../firebase", () => ({
  articleUrl: (slug: string) => `https://mwenendo.news/${slug}`,
  dbForUser: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data: {
            id: "article-id",
            slug: "existing-story",
            title: "Existing story",
            body: "Existing body",
            status: "published",
            category: "african-current-affairs",
            cover_image_url: null,
          },
        }),
        update: (patch: Record<string, unknown>) => {
          mocks.patch = patch;
          return chain;
        },
        single: async () => ({
          data: {
            id: "article-id",
            slug: "existing-story",
            title: "Existing story",
            status: "published",
          },
          error: mocks.denied ? { message: "row-level security denied" } : null,
        }),
        insert: async () => ({}),
      };
      return chain;
    },
  }),
}));
vi.mock("../dedupe", () => ({ clientLabel: () => "test editor" }));
vi.mock("@/lib/newsroom/format", () => ({ formatArticleBody: (s: string) => s }));
vi.mock("@/lib/newsroom/prepublish-review", () => ({
  reviewArticleBody: (s: string) => ({ body: s }),
}));
vi.mock("@/lib/newsroom/structure-guard", () => ({
  checkStructure: () => ({ blocking: ["Missing source link"], holding: ["Missing highlights"] }),
  stripStructuralArtifacts: (body: string) => ({ body }),
}));
vi.mock("@/lib/newsroom/style-guide.server", () => ({
  KEY_HIGHLIGHTS_DIRECTIVE: "Highlights",
  headlineViolations: () => [],
  houseStyleViolations: () => ["House-style concern"],
  genericSubheadings: () => [],
  opensWithBannedDevice: () => false,
  opensWithQuestionWord: () => false,
}));
vi.mock("@/lib/newsroom/publishability", () => ({
  scorePublishability: () => ({ score: 20, band: "hold", improvements: ["Add context"] }),
}));
vi.mock("@/lib/newsroom/picture-checklist", () => ({ isDefaultPlaceholderImage: () => false }));
vi.mock("@/lib/newsroom/publish-guard.server", () => ({ requirePublishable: mocks.publish }));

import tool from "./revise-article";

const context = { isAuthenticated: () => true, getUserId: () => "editor-id" };
const input = {
  id: "article-id",
  body: "Corrected article body",
  reason: "Correct the reported decision",
  correction: true,
  url: null,
  slug: null,
  title: null,
  excerpt: null,
  cover_image_url: null,
  cover_alt: null,
  image_caption: null,
  image_credit: null,
  section: null,
  subsection: null,
  sector: null,
  info_card: null,
  source_urls: null,
};

async function revise(ctx = context) {
  if (!tool.handler) throw new Error("Revision handler is missing");
  const result = await tool.handler(input, ctx as Parameters<NonNullable<typeof tool.handler>>[1]);
  const data = result.structuredContent;
  const structuredContent = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return { ...result, structuredContent };
}

describe("unblocked existing article revisions", () => {
  beforeEach(() => {
    mocks.patch = {};
    mocks.denied = false;
    mocks.publish.mockClear();
  });

  it("never applies the 40% Current Affairs publication cap to a revision", async () => {
    const result = await revise();
    expect(result.structuredContent?.revised).toBe(true);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.patch.body).toContain("Corrected article body");
  });

  it("saves despite score, house-style and structure concerns and reports them as warnings", async () => {
    const result = await revise();
    expect(result.structuredContent?.revised).toBe(true);
    expect(result.structuredContent?.warnings).toEqual(
      expect.arrayContaining([
        "House-style concern",
        "Missing source link",
        "Missing highlights",
        "Add context",
      ]),
    );
    expect(mocks.patch.body).toContain("*Correction,");
  });

  it("continues refusing unauthenticated edits", async () => {
    const result = await revise({ isAuthenticated: () => false, getUserId: () => "" });
    expect(result.isError).toBe(true);
    expect(mocks.patch).toEqual({});
  });

  it("preserves database editing permissions", async () => {
    mocks.denied = true;
    const result = await revise();
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.reason).toBe("not_permitted");
  });
});
