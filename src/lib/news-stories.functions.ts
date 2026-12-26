import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { GEMINI_MODELS, geminiJson, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";
import { runCreditFree } from "./newsroom/ai-intent.server";
import { NEWS_FORMATS, getFormat, getFormatGuidance, type NewsFormat } from "./news-formats";
import { NEWS_CATEGORIES } from "./news-categories";
import { CONTENT_TYPES, PILLAR_SLUGS, PLACEMENTS } from "./news-placement";
import { writingStyleInstruction } from "./writing-styles";
import { formatArticleBody } from "./newsroom/format";
import { normaliseBritishSpelling } from "./newsroom/editorial-text";
import {
  MIN_ARTICLE_PARAGRAPHS,
  MIN_ARTICLE_WORDS,
  articleWordCount,
  checkStructure,
  highlightsCiteSource,
  introCitesSource,
  longUnbrokenSections,
  oversizedSubheadings,
  proseParagraphCount,
  vagueSourceAttributions,
  visualBeforeIntroOrPara2,
} from "./newsroom/structure-guard";

type Json = unknown;

async function reviewedBody(value: string | null | undefined): Promise<string> {
  const { reviewArticleBody } = await import("./newsroom/prepublish-review");
  return formatArticleBody(reviewArticleBody(String(value ?? "")).body);
}

async function scrubEditorialCopy(value: string | null | undefined): Promise<string> {
  const { limitEditorialDecimals, scrubHouseStyle } = await import("./newsroom/style-guide.server");
  return normaliseBritishSpelling(limitEditorialDecimals(scrubHouseStyle(value ?? ""))).trim();
}

// ─── Gemini AI helpers ────────────────────────────────────────────────────
function resolveStoryModel(model?: string): string {
  if (!model) return GEMINI_MODELS.text;
  if (model.includes("pro") || model === GEMINI_MODELS.pro) return GEMINI_MODELS.pro;
  return GEMINI_MODELS.text;
}

async function callAI(system: string, user: string, model?: string) {
  return geminiText({ model: resolveStoryModel(model), system, user });
}

async function callAIJson<T>(system: string, user: string, model?: string): Promise<T> {
  return geminiJson<T>({ model: resolveStoryModel(model), system, user });
}

// ─── Jina-backed evidence search for fact verification ───────────────────
type EvidenceHit = { title: string; url: string; snippet: string; domain: string };

async function searchEvidence(query: string, limit = 4): Promise<EvidenceHit[]> {
  const apiKey = process.env.JINA_API_KEY;
  try {
    const res = await fetch(`https://s.jina.ai/?q=${encodeURIComponent(query.slice(0, 300))}`, {
      headers: {
        Accept: "application/json",
        "X-Respond-With": "no-content",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
    });
    if (!res.ok) return [];
    const body = await res.json();
    const rawList: unknown[] = Array.isArray(body?.data) ? body.data : [];
    const out: EvidenceHit[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      const r = item as { title?: string; url?: string; description?: string; content?: string };
      const url = r.url;
      const title = r.title?.trim();
      if (!url || !title || seen.has(url)) continue;
      seen.add(url);
      let domain = "";
      try {
        domain = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        /* ignore */
      }
      const snippet = (r.description ?? r.content ?? "").toString().slice(0, 400);
      out.push({ title, url, snippet, domain });
    }
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

async function checkUrlReachable(url: string): Promise<boolean> {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return false;
    const res = await fetch(u.toString(), { method: "HEAD", redirect: "follow" });
    if (res.ok) return true;
    // Some servers reject HEAD — retry GET with no body read
    const res2 = await fetch(u.toString(), { method: "GET", redirect: "follow" });
    return res2.ok;
  } catch {
    return false;
  }
}

// ─── Canonical Mwenendo Newsroom prompt builder ────────────────────────────
async function buildNewsroomPrompt(
  role: string,
  formatSlug: string,
  extra = "",
  languageStyle?: string | null,
): Promise<string> {
  const {
    VOICE_DIRECTIVE,
    PLAIN_LANGUAGE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    STRUCTURE_DIRECTIVE,
    ATTRIBUTION_POLICY_DIRECTIVE,
    INTERNAL_LINKING_DIRECTIVE,
    CONVERSATIONAL_EXPLAINER_DIRECTIVE,
    isConversationalFormat,
    currencyDirective,
  } = await import("./newsroom/style-guide.server");

  const currency = await currencyDirective();
  const conversational = isConversationalFormat(formatSlug)
    ? CONVERSATIONAL_EXPLAINER_DIRECTIVE
    : "";

  const preservation = `SOURCE & HYPERLINK PRESERVATION (NON-NEGOTIABLE):
- Preserve every factual claim's attribution inside the sentence carrying that fact. Never invent facts, quotes, sources, or figures.
- Preserve existing Markdown hyperlinks \`[anchor](url)\` (exact URLs), keeping anchors concise and descriptive (2 to 6 words). Never link a local media outlet; keep it named in plain prose.
- NEVER place a source attribution or citation in Key Highlights or the opening intro paragraph; introduce attribution from paragraph two onward, citing exact primary/original publications rather than vague phrases like "Recent reporting via Google News".
- NEVER append a trailing "Sources", "References", "In Summary", or "Kicker:" block in the body.
- Story-specific \`## H2\` subheadings every 250 to 300 words: keep every subheading to two to four words (four words or fewer), catchy, descriptive and SEO-friendly, in plain sentence case, never generic labels like "The Details" or "What Happens Next".
- NEVER place tables, charts or infographics before the introduction paragraph or the second paragraph.`;

  return [
    role,
    getFormatGuidance(formatSlug),
    VOICE_DIRECTIVE,
    PLAIN_LANGUAGE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    STRUCTURE_DIRECTIVE,
    ATTRIBUTION_POLICY_DIRECTIVE,
    INTERNAL_LINKING_DIRECTIVE,
    currency,
    conversational,
    preservation,
    writingStyleInstruction(languageStyle ?? "en-GB"),
    extra,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ─── Schemas ──────────────────────────────────────────────────────────────
const FormatSlug = z.string().min(1).max(60);
const IdInput = z.object({ id: z.string().uuid() });

type StoryRow = {
  id: string;
  user_id: string;
  format_slug: string;
  title: string;
  headline: string | null;
  dek: string | null;
  slug: string | null;
  body_md: string;
  status: string;
  archived: boolean;
  planning_json: Json;
  sources_json: Json;
  citations_json: Json;
  fact_check_json: Json;
  seo_json: Json;
  published_post_id: string | null;
  cover_image_url: string | null;
  cover_video_url: string | null;
  cover_kind: string | null;
  cover_alt: string | null;
  cover_credit: string | null;
  created_at: string;
  updated_at: string;
};

// ─── CRUD ─────────────────────────────────────────────────────────────────
export const createStory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format_slug: FormatSlug,
        title: z.string().trim().min(1).max(200).default("Untitled story"),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const f = getFormat(data.format_slug);
    const { data: row, error } = await context.db
      .from("news_stories")
      .insert({
        user_id: context.userId,
        format_slug: f.slug,
        title: data.title,
        planning_json: {
          angle: "",
          audience: "",
          location: "",
          deadline: "",
          brief: "",
          outline: f.structure,
        },
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return { story: row as StoryRow };
  });

export const listMyStories = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.db
      .from("news_stories")
      .select("id, format_slug, title, headline, status, archived, updated_at, created_at")
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return { stories: data ?? [] };
  });

export const getStory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.db
      .from("news_stories")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { story: null };
    // Surface the live post (when published) so the publish screen can hydrate
    // the categorisation / placement form for editing & re-publishing.
    type PublishedPost = {
      id: string;
      slug: string | null;
      category: string | null;
      tags: string[] | null;
      author_name: string | null;
      content_type: string | null;
      placements: string[] | null;
      priority: number | null;
      visibility: string | null;
      extra_categories: string[] | null;
      surfaces: string[] | null;
      franchise: string | null;
      so_what: Record<string, string | null> | null;
    };
    let published_post: PublishedPost | null = null;
    if ((row as { published_post_id?: string | null }).published_post_id) {
      const { data: pp } = await context.db
        .from("news_posts")
        .select(
          "id, slug, category, tags, author_name, content_type, placements, priority, visibility, extra_categories, surfaces, franchise, so_what",
        )
        .eq("id", (row as { published_post_id: string }).published_post_id)
        .maybeSingle();
      published_post = (pp as PublishedPost | null) ?? null;
    }
    return { story: { ...(row as StoryRow), published_post } };
  });

export const updateStory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        title: z.string().trim().min(1).max(200).optional(),
        headline: z.string().trim().max(200).nullish(),
        dek: z.string().trim().max(400).nullish(),
        body_md: z.string().max(100_000).optional(),
        planning_json: z.record(z.string(), z.unknown()).optional(),
        sources_json: z.array(z.any()).optional(),
        citations_json: z.array(z.any()).optional(),
        seo_json: z.record(z.string(), z.unknown()).optional(),
        fact_check_json: z.record(z.string(), z.unknown()).optional(),
        language_style: z.string().trim().max(20).nullish().or(z.literal("")),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { id, ...patch } = data;
    if (patch.body_md !== undefined) patch.body_md = await reviewedBody(patch.body_md);
    const { data: row, error } = await context.db
      .from("news_stories")
      .update(patch as never)
      .eq("id", id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return { story: row as StoryRow };
  });

export const archiveStory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), archived: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const { error } = await context.db
      .from("news_stories")
      .update({ archived: data.archived })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteStory = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { error } = await context.db.from("news_stories").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── AI: story ideas ──────────────────────────────────────────────────────
export const generateStoryIdeas = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().trim().min(2).max(500),
        format_slug: FormatSlug,
        count: z.number().int().min(3).max(10).default(6),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const sys = await buildNewsroomPrompt(
      "You are an experienced news editor pitching story ideas for Mwenendo.",
      data.format_slug,
      "Each idea should be reportable, specific, Kenya-first/Africa-focused business/economy journalism with declarative headlines (no question-word openings unless opinion or fact-check).",
    );
    const json = await callAIJson<{
      ideas: Array<{ headline: string; angle: string; sources: string[] }>;
    }>(
      sys,
      `Topic: ${data.topic}\nGenerate ${data.count} distinct story ideas. JSON: { "ideas": [{ "headline", "angle", "sources": [string] }] }.`,
    );
    return { ideas: json.ideas ?? [] };
  });

