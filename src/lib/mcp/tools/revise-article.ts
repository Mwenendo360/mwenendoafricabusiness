import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";
import { clientLabel } from "../dedupe";
import { formatArticleBody } from "@/lib/newsroom/format";
import { reviewArticleBody } from "@/lib/newsroom/prepublish-review";
import { checkStructure, stripStructuralArtifacts } from "@/lib/newsroom/structure-guard";
import {
  headlineViolations,
  KEY_HIGHLIGHTS_DIRECTIVE,
  houseStyleViolations,
  genericSubheadings,
  opensWithBannedDevice,
  opensWithQuestionWord,
} from "@/lib/newsroom/style-guide.server";
import { scorePublishability } from "@/lib/newsroom/publishability";
import { isDefaultPlaceholderImage } from "@/lib/newsroom/picture-checklist";
import { classifyRevision } from "@/lib/newsroom/revision-outcome";
import { normalizeSector } from "@/lib/news-sectors";
import { sectionFor, subsectionsFor } from "@/lib/news-taxonomy";

const blankToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);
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

const infoCardItem = z.object({
  dimension: z.enum(["who", "what", "when", "where", "why", "how"]),
  question: z.string().trim().max(160),
  answer: z.string().trim().min(1).max(600),
});

const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** Pull a slug out of a full mwenendoafrica.business URL (last path segment). */
function slugFromUrl(url: string): string | null {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    return parts.length ? decodeURIComponent(parts[parts.length - 1]) : null;
  } catch {
    return null;
  }
}

const fail = (text: string, reason: string) => ({
  content: [{ type: "text" as const, text }],
  structuredContent: { revised: false, reason },
  isError: true,
});

