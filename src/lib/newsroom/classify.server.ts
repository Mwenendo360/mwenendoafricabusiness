// Editorial intelligence: the single place where any Mwenendo article is
// filed. Everything on the website, in the CMS, in search, in feeds and in
// social publishing reads the result of this module, so the same story can
// never appear in two different sections depending on who created it.
//
// Order of work:
//   1. Deterministic reading of the article (free, always runs).
//   2. A semantic pass with the model, but only when the desk is unsure or
//      when the story is important enough to double-check.
//   3. Merge, safeguard, score confidence, decide whether an editor is needed.
//   4. Persist onto news_posts, unless an editor has locked the filing.

import { firestoreAdmin, type FirestoreDbClient } from "@/lib/firebase/db.server";
import { isGeographicCategory, normalizeCategory } from "@/lib/news-categories";
import { SECTORS, normalizeSectors } from "@/lib/news-sectors";
import { PLACES, normalizePlaces, geoScopeFromPlaces } from "@/lib/news-geography";
import {
  TAXONOMY,
  GEO_SCOPES,
  defaultSectionFor,
  geoGateways,
  isValidSection,
  isValidSubsection,
  sectionsFor,
  subsectionsFor,
  type GeoScope,
} from "@/lib/news-taxonomy";
import {
  classifyDeterministic,
  FORCE_THRESHOLD,
  REVIEW_THRESHOLD,
  type ClassifyInput,
  type ClassifyResult,
} from "./classify-engine";
import { aiJsonOptional, backgroundTriageAi } from "./ai.server";

export type Filing = ClassifyResult & {
  /** Where the decision came from. */
  method: "rules" | "rules+ai" | "editor";
  /** Human-readable trail stored with the article. */
  rationale: string;
};

const CATEGORY_SLUGS = TAXONOMY.map((n) => n.category);

function taxonomyBrief(): string {
  return TAXONOMY.map((node) => {
    const secs = node.sections
      .map(
        (s) =>
          `    ${s.slug} (${s.intent}) -> ${s.subsections.map((x) => x.slug).join(", ") || "none"}`,
      )
      .join("\n");
    return `${node.category}:\n${secs}`;
  }).join("\n");
}

type AiFiling = {
  primary: string;
  secondary?: string[];
  section?: string;
  subsection?: string | null;
  geo?: string;
  sectors?: string[];
  places?: string[];
  confidence?: number;
  reason?: string;
};

async function semanticPass(input: ClassifyInput): Promise<AiFiling | null> {
  return aiJsonOptional<AiFiling>({
    name: "file_article",
    tier: "lite",
    cacheable: true,
    maxTokens: 400,
    system: [
      "You are the Mwenendo filing editor. You decide where a finished African business article belongs.",
      "Mwenendo has exactly six categories: african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs.",
      "Four separate dimensions, never mixed:",
      "  category   = what the story is primarily about",
      "  section    = the specific type of story (the subcategory)",
      "  sectors    = the industry or industries it concerns",
      "  places     = the country, region, africa or world it happens in or affects",
      "Read the whole article and judge the actual editorial angle. Never classify on a keyword mention.",
      "A story mentioning banks may be a company story (african-business), a share-price story (african-markets),",
      "a monetary policy story (african-economy), a founder story (african-entrepreneurs) or an ownership story (african-billionaires). Politics, governance, security or courts with a direct effect on livelihoods, policy or business is african-current-affairs.",
      "Geography is never a category: a Kenyan banking story is african-business with places kenya, east-africa, africa.",
      "A global story with meaningful African impact is classified normally, not excluded.",
      "Give exactly one primary category. Secondary classification is allowed on sectors and places, and at most one extra category when the story genuinely serves that desk too.",
      "If you are not confident, say so with a low confidence rather than forcing a category.",
      "Taxonomy (category -> section -> subsections):",
      taxonomyBrief(),
    ].join("\n"),
    user: [
      `Headline: ${input.headline ?? ""}`,
      `Standfirst: ${input.standfirst ?? ""}`,
      `Tags: ${(input.tags ?? []).join(", ")}`,
      `Format: ${input.contentType ?? "standard"}`,
      "",
      "Opening:",
      String(input.body ?? "").slice(0, 2000),
    ].join("\n"),
    schema: {
      type: "object",
      properties: {
        primary: { type: "string", enum: CATEGORY_SLUGS },
        secondary: { type: "array", items: { type: "string", enum: CATEGORY_SLUGS }, maxItems: 2 },
        section: { type: "string" },
        subsection: { type: ["string", "null"] },
        geo: { type: "string", enum: [...GEO_SCOPES] },
        sectors: {
          type: "array",
          items: { type: "string", enum: SECTORS.map((s) => s.slug) },
          maxItems: 3,
        },
        places: {
          type: "array",
          items: { type: "string", enum: PLACES.map((p) => p.slug) },
          maxItems: 4,
        },
        confidence: { type: "number" },
        reason: { type: "string" },
      },
      required: ["primary", "confidence"],
      additionalProperties: false,
    },
  });
}