// ─── AI: autofill brief from topic ────────────────────────────────────────
export const autofillBrief = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().trim().min(2).max(500),
        format_slug: FormatSlug,
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const sys = await buildNewsroomPrompt(
      "You are an experienced Mwenendo editor drafting a reporting brief from a topic.",
      data.format_slug,
      "Be concrete. Use declarative headlines and plausible defaults the reporter can verify.",
    );
    const json = await callAIJson<{
      title: string;
      angle: string;
      audience: string;
      location: string;
      deadline: string;
      brief: string;
    }>(
      sys,
      `Topic: ${data.topic}\nReturn JSON: { "title": working headline, "angle": one-sentence angle, "audience": who this is for, "location": city/region or "Kenya", "deadline": e.g. "Today EOD" or ISO date, "brief": 3-6 bullet reporting notes as a single newline-separated string }.`,
    );
    return { brief: json };
  });

// ─── AI: research assistant ───────────────────────────────────────────────
export const runResearchAssistant = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), question: z.string().trim().min(3).max(800) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, body_md, planning_json, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const sys = await buildNewsroomPrompt(
      "You are a newsroom research assistant. Provide background context, key entities, dates, and pointers to verifiable primary sources. Be explicit about what you don't know and what the reporter must verify.",
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    const out = await callAI(
      sys,
      `Story title: ${story.title}\nDraft so far: ${(story.body_md ?? "").slice(0, 3000)}\n\nResearch question: ${data.question}`,
    );
    return { answer: await scrubEditorialCopy(out) };
  });

// ─── AI: fact check ───────────────────────────────────────────────────────
export const runFactCheck = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, body_md, sources_json, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");

    type FCStatus = "unverified" | "supported" | "unsupported" | "unverifiable" | "disputed";
    type FCClaim = {
      claim: string;
      risk: "low" | "medium" | "high";
      verification: string;
      status: FCStatus;
      confidence?: "low" | "medium" | "high";
      source_urls?: string[];
      evidence?: Array<{ url: string; domain: string; quote: string }>;
    };
    type FCSource = {
      url: string;
      status: "looks_credible" | "needs_review" | "non_authoritative" | "broken_or_inaccessible";
      note: string;
    };
    type FC = { claims: FCClaim[]; sources_review: FCSource[]; summary: string };

    // ── Pass 1: extract claims with a stronger model and zero-tolerance prompt ──
    const extractSys = await buildNewsroomPrompt(
      `You are the Mwenendo newsroom's head fact-check editor. Your single job is to prevent fabricated or unsupported claims from being published.

Identify EVERY checkable factual claim in the draft. Be exhaustive — do not skip claims because they "sound right":
- Named people, titles, roles, ages, affiliations
- Organisations, governments, agencies, companies
- Places (cities, regions, venues, jurisdictions)
- Dates, times, durations, deadlines, anniversaries
- Numbers, percentages, monetary amounts, casualty counts, vote tallies, polls
- Direct or paraphrased quotes (including who said it, when, and where)
- Statistics, scientific claims, medical claims, legal claims, historical claims
- Cause-and-effect statements ("X caused Y", "X led to Y")
- Attribution chains ("according to ...", "officials said")
- Implied facts smuggled in via adjectives ("controversial", "unprecedented", "record-breaking")

For each claim:
- Quote the exact sentence or phrase from the draft as "claim".
- Set risk = high if false would mislead readers, defame, or move markets; medium if it changes the story; low if minor.
- Initial status: supported (clearly backed by the supplied Sources), unsupported (no backing), unverifiable (cannot be checked from the brief), disputed.
- Confidence: low | medium | high.
- verification: one concrete step — what to search, which authoritative source to consult, what to cross-reference.
- source_urls: any URLs from the draft or Sources list the claim depends on.

ZERO TOLERANCE RULES:
- Treat any claim with no clear attribution as unsupported by default. Do not give the writer the benefit of the doubt.
- Flag every quote whose speaker, date, or venue is not explicitly attributed.
- Flag any statistic without a source and date.
- Flag any named entity whose existence, role, or affiliation isn't anchored to a credible source.
- Flag time-sensitive claims (deaths, resignations, deals, court rulings) as high risk unless a credible primary source is cited.

Also review every URL in the supplied Sources list:
- status: looks_credible | needs_review | non_authoritative | broken_or_inaccessible
- note: one line explaining why.
- Flag any URL that looks fabricated, off-topic, or from a non-authoritative outlet.`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );

    const initial = await callAIJson<FC>(
      extractSys,
      `Draft:\n${story.body_md}\n\nSources supplied:\n${JSON.stringify(story.sources_json ?? [])}\n\nReturn JSON: { "claims": [{ "claim", "risk", "verification", "status", "confidence", "source_urls": [string] }], "sources_review": [{ "url", "status", "note" }], "summary" }.`,
      GEMINI_MODELS.pro,
    );

    const claims = Array.isArray(initial.claims) ? initial.claims : [];
    const sourcesReview = Array.isArray(initial.sources_review) ? initial.sources_review : [];

    // ── Pass 2: ground risky / unsupported claims with live web evidence ──
    const toGround = claims
      .map((c, idx) => ({ c, idx }))
      .filter(
        ({ c }) =>
          c.risk === "high" ||
          c.risk === "medium" ||
          c.status === "unsupported" ||
          c.status === "unverified" ||
          c.status === "disputed",
      )
      .slice(0, 12); // bound Firecrawl spend per run

    const evidenceByIdx = new Map<number, EvidenceHit[]>();
    await Promise.all(
      toGround.map(async ({ c, idx }) => {
        const hits = await searchEvidence(c.claim, 4);
        if (hits.length) evidenceByIdx.set(idx, hits);
      }),
    );

    // ── Verify URLs in the user-supplied sources list are actually reachable ──
    const reviewedSources: FCSource[] = [...sourcesReview];
    const seenReviewUrls = new Set(reviewedSources.map((r) => r.url));
    const suppliedUrls: string[] = [];
    const sj = story.sources_json as unknown;
    if (Array.isArray(sj)) {
      for (const item of sj) {
        const u = typeof item === "string" ? item : (item as { url?: string } | null)?.url;
        if (typeof u === "string" && /^https?:\/\//i.test(u)) suppliedUrls.push(u);
      }
    }
    await Promise.all(
      suppliedUrls.slice(0, 15).map(async (url) => {
        const ok = await checkUrlReachable(url);
        if (!ok) {
          if (seenReviewUrls.has(url)) {
            const r = reviewedSources.find((x) => x.url === url);
            if (r) {
              r.status = "broken_or_inaccessible";
              r.note = `URL did not return a successful response. ${r.note ?? ""}`.trim();
            }
          } else {
            reviewedSources.push({
              url,
              status: "broken_or_inaccessible",
              note: "URL did not return a successful response.",
            });
          }
        }
      }),
    );

    // If no evidence gathered (e.g. Firecrawl missing), still persist Pass 1.
    if (evidenceByIdx.size === 0) {
      const result: FC = { ...initial, claims, sources_review: reviewedSources };
      await context.db
        .from("news_stories")
        .update({ fact_check_json: result as unknown as NonNullable<Json> })
        .eq("id", data.id);
      return result;
    }

    // ── Pass 3: re-judge grounded claims against retrieved evidence ──
    const verifySys = `You are the Mwenendo newsroom's verification editor. For each claim you receive, decide whether the EVIDENCE snippets support it.

Rules:
- "supported" requires at least one credible, on-topic snippet that clearly states the same fact. Wikipedia-style summaries are weak evidence; primary or established news outlets are strong.
- "disputed" if evidence contradicts the claim.
- "unsupported" if no snippet backs the claim, or evidence is only tangentially related.
- "unverifiable" if the claim cannot be checked from any snippet (e.g. private conversations, future events).
- Quote the most relevant ≤200-char fragment from the snippet as evidence.quote.
- Never invent evidence. Never cite a URL that wasn't provided. If snippets are weak, mark unsupported.
- Raise risk to "high" for any claim about deaths, deals, court rulings, elections, health, or finance that you cannot mark "supported".

Return ONLY the verified claims you were given, in the same order, with updated fields.`;

    const groundedPayload = toGround.map(({ c, idx }) => ({
      idx,
      claim: c.claim,
      current_status: c.status,
      current_risk: c.risk,
      evidence: (evidenceByIdx.get(idx) ?? []).map((e) => ({
        url: e.url,
        domain: e.domain,
        snippet: e.snippet,
      })),
    }));

    type VerifiedClaim = {
      idx: number;
      status: FCStatus;
      risk: "low" | "medium" | "high";
      confidence: "low" | "medium" | "high";
      verification: string;
      source_urls: string[];
      evidence: Array<{ url: string; domain: string; quote: string }>;
    };

    let verified: { claims: VerifiedClaim[] } = { claims: [] };
    try {
      verified = await callAIJson<{ claims: VerifiedClaim[] }>(
        verifySys,
        `Verify these claims against the supplied evidence and return JSON: { "claims": [{ "idx", "status", "risk", "confidence", "verification", "source_urls": [string], "evidence": [{ "url", "domain", "quote" }] }] }\n\n${JSON.stringify(groundedPayload)}`,
        GEMINI_MODELS.pro,
      );
    } catch {
      verified = { claims: [] };
    }

    const mergedClaims = claims.slice();
    for (const v of verified.claims ?? []) {
      const target = mergedClaims[v.idx];
      if (!target) continue;
      mergedClaims[v.idx] = {
        ...target,
        status: v.status ?? target.status,
        risk: v.risk ?? target.risk,
        confidence: v.confidence ?? target.confidence,
        verification: v.verification?.trim() || target.verification,
        source_urls: Array.from(
          new Set([...(target.source_urls ?? []), ...(v.source_urls ?? [])]),
        ).slice(0, 8),
        evidence: (v.evidence ?? []).slice(0, 4),
      };
    }

    // Recompute summary so the writer sees the impact at a glance.
    const counts = mergedClaims.reduce(
      (acc, c) => {
        acc[c.status] = (acc[c.status] ?? 0) + 1;
        if (c.risk === "high") acc.high += 1;
        return acc;
      },
      {
        high: 0,
        supported: 0,
        unsupported: 0,
        unverifiable: 0,
        disputed: 0,
        unverified: 0,
      } as Record<string, number>,
    );
    const summary = [
      `${mergedClaims.length} claims checked`,
      `${counts.supported ?? 0} supported`,
      `${counts.unsupported ?? 0} unsupported`,
      `${counts.disputed ?? 0} disputed`,
      `${counts.unverifiable ?? 0} unverifiable`,
      `${counts.high ?? 0} high-risk`,
      evidenceByIdx.size
        ? `${evidenceByIdx.size} grounded with live web evidence`
        : "no web grounding",
    ].join(" · ");

    const result: FC = { claims: mergedClaims, sources_review: reviewedSources, summary };

    await context.db
      .from("news_stories")
      .update({ fact_check_json: result as unknown as NonNullable<Json> })
      .eq("id", data.id);
    return result;
  });