export default defineTool({
  name: "revise_article",
  title: "Correct or rewrite an existing Mwenendo article",
  description:
    "Correct, edit or fully rewrite an article that already exists on Mwenendo, including published stories filed by any assistant (Grok, ChatGPT) or the desk. Updates the SAME article in place: never creates a second copy. Use it to fix a misleading or inaccurate headline, correct a fact or figure, repair house style, or rewrite the whole piece. Identify the article by `url`, `slug` or `id`; read it first with `get_article`. Send only the fields you change. A headline change gives the story a new address and the old address keeps redirecting. Revisions are never blocked by editorial checks, duplicate checks, publication quotas or scores. House-style and structure concerns are advisory warnings only. Editing permissions remain enforced. Never use `submit_article` to correct or rewrite an existing story.",
  inputSchema: {
    url: z
      .preprocess(blankToNull, z.string().url().nullish())
      .describe("Live article URL, e.g. https://mwenendoafrica.business/african-business/some-story."),
    slug: z.preprocess(blankToNull, z.string().trim().max(200).nullish()).describe("Article slug."),
    id: z
      .preprocess(
        blankToNull,
        z
          .string()
          .trim()
          .regex(/^[a-zA-Z0-9_-]{1,128}$/, "Invalid article id")
          .nullish(),
      )
      .describe("Article id."),
    reason: z
      .string()
      .trim()
      .min(10)
      .max(500)
      .describe(
        "What was wrong and what this revision fixes, e.g. 'Headline overstated the rate cut; corrected to 25 basis points.'",
      ),
    correction: z
      .boolean()
      .nullish()
      .describe(
        "True when this corrects a factual error in a published story. A dated correction note is appended to the foot of the article, as the Corrections policy requires.",
      ),
    title: z
      .preprocess(blankToNull, z.string().trim().min(10).max(200).nullish())
      .describe("New declarative headline, 8 to 16 words. Omit to keep the current one."),
    excerpt: z
      .preprocess(blankToNull, z.string().trim().min(40).max(1500).nullish())
      .describe(KEY_HIGHLIGHTS_DIRECTIVE + " Omit to keep the current highlights."),
    body: z
      .preprocess(blankToNull, z.string().trim().min(600).max(50_000).nullish())
      .describe(
        "The complete revised article body in markdown (the whole body, not a fragment or a diff). Omit to keep the current body.",
      ),
    cover_image_url: z
      .preprocess(lenientPicture, z.string().nullish())
      .describe("Optional replacement picture at a permanent public URL."),
    cover_alt: z
      .preprocess(blankToNull, z.string().trim().max(300).nullish())
      .describe(
        "Alt text describing the picture for screen readers. Defaults to the caption or headline when omitted.",
      ),
    image_caption: z
      .preprocess(blankToNull, z.string().trim().min(10).max(300).nullish())
      .describe(
        "Caption for a real photograph: names the subject and describes the action or setting. Send with image_credit. Omit for AI pictures.",
      ),
    image_credit: z
      .preprocess(blankToNull, z.string().trim().min(2).max(120).nullish())
      .describe(
        "Photo credit for a real photograph: agency or owner only, no 'Photo Credit:' prefix. Send with image_caption.",
      ),
    section: z
      .preprocess(blankToNull, z.string().trim().max(80).nullish())
      .describe(
        "Corrected section slug within the article's pillar, e.g. manufacturing, governance, fiscal-policy. Omit to keep the current one.",
      ),
    subsection: z
      .preprocess(blankToNull, z.string().trim().max(80).nullish())
      .describe("Corrected subsection slug within the section. Omit to keep the current one."),
    sector: z
      .preprocess(blankToNull, z.string().trim().max(80).nullish())
      .describe(
        "Corrected industry sector, e.g. manufacturing, banking, public-sector. Replaces the stored sector. Omit to keep the current one.",
      ),
    info_card: z
      .array(infoCardItem)
      .max(6)
      .nullish()
      .describe("Replacement In Summary questions. Omit to keep the current ones."),
    source_urls: z
      .array(z.string().url())
      .max(5)
      .nullish()
      .describe(
        "Source pages the rewrite drew on. The new body is compared against them for copied wording (advisory warning; rewrites must still be 100% original).",
      ),
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  handler: async (input, ctx) => {
    const callerUid = ctx.getUserId?.() ?? ctx.userId;
    if (!ctx.isAuthenticated() || !callerUid) {
      return { content: [{ type: "text" as const, text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    const client = clientLabel(ctx) ?? "connected assistant";

    // ── 1. Find the article ──────────────────────────────────────────────
    const slug = input.slug ?? (input.url ? slugFromUrl(input.url) : null);
    if (!input.id && !slug) return fail("Provide the article's url, slug or id.", "missing_target");

    let q = db
      .from("news_posts")
      .select(
        "id, slug, title, excerpt, body, status, category, section, subsection, sectors, cover_image_url, so_what, attribution_credits, content_type",
      )
      .limit(1);
    q = input.id ? q.eq("id", input.id) : q.eq("slug", slug ?? "");
    let { data: cur } = await q.maybeSingle();
    if (!cur && slug && !input.id) {
      const { data: redir } = await db
        .from("news_slug_redirects")
        .select("target_slug")
        .eq("slug", slug)
        .maybeSingle();
      const target = (redir as { target_slug?: string } | null)?.target_slug;
      if (target) {
        ({ data: cur } = await db
          .from("news_posts")
          .select(
            "id, slug, title, excerpt, body, status, category, section, subsection, sectors, cover_image_url, so_what, attribution_credits, content_type",
          )
          .eq("slug", target)
          .maybeSingle());
      }
    }
    if (!cur)
      return fail(
        "No Mwenendo article matched that url, slug or id. Check it with `search_articles`.",
        "not_found",
      );
    const article = cur as any;

    if (
      !input.title &&
      !input.excerpt &&
      !input.body &&
      !input.cover_image_url &&
      !input.cover_alt &&
      !input.image_caption &&
      !input.image_credit &&
      !input.section &&
      !input.subsection &&
      !input.sector &&
      !input.info_card &&
      !input.correction
    ) {
      return fail(
        "Nothing to change. Send at least one of title, excerpt, body, cover_image_url or info_card.",
        "no_change",
      );
    }

    const title: string = input.title ?? article.title;
    const excerpt: string = input.excerpt ?? article.excerpt ?? "";
    const bodyIn: string = input.body ?? article.body ?? "";

    // ── 2. House style on what changes ───────────────────────────────────
    const issues: string[] = [];
    if (input.title) {
      const w = wordCount(title);
      if (w < 8 || w > 16) issues.push(`Headline is ${w} words; the guide sets 8 to 16.`);
      if (opensWithQuestionWord(title, article.content_type))
        issues.push("Headline opens with a question word; rewrite as declarative.");
      issues.push(...headlineViolations(title, article.content_type));
    }
    if (input.body) {
      if (opensWithBannedDevice(bodyIn))
        issues.push("Body opens with a banned device; open on the news itself.");
      issues.push(...houseStyleViolations(bodyIn));
      for (const sub of genericSubheadings(bodyIn)) issues.push(`Generic subheading: "${sub}".`);
    }
    // Existing-row corrections are not new publications: diagnostics never veto a save.
    const structure = checkStructure({ excerpt, body: bodyIn });
    const warnings = [
      ...new Set([
        ...issues,
        ...structure.blocking,
        ...structure.holding,
        ...(structure.advice ?? []),
      ]),
    ];
    if (input.body && input.source_urls?.length) {
      try {
        const { checkOriginality } = await import("@/lib/newsroom/originality-guard");
        const { fetchSourceTexts } = await import("@/lib/newsroom/originality-sources.server");
        const orig = checkOriginality(bodyIn, await fetchSourceTexts(input.source_urls));
        warnings.push(...orig.violations.map((v) => `Originality: ${v}`));
      } catch {
        // Advisory only.
      }
    }
    const isLive = article.status === "published";
    let body = input.body
      ? reviewArticleBody(formatArticleBody(stripStructuralArtifacts(bodyIn).body)).body
      : bodyIn;
    if (input.correction && isLive) {
      const date = new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Africa/Nairobi",
      });
      body = `${body.trimEnd()}\n\n*Correction, ${date}: ${input.reason.replace(/\s+/g, " ").trim()}*`;
    }

    let cover: string | null = article.cover_image_url ?? null;
    if (input.cover_image_url && !isDefaultPlaceholderImage(input.cover_image_url)) {
      try {
        const { archiveExternalImage } = await import("@/lib/newsroom/visual-assets.server");
        const stored = await archiveExternalImage({
          url: input.cover_image_url,
          ref: {},
          purpose: "source-photo",
          source: "agent",
        });
        if (/\/api\/public\/news-image\//.test(stored)) {
          const { brandArticleCover } = await import("@/lib/newsroom/cover.server");
          const branded = await brandArticleCover({
            url: stored,
            ownerId: (article as { user_id?: string }).user_id ?? "generated",
            storyId: article.id,
            headline: input.title ?? article.title,
            standfirst: article.excerpt ?? null,
            topic: article.category ?? null,
            articleBody: article.body ?? null,
          });
          if (branded) cover = branded;
          else
            warnings.push(
              "Replacement picture could not be finished; the existing cover was kept.",
            );
        } else
          warnings.push("Replacement picture could not be saved; the existing cover was kept.");
      } catch {
        warnings.push("Replacement picture could not be saved; the existing cover was kept.");
      }
    }

    const existingQs = (article.so_what?.questions ?? []) as unknown[];
    const infoCard = input.info_card ? input.info_card.filter((i) => i.answer.trim()) : null;
    const infoCount = infoCard ? infoCard.length : existingQs.length;
    const report = scorePublishability({
      title,
      excerpt,
      body,
      imageUrl: cover,
      category: article.category,
      section: article.section ?? null,
      subsection: article.subsection ?? null,
      sectors: article.sectors ?? [],
      infoCardCount: infoCount,
      visualCount: cover ? 1 : 0,
    });

    // The score is informational only. Never run first-publication gates here.
    warnings.push(...report.improvements);

    // ── 6. Update in place ───────────────────────────────────────────────
    const patch: Record<string, unknown> = {};
    if (input.title) patch.title = title;
    if (input.excerpt) patch.excerpt = excerpt;
    if (input.body || input.correction) patch.body = body;
    if (cover !== article.cover_image_url) patch.cover_image_url = cover;
    if (input.cover_alt) patch.cover_alt = input.cover_alt;
    else if (cover && cover !== article.cover_image_url)
      patch.cover_alt = (title || article.title || "").slice(0, 300);
    if (input.image_caption || input.image_credit) {
      patch.image_type = "photo";
      if (input.image_caption) patch.image_caption = input.image_caption;
      if (input.image_credit)
        patch.image_credit = input.image_credit.replace(/^\s*photo(\s*credit)?\s*:\s*/i, "");
      if (!input.image_caption || !input.image_credit)
        warnings.push("A real photograph should carry both a caption and a photo credit.");
    }
    if (input.section) {
      if (sectionFor(article.category, input.section)?.slug === input.section) {
        patch.section = input.section;
        if (!input.subsection && input.section !== article.section) patch.subsection = null;
      } else
        warnings.push(
          `Section "${input.section}" is not in the ${article.category} pillar; kept "${article.section ?? "none"}".`,
        );
    }
    if (input.subsection) {
      const sec = (patch.section as string | undefined) ?? article.section;
      if (subsectionsFor(article.category, sec).some((x) => x.slug === input.subsection))
        patch.subsection = input.subsection;
      else
        warnings.push(
          `Subsection "${input.subsection}" is not under section "${sec ?? "none"}"; left unchanged.`,
        );
    }
    if (input.sector) {
      const sec = normalizeSector(input.sector);
      if (sec) patch.sectors = [sec];
      else warnings.push(`Sector "${input.sector}" is not a recognised sector; left unchanged.`);
    }
    if (infoCard) patch.so_what = infoCard.length ? { questions: infoCard } : null;

    const { data: row, error } = await db
      .from("news_posts")
      .update(patch as never)
      .eq("id", article.id)
      .select("id, slug, title, status, excerpt, body, cover_image_url")
      .single();
    if (error) {
      const denied = /permission|row-level security/i.test(error.message);
      return fail(
        denied
          ? `Not revised. This account cannot edit Mwenendo articles (${error.message.slice(0, 200)}).`
          : `Could not revise: ${error.message}`,
        denied ? "not_permitted" : "error",
      );
    }
    const saved = row as { id: string; slug: string; title: string; status: string };
    try {
      const { forgetPublicArticle } = await import("@/lib/public-news/cache.server");
      await forgetPublicArticle(saved.slug);
    } catch {
      /* readers get the revision when the saved copy expires */
    }
    const outcome = classifyRevision({
      parentStatus: article.status,
      patch,
      saved: row as Record<string, unknown>,
    });
    let pendingVersion: { id: string; version_number: number } | null = null;
    if (outcome.revisionStatus === "pending_approval") {
      try {
        const { data: v } = await db
          .from("news_article_versions")
          .select("id, version_number, metadata")
          .eq("post_id", saved.id)
          .order("version_number", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (v && (v as any).metadata?.state === "pending_approval")
          pendingVersion = { id: (v as any).id, version_number: (v as any).version_number };
      } catch {
        /* version lookup is informational */
      }
    }

    // Old address keeps working after a headline change.
    if (saved.slug !== article.slug) {
      try {
        await db
          .from("news_slug_redirects")
          .upsert(
            {
              slug: article.slug,
              target_slug: saved.slug,
              source_post_id: saved.id,
              canonical_post_id: saved.id,
              reason: "headline revised",
            } as never,
            { onConflict: "slug" },
          );
      } catch {
        /* the database trigger also records it */
      }
    }

    // Social posts still waiting must not go out with the old headline.
    let socialUpdated = 0;
    if (input.title) {
      try {
        const { data: pending } = await db
          .from("newsroom_social_queue")
          .update({ headline: title } as never)
          .eq("post_id", article.id)
          .in("status", ["pending", "scheduled", "queued", "draft"])
          .select("id");
        socialUpdated = (pending ?? []).length;
      } catch {
        /* best effort */
      }
    }

    try {
      await db.from("newsroom_events").insert({
        stage: "revision",
        level: "info",
        message: `${client} revised "${saved.title}": ${input.reason}`,
        payload: {
          post_id: saved.id,
          changed: Object.keys(patch),
          old_title: article.title,
          correction: !!input.correction,
        },
      } as never);
    } catch {
      /* the audit line must never undo the revision */
    }

    const lines = [
      outcome.revisionStatus === "pending_approval"
        ? `Revision HELD for editor approval (Assisted Mode). Status: pending_approval${pendingVersion ? `, pending version ${pendingVersion.version_number}` : ""}. Article ${saved.id} stays live with its previous text (parent status: ${saved.status}). The revision is NOT published. No duplicate was created.`
        : outcome.revisionStatus === "published"
          ? `Revision PUBLISHED: the live article "${saved.title}" (${saved.id}) now shows the new text. No duplicate was created.`
          : `Revision saved to unpublished article "${saved.title}" (${saved.id}, status ${saved.status}); nothing went live. No duplicate was created.`,
      `Changed: ${Object.keys(patch).join(", ")}.`,
      `Publishability Score ${report.score}/100 (advisory only).`,
      warnings.length
        ? `Advisory warnings (revision saved):\n${[...new Set(warnings)].map((w) => `- ${w}`).join("\n")}`
        : "",
      `Address: ${articleUrl(saved.slug)}`,
      saved.slug !== article.slug
        ? `The old address ${articleUrl(article.slug)} redirects to the new one.`
        : "",
      socialUpdated ? `${socialUpdated} queued social post(s) now carry the new headline.` : "",
      input.title && isLive
        ? "Social posts already live keep their old text; ask the desk to correct them if the old headline was misleading."
        : "",
    ].filter(Boolean);

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
      structuredContent: {
        revised: true,
        revision_status: outcome.revisionStatus,
        revision_published: outcome.revisionStatus === "published",
        held_for_approval: outcome.revisionStatus === "pending_approval",
        held_fields: outcome.heldFields,
        pending_version: pendingVersion,
        parent_status: saved.status,
        warnings: [...new Set(warnings)],
        changed: Object.keys(patch),
        article: {
          id: saved.id,
          slug: saved.slug,
          status: saved.status,
          parent_status: saved.status,
          url: articleUrl(saved.slug),
          previous_slug: article.slug,
        },
        publishability: { score: report.score, band: report.band },
      },
    };
  },
});
