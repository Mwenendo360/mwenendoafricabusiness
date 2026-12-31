// Opinion & Editorial topic discovery.
//
// Opinion, Editorial and Commentary writers should start from an idea, not from
// a new research task. These functions mine Mwenendo's own published journalism
// for topics worth arguing about, rank published stories by commentary
// potential, and turn a chosen topic or story set into an angle plus outline.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { GEMINI_MODELS, geminiJson } from "@/lib/gemini/server";
import { getFormat, getFormatGuidance } from "@/lib/news-formats";

const OPINION_FORMATS = new Set(["opinion", "editorial", "commentary"]);

export function isOpinionFormat(slug: string | null | undefined): boolean {
  return !!slug && OPINION_FORMATS.has(slug);
}

async function callAIJson<T>(system: string, user: string): Promise<T> {
  return geminiJson<T>({
    model: GEMINI_MODELS.lite,
    taskName: "opinion_topics",
    routine: true,
    system: `${system}\n\nReturn ONLY valid JSON. No prose. No fences.`,
    user,
  });
}

const OPINION_RULES = [
  "Mwenendo is an independent Kenya and Africa business publication covering money, markets, economy, companies and wealth.",
  "The factual foundation is Mwenendo's own published reporting. Never invent facts, figures, quotes or events.",
  "Keep reported facts separate from argument: reported facts come from the linked Mwenendo stories, the argument belongs to the writer.",
  "Never open a headline, topic or angle with Why, How, What, When, Where, Who or Which, and never end one with a question mark. Write declarative, active lines.",
  "Never use an em dash. Use a comma, colon, semicolon, full stop or parentheses.",
  "Never label the headline. Do not begin with 'Mwenendo Opinion', 'Opinion:', 'Editorial:', 'Commentary:' or any similar prefix. Open on a strong phrase or statement that carries the argument itself.",
  "Mwenendo opinion is hard hitting and thought provoking, never a polite summary of the news. Take a side, name who is responsible, say who benefits and who pays, and answer the strongest objection.",
  "Be creative with the framing: a sharp contrast, a broken promise, a number nobody wants to defend, a test the reader can hold power to. Never a bland topic label.",
  "Plain English. No hype, no corporate jargon, no generic AI phrasing, no 'Imagine' openings, no fence-sitting, no 'only time will tell' endings.",
].join("\n");

type PostLite = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  category: string;
  subsection: string | null;
  tags: string[];
  published_at: string | null;
  content_type: string;
};

const POST_COLUMNS =
  "id, slug, title, excerpt, category, subsection, tags, published_at, content_type";

/** How ripe a published story is for commentary, criticism or an editorial argument. */
function commentaryScore(p: PostLite): { score: number; reason: string } {
  const hay = `${p.title} ${p.excerpt ?? ""} ${(p.tags ?? []).join(" ")}`.toLowerCase();
  const reasons: string[] = [];
  let score = 0;

  const buckets: Array<[RegExp, number, string]> = [
    [
      /\b(policy|bill|law|regulat|ruling|court|parliament|treasury|budget|tax|levy)\b/,
      26,
      "policy decision in play",
    ],
    [
      /\b(cbk|central bank|imf|world bank|kra|capital markets|authority|ministry)\b/,
      20,
      "institutional decision",
    ],
    [
      /\b(billion|million|shilling|ksh|percent|%|inflation|rate|debt|deficit)\b/,
      16,
      "contested numbers",
    ],
    [
      /\b(profit|loss|layoff|merger|acquisition|listing|ipo|delist|collapse|scandal|probe|audit)\b/,
      18,
      "corporate move worth judging",
    ],
    [
      /\b(wage|jobs|cost of living|fuel|electricity|food|housing|health|school)\b/,
      15,
      "direct household impact",
    ],
    [
      /\b(plan|proposal|target|forecast|pledge|promise|deadline)\b/,
      12,
      "a promise that can be tested",
    ],
  ];
  for (const [re, pts, why] of buckets) {
    if (re.test(hay)) {
      score += pts;
      reasons.push(why);
    }
  }

  if (/^(africa|money|economy)/.test(p.category?.toLowerCase() ?? "")) score += 10;
  if (["analysis", "explainer", "investigative"].includes(p.content_type)) score += 8;

  const ts = p.published_at ? Date.parse(p.published_at) : NaN;
  if (Number.isFinite(ts)) {
    const days = (Date.now() - ts) / 86_400_000;
    if (days <= 3) score += 18;
    else if (days <= 10) score += 12;
    else if (days <= 30) score += 6;
  }

  return { score, reason: reasons.slice(0, 2).join(", ") || "recent Mwenendo coverage" };
}