/** Full filing for an article. Cheap by default, semantic when it matters. */
export async function classifyArticle(
  input: ClassifyInput,
  opts?: { force?: boolean; ai?: boolean },
): Promise<Filing> {
  const rules = classifyDeterministic(input);
  const reasons = [...rules.reasons];

  // The model is only worth paying for when the rules are not clearly right,
  // and never when the caller is an ordinary CMS action (ai: false).
  const needsAi =
    opts?.ai !== false && (opts?.force === true || (backgroundTriageAi() && rules.confidence < 90));
  let method: Filing["method"] = "rules";
  let out: ClassifyResult = rules;

  if (needsAi) {
    const ai = await semanticPass(input);
    if (ai) {
      method = "rules+ai";
      const aiPrimary = normalizeCategory(ai.primary, "");
      const aiConf = Math.round(
        Math.max(
          0,
          Math.min(
            100,
            (ai.confidence ?? 0) <= 1 ? (ai.confidence ?? 0) * 100 : (ai.confidence ?? 0),
          ),
        ),
      );
      const agree = aiPrimary && aiPrimary === rules.primary;

      if (agree) {
        out = {
          ...rules,
          confidence: Math.min(
            100,
            Math.max(rules.confidence, Math.round((rules.confidence + aiConf) / 2) + 8),
          ),
        };
        reasons.push("Rules and semantic reading agree on the primary category");
      } else if (aiPrimary && aiConf >= 70 && aiConf > rules.confidence) {
        const merged = classifyDeterministic({ ...input, topicHint: aiPrimary });
        out = {
          ...merged,
          primary: aiPrimary,
          section: isValidSection(aiPrimary, ai.section)
            ? ai.section!
            : merged.primary === aiPrimary
              ? merged.section
              : defaultSectionFor(aiPrimary).slug,
          subsection: isValidSubsection(
            aiPrimary,
            ai.section ?? merged.section,
            ai.subsection ?? null,
          )
            ? (ai.subsection ?? null)
            : merged.primary === aiPrimary
              ? merged.subsection
              : null,
          confidence: Math.round(aiConf * 0.7 + rules.confidence * 0.3),
        };
        reasons.push(`Semantic reading refiled the story from ${rules.primary} to ${aiPrimary}`);
      } else {
        // Genuine disagreement with neither side confident: an editor decides.
        out = { ...rules, confidence: Math.min(rules.confidence, 65) };
        reasons.push(
          `Rules said ${rules.primary}, semantic reading said ${aiPrimary || "unknown"}; flagged for review`,
        );
      }

      // Secondary categories are the union of what both passes considered
      // genuinely relevant, filtered by the deterministic relevance test.
      const allowed = new Set(rules.secondary);
      for (const s of ai.secondary ?? []) {
        const slug = normalizeCategory(s, "");
        if (slug && slug !== out.primary && (rules.scores[slug] ?? 0) >= 12) allowed.add(slug);
      }
      out.secondary = Array.from(allowed)
        .filter((s) => s !== out.primary)
        .slice(0, 2);

      if (ai.geo && (GEO_SCOPES as readonly string[]).includes(ai.geo) && rules.confidence < 70) {
        out.geo = ai.geo as GeoScope;
      }
      // Sector and geography are secondary dimensions: the model may add to
      // what the rules found, never overwrite the pillar.
      const aiSectors = normalizeSectors(ai.sectors ?? []);
      if (aiSectors.length)
        out.sectors = Array.from(new Set([...aiSectors, ...out.sectors])).slice(0, 3);
      const aiPlaces = normalizePlaces(ai.places ?? []);
      if (aiPlaces.length)
        out.places = Array.from(new Set([...aiPlaces, ...out.places])).slice(0, 4);
      if (ai.reason) reasons.push(ai.reason.trim().slice(0, 240));
    }
  }

  // Final safeguards, applied whatever the route in.
  const primary = normalizeCategory(out.primary, "general");
  const section = isValidSection(primary, out.section)
    ? out.section
    : defaultSectionFor(primary).slug;
  const subsection = isValidSubsection(primary, section, out.subsection) ? out.subsection : null;
  const normalisedSecondary = Array.from(new Set(out.secondary))
    .map((s) => normalizeCategory(s, ""))
    .filter((s) => s && s !== primary && s !== "general");
  // Two subject desks at most, plus the geographic gateways, which are a lens
  // rather than a competing desk and must never be squeezed out.
  const gateways = geoGateways(out.geo).filter((g) => g !== primary);
  const secondary = Array.from(
    new Set([
      ...normalisedSecondary.filter((s) => !isGeographicCategory(s)).slice(0, 2),
      ...gateways,
    ]),
  );

  const confidence = Math.max(0, Math.min(100, out.confidence));
  const needsReview = confidence < REVIEW_THRESHOLD;

  // Geography stays consistent across both representations.
  const places = normalizePlaces(out.places ?? []);
  const geo = places.length ? geoScopeFromPlaces(places) : out.geo;

  return {
    ...out,
    sectors: normalizeSectors(out.sectors ?? []).slice(0, 3),
    places,
    geo,
    primary: confidence < FORCE_THRESHOLD ? "general" : primary,
    section: confidence < FORCE_THRESHOLD ? defaultSectionFor("general").slug : section,
    subsection: confidence < FORCE_THRESHOLD ? null : subsection,
    secondary: confidence < FORCE_THRESHOLD ? [] : secondary,
    confidence,
    needsReview,
    reasons,
    method,
    rationale: reasons.slice(0, 6).join(". "),
  };
}

