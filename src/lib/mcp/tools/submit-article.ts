import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";
import { clientLabel, findOverlap, loadWorkInHand } from "../dedupe";
import { formatArticleBody } from "@/lib/newsroom/format";
import { reviewArticleBody } from "@/lib/newsroom/prepublish-review";
import {
  checkStructure,
  linkCounts,
  stripStructuralArtifacts,
  STRUCTURE_ANTI_PATTERNS,
} from "@/lib/newsroom/structure-guard";
import {
  headlineViolations,
  KEY_HIGHLIGHTS_DIRECTIVE,
  houseStyleViolations,
  genericSubheadings,
  opensWithBannedDevice,
  opensWithQuestionWord,
} from "@/lib/newsroom/style-guide.server";
import {
  scorePublishability,
  publishabilityBadge,
  PUBLISHABILITY_FLOOR,
} from "@/lib/newsroom/publishability";
import { TAXONOMY } from "@/lib/news-taxonomy";
import { SECTORS } from "@/lib/news-sectors";
import { isDefaultPlaceholderImage } from "@/lib/newsroom/picture-checklist";
import { isFragileImageHost } from "@/lib/newsroom/agent-image-spec";

const PILLARS = [
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
] as const;

const infoCardItem = z.object({
  dimension: z.enum(["who", "what", "when", "where", "why", "how"]),
  question: z.string().trim().max(160).describe("The reader's question, in plain British English."),
  answer: z
    .string()
    .trim()
    .min(1)
    .max(600)
    .describe("The answer, drawn only from verified material."),
});

/** Blank strings from an assistant mean "not supplied". */
const blankToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);
/**
 * A picture is optional. Anything that is not a plain http(s) link (an
 * attachment id, a sandbox path, a data URL, a blank) is treated as "no
 * picture" instead of failing the whole filing.
 */
const lenientPicture = (v: unknown) => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!/^https?:\/\//i.test(t) || t.length > 2048) return null;
  try {
    new URL(t);
    return t;
  } catch {
    return null;
  }
};
const lenientUrl = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!t) return null;
  try {
    new URL(t);
    return t;
  } catch {
    return null;
  }
};

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "story"
  );
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** True when a remote picture really loads. Outside hosts delete files. */
async function imageLoads(url: string): Promise<boolean> {
  const { checkImage } = await import("@/lib/newsroom/image-check.server");
  const r = await checkImage(url);
  if (!r.ok) console.warn(`[submit_article] cover image rejected: ${r.reason}`);
  return r.ok;
}

/** Words worth searching the picture library with, drawn from the headline. */
const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "after",
  "before",
  "more",
  "than",
  "amid",
  "gets",
  "sets",
  "says",
  "will",
  "have",
  "has",
  "its",
  "their",
  "billion",
  "million",
  "trillion",
  "per",
  "cent",
  "new",
]);

type CoverSource = "supplied" | "gallery" | "generated" | "missing";

type ResolvedCover = {
  url: string | null;
  source: CoverSource;
  swapped: boolean;
  type?: "ai" | "photo" | "collage";
  alt?: string | null;
  caption?: string | null;
  credit?: string | null;
};

/**
 * The picture Mwenendo will attach to an external AI submission:
 * 1. Supplied `cover_image_url` when it loads from a permanent host (or is
 *    copied out of a fragile host into permanent Mwenendo storage).
 * 2. A relevant reusable picture already in the Gallery / image library
 *    (`searchImageLibrary` + `loadImagePicker`, excluding retired pictures).
 * 3. In-app editorial cover generation (`generateNewsroomCover`) when no
 *    matching Gallery picture exists and image generation is available.
 * If none yields a picture, the filing still lands in READY for an editor.
 */