async function loadRecentPosts(
  db: { from: (t: string) => any },
  days: number,
  limit: number,
): Promise<PostLite[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data } = await db
    .from("news_posts")
    .select(POST_COLUMNS)
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as PostLite[]).filter((p) => p.slug && p.title);
}

export type OpinionTopic = {
  topic: string;
  angle: string;
  why_now: string;
  key_argument: string;
  articles: Array<{ id: string; title: string; slug: string }>;
};

/** Suggest opinion / editorial topics drawn from Mwenendo's recent coverage. */
export const suggestOpinionTopics = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format_slug: z.string().min(1).max(60),
        count: z.number().int().min(3).max(8).default(6),
      })
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<{ topics: OpinionTopic[] }> => {
    const posts = await loadRecentPosts(context.db, 45, 120);
    if (posts.length === 0) return { topics: [] };

    const byId = new Map(posts.map((p) => [p.id, p]));
    const digest = posts
      .slice(0, 70)
      .map((p) =>
        `- [${p.id}] ${p.title} (${p.category}${p.subsection ? `/${p.subsection}` : ""}, ${
          p.published_at?.slice(0, 10) ?? "undated"
        })${p.excerpt ? ` — ${p.excerpt.slice(0, 160)}` : ""}`.replace(/—/g, ":"),
      )
      .join("\n");

    const format = getFormat(data.format_slug);
    const sys = [
      `You are the ${format.title.toLowerCase()} editor of Mwenendo, picking what the publication should argue about next.`,
      OPINION_RULES,
      getFormatGuidance(data.format_slug),
    ].join("\n\n");

    const json = await callAIJson<{
      topics: Array<Omit<OpinionTopic, "articles"> & { article_ids?: string[] }>;
    }>(
      sys,
      [
        "Recent Mwenendo coverage (id in brackets):",
        digest,
        "",
        `Propose ${data.count} distinct ${format.title.toLowerCase()} topics. Favour recurring themes, unresolved decisions, contested numbers, broken promises and issues where Mwenendo has enough reporting to stand on. Each topic must have a side worth taking and someone who will disagree with it.`,
        'JSON: { "topics": [{ "topic": short declarative topic line, "angle": the position or reading to take in one sentence, "why_now": why it is worth discussing right now, "key_argument": the core argument or question to explore, "article_ids": [ids of the Mwenendo stories it rests on] }] }',
      ].join("\n"),
    );

    const topics: OpinionTopic[] = (json.topics ?? [])
      .slice(0, data.count)
      .map((t) => ({
        topic: String(t.topic ?? "").trim(),
        angle: String(t.angle ?? "").trim(),
        why_now: String(t.why_now ?? "").trim(),
        key_argument: String(t.key_argument ?? "").trim(),
        articles: (t.article_ids ?? [])
          .map((id) => byId.get(String(id)))
          .filter((p): p is PostLite => !!p)
          .slice(0, 4)
          .map((p) => ({ id: p.id, title: p.title, slug: p.slug })),
      }))
      .filter((t) => t.topic && t.angle);

    return { topics };
  });

/** Published Mwenendo stories ranked by how much commentary they can carry. */
export const listCommentaryCandidates = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        query: z.string().trim().max(120).default(""),
        limit: z.number().int().min(5).max(40).default(15),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const posts = await loadRecentPosts(context.db, 120, 200);
    const q = data.query.toLowerCase();
    const filtered = q
      ? posts.filter((p) =>
          `${p.title} ${p.excerpt ?? ""} ${p.category} ${(p.tags ?? []).join(" ")}`
            .toLowerCase()
            .includes(q),
        )
      : posts;

    const ranked = filtered
      .map((p) => ({ post: p, ...commentaryScore(p) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, data.limit)
      .map(({ post, score, reason }) => ({
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        category: post.category,
        published_at: post.published_at,
        score,
        reason,
      }));

    return { articles: ranked };
  });

const angleInputSchema = {
  topic: z.string().trim().max(300).default(""),
  angle: z.string().trim().max(600).default(""),
  key_argument: z.string().trim().max(800).default(""),
  post_ids: z.array(z.string().uuid()).max(6).default([]),
};

type AngleInput = { topic: string; angle: string; key_argument: string; post_ids: string[] };
type StoryRowLite = {
  id: string;
  format_slug: string;
  title: string;
  planning_json: unknown;
  sources_json: unknown;
};

type AngleResult = {
  title: string;
  planning: { angle: string; outline: string[]; brief: string };
  sources_added: number;
};