// ─── AI: headlines (Mwenendo "Catchy Phrase: Main Headline" pattern) ─────────
export const generateHeadlines = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, body_md, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const f = getFormat(story.format_slug);
    const {
      HEADLINE_DIRECTIVE,
      FORMAT_LABELLING_DIRECTIVE,
      KEY_HIGHLIGHTS_DIRECTIVE,
      opensWithQuestionWord,
      repairQuestionHeadline,
      stripAsteriskEmphasis,
      stripLabelPrefix,
    } = await import("./newsroom/style-guide.server");

    const sys = await buildNewsroomPrompt(
      `You are a Mwenendo newsroom headline writer.

${HEADLINE_DIRECTIVE}
${FORMAT_LABELLING_DIRECTIVE}
${KEY_HIGHLIGHTS_DIRECTIVE}

Rules:
- Ideally 8 to 16 words, <= ${f.headline_max} characters, zero em dashes, zero unexplained jargon.
- NEVER begin with a question word (Why, How, What, When, Where, Who, Which) unless the format is Fact Check or Opinion, and NEVER append "Opinion:" or "Fact Check:" label prefixes.
- Put monetary amounts in KSh first with foreign equivalents in brackets where numbers appear.
- Also produce a single teaser dek (12 to 18 words) that hooks without repeating the opening paragraph or headline.
- Write 6 distinct headline variations matching a ${f.title}.`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    type R = { headlines: string[]; dek: string };
    const raw = await callAIJson<R>(
      sys,
      `Working title: ${story.title}\nDraft (first 2000 chars):\n${(story.body_md ?? "").slice(0, 2000)}\n\nReturn JSON: { "headlines": [string], "dek": string }.`,
    );
    const headlines = await Promise.all(
      (raw.headlines ?? []).map(async (h) => {
        let cleaned = stripLabelPrefix(await scrubEditorialCopy(h))
          .replace(/[.]+$/, "")
          .trim();
        if (opensWithQuestionWord(cleaned, story.format_slug)) {
          cleaned = repairQuestionHeadline(cleaned);
        }
        return cleaned;
      }),
    );
    const dek = stripAsteriskEmphasis(await scrubEditorialCopy(raw.dek ?? ""));
    return { headlines: headlines.filter(Boolean), dek };
  });

// ─── AI: dek generator ────────────────────────────────────────────────────
export const generateDek = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, headline, body_md, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const { KEY_HIGHLIGHTS_DIRECTIVE, stripAsteriskEmphasis } =
      await import("./newsroom/style-guide.server");
    const sys = await buildNewsroomPrompt(
      `You are a Mwenendo newsroom standfirst writer. Write 4 single-sentence teaser dek / Key Highlight options that:
- Follow KEY HIGHLIGHTS rules: 12 to 18 words each, one complete active sentence, concrete hook without giving away the answer or echoing the opening paragraph.
- Do not wrap the sentence in asterisks and never use em dashes.
${KEY_HIGHLIGHTS_DIRECTIVE}`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    const json = await callAIJson<{ deks: string[] }>(
      sys,
      `Headline: ${story.headline ?? story.title}\nDraft (first 1500 chars):\n${(story.body_md ?? "").slice(0, 1500)}\n\nReturn JSON: { "deks": [string] }.`,
    );
    const deks = await Promise.all(
      (json.deks ?? []).map(async (d) => stripAsteriskEmphasis(await scrubEditorialCopy(d))),
    );
    return { deks: deks.filter(Boolean) };
  });

// ─── AI: draft generator ──────────────────────────────────────────────────
export const generateDraft = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        notes: z.string().trim().max(8000).optional(),
        replace: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select(
        "format_slug, title, headline, dek, body_md, planning_json, sources_json, language_style",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const f = getFormat(story.format_slug);
    const sys = await buildNewsroomPrompt(
      `You are a senior Mwenendo reporter writing a first draft of a ${f.title}.
Follow the exact structural sequence for this format. Length target ${Math.max(f.length.min, MIN_ARTICLE_WORDS)} to ${f.length.max} words across at least ${MIN_ARTICLE_PARAGRAPHS} prose paragraphs: land cleanly inside this range and never file a thin brief under ${MIN_ARTICLE_WORDS} words without verified background and context.
Use only verified facts in the notes, sources, and existing draft. Do not fabricate names, quotes, statistics, or events.
Keep paragraph 1 (opening intro) crisp and completely free of reporting-source citations ("According to X"); introduce inline source attribution from paragraph two onward.

SUBHEADINGS & LAYOUT (MANDATORY):
- Insert a story-specific Markdown \`## H2\` subheading every 250 to 300 words: keep every subheading to two to four words (four words or fewer), catchy, descriptive and SEO-friendly, in plain sentence case.
- NEVER use generic labels such as "What Happened?", "What Happens Next?", "Why Does It Matter?", "The Background", "Key Takeaways", or "In Summary".
- Never insert tables, charts or infographics before the introduction paragraph or the second paragraph.
- Separate every paragraph and subheading with a blank line. Never emit "Kicker:", "# Key highlights", or "## Sources".

EDITOR-SUPPLIED SOURCES & HYPERLINKS (NON-NEGOTIABLE):
- Cite exact, identifiable original publications, institutions, reports or official sources inside paragraph two onward using concise [anchor](https://url) syntax (2 to 6 words). Never cite or link vague aggregators ("Recent reporting via Google News").
- Never link local media outlets; name them in plain prose instead. Never invent URLs or append a trailing Sources list.
- Every monetary figure leads with KSh first, with the foreign equivalent in brackets.`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );

    const planning = JSON.stringify(story.planning_json ?? {}, null, 2);
    const sources = JSON.stringify(story.sources_json ?? [], null, 2);
    const out = await callAI(
      sys,
      `Working title: ${story.title}
Headline: ${story.headline ?? "(none)"}
Dek: ${story.dek ?? "(none)"}

Planning brief:
${planning}

Sources:
${sources}

Reporter notes / uploaded content:
${data.notes ?? "(none)"}

Existing draft (may be empty):
${story.body_md ?? ""}

Write the ${f.title} draft now. Return markdown only.`,
    );
    const draft = await scrubEditorialCopy(out);
    const next = await reviewedBody(
      data.replace || !(story.body_md ?? "").trim() ? draft : `${story.body_md}\n\n${draft}`,
    );
    await context.db.from("news_stories").update({ body_md: next }).eq("id", data.id);
    return { body_md: next, draft };
  });

// ─── AI: editorial transforms (rewrite / tone / clarity / etc.) ──────────
const EDIT_MODES = [
  "rewrite",
  "expand",
  "shorten",
  "clarity",
  "flow",
  "seo",
  "humanize",
  "grammar",
  "style_guide",
  "fact_check_pass",
  "headline_optimize",
  "reduce_ai",
  "tone",
] as const;
type EditMode = (typeof EDIT_MODES)[number];

const MODE_INSTRUCTIONS: Record<EditMode, string> = {
  rewrite:
    "Rewrite the text keeping every fact, source, and quote intact while sharpening clarity in Mwenendo house style.",
  expand:
    "Expand with additional verified context, attribution, and everyday Kenyan/African significance. Do not invent facts; flag any gap with [verify: ...].",
  shorten:
    "Cut to roughly 60% length. Keep the lead, verified figures (KSh first), attributions, and key context.",
  clarity:
    "Improve clarity: shorter sentences (1 to 3 per paragraph), concrete nouns, explain technical terms and acronyms on first use.",
  flow: "Improve flow and transitions. Vary sentence rhythm and paragraph length. Keep Mwenendo voice consistent.",
  seo: "Improve SEO: front-load key entities and terms naturally without stuffing, sharpen subheadings (two to four words, catchy and descriptive), keep voice human.",
  humanize:
    "Rewrite to read as written by an experienced human journalist. Remove banned AI phrasing and vary sentence shapes.",
  grammar:
    "Strict mechanics-only pass in British English. Fix grammar, spelling, punctuation (remove any em dash), agreement, tense consistency, dangling modifiers, and typos without restructuring voice or altering facts.",
  style_guide: `Apply the canonical Mwenendo Editorial Style Guide as a complete editing pass:
1. British English spelling throughout (keeping official proper nouns intact) and ZERO em dashes anywhere.
2. Dual currency mandatory: every monetary amount states Kenya Shillings (KSh) first, with the foreign equivalent in brackets, max two decimal places.
3. Clean inverted-pyramid flow: sharp opening intro paragraph without any reporting-source citation in paragraph 1 or Key Highlights (move exact attribution from paragraph two onward; never use "via Google News"), short 1 to 3 sentence paragraphs, blank lines around headings, and never place tables, charts or infographics before paragraph 2.
4. Story-specific \`## H2\` subheadings every 250 to 300 words: keep every subheading to two to four words (four words or fewer), catchy, descriptive and SEO-friendly, in plain sentence case (never generic labels like "What happens next" or "The details").
5. Inline markdown links \`[anchor](url)\` with concise 2 to 6 word descriptive anchors inside the sentence carrying the claim; never link local media outlets; never leave bare URLs or bracketed link or image placeholders.
6. Remove any body "Kicker:", "# Key highlights", trailing "## In Summary", or trailing "## Sources" list.
7. Remove banned AI clichés ("this matters because", "it is important to note", "delve", "landscape", "underscore", "for Kenyans and businesses").
Return the fully revised article in clean markdown. Preserve every verified fact, quote, and hyperlink URL. No commentary or preamble.`,
  fact_check_pass:
    "Mark every factual claim that needs verification with [verify: claim]. Do not change facts. Return the marked text.",
  headline_optimize:
    "Suggest 5 stronger declarative Mwenendo headlines (8 to 16 words, [Hook]: [Main Idea] where natural, NEVER starting with Why/How/What/When/Where/Who/Which unless Opinion or Fact Check, no em dashes, KSh first if figures appear). Return ONLY the headlines, one per line.",
  reduce_ai:
    "Reduce AI-detection signal: break uniform rhythm, add concrete specifics, remove banned AI phrases, vary openings, keep facts exact.",
  tone: "Adjust the tone per the editor's instruction while preserving British English, zero em dashes, and verified facts.",
};

