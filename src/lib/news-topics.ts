// Sub-topics per destination for the Newsroom Studio "Topic" dropdown.
//
// Derived from the live taxonomy (src/lib/news-taxonomy.ts) so the dropdown
// can never drift from the five pillars and their subcategories. Sector and
// geography are separate dimensions and never appear here.

import { normalizeCategory } from "@/lib/news-categories";
import { TAXONOMY, sectionsFor } from "@/lib/news-taxonomy";

const GENERAL = [
  "Top business stories",
  "Breaking business news",
  "Data stories",
  "Investigations",
  "Explainers",
];

function topicsFromTaxonomy(slug: string): string[] {
  const out: string[] = [];
  for (const section of sectionsFor(slug)) {
    out.push(section.label);
    for (const sub of section.subsections) out.push(sub.label);
  }
  return Array.from(new Set(out));
}

export const TOPICS_BY_CATEGORY: Record<string, string[]> = {
  general: GENERAL,
  ...Object.fromEntries(TAXONOMY.map((node) => [node.category, topicsFromTaxonomy(node.category)])),
};

export function topicsForCategory(slug: string): string[] {
  const key = normalizeCategory(slug, "general");
  return TOPICS_BY_CATEGORY[key] ?? GENERAL;
}
