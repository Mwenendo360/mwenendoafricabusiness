import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";

export default defineTool({
  name: "get_article",
  title: "Read a published article",
  description:
    "Fetch the full text, taxonomy and cover image of one published Mwenendo article by slug or id.",
  inputSchema: {
    slug: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Article slug from its URL, e.g. kenya-budget-reset."),
    id: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{1,128}$/, "Invalid article id")
      .optional()
      .describe("Article id, when the slug is unknown."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ slug, id }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    if (!slug && !id) {
      return {
        content: [{ type: "text", text: "Provide either a slug or an id." }],
        isError: true,
      };
    }
    const db = dbForUser(ctx);
    let request = db
      .from("news_posts")
      .select(
        "id, title, excerpt, body, slug, category, section, subsection, content_type, author_name, published_at, tags, cover_image_url, cover_alt, image_caption, image_credit, image_type, sectors, geographies",
      )
      .eq("status", "published")
      .eq("visibility", "public")
      .limit(1);
    request = slug ? request.eq("slug", slug) : request.eq("id", id!);

    const { data, error } = await request.maybeSingle();
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    if (!data)
      return {
        content: [{ type: "text", text: "No published article matched that slug or id." }],
        isError: true,
      };

    const article = { ...data, url: articleUrl(data.slug) };
    const { imageBlocks } = await import("../image-content");
    const picture = await imageBlocks(data.cover_image_url, "Article preview picture");
    return {
      content: [{ type: "text", text: JSON.stringify(article, null, 2) }, ...picture],
      structuredContent: { article },
    };
  },
});
