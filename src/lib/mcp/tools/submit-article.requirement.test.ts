import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Only the database clients and outbound source requests are replaced. The
// filing handler, duplicate matcher, style, structure and score run unchanged.
const state = vi.hoisted(() => ({
  posts: [] as Array<Record<string, unknown>>,
  saved: [] as Array<Record<string, unknown>>,
  updated: [] as Array<Record<string, unknown>>,
  priorDraft: null as Record<string, unknown> | null,
  orExprs: [] as string[],
  denied: false,
  libraryHits: [] as Array<{
    asset_url: string;
    headline: string;
    story_id: string;
    published_at: string | null;
    reusable: boolean;
    reason: string;
  }>,
  galleryHits: [] as Array<{
    id: string;
    url: string;
    type: "ai" | "photo" | "collage";
    kind: string;
    alt: string;
    caption: string;
    credit: string;
    created_at: string;
  }>,
  hasGemini: false,
  generatedCover: null as null | {
    url: string;
    path: string;
    composed: boolean;
    alt: string;
    caption: string;
  },
  generateCalls: 0,
}));

vi.mock("../firebase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../firebase")>();
  return { ...actual, dbForUser: () => database() };
});
vi.mock("@/lib/firebase/db.server", () => ({
  get firestoreAdmin() {
    return database();
  },
}));
vi.mock("@/lib/newsroom/visual-assets.server", () => ({
  searchImageLibrary: async () => state.libraryHits,
  archiveExternalImage: async ({ url }: { url: string }) => url,
}));
vi.mock("@/lib/newsroom/image-picker.server", () => ({
  loadImagePicker: async () => state.galleryHits,
}));
vi.mock("@/lib/gemini/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini/server")>();
  return {
    ...actual,
    hasGeminiApiKey: () => state.hasGemini,
  };
});
vi.mock("@/lib/newsroom/cover.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/newsroom/cover.server")>();
  return {
    ...actual,
    brandArticleCover: async ({ url }: { url: string }) => url,
    generateNewsroomCover: async () => {
      state.generateCalls += 1;
      return state.generatedCover;
    },
  };
});

function database() {
  return {
    from: (table: string) => {
      let columns = "";
      let patch: Record<string, unknown> | null = null;
      const response = () => ({
        data: patch
          ? state.denied
            ? null
            : { id: "follow-up-id", slug: "investing-history", ...patch }
          : table === "news_posts" && columns.includes("published_at")
            ? state.posts
            : [],
        error: patch && state.denied ? { message: "row-level security denied" } : null,
      });
      const chain = {
        select: (value: string) => {
          columns = value;
          return chain;
        },
        eq: () => chain,
        neq: () => chain,
        in: () => chain,
        not: () => chain,
        gte: () => chain,
        or: (expr: string) => {
          state.orExprs.push(expr);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data: table === "news_posts" && columns.includes("author_uid") ? state.priorDraft : null,
          error: null,
        }),
        single: async () => response(),
        insert: (value: Record<string, unknown>) => {
          patch = value;
          if (!state.denied) state.saved.push(value);
          return chain;
        },
        update: (value: Record<string, unknown>) => {
          patch = value;
          if (!state.denied) state.updated.push(value);
          return chain;
        },
        then: (resolve: (value: ReturnType<typeof response>) => unknown) =>
          Promise.resolve(response()).then(resolve),
      };
      return chain;
    },
  };
}

import tool from "./submit-article";

const source = "https://example.org/company/announcement.pdf";
const original = "Oracle of Omaha Dies: Buffett Leaves a US$1.2T Empire Worth KSh156T";
const title = "The Investor Who Made Patience Pay: Warren Buffett’s Business Journey";
const note =
  "This retrospective examines his investing decisions and business journey, rather than repeating the death announcement.";