export const editorialTransform = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        mode: z.enum(EDIT_MODES),
        instruction: z.string().trim().max(500).optional(),
        selection: z.string().trim().max(20_000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, headline, dek, body_md, language_style, sources_json")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const target = (data.selection?.trim() || story.body_md || "").trim();
    if (!target) throw new Error("Nothing to edit — write or paste some text first.");
    const editorUrls = Array.isArray(story.sources_json)
      ? (story.sources_json as Array<{ url?: unknown }>)
          .map((s) => (typeof s?.url === "string" ? s.url : null))
          .filter((u): u is string => !!u)
      : [];
    const sourcesClause = editorUrls.length
      ? `\nEDITOR-SUPPLIED SOURCE URLs (NON-REMOVABLE — must remain as inline hyperlinks):\n${editorUrls.map((u) => `- ${u}`).join("\n")}\nIf any of these URLs is missing from the input, weave it back in as an inline hyperlink on a meaningful noun phrase. Never drop, replace, or paraphrase these URLs away.`
      : "";
    const sys = await buildNewsroomPrompt(
      `You are a senior Mwenendo copy editor. ${MODE_INSTRUCTIONS[data.mode as EditMode]}
CRITICAL: Preserve every existing valid Markdown hyperlink \`[text](url)\`, attribution, named source, and quoted speaker.${sourcesClause}
Return ONLY the revised text in clean markdown. No commentary, no preamble.`,
      story.format_slug,
      data.instruction ? `Extra instruction: ${data.instruction}` : "",
      (story as { language_style?: string | null }).language_style,
    );

    const out = await callAI(
      sys,
      `Headline: ${story.headline ?? "(none)"}
Dek: ${story.dek ?? "(none)"}

Text to edit:
${target}`,
    );
    const cleaned = await scrubEditorialCopy(out);
    const revised =
      data.selection || data.mode === "headline_optimize" || data.mode === "fact_check_pass"
        ? cleaned
        : await reviewedBody(cleaned);
    return {
      revised,
      mode: data.mode,
      scope: data.selection ? "selection" : "full",
    };
  });

// ─── AI: interview questions ──────────────────────────────────────────────
export const generateInterviewQuestions = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        subject: z.string().trim().min(2).max(200),
        angle: z.string().trim().max(800).optional(),
        count: z.number().int().min(5).max(20).default(10),
        format_slug: FormatSlug,
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const sys = await buildNewsroomPrompt(
      "You are an interview producer for Mwenendo. Write open-ended, specific questions in British English that elicit story, evidence, and reflection.",
      data.format_slug,
    );
    const json = await callAIJson<{ questions: string[] }>(
      sys,
      `Subject: ${data.subject}\nAngle: ${data.angle ?? "(none)"}\nWrite ${data.count} questions. JSON: { "questions": [string] }.`,
    );
    return { questions: json.questions ?? [] };
  });

// ─── AI: editor pass (humanize + tighten) ────────────────────────────────
const HUMANIZER_MODES = ["humanize", "grammar", "readability", "reduce_ai", "polish"] as const;
type HumanizerMode = (typeof HUMANIZER_MODES)[number];
const HUMANIZER_INSTRUCTIONS: Record<HumanizerMode, string> = {
  humanize:
    "Rewrite the draft to read as authored by an experienced human journalist: tighter sentences, varied rhythm, banned AI phrases removed, attribution preserved, no fabricated facts. Keep all original facts, sources, hyperlinks, and quotes intact.",
  grammar:
    "Senior copy edit pass in British English: fix grammar, spelling, punctuation (zero em dashes), agreement, tense, dangling modifiers, and typos. Make minimal stylistic changes. Preserve voice, facts, links, and quotes.",
  readability:
    "Improve readability for general readers: shorter sentences, concrete nouns, plain words, clearer transitions, explain acronyms on first use, KSh-first dual currency intact. Do not change facts, links, or quotes.",
  reduce_ai:
    "Reduce AI-detection signal: break uniform rhythm, vary openings and sentence shapes, remove banned AI phrases and generic template headings, keep voice human. Do not change meaning, facts, links, or quotes.",
  polish:
    "Full Mwenendo editor polish: combine humanize + British English grammar + readability + reduce-AI in a single pass while respecting structure, subheadings, clean paragraph-1 intro, and inline attribution.",
};

export const humanizeDraft = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        mode: z.enum(HUMANIZER_MODES).default("polish"),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, body_md, language_style, sources_json")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const editorUrls = Array.isArray(story.sources_json)
      ? (story.sources_json as Array<{ url?: unknown }>)
          .map((s) => (typeof s?.url === "string" ? s.url : null))
          .filter((u): u is string => !!u)
      : [];
    const sourcesClause = editorUrls.length
      ? `\nEDITOR-SUPPLIED SOURCE URLs (NON-REMOVABLE — must remain as inline hyperlinks):\n${editorUrls.map((u) => `- ${u}`).join("\n")}\nIf any of these URLs is missing from the input, weave it back in as an inline hyperlink. Never drop, replace, or paraphrase these URLs away.\n`
      : "";
    const sys = await buildNewsroomPrompt(
      `You are a senior Mwenendo newsroom editor. ${HUMANIZER_INSTRUCTIONS[data.mode as HumanizerMode]}

CRITICAL — DO NOT REMOVE SOURCES OR LINKS:
- Every Markdown hyperlink \`[text](url)\` in the input MUST appear in the output with the same URL (except local media outlets, which are named in prose without links).
- Preserve all in-sentence attributions, named sources, and quoted speakers. Never append a Sources list at the end.${sourcesClause}
Return ONLY the revised markdown — no commentary.`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    const out = await callAI(
      sys,
      `Rewrite this draft. Preserve every hyperlink, citation, and named source exactly. Return the revised markdown only, no commentary.\n\n${story.body_md}`,
    );
    const revised = await reviewedBody(await scrubEditorialCopy(out));
    await context.db.from("news_stories").update({ body_md: revised }).eq("id", data.id);
    return { body_md: revised, mode: data.mode };
  });

// ─── AI: SEO suggestions ──────────────────────────────────────────────────
export const generateSeo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, headline, body_md, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const sys = await buildNewsroomPrompt(
      "You are an SEO editor for Mwenendo. Suggest an SEO title (<=65 chars, declarative, zero em dashes), meta description (140–160 chars, British English, zero em dashes), URL slug, primary keyword, and 5 secondary keywords.",
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    type R = {
      title: string;
      meta_description: string;
      slug: string;
      primary_keyword: string;
      secondary_keywords: string[];
    };
    const json = await callAIJson<R>(
      sys,
      `Headline: ${story.headline ?? story.title}\nDraft (first 2000 chars):\n${(story.body_md ?? "").slice(0, 2000)}\n\nJSON: { "title", "meta_description", "slug", "primary_keyword", "secondary_keywords": [string] }.`,
    );
    json.title = await scrubEditorialCopy(json.title);
    json.meta_description = await scrubEditorialCopy(json.meta_description);
    await context.db
      .from("news_stories")
      .update({ seo_json: json as unknown as NonNullable<Json> })
      .eq("id", data.id);
    return json;
  });

// ─── AI: news coach (quality scores) ─────────────────────────────────────
export const runNewsCoach = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, headline, body_md, sources_json, language_style")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const f = getFormat(story.format_slug);
    const sys = await buildNewsroomPrompt(
      `You are a Mwenendo newsroom writing coach. Score the draft 0–100 on each axis and return concise actionable notes. Penalise em dashes, Americanisms (unless official proper nouns), banned AI phrases, question-word headline openers, missing KSh conversions on foreign currency, generic subheadings, paragraph-1 source citations, and missing inline attribution or structural elements for ${f.title}.`,
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );
    type R = {
      quality_scores: {
        human_likeness: number;
        structure_fit: number;
        headline_strength: number;
        accuracy_signal: number;
        seo_score: number;
        citation_coverage: number;
        readability: number;
      };
      notes: string[];
      banned_phrase_hits: string[];
    };
    return await callAIJson<R>(
      sys,
      `Headline: ${story.headline ?? "(none)"}\nSources count: ${Array.isArray(story.sources_json) ? story.sources_json.length : 0}\nDraft:\n${story.body_md}\n\nJSON: { "quality_scores": { "human_likeness", "structure_fit", "headline_strength", "accuracy_signal", "seo_score", "citation_coverage", "readability" }, "notes": [string], "banned_phrase_hits": [string] }.`,
    );
  });

// ─── Publish to News (and optionally Blog) ───────────────────────────────
const ContentTypeEnum = z.enum([
  "breaking",
  "main_story",
  "top_story",
  "feature",
  "analysis",
  "explainer",
  "interview",
  "opinion",
  "editorial",
  "fact_check",
  "blog",
  "standard",
]);
const PlacementEnum = z.enum([
  "main",
  "breaking_banner",
  "top",
  "featured",
  "trending",
  "editors_pick",
  "category_lead",
  "standard",
]);
const VisibilityEnum = z.enum(["public", "members", "unlisted"]);

