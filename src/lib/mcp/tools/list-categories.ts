import { defineTool } from "../framework";
import { TAXONOMY } from "@/lib/news-taxonomy";
import { categoryLabel } from "@/lib/news-categories";

export default defineTool({
  name: "list_categories",
  title: "List editorial categories",
  description:
    "List Mwenendo's six editorial pillars with their sections and subsections, for use as filters in search_articles.",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: () => {
    const categories = TAXONOMY.filter((category) => category.category !== "general").map(
      (category) => ({
        slug: category.category,
        label: categoryLabel(category.category),
        sections: (category.sections ?? []).map((section) => ({
          slug: section.slug,
          label: section.label,
          subsections: (section.subsections ?? []).map((sub) => ({
            slug: sub.slug,
            label: sub.label,
          })),
        })),
      }),
    );
    return {
      content: [{ type: "text", text: JSON.stringify(categories, null, 2) }],
      structuredContent: { categories },
    };
  },
});