const body = `Warren Buffett built his business over decades through patient ownership of profitable, cash-generating enterprises across global markets.

Shareholder records from Berkshire Hathaway describe an approach centred on understanding what a company sells and how it earns its money, according to [its shareholder letters](https://example.org/company/letters). That record provides the basis for examining his decisions rather than repeating the announcement about his death. For readers considering their own savings, the distinction matters because an investment method is different from a promise of future returns.

## Decisions across a career

The company explains its approach in [its announcement](${source}), while those disclosures discuss the reasons for holding businesses over many years. Those documents describe management choices, not instructions for readers to buy a particular share. The history offers context for the [earlier report](https://mwenendoafrica.business/earlier-report), but does not add a new death announcement.

His approach required investors to examine a company's customers, costs and competitive position. A strong name alone could not establish whether the price was sensible. Readers therefore need to distinguish a useful business from a useful investment at the price available to them. The evidence concerns decisions made over time, rather than a prediction about tomorrow's market.

## Limits of patient investing

Past outcomes do not guarantee another investor will earn the same return. Household needs, borrowing costs and the time available to leave savings invested can differ substantially across savers and business owners. A reader who needs money soon may not be able to wait through a fall in share prices or an extended recession.

Over decades of market cycles, disciplined capital allocation separated durable compounding from short-term speculation across changing interest-rate regimes, tax rules and global commodity swings. Analysts reviewing the record also note that access to long-term insurance float gave Berkshire Hathaway unusual flexibility to hold core positions during downturns. This account examines the business history and its limits without treating patience as protection against every possible loss or promising readers that similar results can be repeated.`;
const base = {
  title,
  body,
  category: "african-billionaires" as const,
  source_url: source,
  excerpt:
    "Berkshire's shareholder letters describe patient ownership as a central part of Buffett's approach to investing.\nThe business history explains his decisions without promising readers that the same approach will guarantee returns.\nHousehold needs and investing timelines can limit the lessons readers take from his career.",
  content_type: "analysis",
  info_card: [
    {
      dimension: "why" as const,
      question: "What can readers learn?",
      answer:
        "Business decisions need to be understood in context, not copied as promises of future returns.",
    },
    {
      dimension: "how" as const,
      question: "What limits the lesson?",
      answer: "Household needs and borrowing costs affect how long savings can remain invested.",
    },
  ],
};
const context = { isAuthenticated: () => true, getUserId: () => "editor-id" };

async function file(extra: Record<string, unknown> = {}, authenticated = true) {
  if (!tool.handler) throw new Error("Filing handler is missing");
  // Validate the advertised tool inputs just as the MCP transport does.
  const input = z.object(tool.inputSchema).parse({ ...base, ...extra });
  return tool.handler(
    {
      ...input,
      section: input.section ?? null,
      subsection: input.subsection ?? null,
      sector: input.sector ?? null,
      tags: input.tags ?? null,
      source_name: input.source_name ?? null,
      source_url: input.source_url ?? null,
      supporting_urls: input.supporting_urls ?? null,
      cover_image_url: input.cover_image_url ?? null,
      cover_alt: input.cover_alt ?? null,
      image_caption: input.image_caption ?? null,
      image_credit: input.image_credit ?? null,
      info_card: input.info_card ?? null,
      content_type: input.content_type ?? null,
      task_id: input.task_id ?? null,
      followup_note: input.followup_note ?? null,
    },
    { ...context, isAuthenticated: () => authenticated } as Parameters<
      NonNullable<typeof tool.handler>
    >[1],
  );
}