export type PostForFiling = {
  id: string;
  title: string;
  excerpt: string | null;
  body: string;
  tags: string[] | null;
  content_type: string | null;
  category: string | null;
  classification_locked?: boolean | null;
};

/** Store a filing on an article. Editorial locks always win. */
export async function persistFiling(
  postId: string,
  filing: Filing,
  opts?: { force?: boolean; db?: FirestoreDbClient },
): Promise<void> {
  const db = opts?.db ?? firestoreAdmin;
  let q = db
    .from("news_posts")
    .update({
      category: filing.primary,
      extra_categories: [], // house rule: one article, one category
      section: filing.section,
      subsection: filing.subsection,
      geo_scope: filing.geo,
      sectors: filing.sectors ?? [],
      geographies: filing.places ?? [],
      classification_confidence: filing.confidence,
      classification_needs_review: filing.needsReview,
      classification_meta: {
        method: filing.method,
        article_type: filing.articleType,
        rationale: filing.rationale,
        scores: filing.scores,
        classified_at: new Date().toISOString(),
      } as never,
    } as never)
    .eq("id", postId);
  if (!opts?.force) q = q.eq("classification_locked", false);
  await q;
}

/**
 * Re-evaluate one article. Used at publication, whenever an article is
 * rewritten or expanded, and by the editor's "reclassify" action.
 */
export async function reclassifyPost(
  postId: string,
  opts?: { force?: boolean; ai?: boolean; db?: FirestoreDbClient },
): Promise<Filing | null> {
  const db = opts?.db ?? firestoreAdmin;
  const { data } = await db
    .from("news_posts")
    .select("id, title, excerpt, body, tags, content_type, category, classification_locked")
    .eq("id", postId)
    .maybeSingle();
  const post = data as PostForFiling | null;
  if (!post) return null;
  if (post.classification_locked && !opts?.force) return null;

  const filing = await classifyArticle(
    {
      headline: post.title,
      standfirst: post.excerpt,
      body: post.body,
      tags: post.tags ?? [],
      contentType: post.content_type,
      topicHint: post.category,
    },
    { ai: opts?.ai !== false },
  );
  await persistFiling(postId, filing, { force: opts?.force === true, db });
  return filing;
}

/**
 * Semantic relatedness between two filed articles. Used for related stories,
 * "more from this section", follow-ups and internal linking, so discovery
 * follows the same editorial logic as placement.
 */
export type RelatedFiling = {
  category: string;
  extra_categories?: string[] | null;
  section?: string | null;
  subsection?: string | null;
  geo_scope?: string | null;
  tags?: string[] | null;
};

export function relatedness(a: RelatedFiling, b: RelatedFiling): number {
  let score = 0;
  const ac = normalizeCategory(a.category, "x");
  const bc = normalizeCategory(b.category, "y");
  if (ac === bc) score += 40;
  else if ((a.extra_categories ?? []).includes(bc) || (b.extra_categories ?? []).includes(ac))
    score += 15;
  if (a.section && a.section === b.section) score += 25;
  if (a.subsection && a.subsection === b.subsection) score += 20;
  if (a.geo_scope && a.geo_scope === b.geo_scope) score += 8;
  const at = new Set((a.tags ?? []).map((t) => t.toLowerCase()));
  const shared = (b.tags ?? []).filter((t) => at.has(t.toLowerCase())).length;
  score += Math.min(15, shared * 5);
  return score;
}

/** Every shelf a story is discoverable from, broadest to most specific. */
export function shelvesFor(filing: {
  primary: string;
  secondary: string[];
  section: string;
  subsection: string | null;
}): string[] {
  const out = [filing.primary, `${filing.primary}/${filing.section}`];
  if (filing.subsection) out.push(`${filing.primary}/${filing.section}/${filing.subsection}`);
  for (const s of filing.secondary) out.push(s);
  return out;
}

export { sectionsFor, subsectionsFor, REVIEW_THRESHOLD, FORCE_THRESHOLD };
