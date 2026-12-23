import { defineTool } from "../framework";
import { z } from "zod";
import { searchImageLibrary } from "@/lib/newsroom/visual-assets.server";

export default defineTool({
  name: "search_image_library",
  title: "Search Mwenendo's picture library for a reusable photograph",
  description:
    "Search pictures already published on Mwenendo by company, person, sector or country. Use this before producing a new picture: reuse a relevant existing photograph where one is within the reuse limits (once a day, once a week, five times in thirty days). Pass the returned asset_url to submit_article as cover_image_url, or to submit_visual_asset. Only pictures marked reusable may be used.",
  inputSchema: {
    query: z
      .string()
      .min(2)
      .max(120)
      .describe("Company, person, sector, country or subject keyword."),
    limit: z.number().int().min(1).max(12).default(8).describe("How many pictures to return."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ query, limit }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const matches = await searchImageLibrary(query, limit ?? 8);
    if (matches.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No library picture matches "${query}". Produce a new picture for the story instead.`,
          },
        ],
        structuredContent: { matches: [] },
      };
    }
    const text = matches
      .map(
        (m) =>
          `- ${m.asset_url}\n  used on: ${m.headline}\n  reusable: ${m.reusable ? "yes" : "no"} (${m.reason})`,
      )
      .join("\n\n");
    const { imageBlocksFor } = await import("../image-content");
    const previews = await imageBlocksFor(
      matches.map((m, i) => ({ url: m.asset_url, label: `Candidate ${i + 1} (${m.asset_url})` })),
      4,
    );
    return { content: [{ type: "text", text }, ...previews], structuredContent: { matches } };
  },
});