export const publishStoryToBlog = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        category: z.string().min(1).max(40).default("general"),
        tags: z.array(z.string().min(1).max(40)).max(15).default([]),
        author_name: z.string().trim().max(120).optional().nullable(),
        also_publish_to_blog: z.boolean().default(false),
        content_type: ContentTypeEnum.default("standard"),
        placements: z.array(PlacementEnum).min(1).max(8).default(["standard"]),
        priority: z.number().int().min(1).max(5).default(3),
        visibility: VisibilityEnum.default("public"),
        extra_categories: z.array(z.string().min(1).max(40)).max(8).default([]),
        franchise: z.string().trim().max(40).optional().nullable(),
        so_what: z
          .object({
            questions: z
              .array(
                z.object({
                  dimension: z.enum(["what", "who", "when", "where", "why", "how"]),
                  question: z.string().trim().min(1).max(200),
                  answer: z.string().trim().min(1).max(600),
                }),
              )
              .max(6)
              .default([]),
          })
          .optional()
          .nullable(),
        replace_main: z.boolean().default(false),
        replace_breaking: z.boolean().default(false),
      })
      .parse(d),
  )
  // Publishing is an ordinary newsroom action: the existing artwork, preview
  // build, filing and distribution all run on plain logic, never on credits.
  .handler(async ({ context, data }) =>
    runCreditFree("publishing an article", async () => {
      const { data: story, error } = await context.db
        .from("news_stories")
        .select("*")
        .eq("id", data.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!story) throw new Error("Story not found");
      const existingPostId =
        (story as { published_post_id?: string | null }).published_post_id ?? null;
      const f = getFormat(story.format_slug);

      if (!existingPostId && f.fact_check_level === "strict") {
        const srcCount = Array.isArray(story.sources_json) ? story.sources_json.length : 0;
        if (srcCount < 1)
          throw new Error(`${f.title} requires at least one source before publishing.`);
      }
      const headline = (story.headline ?? "").trim() || (story.title ?? "").trim();
      if (!existingPostId && (headline.length < 3 || /^untitled\b/i.test(headline))) {
        throw new Error("Add a headline before publishing — every article needs one.");
      }
      const body = await reviewedBody(story.body_md);
      if (!existingPostId && body.length < 200) throw new Error("Draft is too short to publish.");

      const coverImage = (story as { cover_image_url?: string | null }).cover_image_url ?? null;
      const coverVideo = (story as { cover_video_url?: string | null }).cover_video_url ?? null;
      if (!existingPostId && !coverImage && !coverVideo) {
        throw new Error(
          "Add a cover image or video before publishing — every article needs a visual.",
        );
      }

      // Opinion, Editorial and Commentary are always filed as opinion content and
      // never carry a "Mwenendo Opinion:" style label in the headline: the desk
      // furniture and the picture card already say what the piece is.
      const OPINION_FORMS: Record<string, "opinion" | "editorial"> = {
        opinion: "opinion",
        editorial: "editorial",
        commentary: "opinion",
      };
      const opinionForm = OPINION_FORMS[story.format_slug as string] ?? null;
      const { stripLabelPrefix } = await import("./newsroom/style-guide.server");
      // A fact-check loses a bare "Fact Check:" prefix for the same reason.
      const factCheck = /^fact[-_]?check$/i.test(String(story.format_slug ?? ""));
      const title = opinionForm || factCheck ? stripLabelPrefix(headline) || headline : headline;
      const baseSlug = (s: string) =>
        s
          .toLowerCase()
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 80) || "story";

      // Re-publish path: if a post already exists for this story, update it in place
      // so editors can recategorise, retitle, change placements, and push the latest
      // body without creating duplicate articles on the public site.
      let slug: string;
      if (existingPostId) {
        const { data: existingPost } = await context.db
          .from("news_posts")
          .select("slug")
          .eq("id", existingPostId)
          .maybeSingle();
        slug = (existingPost as { slug?: string } | null)?.slug ?? baseSlug(title);
      } else {
        slug = baseSlug(title);
        for (let i = 0; i < 4; i++) {
          const { data: existing } = await context.db
            .from("news_posts")
            .select("id")
            .eq("slug", slug)
            .maybeSingle();
          if (!existing) break;
          slug = `${baseSlug(title)}-${Math.random().toString(36).slice(2, 7)}`;
        }
      }

      // Hard publishing gate — NO IMAGE + NO ARTICLE LINK = NO PUBLICATION.
      // Existing-row revisions do not re-enter the first-publication gate.
      if (!existingPostId) {
        const { requirePublishable } = await import("@/lib/newsroom/publish-guard.server");
        if (coverImage) {
          await requirePublishable({
            slug,
            imageUrl: coverImage,
            article: { title, excerpt: story.dek, body },
          });
        } else {
          const { checkContentAuthenticity } = await import("@/lib/newsroom/content-authenticity");
          const auth = checkContentAuthenticity({
            title,
            excerpt: story.dek,
            body,
            requireHeadline: true,
          });
          if (!auth.ok) {
            throw new Error(`Publication blocked and flagged for editorial review. ${auth.reasons[0]}`);
          }
          const { articleUrlForSlug } = await import("@/lib/newsroom/publish-guard.server");
          if (!articleUrlForSlug(slug))
            throw new Error("Publication blocked — the article has no valid canonical URL.");
        }
      }

      // Surfaces: default to news; blog content-type or explicit opt-in adds blog.
      const surfaces = Array.from(
        new Set([
          "news",
          ...(data.also_publish_to_blog || data.content_type === "blog" ? ["blog"] : []),
        ]),
      );

      // Enforce exclusive placements (main, breaking_banner) — demote prior holders unless duplicate allowed.
      const exclusive: Array<{ key: "main" | "breaking_banner"; allow: boolean }> = [
        { key: "main", allow: data.replace_main },
        { key: "breaking_banner", allow: data.replace_breaking },
      ];
      for (const { key, allow } of exclusive) {
        if (!data.placements.includes(key)) continue;
        const { data: holders } = await context.db
          .from("news_posts")
          .select("id, placements")
          .contains("placements", [key])
          .eq("status", "published");
        const conflicts = (holders ?? []).filter(
          (h: { id: string }) => h.id !== undefined && h.id !== existingPostId,
        );
        if (existingPostId && conflicts.length > 0 && !allow) continue;
        if (conflicts.length > 0 && !allow) {
          const labels: Record<string, string> = {
            main: "Main Story",
            breaking_banner: "Breaking News Banner",
          };
          // Return a structured conflict instead of throwing: a thrown error here
          // crosses the RPC boundary as a runtime error and blanks the screen.
          return {
            ok: false as const,
            conflict: key,
            message: `${labels[key]} is already taken. Tick "Replace current ${labels[key]}" to demote it.`,
          };
        }

        for (const h of conflicts) {
          const next = ((h as { placements?: string[] }).placements ?? []).filter((p) => p !== key);
          await context.db
            .from("news_posts")
            .update({ placements: next.length ? next : ["standard"] })
            .eq("id", (h as { id: string }).id);
        }
      }

      const { normalizeCategory, normalizeCategories } = await import("./news-categories");
      const canonicalCategory = normalizeCategory(data.category, "general");
      const canonicalExtras = normalizeCategories(data.extra_categories).filter(
        (c) => c !== canonicalCategory,
      );

      // Mandatory taxonomy: Category, Subcategory, Section, Sector. Existing
      // editorial choices win; anything missing is resolved from the copy, and
      // publication is blocked when it still cannot be settled honestly.
      type StoredFiling = {
        section?: string | null;
        subsection?: string | null;
        sectors?: string[] | null;
      };
      let storedFiling: StoredFiling | null = null;
      if (existingPostId) {
        const { data: filed } = await context.db
          .from("news_posts")
          .select("section, subsection, sectors")
          .eq("id", existingPostId)
          .maybeSingle();
        storedFiling = (filed ?? null) as StoredFiling | null;
      }
      const { resolveTaxonomy, requireCompleteTaxonomy } = await import("./newsroom/taxonomy-gate");
      const filing = resolveTaxonomy({
        category: canonicalCategory,
        section: storedFiling?.section ?? null,
        subsection: storedFiling?.subsection ?? null,
        sectors: storedFiling?.sectors ?? null,
        text: `${title}\n${story.dek ?? ""}\n${body}`,
      });
      if (!existingPostId)
        requireCompleteTaxonomy({
          category: filing.category,
          section: filing.section,
          subsection: filing.subsection,
          sectors: filing.sectors,
        });

      const payload = {
        user_id: context.userId,
        title,
        slug,
        excerpt:
          story.dek ??
          (story.seo_json as { meta_description?: string } | null)?.meta_description ??
          null,
        body: (await import("./newsroom/format")).formatArticleBody(body),
        cover_image_url: coverImage ?? coverVideo,
        category: canonicalCategory,
        section: filing.section,
        subsection: filing.subsection,
        sectors: filing.sectors,
        tags: data.tags,
        author_name: data.author_name ?? null,
        status: "published",
        published_at: new Date().toISOString(),
        surfaces,
        content_type: opinionForm ?? data.content_type,
        placements: Array.from(new Set(data.placements)),
        priority: data.priority,
        visibility: data.visibility,
        extra_categories: [], // house rule: one article, one category
        franchise: (await import("./news-franchises")).franchiseFor(data.franchise)?.slug ?? null,
        so_what: (await import("./news-franchises")).parseSoWhat(data.so_what),
      };

      let post;
      if (existingPostId) {
        const { data: updated, error: updErr } = await context.db
          .from("news_posts")
          .update(payload)
          .eq("id", existingPostId)
          .select("*")
          .maybeSingle();
        if (updErr) throw new Error(updErr.message);
        post = updated;
      }
      if (existingPostId && !post)
        throw new Error("Article not found or insufficient editing permission");
      if (!post) {
        const { data: inserted, error: postErr } = await context.db
          .from("news_posts")
          .insert(payload)
          .select("*")
          .single();
        if (postErr) throw new Error(postErr.message);
        post = inserted;
      }

      await context.db
        .from("news_stories")
        .update({ status: "published", published_post_id: post.id, body_md: body })
        .eq("id", story.id);

      // Manual publications go out through exactly the same distribution
      // channels as the autonomous engine (push, Publer → Facebook / X,
      // WhatsApp) and are recorded as "manual" in the Unified Command Centre.
      let distribution: Awaited<
        ReturnType<
          typeof import("./newsroom/manual-distribution.server").distributeManualPublication
        >
      > | null = null;
      try {
        const { distributeManualPublication } =
          await import("./newsroom/manual-distribution.server");
        distribution = await distributeManualPublication({
          postId: post.id,
          slug,
          headline: title,
          standfirst: (payload.excerpt ?? "") as string,
          bodyMd: body,
          category: canonicalCategory,
          coverUrl: coverImage ?? coverVideo,
          ownerId: context.userId as string,
          sourceUrl:
            (Array.isArray(story.sources_json) &&
              (story.sources_json[0] as { url?: string } | undefined)?.url) ||
            null,
        });
      } catch (e) {
        console.error("[news] manual distribution failed", e);
      }

      return {
        post,
        story_id: story.id,
        surfaces,
        placements: data.placements,
        updated: !!existingPostId,
        distribution,
      };
    }),
  );