/**
 * Shared core: build the angle, outline and brief from a topic and/or
 * published Mwenendo stories. Pure computation, no database writes.
 */
async function computeOpinionAngle(
  db: { from: (t: string) => any },
  formatSlug: string,
  data: AngleInput,
): Promise<{ title: string; angle: string; outline: string[]; brief: string; posts: PostLite[] }> {
  let posts: PostLite[] = [];
  if (data.post_ids.length > 0) {
    const { data: rows } = await db
      .from("news_posts")
      .select(POST_COLUMNS)
      .in("id", data.post_ids);
    posts = (rows ?? []) as PostLite[];
  }

  const format = getFormat(formatSlug);
  const foundation = posts.length
    ? posts
        .map(
          (p) =>
            `- "${p.title}" (${p.category}, ${p.published_at?.slice(0, 10) ?? "undated"})${p.excerpt ? `: ${p.excerpt.slice(0, 220)}` : ""}`,
        )
        .join("\n")
    : "(no linked articles: rely on the topic line only and flag anything that still needs checking)";

  const sys = [
    `You are the ${format.title.toLowerCase()} editor of Mwenendo, commissioning a piece.`,
    OPINION_RULES,
    getFormatGuidance(formatSlug),
  ].join("\n\n");

  const json = await callAIJson<{
    headline: string;
    angle: string;
    outline: string[];
    brief: string;
  }>(
    sys,
    [
      data.topic ? `Topic: ${data.topic}` : "",
      data.angle ? `Proposed angle: ${data.angle}` : "",
      data.key_argument ? `Key argument to explore: ${data.key_argument}` : "",
      "",
      "Mwenendo reporting this piece rests on:",
      foundation,
      "",
      'Return JSON: { "headline": strong declarative working headline under 80 characters opening on a forceful phrase or statement, never on a label such as "Opinion" or "Mwenendo Opinion", "angle": the position in one sentence, "outline": [5 to 7 ordered section lines following the format structure], "brief": 4 to 6 newline separated notes covering the argument, the strongest counterargument, the evidence already in the Mwenendo reporting, and anything that still needs verification }',
    ]
      .filter(Boolean)
      .join("\n"),
  );

  const outline = (json.outline ?? []).map((s) => String(s).trim()).filter(Boolean);
  const { stripLabelPrefix } = await import("./style-guide.server");
  const title =
    stripLabelPrefix(String(json.headline ?? "").trim()) ||
    stripLabelPrefix(data.topic) ||
    `Untitled ${format.title.toLowerCase()}`;

  return {
    title: title.slice(0, 200),
    angle: String(json.angle ?? data.angle ?? "").trim(),
    outline: outline.length ? outline : format.structure,
    brief: [
      data.topic ? `Topic: ${data.topic}` : "",
      String(json.brief ?? "").trim(),
      posts.length
        ? `Mwenendo reporting used as the factual foundation:\n${posts.map((p) => `- ${p.title} (/news/${p.slug})`).join("\n")}`
        : "",
      "Keep reported facts (from the Mwenendo stories above) clearly separate from the argument and opinion.",
    ]
      .filter(Boolean)
      .join("\n\n"),
    posts,
  };
}

/** Build angle + outline and save them onto an existing story (manual plan page). */
async function buildAndSaveOpinionAngle(
  db: { from: (t: string) => any },
  story: StoryRowLite,
  data: AngleInput,
): Promise<AngleResult> {
  const computed = await computeOpinionAngle(db, story.format_slug, data);
  const prevPlanning = (story.planning_json as Record<string, unknown> | null) ?? {};
  const planning_json = {
    ...prevPlanning,
    angle: computed.angle,
    outline: computed.outline,
    brief: computed.brief,
  };

  const prevSources = Array.isArray(story.sources_json) ? (story.sources_json as any[]) : [];
  const seen = new Set(
    prevSources.map((s) => (typeof s === "string" ? s : s?.url)).filter(Boolean),
  );
  const added = computed.posts
    .map((p) => ({
      url: `https://mwenendoafrica.business/${p.slug}`,
      title: p.title,
      source: "Mwenendo",
      domain: "mwenendoafrica.business",
      snippet: p.excerpt ?? "",
      kind: "mwenendo" as const,
    }))
    .filter((s) => !seen.has(s.url));

  const { stripLabelPrefix } = await import("./style-guide.server");
  const title = computed.title || stripLabelPrefix(story.title) || story.title;

  const { error } = await db
    .from("news_stories")
    .update({
      title: title.slice(0, 200),
      planning_json: planning_json as never,
      sources_json: [...prevSources, ...added] as never,
    } as never)
    .eq("id", story.id);
  if (error) throw new Error(error.message);

  return {
    title,
    planning: {
      angle: String(planning_json.angle ?? ""),
      outline: Array.isArray(planning_json.outline) ? (planning_json.outline as string[]) : [],
      brief: String(planning_json.brief ?? ""),
    },
    sources_added: added.length,
  };
}

