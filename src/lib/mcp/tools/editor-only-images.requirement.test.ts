import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import inApp from "./generate-image";
import external from "./generate-image-external";
import { reviewPicturePost } from "@/lib/newsroom/agent-clearance.server";

const context = { isAuthenticated: () => true, getUserId: () => "agent" };
const request = {
  prompt: "People working in a factory in Nairobi",
  purpose: "article_cover",
  aspect: "16:9",
};

describe("Paid picture generation is editor-only", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [] })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("A connected agent cannot request a paid in-app picture", async () => {
    if (!inApp.handler) throw new Error("Missing image tool handler");
    const result = await inApp.handler(
      z.object(inApp.inputSchema).parse(request) as never,
      context as never,
    );
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("editor-only") }],
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("A connected agent cannot request a paid external picture", async () => {
    if (!external.handler) throw new Error("Missing external tool handler");
    const result = await external.handler(
      z.object(external.inputSchema).parse(request) as never,
      context as never,
    );
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("editor-only") }],
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("A connected agent cannot generate a picture through Picture Post review", async () => {
    const db = {
      from: () => {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null }) };
        return q;
      },
    };
    const result = await reviewPicturePost(db as never, "agent", {
      queue_id: "11111111-1111-4111-8111-111111111111",
      generate_image: true,
      image_relevant: false,
      image_quality_ok: false,
      review_note: "Needs a suitable photograph",
    });
    expect(result).toMatchObject({
      ok: false,
      cleared: false,
      message: expect.stringContaining("editor-only"),
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