async function usableCover(args: {
  supplied: string | null;
  title: string;
  excerpt: string;
  body: string;
  sector: string | null;
  category: string;
  tags: string[];
  ownerId: string;
}): Promise<ResolvedCover> {
  const { supplied, title, excerpt, body, sector, category, tags, ownerId } = args;

  if (supplied && !isDefaultPlaceholderImage(supplied)) {
    if (!isFragileImageHost(supplied)) {
      if (await imageLoads(supplied)) {
        return { url: supplied, source: "supplied", swapped: false };
      }
    } else {
      // Agent-generated pictures (for example ChatGPT image links) expire later,
      // but they load now. Copy them into Mwenendo storage straight away; only
      // a successful permanent copy is accepted.
      try {
        const { archiveExternalImage } = await import("@/lib/newsroom/visual-assets.server");
        const stored = await archiveExternalImage({
          url: supplied,
          ref: {},
          purpose: "source-photo",
          source: "agent",
        });
        if (stored !== supplied && /\/api\/public\/news-image\//.test(stored)) {
          return { url: stored, source: "supplied", swapped: false };
        }
      } catch {
        /* fall through to the Gallery */
      }
    }
  }

  const swapped = Boolean(supplied);
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));
  const pillarWords = category.replace(/^african-/, "");
  const queries = [
    ...new Set([
      ...words.slice(0, 4),
      ...tags.slice(0, 3),
      ...(sector ? [sector] : []),
      pillarWords,
    ]),
  ].filter(Boolean);

  // 2a. Search existing story image library (respects reuse limits & retired flag)
  try {
    const { searchImageLibrary } = await import("@/lib/newsroom/visual-assets.server");
    for (const q of queries) {
      const matches = await searchImageLibrary(q, 6);
      const hit = matches.find(
        (m) =>
          m.reusable && !isDefaultPlaceholderImage(m.asset_url) && !isFragileImageHost(m.asset_url),
      );
      if (hit) {
        return {
          url: hit.asset_url,
          source: "gallery",
          swapped,
          alt: hit.headline || title,
        };
      }
    }
  } catch {
    /* continue to Gallery picker search */
  }

  // 2b. Search the CMS Picture Gallery (news_media_gallery, visual assets, post covers; retired excluded)
  try {
    const { loadImagePicker } = await import("@/lib/newsroom/image-picker.server");
    for (const q of queries) {
      const matches = await loadImagePicker(q);
      const boundary = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      const hit = matches.find(
        (m) =>
          m.url &&
          !m.url.includes("mwenendo-social-card") &&
          !isDefaultPlaceholderImage(m.url) &&
          !isFragileImageHost(m.url) &&
          boundary.test(`${m.alt} ${m.caption}`),
      );
      if (hit) {
        return {
          url: hit.url,
          source: "gallery",
          swapped,
          type: hit.type,
          alt: hit.alt || hit.caption || title,
          caption: hit.caption || null,
          credit: hit.credit || null,
        };
      }
    }
  } catch {
    /* continue to in-app generation */
  }

  // 3. Best-effort in-app cover generation when no relevant Gallery image exists
  try {
    const { hasGeminiApiKey } = await import("@/lib/gemini/server");
    if (hasGeminiApiKey()) {
      const { withAiAllowed } = await import("@/lib/newsroom/ai-intent.server");
      const { generateNewsroomCover, stableStoryId, withAutonomousImageGeneration } =
        await import("@/lib/newsroom/cover.server");
      const storyId = await stableStoryId(title);
      const generated = await withAiAllowed("External AI article missing cover fallback", () =>
        withAutonomousImageGeneration(() =>
          generateNewsroomCover({
            ownerId,
            storyId,
            headline: title,
            standfirst: excerpt,
            topic: category,
            articleBody: body,
            purpose: "article-preview",
          }),
        ),
      );
      if (generated?.url) {
        return {
          url: generated.url,
          source: "generated",
          swapped,
          type: "ai",
          alt: generated.alt || title,
          caption: generated.caption || "Photo: Mwenendo AI",
          credit: "Mwenendo AI",
        };
      }
    }
  } catch {
    /* fall through so filing still lands in READY */
  }

  return { url: null, source: "missing", swapped };
}