/**
 * Turn a chosen topic or a set of published stories into a proposed angle plus
 * outline, saved into the story brief with the Mwenendo articles attached as
 * the factual foundation.
 */
export const applyOpinionAngle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ story_id: z.string().uuid(), ...angleInputSchema }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: story } = await context.db
      .from("news_stories")
      .select("id, format_slug, title, planning_json, sources_json")
      .eq("id", data.story_id)
      .maybeSingle();
    if (!story) throw new Error("Story not found");
    return buildAndSaveOpinionAngle(context.db, story as StoryRowLite, data);
  });

/**
 * Idea-first intake: commission a new Opinion / Editorial / Commentary piece
 * from a chosen topic or published Mwenendo articles. The idea enters the
 * AUTOMATED DESK like every other lead: Write, Verification, then editorial
 * review and publishing. The selected Mwenendo articles travel with the lead
 * as the factual foundation; the Manual Desk is never the default.
 */
export const commissionOpinionLead = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format_slug: z.string().min(1).max(60),
        ...angleInputSchema,
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    if (!isOpinionFormat(data.format_slug)) throw new Error("Not an opinion format");
    const format = getFormat(data.format_slug);

    const computed = await computeOpinionAngle(context.db, format.slug, data);

    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { clusterKeyFor } = await import("./ai.server");
    const { fingerprint } = await import("./dedupe");
    const { loadSettings, processLead } = await import("./pipeline.server");
    const settings = await loadSettings();

    const signals = [
      ...computed.posts.map((p) => ({
        kind: "opinion_foundation",
        title: p.title,
        url: `https://mwenendoafrica.business/${p.slug}`,
        source: "Mwenendo",
        snippet: p.excerpt ?? "",
        primary_source: true,
      })),
      {
        kind: "opinion_plan",
        outline: computed.outline,
        brief: computed.brief.slice(0, 1500),
        key_argument: data.key_argument,
      },
    ];

    const { data: lead, error } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKeyFor(`${computed.title} ${computed.angle}`),
        title: computed.title.slice(0, 220),
        url: computed.posts[0] ? `https://mwenendoafrica.business/${computed.posts[0].slug}` : null,
        domain: computed.posts.length ? "mwenendoafrica.business" : null,
        source_tier: 1,
        topic: (data.topic || computed.title).slice(0, 200),
        region: null,
        format_slug: format.slug,
        content_type: "opinion",
        summary: computed.brief.slice(0, 1200),
        angle: (computed.angle || data.angle || data.topic).slice(0, 500),
        status: "shortlisted",
        priority: 9,
        confidence: 70,
        // Commissioned at the desk: straight into the automated pipeline.
        needs_review: false,
        review_hold_until: null,
        risk_flags: [] as never,
        origin: "opinion-desk",
        title_fingerprint: fingerprint(`${computed.title} ${computed.angle}`),
        signals: signals as never,
      } as never)
      .select("*")
      .maybeSingle();

    if (error || !lead) throw new Error(error?.message ?? "Could not create the lead");

    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: (lead as { id: string }).id,
      stage: "discovery",
      level: "info",
      message: `Opinion desk commission (${format.title}) — sent to the Automated Desk for writing and verification`,
      payload: {
        format: format.slug,
        topic: data.topic || null,
        angle: computed.angle || null,
        foundation_articles: computed.posts.map((p) => p.slug),
      } as never,
    } as never);

    let status = "queued";
    try {
      const res = await processLead(lead as never, settings.config);
      status = (res as { outcome?: string })?.outcome ?? "processed";
    } catch (e) {
      // Never lose the lead: the next cycle picks it up from where it stopped.
      status = "processing_deferred";
      await firestoreAdmin
        .from("newsroom_leads")
        .update({ last_error: e instanceof Error ? e.message : String(e) } as never)
        .eq("id", (lead as { id: string }).id);
    }

    return {
      lead_id: (lead as { id: string }).id,
      title: computed.title,
      status,
      planning: {
        angle: computed.angle,
        outline: computed.outline,
        brief: computed.brief,
      },
      sources_added: computed.posts.length,
    };
  });