// ─── AI placement recommender ────────────────────────────────────────────
export const recommendPlacement = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("title, headline, dek, body_md, format_slug, seo_json")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");

    const categoriesList = NEWS_CATEGORIES.map(
      (c) => `  - ${c.slug} — ${c.label} (covers: ${c.aliases.join(", ")})`,
    ).join("\n");
    const contentTypesList = CONTENT_TYPES.map(
      (c) => `  - ${c.value} — ${c.label}: ${c.hint}`,
    ).join("\n");
    const placementsList = PLACEMENTS.map(
      (p) =>
        `  - ${p.value} — ${p.label}${p.exclusive ? " (EXCLUSIVE — homepage-wide singleton, use rarely)" : ""}: ${p.desc}`,
    ).join("\n");

    const seo = story.seo_json as { keywords?: string[]; entities?: string[] } | null;
    const keywords = Array.isArray(seo?.keywords) ? seo!.keywords.slice(0, 12).join(", ") : "";
    const entities = Array.isArray(seo?.entities) ? seo!.entities.slice(0, 12).join(", ") : "";
    const body = (story.body_md ?? "").replace(/\s+/g, " ").trim();
    const bodyExcerpt =
      body.length > 4000 ? `${body.slice(0, 2000)}\n\n[…]\n\n${body.slice(-1500)}` : body;
    const wordCount = body ? body.split(/\s+/).length : 0;

    const sys = `You are the senior placement editor at Mwenendo. Decide EXACTLY where this article belongs across the site so readers find it in every relevant place — the primary topic hub, related topic hubs, and any editorial section it fits.

TAXONOMY — use these slugs verbatim (never invent new ones):

CATEGORIES (topic — WHAT the story is about; pick ONE primary + up to 4 additional relevant ones):
${categoriesList}

CONTENT TYPES (editorial FORM — pick exactly ONE):
${contentTypesList}

PLACEMENTS (homepage/section SURFACES — pick 1–4, most specific first):
${placementsList}

DECISION RULES:
1. category: single best fit. When the story straddles multiple topics (e.g. AI regulation → technology + politics), pick the DOMINANT topic here.
2. extra_categories: every OTHER topic the article legitimately covers. Include a topic only when a reader browsing that hub would consider the story on-topic — never pad with loosely related ones. Return [] when truly single-topic.
3. content_type: match the editorial form, not the subject. Q&A/profile → interview. Op-ed with an "I/we argue" stance → opinion. Newsroom stance → editorial. Verification of a specific claim → fact_check. Long narrative → feature. Data/interpretation → analysis. Background/how-it-works → explainer. Time-critical developing → breaking. Day's lead → main_story. Otherwise standard/top_story.
4. placements: pick every surface the piece deserves. "main" and "breaking_banner" are exclusive site-wide singletons — reserve for truly the biggest story of the moment. "category_lead" is appropriate whenever the piece is the strongest current story in its category. "trending" and "editors_pick" are additive editorial signals — use when warranted.
5. priority: 5 = breaking/lead-of-day, 4 = high-impact hard news or major feature, 3 = standard newsroom output, 2 = evergreen/light, 1 = low-signal.
6. reasoning: ONE tight sentence naming the topic mix, the editorial form, and why these placements.

Return ONLY this JSON — no prose, no code fences:
{
  "content_type": "<one of the content type slugs above>",
  "placements": ["<placement slug>", "..."],
  "priority": <1-5 integer>,
  "category": "<one of the category slugs above>",
  "extra_categories": ["<category slug>", "..."],
  "reasoning": "<one sentence>"
}`;

    const usr = `TITLE: ${story.title}
HEADLINE: ${story.headline || story.title}
DEK: ${story.dek ?? ""}
FORMAT: ${story.format_slug}
WORD COUNT: ${wordCount}
SEO KEYWORDS: ${keywords}
KEY ENTITIES: ${entities}

BODY:
${bodyExcerpt}`;

    const rec = await callAIJson<{
      content_type: string;
      placements: string[];
      priority: number;
      category: string;
      extra_categories: string[];
      reasoning: string;
    }>(sys, usr);
    return { recommendation: rec };
  });

export const listNewsFormats = createServerFn({ method: "GET" }).handler(async () => ({
  formats: NEWS_FORMATS as NewsFormat[],
}));

// ─── Export helpers (markdown → html / plain) ────────────────────────────
function mdToHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    const li = line.match(/^[-*]\s+(.*)$/);
    if (h) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h${h[1].length}>${esc(h[2])}</h${h[1].length}>`);
      continue;
    }
    if (li) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${esc(li[1])}</li>`);
      continue;
    }
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
    if (!line.trim()) {
      out.push("");
      continue;
    }
    out.push(`<p>${esc(line)}</p>`);
  }
  if (inList) out.push("</ul>");
  return out
    .join("\n")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" rel="noopener" target="_blank">$1</a>');
}

export const getExportPayload = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.db
      .from("news_stories")
      .select("title, headline, dek, body_md, seo_json")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Story not found");
    const title = row.headline?.trim() || row.title;
    const md = row.body_md ?? "";
    return {
      title,
      excerpt: row.dek ?? null,
      seo: row.seo_json ?? null,
      markdown: md,
      html: mdToHtml(md),
      plain: md.replace(/[#*_>`]/g, "").replace(/\[[^\]]*\]\([^)]+\)/g, ""),
    };
  });

// ─── External: WordPress.com REST API ─────────────────────────────────────
export const publishStoryToWordPress = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        site_id: z.string().trim().min(1).max(120),
        status: z.enum(["publish", "draft"]).default("draft"),
        categories: z.string().trim().max(400).optional(),
        tags: z.string().trim().max(400).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const wpKey = process.env.WORDPRESS_COM_API_KEY;
    if (!wpKey)
      throw new Error(
        "WordPress.com is not connected yet. Add WORDPRESS_COM_API_KEY in Settings > Secrets.",
      );
    const { data: row, error } = await context.db
      .from("news_stories")
      .select("title, headline, dek, body_md")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Story not found");
    const title = row.headline?.trim() || row.title;
    const html = mdToHtml(row.body_md ?? "");
    const url = `https://public-api.wordpress.com/rest/v1.1/sites/${encodeURIComponent(data.site_id)}/posts/new`;
    const body = new URLSearchParams();
    body.set("title", title);
    body.set("content", html);
    if (row.dek) body.set("excerpt", row.dek);
    body.set("status", data.status);
    if (data.categories) body.set("categories", data.categories);
    if (data.tags) body.set("tags", data.tags);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${wpKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`WordPress.com error (${res.status}): ${txt.slice(0, 300)}`);
    const json = JSON.parse(txt) as { ID?: number; URL?: string };
    return { external_url: json.URL ?? null, external_id: json.ID ?? null };
  });

// ─── External: generic webhook (Zapier / Make / custom) ─────────────────
export const publishStoryToWebhook = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        webhook_url: z.string().url().max(2000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.db
      .from("news_stories")
      .select("title, headline, dek, body_md, seo_json, format_slug")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Story not found");
    const title = row.headline?.trim() || row.title;
    const html = mdToHtml(row.body_md ?? "");
    const res = await fetch(data.webhook_url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "mwenendo-studio",
        format: row.format_slug,
        title,
        excerpt: row.dek,
        markdown: row.body_md,
        html,
        seo: row.seo_json ?? null,
        published_at: new Date().toISOString(),
      }),
    });
    if (!res.ok) throw new Error(`Webhook failed (${res.status})`);
    return { ok: true };
  });

// ─── Media: cover image / video ──────────────────────────────────────────
const SIGNED_URL_TTL = 60 * 60 * 24 * 365; // 1 year

async function signMediaUrl(db: any, path: string): Promise<string> {
  const { data, error } = await db.storage.from("news-media").createSignedUrl(path, SIGNED_URL_TTL);
  if (error) throw new Error(`Sign URL failed: ${error.message}`);
  return data.signedUrl;
}

function extFromContentType(ct: string, fallback = "bin"): string {
  const m: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  };
  return m[ct.toLowerCase()] ?? fallback;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const generateStoryCover = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        prompt: z.string().trim().min(3).max(1000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!hasGeminiApiKey()) {
      throw new Error("GEMINI_API_KEY is not configured. Add it in Settings > Secrets.");
    }
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("id, headline, title, dek, body_md, format_slug")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");

    const headline = story.headline?.trim() || story.title;
    const userPrompt = data.prompt?.trim();
    const visualBrief = userPrompt
      ? userPrompt
      : `Editorial news photograph illustrating: "${headline}". ${story.dek ?? ""}\n\nStyle: realistic photojournalism, natural light, documentary, no text overlays, no logos, no watermarks, no on-screen captions. Composition suitable for a news website hero image.`;

    const { generateNewsroomCover, withManualImageGeneration } =
      await import("./newsroom/cover.server");
    const { withAiAllowed } = await import("./newsroom/ai-intent.server");
    const { deriveStatSummary } = await import("./newsroom/infographics");
    // Editor-initiated generation: this is the one picture path that may spend
    // AI credits, and it only runs because someone clicked Generate.
    const cover = await withAiAllowed("Editor image generation", () =>
      withManualImageGeneration(() =>
        generateNewsroomCover({
          ownerId: context.userId,
          storyId: story.id,
          headline,
          standfirst: story.dek ?? (story.body_md ?? "").slice(0, 300),
          topic: story.format_slug ?? "news",
          artDirection: visualBrief,
          purpose: "article-preview",
          variant: "editor",
          articleBody: story.body_md ?? null,
          dataVisual: deriveStatSummary({
            bodyMd: story.body_md ?? "",
            id: "editor-preview-data",
            title: headline,
          }),
        }),
      ),
    );
    if (!cover) throw new Error("Image generation returned no data");

    const { url, path } = cover;

    const patch = {
      cover_image_url: url,
      cover_video_url: null,
      cover_kind: "image",
      cover_alt: headline.slice(0, 200),
    } as never;
    const { error: updErr } = await context.db
      .from("news_stories")
      .update(patch)
      .eq("id", story.id);
    if (updErr) throw new Error(updErr.message);
    return { url, kind: "image" as const, path };
  });