describe("Explained follow-ups can reuse a source without allowing repeat stories", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    state.posts = [
      {
        title: original,
        slug: "earlier-report",
        source_article_url: source,
        published_at: new Date().toISOString(),
      },
    ];
    state.updated = [];
    state.priorDraft = null;
    state.orExprs = [];
    state.saved = [];
    state.denied = false;
    state.libraryHits = [];
    state.galleryHits = [];
    state.hasGemini = false;
    state.generatedCover = null;
    state.generateCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("Source document describing company history.", { status: 200 }),
      ),
    );
  });

  it("An editor can file the distinct Buffett retrospective straight to READY with the same source", async () => {
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({
      filed: true,
      published: false,
      stage: "ready",
      cover_source: "missing",
      article: { status: "review", desk_stage: "ready" },
    });
    expect(state.saved[0]?.["duplicate_cleared_note"]).toContain(note);
    expect(state.saved[0]?.["duplicate_cleared_note"]).toContain(
      "https://mwenendoafrica.business/earlier-report",
    );
    expect(state.saved[0]?.["status"]).toBe("review");
    expect(state.saved[0]?.["desk_stage"]).toBe("ready");
  });

  it("Attaches a relevant existing Gallery image when cover_image_url is missing", async () => {
    state.galleryHits = [
      {
        id: "gal-1",
        url: "https://mwenendoafrica.business/api/public/news-image/buffett-gallery.jpg",
        type: "photo",
        kind: "Uploaded photo",
        alt: "Investor reviewing annual shareholder report",
        caption: "Shareholder meeting documentation prepared for investors.",
        credit: "Mwenendo Archive",
        created_at: "2026-12-10T09:00:00.000Z",
      },
    ];
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({
      filed: true,
      published: false,
      stage: "ready",
      cover_source: "gallery",
    });
    expect(state.saved[0]?.["status"]).toBe("review");
    expect(state.saved[0]?.["desk_stage"]).toBe("ready");
    expect(state.saved[0]?.["cover_image_url"]).toBe(
      "https://mwenendoafrica.business/api/public/news-image/buffett-gallery.jpg",
    );
    expect(state.saved[0]?.["image_credit"]).toBe("Mwenendo Archive");
    expect(state.generateCalls).toBe(0);
  });

  it("Falls back to in-app cover generation when no image is supplied and Gallery has no match", async () => {
    state.hasGemini = true;
    state.generatedCover = {
      url: "https://mwenendoafrica.business/api/public/news-image/generated-cover.svg",
      path: "editor-id/story/cover.svg",
      composed: true,
      alt: "Generated cover illustration",
      caption: "Photo: Mwenendo AI",
    };
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({
      filed: true,
      published: false,
      stage: "ready",
      cover_source: "generated",
    });
    expect(state.generateCalls).toBe(1);
    expect(state.saved[0]?.["status"]).toBe("review");
    expect(state.saved[0]?.["desk_stage"]).toBe("ready");
    expect(state.saved[0]?.["cover_image_url"]).toBe(
      "https://mwenendoafrica.business/api/public/news-image/generated-cover.svg",
    );
  });

  it("An editor cannot bypass a same-source rejection merely by selecting analysis", async () => {
    const result = await file();
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "duplicate" });
    expect(state.saved).toHaveLength(0);
  });

  it("An editor cannot clear a source collision with a blank explanation", async () => {
    const result = await file({ followup_note: "   " });
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "duplicate" });
    expect(state.saved).toHaveLength(0);
  });

  it("An editor cannot clear a matching economic indicator with a follow-up explanation", async () => {
    state.posts = [
      {
        title: "Kenya Inflation Falls as Food Costs Ease Across Markets",
        slug: "inflation",
        source_article_url: source,
        published_at: new Date().toISOString(),
      },
    ];
    const result = await file({
      title: "Lower Kenya Inflation Offers Households Relief on Everyday Purchases",
      followup_note: note,
    });
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "duplicate" });
    expect(state.saved).toHaveLength(0);
  });

  it("An editor must still meet the article quality floor after source overlap is cleared", async () => {
    const result = await file({ followup_note: note, info_card: null });
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "publishability" });
    expect(state.saved).toHaveLength(0);
  });

  it("An editor cannot refile the same published headline by adding an explanation", async () => {
    const result = await file({ title: original, followup_note: note });
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "duplicate" });
    expect(state.saved).toHaveLength(0);
  });

  it("An editor cannot hide another matching article behind a cleared source collision", async () => {
    state.posts.push({
      title,
      slug: "already-filed-retrospective",
      source_article_url: "https://example.org/another-source",
      published_at: new Date().toISOString(),
    });
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({ filed: false, reason: "duplicate" });
    expect(state.saved).toHaveLength(0);
  });

  it("A signed-out assistant cannot file a follow-up with an explanation", async () => {
    const result = await file({ followup_note: note }, false);
    expect(result.isError).toBe(true);
    expect(state.saved).toHaveLength(0);
  });

  it("An editor without article-writing access cannot save a follow-up", async () => {
    state.denied = true;
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({
      filed: false,
      reason: "not_permitted",
      detail: "row-level security denied",
    });
    expect(result.content[0]?.text).toContain("row-level security denied");
    expect(state.saved).toHaveLength(0);
  });

  it("Does not attempt to overwrite another user's draft and checks both slug and id collisions", async () => {
    state.priorDraft = {
      id: "other-users-draft",
      author_uid: "someone-else",
      created_at_ts: new Date().toISOString(),
    };
    state.updated = [];
    state.orExprs = [];
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({ filed: true, stage: "ready" });
    expect(state.updated).toHaveLength(0);
    expect(state.saved).toHaveLength(1);
    expect(state.orExprs.some((expr) => expr.includes("slug.eq.") && expr.includes("id.eq."))).toBe(
      true,
    );
  });

  it("Does not attempt to update a legacy draft missing created_at_ts", async () => {
    state.priorDraft = {
      id: "legacy-draft",
      author_uid: "editor",
      created_at_ts: null,
    };
    state.updated = [];
    const result = await file({ followup_note: note });
    expect(result.structuredContent).toMatchObject({ filed: true, stage: "ready" });
    expect(state.updated).toHaveLength(0);
    expect(state.saved).toHaveLength(1);
  });
});
