import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";

export default defineTool({
  name: "search_articles",
  title: "Search published articles",
  description:
    "Search Mwenendo's published Kenya and Africa business journalism by keyword, category or content type. Returns headlines, excerpts and live URLs.",
  inputSchema: {
    query: z
      .string()
      .trim()
      .min(2)
      .optional()
      .describe("Keyword to match in the headline or excerpt."),
    category: z
      .string()
      .trim()
      .optional()
      .describe(
        "Category slug, e.g. african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs.",
      ),
    content_type: z
      .string()
      .trim()
      .optional()
      .describe("Content type, e.g. news-story, analysis, explainer, opinion, editorial."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(25)
      .default(10)
      .describe("Maximum number of articles to return."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ query, category, content_type, limit }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    let request = db
      .from("news_posts")
      .select("id, title, excerpt, slug, category, subsection, content_type, published_at, tags")
      .eq("status", "published")
      .eq("visibility", "public")
      .order("published_at", { ascending: false })
      .limit(limit ?? 10);

    if (category) request = request.eq("category", category);
    if (content_type) request = request.eq("content_type", content_type);
    if (query) {
      const escaped = query.replace(/[%,()]/g, " ").trim();
      request = request.or(`title.ilike.%${escaped}%,excerpt.ilike.%${escaped}%`);
    }

    const { data, error } = await request;
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };

    const articles = (data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      excerpt: row.excerpt,
      slug: row.slug,
      url: articleUrl(row.slug),
      category: row.category,
      subsection: row.subsection,
      content_type: row.content_type,
      published_at: row.published_at,
      tags: row.tags,
    }));

    return {
      content: [{ type: "text", text: JSON.stringify(articles, null, 2) }],
      structuredContent: { count: articles.length, articles },
    };
  },
});