export const uploadStoryMedia = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        kind: z.enum(["image", "video"]),
        content_type: z.string().min(3).max(80),
        data_base64: z.string().min(10).max(40_000_000), // ~30MB binary
        alt: z.string().trim().max(200).optional(),
        credit: z.string().trim().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const ct = data.content_type.toLowerCase();
    if (data.kind === "image" && !ct.startsWith("image/"))
      throw new Error("Expected an image file.");
    if (data.kind === "video" && !ct.startsWith("video/"))
      throw new Error("Expected a video file.");
    const bytes = base64ToBytes(data.data_base64);
    const maxBytes = data.kind === "image" ? 10 * 1024 * 1024 : 50 * 1024 * 1024;
    if (bytes.byteLength > maxBytes)
      throw new Error(`File too large (max ${maxBytes / 1024 / 1024}MB).`);
    const ext = extFromContentType(ct, data.kind === "image" ? "png" : "mp4");
    const path = `${context.userId}/${data.id}/${data.kind}-${Date.now()}.${ext}`;
    const blob = new Blob([new Uint8Array(bytes)], { type: ct });
    const { error: upErr } = await context.db.storage
      .from("news-media")
      .upload(path, blob, { contentType: ct, upsert: false });
    if (upErr) throw new Error(`Upload failed: ${upErr.message}`);
    if (data.kind === "image") {
      // Every uploaded photo is kept in the Uploaded Images gallery for reuse.
      await context.db.from("news_media_gallery").upsert(
        {
          user_id: context.userId,
          storage_path: path,
          bucket: "news-media",
          kind: "upload",
          content_type: ct,
        },
        { onConflict: "user_id,storage_path" },
      );
    }
    let url = await signMediaUrl(context.db, path);
    if (data.kind === "image") {
      const { data: story } = await context.db
        .from("news_stories")
        .select("headline, title, dek, body_md, format_slug")
        .eq("id", data.id)
        .maybeSingle();
      if (!story) throw new Error("Story not found");
      const { finaliseArticlePreviewSource } = await import("./newsroom/cover.server");
      const finalised = await finaliseArticlePreviewSource({
        ownerId: context.userId,
        storyId: data.id,
        source: data.data_base64,
        headline: story.headline?.trim() || story.title,
        standfirst: story.dek,
        articleBody: story.body_md,
        topic: story.format_slug,
        variant: "upload-preview",
      });
      if (!finalised)
        throw new Error("The image could not be fitted to the 1600 × 900 article preview.");
      url = finalised.url;
    }
    const patch =
      data.kind === "image"
        ? {
            cover_image_url: url,
            cover_video_url: null,
            cover_kind: "image",
            cover_alt: data.alt ?? null,
            cover_credit: data.credit ?? null,
          }
        : {
            cover_video_url: url,
            cover_image_url: null,
            cover_kind: "video",
            cover_alt: data.alt ?? null,
            cover_credit: data.credit ?? null,
          };
    const { error: updErr } = await context.db
      .from("news_stories")
      .update(patch as never)
      .eq("id", data.id);
    if (updErr) throw new Error(updErr.message);
    return { url, kind: data.kind, path };
  });

export const setStoryCoverFromUrl = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        kind: z.enum(["image", "video"]),
        url: z.string().url().max(2000),
        alt: z.string().trim().max(200).optional(),
        credit: z.string().trim().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    let coverUrl = data.url;
    if (data.kind === "image") {
      const { data: story } = await context.db
        .from("news_stories")
        .select("headline, title, dek, body_md, format_slug")
        .eq("id", data.id)
        .maybeSingle();
      if (!story) throw new Error("Story not found");
      const { finaliseArticlePreviewSource } = await import("./newsroom/cover.server");
      const finalised = await finaliseArticlePreviewSource({
        ownerId: context.userId,
        storyId: data.id,
        source: data.url,
        headline: story.headline?.trim() || story.title,
        standfirst: story.dek,
        articleBody: story.body_md,
        topic: story.format_slug,
        variant: "selected-preview",
      });
      if (!finalised)
        throw new Error(
          "The selected image could not be fitted to the 1600 × 900 article preview.",
        );
      coverUrl = finalised.url;
    }
    const patch =
      data.kind === "image"
        ? {
            cover_image_url: coverUrl,
            cover_video_url: null,
            cover_kind: "image",
            cover_alt: data.alt ?? null,
            cover_credit: data.credit ?? null,
          }
        : {
            cover_video_url: data.url,
            cover_image_url: null,
            cover_kind: "video",
            cover_alt: data.alt ?? null,
            cover_credit: data.credit ?? null,
          };
    const { error } = await context.db
      .from("news_stories")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const clearStoryCover = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const patch = {
      cover_image_url: null,
      cover_video_url: null,
      cover_kind: null,
      cover_alt: null,
      cover_credit: null,
    } as never;
    const { error } = await context.db.from("news_stories").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── Export to other studios ─────────────────────────────────────────────
async function loadStoryForExport(db: any, userId: string, id: string) {
  const { data: story, error } = await db
    .from("news_stories")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!story) throw new Error("Story not found");
  return story;
}

function articlePrompt(story: any): string {
  const parts = [
    story.headline || story.title,
    story.dek || "",
    (story.body_md || "").slice(0, 4000),
  ].filter(Boolean);
  return parts.join("\n\n");
}

export const exportStoryToAudio = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const story = await loadStoryForExport(context.db, context.userId, data.id);
    const title = story.headline || story.title || "News audio";
    const body = (story.body_md || "").trim();
    const wordCount = body.split(/\s+/).filter(Boolean).length;
    const seconds = Math.max(30, Math.min(900, Math.round((wordCount / 150) * 60)));
    const { data: row, error } = await context.db
      .from("audio_projects")
      .insert({
        user_id: context.userId,
        title,
        prompt: articlePrompt(story),
        script: body,
        language: "English",
        tone: "neutral-newsroom",
        target_duration_seconds: seconds,
        status: "draft",
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: (row as any).id };
  });

export const exportStoryToVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const story = await loadStoryForExport(context.db, context.userId, data.id);
    const title = story.headline || story.title || "News video";
    const { data: row, error } = await context.db
      .from("video_projects")
      .insert({
        user_id: context.userId,
        title,
        prompt: articlePrompt(story),
        aspect_ratio: "9:16",
        duration_seconds: 60,
        tone: "neutral-newsroom",
        language: "English",
        source_type: "text",
        status: "draft",
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: (row as any).id };
  });

export const exportStoryToSocial = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const story = await loadStoryForExport(context.db, context.userId, data.id);
    const title = story.headline || story.title || "News story";

    const { socialStyleGuide } = await import("./newsroom/style-guide.server");

    // Ask AI to write a tight social-ready post in canonical Mwenendo voice
    let masterText = "";
    try {
      masterText = await callAI(
        `You write concise, accurate social posts derived from a Mwenendo news article. Keep it under 280 characters where possible, use British English, zero em dashes, no clickbait, no standalone publication credit, and only claim facts established in the article.\n\n${socialStyleGuide}`,
        `Headline: ${title}\nDek: ${story.dek ?? ""}\n\nArticle:\n${(story.body_md || "").slice(0, 4000)}\n\nWrite ONE social post.`,
      );
    } catch {
      masterText = `${title}${story.dek ? `\n\n${story.dek}` : ""}`;
    }
    masterText = await scrubEditorialCopy(masterText);

    const { data: campaign, error: cErr } = await context.db
      .from("social_campaigns")
      .insert({ user_id: context.userId, name: title.slice(0, 180) } as never)
      .select("id")
      .single();
    if (cErr) throw new Error(cErr.message);
    const campaignId = (campaign as any).id as string;

    let linkUrl: string | null = null;
    if (story.published_post_id) {
      const { data: publishedPost } = await context.db
        .from("news_posts")
        .select("slug")
        .eq("id", story.published_post_id)
        .maybeSingle();
      const slug = (publishedPost as { slug?: string | null } | null)?.slug;
      linkUrl = slug ? `/news/${slug}` : null;
    }
    const { data: post, error: pErr } = await context.db
      .from("social_posts")
      .insert({
        user_id: context.userId,
        campaign_id: campaignId,
        master_text: masterText.trim(),
        post_type: "text",
        link_url: linkUrl,
        status: "draft",
      } as never)
      .select("id")
      .single();
    if (pErr) throw new Error(pErr.message);

    return { campaign_id: campaignId, post_id: (post as any).id };
  });

// ─── AI: auto-apply fact-check fixes ──────────────────────────────────────
// When 3+ unsupported/high-risk claims exist, rewrite the whole article.
// Otherwise patch each flagged claim individually while preserving tone.
export const autoFixFactCheck = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select(
        "format_slug, title, headline, body_md, sources_json, fact_check_json, language_style",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    const fc = (story.fact_check_json ?? {}) as {
      claims?: Array<{ claim: string; risk?: string; status?: string; verification?: string }>;
    };
    const flagged = (fc.claims ?? []).filter(
      (c) => c.status === "unsupported" || c.risk === "high" || c.risk === "medium",
    );
    if (flagged.length === 0) {
      return { mode: "noop" as const, body_md: story.body_md ?? "", applied: 0 };
    }
    const mode: "rewrite" | "patch" = flagged.length >= 3 ? "rewrite" : "patch";
    const sys = await buildNewsroomPrompt(
      (mode === "rewrite"
        ? "You are a senior Mwenendo newsroom editor. Rewrite the article to fix every flagged inaccuracy or unsupported claim. Remove or qualify claims that cannot be sourced. Preserve the article's original intent, structure, length, subheadings, hyperlinks, and tone. Output only the corrected markdown body."
        : "You are a senior Mwenendo newsroom editor. Patch the article to correct only the flagged claims. Preserve every other sentence, paragraph break, subheading, and hyperlink. Output only the corrected markdown body.") +
        "\n\nCRITICAL — DO NOT STRIP SOURCES: every existing valid Markdown hyperlink [text](url), in-sentence attribution, named source, and quoted speaker MUST appear in the output. Never link local media outlets and never append a trailing Sources list.",
      story.format_slug,
      "",
      (story as { language_style?: string | null }).language_style,
    );

    const claimsBlock = flagged
      .map(
        (c, i) =>
          `${i + 1}. [${c.risk ?? "medium"}/${c.status ?? "unverified"}] ${c.claim}${c.verification ? ` — note: ${c.verification}` : ""}`,
      )
      .join("\n");
    const fixed = await callAI(
      sys,
      `Headline: ${story.headline ?? story.title}\n\nSources supplied:\n${JSON.stringify(story.sources_json ?? [])}\n\nFlagged claims to fix:\n${claimsBlock}\n\nDraft to ${mode === "rewrite" ? "rewrite" : "patch"}:\n${story.body_md ?? ""}`,
    );
    const cleaned = await scrubEditorialCopy(
      fixed
        .replace(/^```(?:markdown|md)?/i, "")
        .replace(/```$/i, "")
        .trim(),
    );
    const clean = await reviewedBody(cleaned);
    await context.db.from("news_stories").update({ body_md: clean }).eq("id", data.id);
    return { mode, body_md: clean, applied: flagged.length };
  });

// ─── Mwenendo Style Guide compliance check (deterministic) ───────────────────
type CheckLevel = "pass" | "warn" | "fail";
export type StyleCheckItem = { id: string; label: string; level: CheckLevel; detail: string };
export type StyleCheckResult = {
  ok: boolean;
  score: number;
  word_count: number;
  target: { min: number; max: number };
  items: StyleCheckItem[];
};

