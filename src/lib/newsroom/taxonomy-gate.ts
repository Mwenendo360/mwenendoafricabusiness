// Mwenendo — mandatory article taxonomy.
//
// Every published article carries exactly four classifications and no more:
//
//   Category      → the pillar            (news_posts.category)
//   Subcategory   → the desk inside it    (news_posts.section)
//   Section       → the shelf inside that (news_posts.subsection)
//   Sector        → the industry          (news_posts.sectors[0])
//
// One of each, never several competing ones. Pure constants and deterministic
// matching only: safe on the client, and it never costs an AI call.

import { NEWS_CATEGORIES, normalizeCategory } from "@/lib/news-categories";
import { sectionsFor, subsectionsFor, sectionFor } from "@/lib/news-taxonomy";
import { detectSectors, normalizeSector, sectorLabel } from "@/lib/news-sectors";

export type ArticleTaxonomy = {
  category: string | null;
  section: string | null;
  subsection: string | null;
  sector: string | null;
};

export type TaxonomyRow = {
  category?: string | null;
  section?: string | null;
  subsection?: string | null;
  sectors?: string[] | null;
};

export const TAXONOMY_FIELD_LABEL = {
  category: "Category",
  section: "Subcategory",
  subsection: "Section",
  sector: "Sector",
} as const;

export type TaxonomyField = keyof typeof TAXONOMY_FIELD_LABEL;

function categoryIsReal(slug: string | null | undefined): boolean {
  const c = normalizeCategory(slug ?? "", "general");
  if (!c || c === "general") return false;
  return NEWS_CATEGORIES.some((x) => x.slug === c);
}

/** Read the four classifications off a stored row. */
export function taxonomyOf(row: TaxonomyRow): ArticleTaxonomy {
  const category = categoryIsReal(row.category)
    ? normalizeCategory(row.category!, "general")
    : null;
  const section = category && sectionFor(category, row.section) ? String(row.section) : null;
  const subsection =
    category && section && subsectionsFor(category, section).some((s) => s.slug === row.subsection)
      ? String(row.subsection)
      : null;
  const sector = normalizeSector((row.sectors ?? [])[0] ?? null);
  return { category, section, subsection, sector };
}

/**
 * Which of the four are still missing. A shelf is only required when the
 * chosen subcategory actually has shelves.
 */
export function missingTaxonomyFields(row: TaxonomyRow): TaxonomyField[] {
  const t = taxonomyOf(row);
  const missing: TaxonomyField[] = [];
  if (!t.category) missing.push("category");
  if (!t.section) missing.push("section");
  if (t.category && t.section && subsectionsFor(t.category, t.section).length && !t.subsection) {
    missing.push("subsection");
  }
  if (!t.sector) missing.push("sector");
  return missing;
}

export function taxonomyComplete(row: TaxonomyRow): boolean {
  return missingTaxonomyFields(row).length === 0;
}

/** Editor-facing message naming exactly what is missing. */
export function taxonomyBlockMessage(missing: TaxonomyField[]): string {
  if (!missing.length) return "";
  const names = missing.map((f) => TAXONOMY_FIELD_LABEL[f]);
  return `Complete article classification before publishing. Missing: ${names.join(", ")}.`;
}

/**
 * Fill any gap deterministically from the article text: the single best
 * subcategory, shelf and sector, never a spread of competing ones. A gap that
 * cannot be resolved honestly is left null so the gate blocks publication.
 */
export function resolveTaxonomy(input: {
  category?: string | null;
  section?: string | null;
  subsection?: string | null;
  sectors?: string[] | null;
  /** Headline, standfirst and body joined: used only for cue matching. */
  text?: string | null;
}): ArticleTaxonomy & { sectors: string[] } {
  const text = ` ${String(input.text ?? "").toLowerCase()} `;
  const score = (cues: string[]): number => {
    let n = 0;
    for (const cue of cues) {
      const c = cue.toLowerCase().trim();
      if (c && text.includes(c)) n += c.includes(" ") ? 2 : 1;
    }
    return n;
  };

  let category = categoryIsReal(input.category)
    ? normalizeCategory(input.category!, "general")
    : null;

  // A holding label such as "general" is never a pillar. Read the best fitting
  // pillar off the copy itself, by scoring every desk in every pillar. Pure
  // cue matching, so an article is never left unfiled for want of AI credits.
  if (!category && text.trim().length > 40) {
    let best: { slug: string; n: number } | null = null;
    for (const c of NEWS_CATEGORIES) {
      if (!categoryIsReal(c.slug)) continue;
      const n = sectionsFor(c.slug).reduce((max, s) => Math.max(max, score(s.cues)), 0);
      if (!best || n > best.n) best = { slug: c.slug, n };
    }
    if (best && best.n > 0) category = best.slug;
  }

  let section: string | null = null;
  if (category) {
    const options = sectionsFor(category);
    section = sectionFor(category, input.section)?.slug ?? null;
    if (!section && options.length) {
      const ranked = options
        .map((s) => ({ slug: s.slug, n: score(s.cues) }))
        .sort((a, b) => b.n - a.n);
      section = ranked[0] && ranked[0].n > 0 ? ranked[0].slug : options[0]!.slug;
    }
  }

  let subsection: string | null = null;
  if (category && section) {
    const shelves = subsectionsFor(category, section);
    const current = shelves.find((s) => s.slug === input.subsection);
    if (current) subsection = current.slug;
    else if (shelves.length) {
      const ranked = shelves
        .map((s) => ({ slug: s.slug, n: score(s.cues) }))
        .sort((a, b) => b.n - a.n);
      subsection = ranked[0] && ranked[0].n > 0 ? ranked[0].slug : shelves[0]!.slug;
    }
  }

  const given = normalizeSector((input.sectors ?? [])[0] ?? null);
  const sector = given ?? detectSectors(String(input.text ?? ""), 1)[0] ?? null;

  return { category, section, subsection, sector, sectors: sector ? [sector] : [] };
}

/** Human summary used in logs and review notes. */
export function taxonomySummary(row: TaxonomyRow): string {
  const t = taxonomyOf(row);
  return [t.category, t.section, t.subsection, t.sector ? sectorLabel(t.sector) : null]
    .filter(Boolean)
    .join(" / ");
}

/** Throwing gate for every server publishing path. */
export function requireCompleteTaxonomy(row: TaxonomyRow): void {
  const missing = missingTaxonomyFields(row);
  if (missing.length) throw new Error(taxonomyBlockMessage(missing));
}
