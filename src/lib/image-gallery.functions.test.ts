import { beforeEach, describe, expect, it, vi } from "vitest";

let mockDb: unknown = null;

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown) => data;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => async (data: unknown) =>
        fn({
          data: validate(data),
          context: {
            userId: "admin-mwenendo",
            claims: { email: "mwenendo360@gmail.com" },
            db: mockDb,
          },
        }),
    };
    return chain;
  },
}));

vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("@/lib/gemini/server", () => ({
  GEMINI_MODELS: { imageEdit: "gemini-2.5-flash", lite: "gemini-2.5-flash-lite" },
  geminiJson: vi.fn(),
  hasGeminiApiKey: () => false,
}));

import {
  deleteCmsGalleryImage,
  listCmsGallery,
  resetFallbackGalleryForTest,
  suggestGalleryImageMeta,
  updateCmsGalleryImage,
  updatePostImageMeta,
} from "./image-gallery.functions";

function makeFakeDb(
  results: Record<string, { data: Array<Record<string, unknown>> | null; error: { message: string } | null }>,
) {
  return {
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => Promise.resolve(results[table] ?? { data: [], error: null }),
      };
      return chain;
    },
  };
}

describe("CMS Image Gallery (offline / null db client fallback)", () => {
  beforeEach(() => {
    mockDb = null;
    resetFallbackGalleryForTest();
  });

  it("lists seeded gallery images without crashing when context.db is null", async () => {
    const res = await listCmsGallery({ show: "active" } as never);
    expect(Array.isArray(res.items)).toBe(true);
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((item) => item.retired === false)).toBe(true);
    expect(res.items.every((item) => !item.url.startsWith("/images/"))).toBe(true);
  });

  it("updates alt text, caption, credit, and retires/restores an image cleanly", async () => {
    const initial = await listCmsGallery({ show: "active" } as never);
    const uploadItem = initial.items.find((i) => i.table === "upload") ?? initial.items[0];
    expect(uploadItem).toBeDefined();

    await updateCmsGalleryImage({
      id: uploadItem.id,
      table: uploadItem.table,
      alt_text: "Updated Nairobi skyline alt text",
      retired: true,
    } as never);

    const activeAfter = await listCmsGallery({ show: "active" } as never);
    expect(
      activeAfter.items.some((i) => i.id === uploadItem.id && i.table === uploadItem.table),
    ).toBe(false);

    const retiredList = await listCmsGallery({ show: "retired" } as never);
    const matchedRetired = retiredList.items.find(
      (i) => i.id === uploadItem.id && i.table === uploadItem.table,
    );
    expect(matchedRetired).toBeDefined();
    expect(matchedRetired?.alt_text).toBe("Updated Nairobi skyline alt text");

    await updateCmsGalleryImage({
      id: uploadItem.id,
      table: uploadItem.table,
      retired: false,
    } as never);
    const activeRestored = await listCmsGallery({ show: "active" } as never);
    expect(activeRestored.items.some((i) => i.id === uploadItem.id)).toBe(true);
  });

  it("deletes a gallery image in fallback mode", async () => {
    const initial = await listCmsGallery({ show: "all" } as never);
    const target = initial.items[0];
    expect(target).toBeDefined();

    const del = await deleteCmsGalleryImage({ id: target.id, table: target.table } as never);
    expect(del.ok).toBe(true);

    const after = await listCmsGallery({ show: "all" } as never);
    expect(after.items.some((i) => i.id === target.id && i.table === target.table)).toBe(false);
  });

  it("updates post image metadata and suggests alt text from fallback gallery", async () => {
    const metaRes = await updatePostImageMeta({
      id: "fallback-post-001",
      cover_alt: "Central Bank of Kenya headquarters in Nairobi",
      image_caption: "Central Bank of Kenya governor addresses media briefing.",
      image_credit: "Mwenendo Photo",
      image_type: "photo",
    } as never);
    expect(metaRes.ok).toBe(true);

    const list = await listCmsGallery({ show: "active" } as never);
    const suggestion = await suggestGalleryImageMeta({
      url: list.items[0].url,
      real: true,
    } as never);
    expect(suggestion.alt.length).toBeGreaterThan(0);
  });

  it("returns an empty list instead of placeholder cards when live Firestore has no rows", async () => {
    mockDb = makeFakeDb({
      news_media_gallery: { data: [], error: null },
      newsroom_visual_assets: { data: [], error: null },
    });
    const res = await listCmsGallery({ show: "active" } as never);
    expect(res.items).toEqual([]);
  });

  it("includes live Firestore documents that omit the retired flag under active", async () => {
    mockDb = makeFakeDb({
      news_media_gallery: {
        data: [
          {
            id: "up-1",
            kind: "upload",
            storage_path: "uid1234/posts/p1/photo-1.jpg",
            alt_text: "Legacy upload",
            caption: "Cap",
            photo_credit: "Credit",
            created_at: "2026-12-10T08:00:00.000Z",
          },
          {
            id: "up-2",
            kind: "upload",
            storage_path: "uid1234/posts/p2/photo-2.jpg",
            retired: true,
            created_at: "2026-12-11T08:00:00.000Z",
          },
        ],
        error: null,
      },
      newsroom_visual_assets: {
        data: [
          {
            id: "as-1",
            purpose: "article_cover",
            asset_url: "https://example.com/cover.jpg",
            alt_text: "Legacy cover",
            created_at: "2026-12-12T08:00:00.000Z",
          },
        ],
        error: null,
      },
    });
    const active = await listCmsGallery({ show: "active" } as never);
    expect(active.items.map((i) => i.id)).toEqual(["as-1", "up-1"]);
    const retired = await listCmsGallery({ show: "retired" } as never);
    expect(retired.items.map((i) => i.id)).toEqual(["up-2"]);
  });

  it("surfaces an error when both live Firestore gallery queries fail", async () => {
    mockDb = makeFakeDb({
      news_media_gallery: { data: null, error: { message: "Permission denied" } },
      newsroom_visual_assets: { data: null, error: { message: "Permission denied" } },
    });
    await expect(listCmsGallery({ show: "active" } as never)).rejects.toThrow("Permission denied");
  });
});