export const checkStyleCompliance = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ context, data }): Promise<StyleCheckResult> => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("format_slug, title, headline, dek, body_md, sources_json, published_post_id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");

    const { headlineViolations, houseStyleViolations, genericSubheadings } =
      await import("./newsroom/style-guide.server");

    const f = getFormat(story.format_slug);
    const body = (story.body_md ?? "").trim();
    const headline = (story.headline ?? "").trim();
    const dek = (story.dek ?? "").trim();
    const wc = articleWordCount(body);
    const proseParagraphs = proseParagraphCount(body);
    const minWords = Math.max(f.length.min, MIN_ARTICLE_WORDS);

    // Subheadings — Markdown ## (two to four words, catchy, story-specific, every 250–300w)
    const subRegex = /^##\s+(.+?)\s*$/gm;
    const subs: string[] = [];
    for (const m of body.matchAll(subRegex)) subs.push(m[1].trim());
    const badLengthSubs = oversizedSubheadings(body, 4);
    const templateSubs = genericSubheadings(body);
    const unbrokenSections = longUnbrokenSections(body, 350);

    // Inline hyperlinks
    const hyperlinks = [...body.matchAll(/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/g)];
    const sourcesArr = Array.isArray(story.sources_json) ? (story.sources_json as unknown[]) : [];

    // Category — taken from published post when available
    let category: string | null = null;
    if ((story as { published_post_id?: string | null }).published_post_id) {
      const { data: pp } = await context.db
        .from("news_posts")
        .select("category")
        .eq("id", (story as { published_post_id: string }).published_post_id)
        .maybeSingle();
      category = (pp as { category?: string | null } | null)?.category ?? null;
    }

    const items: StyleCheckItem[] = [];
    const push = (id: string, label: string, level: CheckLevel, detail: string) =>
      items.push({ id, label, level, detail });

    // Word count & background context
    if (wc >= minWords && wc <= f.length.max) {
      push(
        "word_count",
        "Word count on target",
        "pass",
        `${wc} / ${minWords}–${f.length.max} words`,
      );
    } else if (wc < minWords) {
      push(
        "word_count",
        "Below word-count minimum",
        "fail",
        `${wc} words, needs ≥ ${minWords} words with verified background and context`,
      );
    } else {
      push(
        "word_count",
        "Above word-count maximum",
        "warn",
        `${wc} words, keep ≤ ${f.length.max}`,
      );
    }
    if (proseParagraphs < MIN_ARTICLE_PARAGRAPHS) {
      push(
        "background_context",
        "Missing background and context",
        "fail",
        `${proseParagraphs} prose paragraph${proseParagraphs === 1 ? "" : "s"}, needs ≥ ${MIN_ARTICLE_PARAGRAPHS} covering lead, attributed evidence, and background context`,
      );
    } else {
      push(
        "background_context",
        "Background and context present",
        "pass",
        `${proseParagraphs} prose paragraphs`,
      );
    }

    // Headline (canonical headlineViolations + length + em dash)
    if (!headline) {
      push("headline", "Headline missing", "fail", "Generate or write a headline.");
    } else {
      const hlViolations = headlineViolations(headline, story.format_slug);
      const hlWords = headline.split(/\s+/).filter(Boolean).length;
      if (hlViolations.length > 0) {
        push("headline", "Headline breaches house style", "fail", hlViolations.join("; "));
      } else if (headline.length > f.headline_max || hlWords < 8 || hlWords > 16) {
        push(
          "headline",
          "Headline length off target",
          "warn",
          `${hlWords} words (${headline.length} chars) · aim 8–16 words, ≤ ${f.headline_max} chars`,
        );
      } else {
        push(
          "headline",
          "Headline compliant",
          "pass",
          `${hlWords} words · ${headline.length} chars`,
        );
      }
    }

    // Dek / Key Highlights + Structure check
    const struct = checkStructure({ excerpt: dek || null, body });
    if (!dek) {
      push(
        "dek",
        "Key Highlights / dek missing",
        "fail",
        "Add up to 3 teaser sentences (12–18 words each).",
      );
    } else if (struct.blocking.some((b) => b.includes("Key Highlight"))) {
      push(
        "dek",
        "Key Highlights off house rules",
        "warn",
        struct.blocking.filter((b) => b.includes("Key Highlight")).join(" "),
      );
    } else {
      push("dek", "Key Highlights compliant", "pass", "Within 12–18 word teaser limits.");
    }

    // Subheadings (at most four words, every 250–300 words, never generic labels)
    const needed = wc > 400 ? Math.max(1, Math.floor(wc / 300) - 1) : 0;
    if (templateSubs.length > 0) {
      push(
        "subheadings",
        "Generic template subheadings found",
        "fail",
        `Replace generic headings with story-specific ones: ${templateSubs.slice(0, 3).join(", ")}`,
      );
    } else if (badLengthSubs.length > 0) {
      push(
        "subheadings",
        "Subheadings exceed four words",
        "warn",
        `Keep subheadings to four words or fewer: ${badLengthSubs.slice(0, 3).join(" · ")}`,
      );
    } else if (subs.length < needed || unbrokenSections > 0) {
      push(
        "subheadings",
        "Add subheadings every 250–300 words",
        wc > 700 ? "fail" : "warn",
        `Found ${subs.length} subheading(s) (${unbrokenSections} unbroken section(s) > 350 words).`,
      );
    } else {
      push(
        "subheadings",
        "Subheadings compliant",
        "pass",
        subs.length
          ? `${subs.length} story-specific subheadings.`
          : `Article is short (${wc} words).`,
      );
    }

    // Intro/Highlights attribution, vague Google News attribution & early visuals
    if (visualBeforeIntroOrPara2(body)) {
      push(
        "layout_order",
        "Visual placed before opening paragraphs",
        "fail",
        "Move tables, charts or infographics after the opening intro and second paragraph.",
      );
    } else if (highlightsCiteSource(dek) || introCitesSource(body)) {
      push(
        "intro_attribution",
        "Source attribution in highlights or intro",
        "warn",
        "Keep Key Highlights and paragraph 1 free of source attribution; begin citing from paragraph 2 onward.",
      );
    } else {
      const vague = vagueSourceAttributions(body);
      if (vague.length > 0) {
        push(
          "vague_sources",
          "Vague source attribution found",
          "fail",
          `Replace vague attribution (${vague.slice(0, 2).join(", ")}) with the exact original publication or official source.`,
        );
      }
    }

    // House style, currency, intro cleanliness & banned phrases
    const styleIssues = houseStyleViolations(body);
    const holdingIssues = struct.holding;
    if (
      styleIssues.length > 0 ||
      body.includes("—") ||
      headline.includes("—") ||
      dek.includes("—")
    ) {
      const combined = Array.from(
        new Set([
          ...styleIssues,
          ...(body.includes("—") || headline.includes("—") || dek.includes("—") ? ["em dash"] : []),
        ]),
      );
      push("house_style", "House style violations", "fail", combined.join("; "));
    } else if (holdingIssues.length > 0) {
      push("house_style", "Structure / currency checks", "warn", holdingIssues.join(" "));
    } else {
      push(
        "house_style",
        "House style compliant",
        "pass",
        "No banned phrases, em dashes, or AI clichés.",
      );
    }

    // Sources — strict formats require ≥2; opinion-style formats only warn.
    const STRICT_SOURCE_FORMATS = new Set([
      "breaking-news",
      "news-story",
      "feature-story",
      "analysis",
      "explainer",
      "fact-check",
      "investigative",
      "profile",
      "interview",
    ]);
    const isStrict = STRICT_SOURCE_FORMATS.has(story.format_slug);
    const lowSeverity: CheckLevel = isStrict ? "fail" : "warn";
    const strictNote = isStrict
      ? ` ${f.title} is a strict format and cannot publish without ≥ 2 credible sources.`
      : "";
    if (sourcesArr.length >= 2)
      push("sources", "Sources attached", "pass", `${sourcesArr.length} sources on record.`);
    else if (sourcesArr.length === 1)
      push(
        "sources",
        "Only one source attached",
        lowSeverity,
        `Add at least one more credible source.${strictNote}`,
      );
    else
      push(
        "sources",
        "No sources attached",
        lowSeverity,
        `Attach ≥ 2 credible source URLs in the Plan or Produce page.${strictNote}`,
      );

    // Hyperlinks
    if (hyperlinks.length >= 2)
      push("hyperlinks", "Inline hyperlinks present", "pass", `${hyperlinks.length} inline links.`);
    else if (hyperlinks.length === 1)
      push(
        "hyperlinks",
        "Only one inline hyperlink",
        "warn",
        "Add at least one more inline citation or internal Mwenendo link.",
      );
    else
      push(
        "hyperlinks",
        "No inline hyperlinks",
        "fail",
        "Add ≥ 2 inline Markdown hyperlinks to primary sources and Mwenendo coverage.",
      );

    // Category (6 official Mwenendo pillars)
    if (category && (PILLAR_SLUGS as readonly string[]).includes(category))
      push("category", "Pillar category assigned", "pass", category);
    else if (category)
      push(
        "category",
        "Category outside 6 Mwenendo pillars",
        "warn",
        `"${category}" must map to one of the 6 pillars.`,
      );
    else push("category", "Category not yet set", "warn", "Pick a pillar category on Publish.");

    // Formatting — zero em dash, no code fences, no bare URLs, no trailing Sources block
    const fmtIssues: string[] = [];
    if (/```/.test(body)) fmtIssues.push("stray code fences");
    if (/(?:^|\s)(https?:\/\/[^\s)]+)/m.test(body.replace(/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/g, "")))
      fmtIssues.push("bare URLs (use [text](url))");
    if (/[“”]/.test(body) && /["]/.test(body)) fmtIssues.push("mixed smart/straight quotes");
    if (/^#{1,3}\s*(?:sources|references|citations|in\s+summary)\b/im.test(body))
      fmtIssues.push("standalone Sources/Summary section in body");
    if (fmtIssues.length === 0)
      push("formatting", "Formatting clean", "pass", "Markdown and layout pass clean.");
    else push("formatting", "Formatting issues", "warn", fmtIssues.join(" · "));

    const fails = items.filter((i) => i.level === "fail").length;
    const warns = items.filter((i) => i.level === "warn").length;
    const score = Math.max(0, 100 - fails * 18 - warns * 6);
    return {
      ok: fails === 0,
      score,
      word_count: wc,
      target: { min: f.length.min, max: f.length.max },
      items,
    };
  });