export default defineTool({
  name: "submit_article",
  title: "File a finished article into Mwenendo",
  description:
    "File a complete Mwenendo article written from verified, source-backed material straight into the READY column on the Editorial Board for editorial review and publishing approval. Take a task from `list_writing_tasks`, read `get_editorial_guide`, lint with `check_house_style`, then file here. The article is checked for duplicates, house style and the Publishability Score. If `cover_image_url` is omitted or fails to load, Mwenendo automatically searches the Gallery for a relevant reusable image and, if none matches, attempts in-app editorial cover generation when available. Filing again with the same title updates the existing entry in READY rather than duplicating it. Never file an article built on unverified claims or invented figures.",
  inputSchema: {
    title: z
      .string()
      .trim()
      .min(10)
      .max(200)
      .describe(
        "Declarative headline, 8 to 16 words. Never opens with a question word. No em dash.",
      ),
    excerpt: z.string().trim().min(40).max(1500).describe(KEY_HIGHLIGHTS_DIRECTIVE),
    body: z
      .string()
      .trim()
      .min(600)
      .max(50_000)
      .describe(
        "Full article in markdown, minimum 300 words across at least 3 prose paragraphs with verified background and context, inverted pyramid, British English, subheadings every 250 to 300 words, attribution woven into the sentence it supports.",
      ),
    category: z.enum(PILLARS).describe("One of Mwenendo's six pillars."),
    section: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .describe("Subcategory slug from `list_categories` sections."),
    subsection: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .describe("Section shelf slug from `list_categories` subsections."),
    sector: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .describe("Sector slug, for example banking, energy, telecoms, trade."),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).nullish().describe("Topic tags."),
    source_name: z
      .string()
      .trim()
      .max(120)
      .nullish()
      .describe("Primary source, preferably the original institution."),
    source_url: z
      .preprocess(lenientUrl, z.string().url().nullish())
      .describe("Exact link to the primary source."),
    followup_note: z
      .preprocess(blankToNull, z.string().trim().min(30).max(2000).nullish())
      .describe(
        "For a distinct follow-up or retrospective that reuses an earlier story's primary source, explain the new development, evidence, voice or analysis in 30 to 2000 characters. This clears source-link overlap only, not matching headlines, indicators or figures. Selecting analysis alone does not clear duplicates. Corrections belong in revise_article.",
      ),
    supporting_urls: z
      .preprocess(
        (v) => (Array.isArray(v) ? v.map(lenientUrl).filter(Boolean) : blankToNull(v)),
        z.array(z.string().url()).max(8).nullish(),
      )
      .describe("Corroborating links."),
    cover_image_url: z
      .preprocess(lenientPicture, z.string().nullish())
      .describe(
        "Optional permanent public picture URL. If omitted or broken, Mwenendo automatically searches the Gallery for a relevant reusable image and attempts in-app editorial cover generation when available; the article still files straight into READY. Where possible, first call `search_image_library` and reuse a photograph marked reusable. If nothing suitable exists, generate a new 1600x900 editorial photograph with your own image engine (ChatGPT or Grok), text free and documentary in style, and pass its permanent public URL. Never pass a link scraped from the source article, a social network or a search result: those expire and leave the article blank.",
      ),
    cover_alt: z
      .preprocess(blankToNull, z.string().trim().max(300).nullish())
      .describe(
        "Alt text describing the picture for screen readers. Defaults to the caption or headline when omitted.",
      ),
    image_caption: z
      .preprocess(blankToNull, z.string().trim().min(10).max(300).nullish())
      .describe(
        "Caption for a real photograph (not AI images). Must name the principal subject (person, company or place) and describe the action or setting, e.g. 'Nvidia Chief Executive Jensen Huang speaks at an industry briefing in Taipei.' Never just the source name. Omit for AI images.",
      ),
    image_credit: z
      .preprocess(blankToNull, z.string().trim().min(2).max(120).nullish())
      .describe(
        "Required with image_caption whenever a real photograph is used. Photo credit: agency or owner only, e.g. 'Bloomberg' or 'State House Kenya | Facebook'. No 'Photo Credit:' prefix.",
      ),

    info_card: z
      .array(infoCardItem)
      .max(6)
      .nullish()
      .describe("Questions / Info Card entries shown under the picture."),
    content_type: z
      .string()
      .trim()
      .max(40)
      .nullish()
      .describe(
        "news-story, analysis, explainer, fact-check, opinion, data-story. A fact-check or opinion headline must name what it is in its own words (never a bare 'FACT CHECK:' or 'OPINION:' prefix), e.g. 'TRUE OR FALSE? Fact-Checking Claims About Kenya's Fuel Prices' or 'THE CASE FOR CHANGE: Why Africa Must Rethink Its Economic Priorities'; these two formats may use a question. A fact-check is written as The Claim, The Facts and The Verdict, ends on 'Claim is True', 'Claim is False', 'Claim is Partially True' or 'Claim is Partially False', and its headline says exactly what is being checked.",
      ),
    task_id: z
      .preprocess(blankToNull, z.string().trim().min(1).max(128).nullish())
      .describe("Id of the lead from `list_writing_tasks` this article answers."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const userId = ctx.getUserId?.() ?? ctx.userId;
    if (!userId) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    // A real photograph always travels with both its caption and its credit.
    if (Boolean(input.image_credit) !== Boolean(input.image_caption)) {
      return {
        content: [
          {
            type: "text",
            text: "A real photograph needs both image_caption (subject and setting) and image_credit (agency or owner). Send both, or neither for an AI picture.",
          },
        ],
        isError: true,
      };
    }
    const db = dbForUser(ctx);
    const client = clientLabel(ctx);

    // ── 0. Content authenticity: journalism only, never newsroom machinery ─
    {
      const { checkContentAuthenticity } = await import("@/lib/newsroom/content-authenticity");
      const auth = checkContentAuthenticity({
        title: input.title,
        excerpt: input.excerpt,
        body: input.body,
        requireHeadline: true,
      });
      if (!auth.ok) {
        if (input.task_id) {
          try {
            await db
              .from("newsroom_leads")
              .update({
                status: "needs_review",
                needs_review: true,
                review_reason: `Rejected submission flagged for editorial review: ${auth.reasons[0]}`,
              } as never)
              .eq("id", input.task_id);
          } catch {
            /* flagging is best effort; refusal still blocks filing */
          }
        }
        return {
          content: [
            {
              type: "text",
              text: `Rejected and flagged for editorial review. Submission failed content authenticity check:\n${auth.reasons.map((r) => `- ${r}`).join("\n")}`,
            },
          ],
          structuredContent: {
            filed: false,
            published: false,
            reason: "content_authenticity",
            flagged_for_review: true,
            category: auth.category,
            violations: auth.reasons,
          },
          isError: true,
        };
      }
    }

    // ── 1. House style, before anything is written to the desk ───────────
    const styleIssues: string[] = [];
    const titleWords = wordCount(input.title);
    if (titleWords < 8 || titleWords > 16) {
      styleIssues.push(`Headline is ${titleWords} words; the guide sets 8 to 16.`);
    }
    if (opensWithQuestionWord(input.title, input.content_type)) {
      styleIssues.push("Headline opens with a question word; rewrite as declarative.");
    }
    styleIssues.push(...headlineViolations(input.title, input.content_type));
    if (opensWithBannedDevice(input.body)) {
      styleIssues.push("Body opens with a banned device; open on the news itself.");
    }
    styleIssues.push(...houseStyleViolations(input.body));
    for (const sub of genericSubheadings(input.body)) {
      styleIssues.push(`Generic subheading: "${sub}".`);
    }
    const style = [...new Set(styleIssues)];
    if (style.length) {
      return {
        content: [
          {
            type: "text",
            text: `Not filed. The article fails the Editorial Guide:\n${style.map((s) => `- ${s}`).join("\n")}\n\nFix these and file again.`,
          },
        ],
        structuredContent: { filed: false, reason: "house_style", violations: style },
        isError: true,
      };
    }

    // ── 2. Taxonomy ──────────────────────────────────────────────────────
    const pillar = TAXONOMY.find((t) => t.category === input.category);
    const sections = pillar?.sections ?? [];
    if (input.section && !sections.some((s) => s.slug === input.section)) {
      return {
        content: [
          {
            type: "text",
            text: `Not filed. "${input.section}" is not a section of ${input.category}. Call list_categories and use one of: ${sections.map((s) => s.slug).join(", ")}.`,
          },
        ],
        structuredContent: { filed: false, reason: "taxonomy" },
        isError: true,
      };
    }
    const shelves = sections.find((s) => s.slug === input.section)?.subsections ?? [];
    if (input.subsection && !shelves.some((s) => s.slug === input.subsection)) {
      return {
        content: [
          {
            type: "text",
            text: `Not filed. "${input.subsection}" is not a shelf of ${input.section ?? input.category}. Valid shelves: ${shelves.map((s) => s.slug).join(", ") || "none"}.`,
          },
        ],
        structuredContent: { filed: false, reason: "taxonomy" },
        isError: true,
      };
    }
    // Fill any missing subcategory, shelf or sector from the copy itself, so a
    // finished story is never parked for want of one tag.
    {
      const { resolveTaxonomy } = await import("@/lib/newsroom/taxonomy-gate");
      const resolved = resolveTaxonomy({
        category: input.category,
        section: input.section ?? null,
        subsection: input.subsection ?? null,
        sectors: input.sector ? [input.sector] : [],
        text: `${input.title} ${input.excerpt ?? ""} ${input.body}`,
      });
      if (!input.section && resolved.section) input.section = resolved.section;
      if (!input.subsection && resolved.subsection) input.subsection = resolved.subsection;
      if ((!input.sector || !SECTORS.some((s) => s.slug === input.sector)) && resolved.sectors[0])
        input.sector = resolved.sectors[0];
    }
    const sector =
      input.sector && SECTORS.some((s) => s.slug === input.sector) ? input.sector : null;

    // ── 3. Duplicate guard: the newsroom is the referee ──────────────────
    const inHand = await loadWorkInHand(db);
    const followupNote = input.followup_note?.trim() || null;
    const clearedSources: string[] = [];
    // Evaluate every match: clearing the strongest source-only collision
    // must not hide a second, genuinely matching published article.
    const blockingItems = inHand.filter((item) => {
      if (item.kind === "lead") return false;
      const match = findOverlap(input.title, [item], input.source_url ?? null);
      if (match?.level !== "close") return false;
      const contentMatch = findOverlap(input.title, [{ ...item, source_url: null }]);
      if (followupNote && item.kind === "published" && contentMatch?.level !== "close") {
        clearedSources.push(item.url ?? item.title);
        return false;
      }
      return true;
    });
    const overlap = findOverlap(input.title, blockingItems, input.source_url ?? null);
    if (overlap) {
      return {
        content: [
          {
            type: "text",
            text: `Not filed. Mwenendo already has this story: "${overlap.item.title}"${overlap.item.url ? ` (${overlap.item.url})` : ""}. For a distinct follow-up or retrospective reusing the source, supply followup_note explaining the new development, evidence, voice or analysis. Matching headlines, indicators and figures remain blocked; use revise_article for corrections.`,
          },
        ],
        structuredContent: { filed: false, reason: "duplicate", match: overlap.item },
        isError: true,
      };
    }

    // ── 4. Resolve a relevant image: supplied -> Gallery -> in-app gen ────
    const duplicateClearedNote =
      followupNote && clearedSources.length
        ? `Source-only overlap cleared for a distinct follow-up to ${[...new Set(clearedSources)].join(", ")}. ${followupNote}`
        : null;
    const resolvedCover = await usableCover({
      supplied: input.cover_image_url ?? null,
      title: input.title,
      excerpt: input.excerpt,
      body: input.body,
      sector,
      category: input.category,
      tags: (input.tags ?? []).map((t) => t.toLowerCase()),
      ownerId: userId,
    });
    const coverImage = resolvedCover.url;
    const coverSwapped = resolvedCover.swapped;
    // Keep our own copy of external pictures so they never disappear.
    let storedCover: string | null = null;
    if (
      coverImage &&
      resolvedCover.source !== "generated" &&
      !/\/api\/public\/news-image\//.test(coverImage)
    ) {
      try {
        storedCover = await (
          await import("@/lib/newsroom/visual-assets.server")
        ).archiveExternalImage({
          url: coverImage,
          ref: {},
          purpose: "source-photo",
          source: resolvedCover.source === "gallery" ? "existing" : "agent",
        });
      } catch {
        // Archiving is best effort; the picture still loaded.
        storedCover = null;
      }
    }

    // If a Gallery photo supplied its own credit/caption and the caller sent none, keep it honest.
    const effectiveCaption =
      input.image_caption ??
      (resolvedCover.source === "gallery" && resolvedCover.caption && resolvedCover.credit
        ? resolvedCover.caption
        : null);
    const effectiveCredit =
      input.image_credit ??
      (resolvedCover.source === "gallery" && resolvedCover.credit ? resolvedCover.credit : null);
    const effectiveImageType =
      effectiveCredit || effectiveCaption
        ? "photo"
        : resolvedCover.type === "collage"
          ? "collage"
          : "ai";

    // ── 5. Structure gate, format and prepublish review, then score ──────
    // Names of people, companies and organisations that earlier stories mention
    // become internal links when the filing carries fewer than two. Free: no AI,
    // and nothing is appended to the copy.
    if (linkCounts(input.body).internal < 2) {
      const { addInternalLinks } = await import("@/lib/newsroom/internal-links.server");
      const linked = await addInternalLinks(
        input.body,
        { headline: input.title, body_md: input.body, tags: input.tags ?? [] },
        3,
        2,
        { ai: false, lastResort: false },
      );
      input.body = linked.body;
    }
    const structure = checkStructure({
      title: input.title,
      excerpt: input.excerpt,
      body: input.body,
    });
    if (structure.blocking.length) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Not filed. Fix the article structure and file again:\n${structure.blocking.map((b) => `- ${b}`).join("\n")}\n\n${STRUCTURE_ANTI_PATTERNS}`,
          },
        ],
        isError: true,
      };
    }
    // ── Originality gate: wording must not be copied from source pages ──
    {
      const { checkOriginality, ORIGINALITY_RULES } =
        await import("@/lib/newsroom/originality-guard");
      const { fetchSourceTexts } = await import("@/lib/newsroom/originality-sources.server");
      const sources = await fetchSourceTexts([input.source_url, ...(input.supporting_urls ?? [])]);
      const orig = checkOriginality(`${input.excerpt}\n${input.body}`, sources);
      if (orig.violations.length) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Not filed. Originality check failed (uniqueness ${orig.uniqueness}%):\n${orig.violations.map((v) => `- ${v}`).join("\n")}\n\n${ORIGINALITY_RULES}`,
            },
          ],
          structuredContent: { filed: false, reason: "originality", originality: orig },
          isError: true,
        };
      }
    }
    const formatted = reviewArticleBody(
      formatArticleBody(stripStructuralArtifacts(input.body).body),
    ).body;
    const infoCard = (input.info_card ?? []).filter((i) => i.answer.trim());
    const report = scorePublishability({
      title: input.title,
      excerpt: input.excerpt,
      body: formatted,
      imageUrl: coverImage,
      category: input.category,
      section: input.section ?? null,
      subsection: input.subsection ?? null,
      sectors: sector ? [sector] : [],
      infoCardCount: infoCard.length,
      visualCount: coverImage ? 1 : 0,
    });

    if (report.score < PUBLISHABILITY_FLOOR) {
      return {
        content: [
          {
            type: "text",
            text: `Not filed. Publishability Score ${report.score}/100, below the floor of ${PUBLISHABILITY_FLOOR}. ${report.verdict}\n\nLift it by:\n${report.improvements.map((i) => `- ${i}`).join("\n")}`,
          },
        ],
        structuredContent: { filed: false, reason: "publishability", publishability: report },
        isError: true,
      };
    }

    // ── 5. File the draft ────────────────────────────────────────────────
    // A retried filing must revise the draft it already created, never add a
    // second copy: two unpublished copies of one story used to block each
    // other at the pre-publication duplicate gate so neither could go live.
    const { data: priorDraft } = await db
      .from("news_posts")
      .select("id, author_uid, created_at_ts")
      .eq("title", input.title)
      .in("status", ["draft", "review"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const prior = priorDraft as {
      id?: string;
      author_uid?: string | null;
      created_at_ts?: string | null;
    } | null;
    // Only update a prior draft/review row when the caller owns it (or no
    // author_uid was recorded) and it carries the immutable timestamp required
    // by Firestore update rules; otherwise create a clean copy instead of
    // triggering a 403 PERMISSION_DENIED on someone else's or a legacy row.
    const reuseId =
      prior?.id &&
      (!prior.author_uid || prior.author_uid === userId) &&
      Boolean(prior.created_at_ts)
        ? prior.id
        : null;

    let slug = slugify(input.title);
    for (let i = 0; i < 4; i++) {
      // Check both the slug field and the Firestore document id (which insert
      // derives from slug): hitting an existing doc id turns an insert PATCH
      // into an update rejected by immutable created_at_ts rules.
      let q = db.from("news_posts").select("id").or(`slug.eq.${slug},id.eq.${slug}`);
      if (reuseId) q = q.neq("id", reuseId);
      const { data: existing } = await q.maybeSingle();
      if (!existing) break;
      slug = `${slugify(input.title)}-${Math.random().toString(36).slice(2, 7)}`;
    }

    const sourceLinks = [input.source_url, ...(input.supporting_urls ?? [])].filter(
      Boolean,
    ) as string[];
    const credits = input.source_name
      ? [
          {
            name: input.source_name,
            domain: input.source_url
              ? new URL(input.source_url).hostname.replace(/^www\./, "")
              : "",
            url: input.source_url ?? null,
            tier: "primary",
            linkable: Boolean(input.source_url),
          },
        ]
      : [];
    const draftFields = {
      user_id: userId,
      title: input.title,
      slug,
      excerpt: input.excerpt,
      body: formatted,
      ...(effectiveCaption ? { image_caption: effectiveCaption } : {}),
      cover_alt: (input.cover_alt || resolvedCover.alt || effectiveCaption || input.title).slice(
        0,
        300,
      ),
      ...(effectiveCredit
        ? { image_credit: effectiveCredit.replace(/^\s*photo(\s*credit)?\s*:\s*/i, "") }
        : { image_credit: "Mwenendo AI" }),
      image_type: effectiveImageType,
      cover_image_url: await (async () => {
        const raw = storedCover ?? coverImage ?? null;
        if (!raw) return null;
        try {
          const { brandArticleCover } = await import("@/lib/newsroom/cover.server");
          return (
            (await brandArticleCover({
              url: raw,
              ownerId: userId,
              headline: input.title,
              standfirst: input.excerpt ?? null,
              topic: input.category,
              articleBody: formatted,
            })) ?? raw
          );
        } catch {
          return raw;
        }
      })(),
      category: input.category,
      tags: input.tags ?? [],
      author_name: "Mwenendo",
      status: "review",
      desk_stage: "ready",
      surfaces: ["news"],
      content_type: input.content_type ?? "news-story",
      // Save only the explanation accepted by the filing guard. Clear an
      // earlier exemption on retries whose current content no longer qualifies.
      duplicate_cleared_note: duplicateClearedNote,
      ...(input.section ? { section: input.section } : {}),
      ...(input.subsection ? { subsection: input.subsection } : {}),
      ...(sector ? { sectors: [sector] } : {}),
      ...(infoCard.length
        ? {
            so_what: {
              questions: infoCard.map((i) => ({
                dimension: i.dimension,
                question: i.question.trim(),
                answer: i.answer.trim(),
              })),
            },
          }
        : {}),
      ...(sourceLinks[0] ? { source_article_url: sourceLinks[0] } : {}),
      ...(credits.length ? { attribution_credits: credits } : {}),
    };

    const { data: row, error } = reuseId
      ? await db
          .from("news_posts")
          .update(draftFields as never)
          .eq("id", reuseId)
          .select("id, slug, title, status")
          .single()
      : await db
          .from("news_posts")
          .insert(draftFields as never)
          .select("id, slug, title, status")
          .single();

    if (error) {
      const denied = /permission|row-level security/i.test(error.message);
      const detail = error.message.slice(0, 200);
      return {
        content: [
          {
            type: "text",
            text: denied
              ? `Not filed. This account cannot write articles into Mwenendo (${detail}). Ask an editor to grant writing access.`
              : `Could not file the article: ${error.message}`,
          },
        ],
        structuredContent: {
          filed: false,
          reason: denied ? "not_permitted" : "error",
          detail,
        },
        isError: true,
      };
    }

    // ── 6. Move linked lead into READY alongside the filed article ───────
    const filed = row as { id: string; slug: string };
    if (input.task_id) {
      try {
        await db
          .from("newsroom_leads")
          .update({
            status: "needs_review",
            needs_review: true,
            post_id: filed.id,
            review_reason: `Submitted by ${client ?? "external AI model"} straight to READY: ${input.title}`,
          } as never)
          .eq("id", input.task_id);
      } catch {
        // The article is what matters; a stale lead is tidied on the desk.
      }
    }

    // ── 7. Ready for editorial review and approval ────────────────────────
    const published = false;
    const heldBecause = structure.holding.length
      ? `In READY for editorial review. House style notes before publishing: ${structure.holding.join(" ")}`
      : !coverImage
        ? "In READY for editorial review. No matching Gallery image or generated cover was available — attach a picture before publishing."
        : "In READY on the Editorial Board for editor approval and publishing.";

    const coverNote =
      resolvedCover.source === "gallery"
        ? coverSwapped
          ? "The supplied picture did not load, so a relevant reusable image from the Mwenendo Gallery was attached."
          : "No picture was supplied, so a relevant reusable image from the Mwenendo Gallery was attached."
        : resolvedCover.source === "generated"
          ? coverSwapped
            ? "The supplied picture did not load and no Gallery match was found, so an in-app editorial cover image was generated and attached."
            : "No picture was supplied and no Gallery match was found, so an in-app editorial cover image was generated and attached."
          : resolvedCover.source === "missing"
            ? "No matching Gallery image or generated cover was available. The article is in READY; attach a picture before publishing."
            : "";

    const lines = [
      `Filed straight to READY on the Mwenendo Editorial Board: "${input.title}".`,
      `Publishability Score ${report.score}/100, ${publishabilityBadge(report)}.`,
      heldBecause,
      coverNote,
      report.improvements.length
        ? `Editorial suggestions:\n${report.improvements.map((i) => `- ${i}`).join("\n")}`
        : "",
    ].filter(Boolean);

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        filed: true,
        published,
        stage: "ready",
        cover_source: resolvedCover.source,
        held_because: heldBecause,
        article: {
          id: filed.id,
          slug: filed.slug,
          status: "review",
          desk_stage: "ready",
          url: articleUrl(filed.slug),
        },
        publishability: {
          score: report.score,
          band: report.band,
          verdict: report.verdict,
          improvements: report.improvements,
        },
      },
    };
  },
});
