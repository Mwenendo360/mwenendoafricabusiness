// ─────────────────────────────────────────────────────────────────────────────
// EVERGREEN CONTENT ENGINE
//
// Replaces the Daily News Roundup. Instead of summarising the day's news, the
// engine reads the strongest current stories and asks a different question:
//
//   "What durable, useful article can we build from this story that will still
//    be worth reading long after the news cycle has moved on?"
//
// Flow: top stories → heuristic prefilter → opportunity scoring → angle
// generation → angle selection → commissioned lead (the existing research,
// fact-check, consistency and publishing pipeline does the rest).
//
// Cost discipline: deterministic heuristics do the cheap filtering, and a
// single structured AI call per candidate batch does the editorial judgement.
// ─────────────────────────────────────────────────────────────────────────────

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJsonOptional, clusterKeyFor } from "./ai.server";
import { EVERGREEN_FORMATS, NEWSROOM_TOPICS, type NewsroomConfig } from "./config";
import { fingerprint } from "./dedupe";
import { discoverTopStories, type TopStory } from "./top-stories.server";

export type EvergreenStage =
  | "detected"
  | "scored"
  | "commissioned"
  | "researching"
  | "writing"
  | "awaiting_approval"
  | "published"
  | "rejected";

export type EvergreenAngle = {
  headline: string;
  format: string;
  rationale: string;
  reader_value: string;
  score: number;
};

export type EvergreenOpportunity = {
  id: string;
  created_at: string;
  cluster_key: string;
  source_title: string;
  source_url: string | null;
  source_domain: string | null;
  source_count: number;
  topic: string;
  region: string;
  opportunity_score: number;
  score_breakdown: Record<string, number>;
  angles: EvergreenAngle[];
  selected_angle: Partial<EvergreenAngle>;
  headline: string | null;
  format_slug: string;
  shelf_life: string;
  seo: Record<string, unknown>;
  visuals: string[];
  internal_links: string[];
  research_brief: string | null;
  stage: EvergreenStage;
  quality_score: number | null;
  lead_id: string | null;
  post_id: string | null;
  freshness: string;
  review_due_at: string | null;
  reason: string | null;
};

export const EVERGREEN_ARTICLE_FORMATS = [
  { value: "explainer", label: "Explainer", content_type: "explainer" },
  { value: "deep-explainer", label: "Deep explainer", content_type: "explainer" },
  { value: "backgrounder", label: "Backgrounder", content_type: "explainer" },
  { value: "guide", label: "Guide", content_type: "explainer" },
  { value: "myth-vs-fact", label: "Myth vs fact", content_type: "explainer" },
  { value: "how-it-works", label: "How it works", content_type: "explainer" },
  { value: "history", label: "History", content_type: "explainer" },
  { value: "context", label: "Context", content_type: "explainer" },
  { value: "data-feature", label: "Data-led feature", content_type: "analysis" },
  { value: "comparison", label: "Comparative", content_type: "analysis" },
  { value: "future-analysis", label: "What happens next", content_type: "analysis" },
  { value: "faq", label: "FAQ", content_type: "explainer" },
  { value: "problem-solution", label: "Problem and solution", content_type: "analysis" },
] as const;

const FORMAT_VALUES = EVERGREEN_ARTICLE_FORMATS.map((f) => f.value);

export const SHELF_LIVES = [
  { value: "long_term", label: "Long-term evergreen (2+ years)", months: 30 },
  { value: "evergreen", label: "Evergreen (12–24 months)", months: 18 },
  { value: "seasonal", label: "Seasonal evergreen (3–12 months)", months: 8 },
  { value: "short", label: "Short evergreen (1–3 months)", months: 2 },
] as const;

export const DEFAULT_OPPORTUNITY_THRESHOLD = 75;
export const DEFAULT_QUALITY_THRESHOLD = 85;

// ── Heuristic prefilter (free) ───────────────────────────────────────────────

const EXPLAINER_SIGNALS =
  /\b(policy|bill|law|act|regulation|tax|levy|budget|inflation|shilling|debt|loan|imf|world bank|court|constitution|ruling|reform|framework|launch|ai|technology|energy|fuel|climate|drought|flood|health|hospital|vaccine|university|exam|curriculum|funding|market|bank|listing|merger|startup|census|report|data|statistics)\b/i;
const LOCAL_SIGNALS = /\b(kenya|kenyan|nairobi|mombasa|kisumu|east africa|african union|africa)\b/i;
const EPHEMERAL_SIGNALS =
  /\b(match|fixture|scoreline|full time|transfer rumour|weather forecast|obituary|red carpet|gossip|celebrity split)\b/i;

// Bread-and-butter subjects that touch an ordinary citizen's daily life.
const CITIZEN_UTILITY_SIGNALS =
  /\b(tax|levy|paye|vat|nhif|sha\b|shif|nssf|helb|fees|school fees|rent|landlord|tenant|electricity|token|kplc|fuel price|food price|unga|matatu|fare|licence|license|permit|id card|passport|birth certificate|title deed|land|pension|salary|wage|job|hiring|loan|mobile money|m-pesa|hospital|clinic|medicine|insurance|police|court|rights|consumer|water|sacco|chama|small business|boda)\b/i;
// Insider / abstract subjects an ordinary reader cannot use.
const INSIDER_SIGNALS =
  /\b(geopolitic|diplomat|multilateral|bilateral|communiqu|think tank|doctrine|strategic posture|governance framework|stakeholder engagement|memorandum of understanding|summit declaration|methodology|index methodology|econometric)\b/i;

const TOPIC_WEIGHTS: Record<string, number> = {
  politics: 10,
  business: 10,
  finance: 9,
  technology: 10,
  education: 9,
  health: 9,
  climate: 9,
  science: 8,
  world: 7,
  sports: 3,
  entertainment: 3,
};

function guessTopic(text: string): string {
  const t = text.toLowerCase();
  const table: Array<[string, RegExp]> = [
    [
      "politics",
      /\b(parliament|senate|president|governor|mp\b|cabinet|election|constitution|county)\b/,
    ],
    [
      "finance",
      /\b(shilling|inflation|central bank|interest rate|treasury|bond|debt|tax|budget)\b/,
    ],
    ["business", /\b(company|firm|market|investor|merger|startup|profit|revenue|listing|trade)\b/],
    [
      "technology",
      /\b(ai\b|artificial intelligence|software|app\b|internet|digital|data centre|telco|fintech)\b/,
    ],
    ["health", /\b(hospital|disease|health|vaccine|doctor|nhif|sha\b|outbreak|mental health)\b/],
    ["education", /\b(school|university|student|exam|curriculum|kcse|hels?b|teacher)\b/],
    ["climate", /\b(climate|drought|flood|carbon|emission|conservation|wildlife|environment)\b/],
    ["science", /\b(research|study|scientist|space|satellite|laboratory)\b/],
    ["sports", /\b(match|league|olympic|athlete|marathon|football)\b/],
    ["entertainment", /\b(film|music|artist|album|festival|actor)\b/],
  ];
  for (const [topic, re] of table) if (re.test(t)) return topic;
  return "world";
}

function guessRegion(text: string, domain: string): string {
  if (/\.ke\b|\bkenya|nairobi/i.test(`${text} ${domain}`)) return "KE";
  if (/africa|\.ug|\.tz|\.rw|\.za|\.ng/i.test(`${text} ${domain}`)) return "AF";
  return "WORLD";
}

/** Cheap 0-100 signal used to shortlist stories before spending an AI call. */
export function heuristicOpportunity(story: TopStory): {
  score: number;
  topic: string;
  region: string;
} {
  const text = `${story.headline} ${story.snippet ?? ""}`;
  const topic = guessTopic(text);
  const region = guessRegion(text, story.domain ?? "");
  let score = 30;
  score += Math.min(20, (TOPIC_WEIGHTS[topic] ?? 5) * 2);
  if (EXPLAINER_SIGNALS.test(text)) score += 18;
  if (LOCAL_SIGNALS.test(text)) score += 12;
  if (region === "KE") score += 8;
  if (CITIZEN_UTILITY_SIGNALS.test(text)) score += 15;
  if (INSIDER_SIGNALS.test(text)) score -= 18;
  score += Math.min(12, Math.max(0, (story.source_count ?? 1) - 1) * 4);
  score += Math.round(Math.min(10, (story.score ?? 0) / 10));
  if (EPHEMERAL_SIGNALS.test(text)) score -= 30;
  if ((story.headline ?? "").length < 25) score -= 10;
  return { score: Math.max(0, Math.min(100, score)), topic, region };
}

// ── Persistence helpers ──────────────────────────────────────────────────────

async function knownClusterKeys(): Promise<Set<string>> {
  const { data } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select("cluster_key")
    .order("created_at", { ascending: false })
    .limit(400);
  return new Set(((data ?? []) as Array<{ cluster_key: string }>).map((r) => r.cluster_key));
}

async function recentPublishedTitles(): Promise<string[]> {
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("title")
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(60);
  return ((data ?? []) as Array<{ title: string }>).map((p) => p.title).filter(Boolean);
}

function shelfMonths(v: string): number {
  return SHELF_LIVES.find((s) => s.value === v)?.months ?? 18;
}

// ── Stage 1-5: analysis, scoring, angles ─────────────────────────────────────

type Judged = {
  index: number;
  opportunity_score: number;
  scores: Record<string, number>;
  topic: string;
  region: string;
  shelf_life: string;
  angles: EvergreenAngle[];
  selected_headline: string;
  selected_format: string;
  research_brief: string;
  seo: {
    primary_keyword: string;
    secondary_keywords: string[];
    search_intent: string;
    meta_title: string;
    meta_description: string;
    slug: string;
    related_questions: string[];
  };
  visuals: string[];
  internal_links: string[];
  reason: string;
};

async function judgeCandidates(candidates: TopStory[], avoid: string[]): Promise<Judged[]> {
  const res = await aiJsonOptional<{ items: Judged[] }>({
    name: "emit_evergreen_opportunities",
    complex: true,
    essential: true,
    cacheable: true,
    dedupeKey: `evergreen-opp:${fingerprint(candidates.map((c) => c.headline).join("|"))}`,
    cacheTtlMinutes: 240,
    temperature: 0.7,
    system: `You are the Mwenendo evergreen commissioning editor. For each supplied CURRENT story you decide whether Mwenendo should build a durable, explanatory article from it, and if so exactly which article.

Audience rule (overrides everything else): Mwenendo is a business publication writing for ordinary people, not specialists, with young Kenyans a priority. Commission only pieces a common reader can act on or genuinely understand about their money, work and the economy: prices and the cost of living, saving and investing, loans and credit, M-Pesa and banking, taxes, salaries and careers, side hustles and small business, AI and jobs, markets, consumer choices. Reject abstract, academic, diplomatic-insider or sector-insider subjects that do not translate into practical financial value.

Turn news into durable knowledge. "Kenya raises fuel prices" becomes "Why fuel prices change in Kenya and where your money goes". "Interest rates fall" becomes "How interest rates affect your loans, savings and investments". "An AI model launches" becomes "How AI is changing the jobs young Africans are training for".

Principles:
- Do not summarise or rewrite the news story. The story is only the hook. The value comes from explanation, evidence, history, mechanism, comparison and consequences.
- Evergreen means structurally durable but anchored to something that matters right now. Reject generic pieces that could have been written at any time.
- Localise hard: Kenyan relevance first, then African, then global developments that affect Kenya or Africa. Where a global story is the hook, the commissioned angle must answer "what does this mean for a Kenyan reader".
- Keep it simple: the commissioned headline and angle must be understandable by a non-expert in one read. No jargon, no generalised themes, no vague "what X means for Y" framings without a concrete citizen stake.
- Prefer topics with broad appeal across the general public over niche subjects. Score reader usefulness and public interest highest when weighing opportunities.
- Never invent facts, statistics, quotes or sources. You are commissioning, not writing.

Score each story 0-100 (opportunity_score) as a weighted judgement of: current relevance, long-term relevance, public interest, educational value, explainer potential, search potential, availability of credible evidence, originality potential, Kenyan/African relevance, reader usefulness. Return each of those ten as a 0-10 sub-score in "scores".

Generate 3 to 5 genuinely different angles. Score each angle 0-100 on reader value plus originality plus search potential plus long-term relevance, then set selected_headline and selected_format to the best one. Do not default to the obvious headline of the source story.

selected_format must be one of: ${FORMAT_VALUES.join(", ")}. Choose the format that suits the subject, not a house template.
topic must be one of: ${NEWSROOM_TOPICS.join(", ")}. region is KE, AF or WORLD.
shelf_life is one of: long_term, evergreen, seasonal, short.
research_brief: 60-120 words telling the reporter which primary sources, official statistics, laws, reports and historical records to consult, and which claims must be verified before writing.
Headlines: British English, sentence case, 8-16 words, curiosity without clickbait, no long dashes.
seo: one primary keyword, 3-6 secondary keywords, the search intent, a meta title under 60 characters, a meta description under 155 characters, a URL slug and 3-5 related questions readers actually ask.
visuals: 2-5 concrete visual recommendations (chart, timeline, map, comparison table, process diagram) that would genuinely aid understanding.
internal_links: 2-5 Mwenendo subject areas this article should link to.
reason: one sentence explaining the editorial judgement.`,
    user: `CANDIDATE STORIES:
${candidates
  .map(
    (c, i) =>
      `[${i}] ${c.headline}\nOutlet: ${c.source} (${c.domain}) · carried by ${c.source_count} outlet(s)\n${(c.snippet ?? "").slice(0, 500)}`,
  )
  .join("\n\n")}

ALREADY PUBLISHED BY Mwenendo (do not repeat these subjects):
${avoid
  .slice(0, 40)
  .map((t) => `- ${t}`)
  .join("\n")}`,
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              index: { type: "number" },
              opportunity_score: { type: "number" },
              scores: {
                type: "object",
                properties: {
                  current_relevance: { type: "number" },
                  long_term_relevance: { type: "number" },
                  public_interest: { type: "number" },
                  educational_value: { type: "number" },
                  explainer_potential: { type: "number" },
                  search_potential: { type: "number" },
                  evidence_availability: { type: "number" },
                  originality: { type: "number" },
                  local_relevance: { type: "number" },
                  reader_usefulness: { type: "number" },
                },
                required: [
                  "current_relevance",
                  "long_term_relevance",
                  "public_interest",
                  "educational_value",
                  "explainer_potential",
                  "search_potential",
                  "evidence_availability",
                  "originality",
                  "local_relevance",
                  "reader_usefulness",
                ],
                additionalProperties: false,
              },
              topic: { type: "string" },
              region: { type: "string" },
              shelf_life: { type: "string" },
              angles: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    headline: { type: "string" },
                    format: { type: "string" },
                    rationale: { type: "string" },
                    reader_value: { type: "string" },
                    score: { type: "number" },
                  },
                  required: ["headline", "format", "rationale", "reader_value", "score"],
                  additionalProperties: false,
                },
              },
              selected_headline: { type: "string" },
              selected_format: { type: "string" },
              research_brief: { type: "string" },
              seo: {
                type: "object",
                properties: {
                  primary_keyword: { type: "string" },
                  secondary_keywords: { type: "array", items: { type: "string" } },
                  search_intent: { type: "string" },
                  meta_title: { type: "string" },
                  meta_description: { type: "string" },
                  slug: { type: "string" },
                  related_questions: { type: "array", items: { type: "string" } },
                },
                required: [
                  "primary_keyword",
                  "secondary_keywords",
                  "search_intent",
                  "meta_title",
                  "meta_description",
                  "slug",
                  "related_questions",
                ],
                additionalProperties: false,
              },
              visuals: { type: "array", items: { type: "string" } },
              internal_links: { type: "array", items: { type: "string" } },
              reason: { type: "string" },
            },
            required: [
              "index",
              "opportunity_score",
              "scores",
              "topic",
              "region",
              "shelf_life",
              "angles",
              "selected_headline",
              "selected_format",
              "research_brief",
              "seo",
              "visuals",
              "internal_links",
              "reason",
            ],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  });
  return res?.items ?? [];
}

// ── The commissioning brief carried into the writing pipeline ────────────────

export function evergreenBriefText(o: {
  headline: string;
  format_slug: string;
  source_title: string;
  source_url?: string | null;
  research_brief?: string | null;
  shelf_life: string;
  seo?: { primary_keyword?: string; secondary_keywords?: string[]; related_questions?: string[] };
  visuals?: string[];
  internal_links?: string[];
}): string {
  const seo = o.seo ?? {};
  return [
    "EVERGREEN COMMISSION — this is explanatory journalism, not a news report.",
    `Commissioned piece: ${o.headline} (${o.format_slug}).`,
    `News hook (context only, never the subject of the article): ${o.source_title}${o.source_url ? ` — ${o.source_url}` : ""}.`,
    "Do not summarise, rewrite or follow the structure of the hook story. Use it only to explain why the subject matters now.",
    "The reader must finish understanding how the subject works, how we got here, what the evidence says, who is affected and what happens next.",
    "Separate fact, analysis and prediction explicitly. Label analysis as analysis and forward-looking statements as possibilities. Never present opinion as fact.",
    "Research first: primary sources, official statistics, laws and regulations, institutional reports and credible Kenyan, African and international media. Verify names, current titles, dates, figures and institutions before using them.",
    o.research_brief ? `Research brief: ${o.research_brief}` : "",
    seo.primary_keyword ? `Primary search term: ${seo.primary_keyword}.` : "",
    seo.secondary_keywords?.length
      ? `Secondary terms to cover naturally: ${seo.secondary_keywords.slice(0, 6).join(", ")}.`
      : "",
    seo.related_questions?.length
      ? `Answer these reader questions inside the piece: ${seo.related_questions.slice(0, 5).join(" | ")}`
      : "",
    o.visuals?.length
      ? `Recommend or include these visuals where they help: ${o.visuals.slice(0, 5).join("; ")}.`
      : "",
    o.internal_links?.length
      ? `Link to related Mwenendo coverage on: ${o.internal_links.slice(0, 5).join(", ")}.`
      : "",
    `Intended shelf life: ${SHELF_LIVES.find((s) => s.value === o.shelf_life)?.label ?? "Evergreen"}. Nothing in the piece should read as stale in a year.`,
    'Open on a surprising fact, a real consequence, a striking number, a contradiction or a historical connection. Never open with "Recently", "In today\'s world", "In a significant development" or "This article will explore".',
    "Banned AI tells: delve, landscape, underscore, crucial, multifaceted, tapestry, testament, ever-evolving, navigate the complexities. No filler conclusion, no bullet-point dumping, no artificial drama, no clickbait.",
  ]
    .filter(Boolean)
    .join("\n");
}

// ── Main entry point ─────────────────────────────────────────────────────────

export type EvergreenRunResult = {
  analysed: number;
  shortlisted: number;
  opportunities: number;
  commissioned: number;
  threshold: number;
  headlines: string[];
  skipped?: string;
  error?: string;
};

export async function runEvergreenEngine(
  cfg: NewsroomConfig,
  opts: { trigger?: "manual"; limit?: number; budgetMs?: number; threshold?: number } = {},
): Promise<EvergreenRunResult> {
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 50_000;
  const threshold = Math.max(
    0,
    Math.min(
      100,
      opts.threshold ??
        (cfg as { evergreen_min_score?: number }).evergreen_min_score ??
        DEFAULT_OPPORTUNITY_THRESHOLD,
    ),
  );
  const perDay = Math.max(0, cfg.evergreen_per_day ?? 3);
  const want = Math.max(1, Math.min(opts.limit ?? 1, 3));

  const base: EvergreenRunResult = {
    analysed: 0,
    shortlisted: 0,
    opportunities: 0,
    commissioned: 0,
    threshold,
    headlines: [],
  };
  // Fail closed before database reads or provider calls if a background caller
  // accidentally reintroduces this engine. Only an explicit desk action opts in.
  if (opts.trigger !== "manual") return { ...base, skipped: "manual_only" };
  if (perDay === 0) return { ...base, skipped: "disabled" };

  // Daily quality-over-quantity cap.
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const { count: today } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select("id", { count: "exact", head: true })
    .in("stage", ["commissioned", "researching", "writing", "awaiting_approval", "published"])
    .gte("created_at", dayStart.toISOString());
  if ((today ?? 0) >= perDay) return { ...base, skipped: "daily_cap" };

  // 1. TOP STORIES — reuse the existing discovery infrastructure.
  let stories: TopStory[] = [];
  try {
    const regions = ["KE", "AF", "WORLD"];
    const sweeps = await Promise.all(
      regions.map((region) =>
        discoverTopStories({
          region,
          category: "general",
          freshness: "h24",
          count: 12,
        }).catch(() => null),
      ),
    );
    stories = sweeps.flatMap((s) => s?.headlines ?? []);
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e) };
  }
  if (!stories.length) return { ...base, skipped: "no_stories" };

  // 2. STORY ANALYSIS + 3. OPPORTUNITY DETECTION (free heuristics first).
  const seenKeys = await knownClusterKeys();
  const seenHeadlines = new Set<string>();
  const scored = stories
    .filter((s) => {
      const k = clusterKeyFor(s.headline);
      if (seenKeys.has(k) || seenHeadlines.has(k)) return false;
      seenHeadlines.add(k);
      return true;
    })
    .map((s) => ({ story: s, ...heuristicOpportunity(s) }))
    .filter((s) => s.score >= 55)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  base.analysed = stories.length;
  base.shortlisted = scored.length;
  if (!scored.length) return { ...base, skipped: "no_candidates" };
  if (Date.now() - started > budgetMs) return { ...base, skipped: "budget" };

  // 4/5. Scoring, angle generation and angle selection in one editorial pass.
  const avoid = await recentPublishedTitles();
  const judged = await judgeCandidates(
    scored.map((s) => s.story),
    avoid,
  );
  if (!judged.length) return { ...base, skipped: "no_judgement" };

  const ranked = judged
    .filter((j) => scored[j.index])
    .sort((a, b) => (b.opportunity_score ?? 0) - (a.opportunity_score ?? 0));

  const headlines: string[] = [];
  let commissioned = 0;
  let recorded = 0;

  for (const j of ranked) {
    const candidate = scored[j.index];
    if (!candidate) continue;
    const story = candidate.story;
    const clusterKey = clusterKeyFor(story.headline);
    const passes = (j.opportunity_score ?? 0) >= threshold;
    const format = FORMAT_VALUES.includes(j.selected_format as never)
      ? j.selected_format
      : "explainer";
    const shelf = SHELF_LIVES.some((s) => s.value === j.shelf_life) ? j.shelf_life : "evergreen";
    const headline = String(j.selected_headline ?? story.headline).slice(0, 220);
    const topic = NEWSROOM_TOPICS.includes(j.topic as never) ? j.topic : candidate.topic;
    const region = ["KE", "AF", "WORLD"].includes(j.region) ? j.region : candidate.region;

    const row = {
      cluster_key: clusterKey,
      source_title: story.headline.slice(0, 300),
      source_url: story.url ?? null,
      source_domain: story.domain ?? null,
      source_count: story.source_count ?? 1,
      topic,
      region,
      opportunity_score: Math.round(j.opportunity_score ?? 0),
      score_breakdown: (j.scores ?? {}) as never,
      angles: (j.angles ?? []) as never,
      selected_angle: {
        headline,
        format,
        rationale: j.reason ?? "",
      } as never,
      headline,
      format_slug: format,
      shelf_life: shelf,
      seo: (j.seo ?? {}) as never,
      visuals: (j.visuals ?? []) as never,
      internal_links: (j.internal_links ?? []) as never,
      research_brief: String(j.research_brief ?? "").slice(0, 2000),
      // "scored" until a lead actually exists: marking it commissioned before
      // the pipeline lead is created left opportunities stranded with no work
      // attached and no way to commission them from the dashboard.
      stage: passes ? "scored" : "rejected",
      reason: passes
        ? String(j.reason ?? "").slice(0, 500)
        : `Below the ${threshold}/100 editorial threshold: ${String(j.reason ?? "").slice(0, 300)}`,
      freshness: "current",
      review_due_at: new Date(Date.now() + shelfMonths(shelf) * 30 * 86_400_000).toISOString(),
    };

    const { data: opp } = await firestoreAdmin
      .from("evergreen_opportunities")
      .upsert(row as never, { onConflict: "cluster_key" })
      .select("id")
      .maybeSingle();
    recorded++;

    if (!passes || commissioned >= want) continue;

    // 6. COMMISSION — the lead runs through research, fact-check, consistency
    // and publishing exactly like any other Mwenendo story.
    const brief = evergreenBriefText({
      headline,
      format_slug: format,
      source_title: story.headline,
      source_url: story.url,
      research_brief: j.research_brief,
      shelf_life: shelf,
      seo: j.seo,
      visuals: j.visuals,
      internal_links: j.internal_links,
    });

    const contentType =
      EVERGREEN_ARTICLE_FORMATS.find((f) => f.value === format)?.content_type ?? "explainer";

    const { data: lead } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKey,
        title: headline,
        topic,
        region,
        format_slug: contentType === "analysis" ? "analysis" : "explainer",
        content_type: contentType,
        summary: `${j.reason ?? ""}`.slice(0, 1200),
        angle: brief.slice(0, 4000),
        status: "shortlisted",
        priority: 3,
        confidence: Math.round(j.opportunity_score ?? 70),
        needs_review: false,
        source_tier: 2,
        origin: "evergreen",
        url: story.url ?? null,
        domain: story.domain ?? null,
        title_fingerprint: fingerprint(headline),
        signals: [
          {
            kind: "evergreen_brief",
            title: story.headline,
            url: story.url,
            source: story.source,
            domain: story.domain,
            snippet: story.snippet,
            format,
            shelf_life: shelf,
            seo: j.seo,
            visuals: j.visuals,
            internal_links: j.internal_links,
            opportunity_score: Math.round(j.opportunity_score ?? 0),
          },
          ...(story.related_sources ?? []).slice(0, 6).map((r) => ({
            kind: "cluster_source",
            title: r.title,
            url: r.url,
            source: r.source,
            domain: r.domain,
            snippet: r.snippet ?? "",
            published_at: r.publishedAt ?? null,
            tier: 3,
          })),
        ] as never,
      } as never)
      .select("id")
      .maybeSingle();

    if (lead && opp) {
      await firestoreAdmin
        .from("evergreen_opportunities")
        .update({ lead_id: (lead as { id: string }).id, stage: "researching" } as never)
        .eq("id", (opp as { id: string }).id);
      commissioned++;
      headlines.push(headline);
    }
    if (Date.now() - started > budgetMs) break;
  }

  return { ...base, opportunities: recorded, commissioned, headlines };
}

// ── Stage sync + freshness monitoring ────────────────────────────────────────

const LEAD_STAGE: Record<string, EvergreenStage> = {
  shortlisted: "researching",
  researching: "researching",
  writing: "writing",
  verifying: "writing",
  review: "awaiting_approval",
  awaiting_review: "awaiting_approval",
  approved: "awaiting_approval",
  published: "published",
  rejected: "rejected",
  failed: "rejected",
};

/** Keeps dashboard stages in step with the pipeline and flags ageing articles. */
export async function syncEvergreenState(): Promise<{ synced: number; flagged: number }> {
  // Self-heal: opportunities that cleared the threshold but never got a
  // pipeline lead attached (engine budget ran out mid-cycle, or an older build
  // marked them commissioned too early) are commissioned now instead of
  // sitting in the dashboard forever.
  const { data: stranded } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select("id")
    .is("lead_id", null)
    .in("stage", ["commissioned", "researching", "writing"])
    .limit(5);
  for (const row of (stranded ?? []) as Array<{ id: string }>) {
    await commissionOpportunity(row.id).catch(() => null);
  }

  const { data: open } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select("id, lead_id, stage")
    .not("lead_id", "is", null)
    .neq("stage", "published")
    .limit(60);

  let synced = 0;
  for (const row of (open ?? []) as Array<{ id: string; lead_id: string; stage: string }>) {
    const { data: lead } = await firestoreAdmin
      .from("newsroom_leads")
      .select("status, post_id")
      .eq("id", row.lead_id)
      .maybeSingle();
    if (!lead) continue;
    const stage = LEAD_STAGE[String((lead as { status: string }).status)] ?? row.stage;
    const postId = (lead as { post_id: string | null }).post_id;
    if (stage === row.stage && !postId) continue;
    await firestoreAdmin
      .from("evergreen_opportunities")
      .update({
        stage,
        post_id: postId,
        updated_at: new Date().toISOString(),
        ...(stage === "published" ? { last_reviewed_at: new Date().toISOString() } : {}),
      } as never)
      .eq("id", row.id);
    synced++;
  }

  // Freshness: published pieces past their review date need an editor's eye.
  const { data: stale } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select("id, review_due_at, shelf_life")
    .eq("stage", "published")
    .eq("freshness", "current")
    .lt("review_due_at", new Date().toISOString())
    .limit(40);
  let flagged = 0;
  for (const row of (stale ?? []) as Array<{ id: string }>) {
    await firestoreAdmin
      .from("evergreen_opportunities")
      .update({ freshness: "review_recommended", updated_at: new Date().toISOString() } as never)
      .eq("id", row.id);
    flagged++;
  }
  return { synced, flagged };
}

// ── Manual commissioning from the dashboard ─────────────────────────────────

/** Sends a stored opportunity into the research/write/verify pipeline. */
export async function commissionOpportunity(
  id: string,
): Promise<{ ok: boolean; message: string; leadId?: string }> {
  const { data } = await firestoreAdmin
    .from("evergreen_opportunities")
    .select(
      "id, cluster_key, source_title, source_url, source_domain, topic, region, headline, format_slug, shelf_life, seo, visuals, internal_links, research_brief, opportunity_score, lead_id, reason",
    )
    .eq("id", id)
    .maybeSingle();
  if (!data) return { ok: false, message: "Opportunity not found" };
  const row = data as Record<string, unknown>;
  if (row.lead_id) return { ok: false, message: "Already commissioned" };

  const format = String(row.format_slug ?? "explainer");
  const headline = String(row.headline ?? row.source_title ?? "").slice(0, 220);
  const shelf = String(row.shelf_life ?? "evergreen");
  const seo = (row.seo ?? {}) as {
    primary_keyword?: string;
    secondary_keywords?: string[];
    related_questions?: string[];
  };
  const visuals = Array.isArray(row.visuals) ? (row.visuals as string[]) : [];
  const internal = Array.isArray(row.internal_links) ? (row.internal_links as string[]) : [];

  const brief = evergreenBriefText({
    headline,
    format_slug: format,
    source_title: String(row.source_title ?? ""),
    source_url: (row.source_url as string | null) ?? null,
    research_brief: (row.research_brief as string | null) ?? null,
    shelf_life: shelf,
    seo,
    visuals,
    internal_links: internal,
  });

  const contentType =
    EVERGREEN_ARTICLE_FORMATS.find((f) => f.value === format)?.content_type ?? "explainer";

  const { data: lead, error } = await firestoreAdmin
    .from("newsroom_leads")
    .insert({
      cluster_key: String(row.cluster_key),
      title: headline,
      topic: String(row.topic ?? "world"),
      region: String(row.region ?? "KE"),
      format_slug: contentType === "analysis" ? "analysis" : "explainer",
      content_type: contentType,
      summary: String(row.reason ?? "").slice(0, 1200),
      angle: brief.slice(0, 4000),
      status: "shortlisted",
      priority: 3,
      confidence: Number(row.opportunity_score ?? 70),
      needs_review: false,
      source_tier: 2,
      origin: "evergreen",
      url: (row.source_url as string | null) ?? null,
      domain: (row.source_domain as string | null) ?? null,
      title_fingerprint: fingerprint(headline),
      signals: [
        {
          kind: "evergreen_brief",
          title: row.source_title,
          url: row.source_url,
          domain: row.source_domain,
          format,
          shelf_life: shelf,
          seo,
          visuals,
          internal_links: internal,
          opportunity_score: Number(row.opportunity_score ?? 0),
        },
      ] as never,
    } as never)
    .select("id")
    .maybeSingle();

  if (error || !lead) return { ok: false, message: error?.message ?? "Could not create the lead" };

  await firestoreAdmin
    .from("evergreen_opportunities")
    .update({
      lead_id: (lead as { id: string }).id,
      stage: "researching",
      updated_at: new Date().toISOString(),
    } as never)
    .eq("id", id);

  return { ok: true, message: `Commissioned: ${headline}`, leadId: (lead as { id: string }).id };
}

// ── Final quality review (sections 20-22) ───────────────────────────────────

export type EvergreenQuality = {
  score: number;
  breakdown: Record<string, number>;
  fixes: string[];
  reader_first_failures: string[];
};

const QUALITY_WEIGHTS: Record<string, number> = {
  factual_accuracy: 0.25,
  research_depth: 0.15,
  reader_value: 0.15,
  originality: 0.1,
  writing_quality: 0.1,
  evergreen_potential: 0.1,
  current_relevance: 0.05,
  seo_quality: 0.05,
  context: 0.05,
};

const AI_TELLS =
  /\b(delve|landscape of|underscore[sd]?|crucial|multifaceted|tapestry|testament to|ever-evolving|navigate the complexities|in today'?s (fast-paced|rapidly changing) world|it is important to note|the mechanics of)\b/gi;
const WEAK_OPENINGS =
  /^(recently|in today'?s|in a significant development|this article will explore|as the world)/i;

/** Deterministic penalties for the generic-AI-writing failures. */
export function styleFaults(body: string): string[] {
  const faults: string[] = [];
  const tells = Array.from(new Set((body.match(AI_TELLS) ?? []).map((t) => t.toLowerCase())));
  if (tells.length) faults.push(`Formulaic AI phrasing: ${tells.slice(0, 6).join(", ")}`);
  const first = body.replace(/^#.*$/gm, "").trim().split(/\n+/)[0] ?? "";
  if (WEAK_OPENINGS.test(first.trim())) faults.push("Weak, generic opening paragraph");
  const words = body.split(/\s+/).length;
  const headings = (body.match(/^#{2,3}\s/gm) ?? []).length;
  if (words < 900) faults.push(`Too thin for an evergreen piece (${words} words)`);
  if (headings > Math.max(3, Math.round(words / 250)))
    faults.push("Too many subheadings for the length");
  const bullets = (body.match(/^\s*[-*]\s/gm) ?? []).length;
  if (bullets > 12) faults.push("Bullet-point dumping instead of explanation");
  return faults;
}

export async function evergreenQualityReview(input: {
  headline: string;
  standfirst?: string;
  body: string;
  sourceCount: number;
}): Promise<EvergreenQuality> {
  const deterministic = styleFaults(input.body);

  const ai = await aiJsonOptional<{
    scores: Record<string, number>;
    fixes: string[];
    reader_first_failures: string[];
  }>({
    name: "emit_evergreen_quality",
    complex: true,
    essential: true,
    dedupeKey: `eg-quality:${fingerprint(input.headline)}:${input.body.length}`,
    cacheTtlMinutes: 120,
    system: `You are the Mwenendo standards editor reviewing an evergreen article before publication. Score each criterion 0-100 in "scores": factual_accuracy, research_depth, reader_value, originality, writing_quality, evergreen_potential, current_relevance, seo_quality, context.

Then apply the reader-first test and list, in reader_first_failures, every question below the article fails:
did the reader learn something genuinely useful; does it explain the subject better than a news story; is there sufficient context; is it tied to something happening now; will it still be useful after this news cycle; is it genuinely original; are the important claims verifiable; is the writing engaging; does the headline represent the article; would a reader save or share it.

In "fixes", list the specific changes needed. Penalise generic AI writing hard: formulaic openings, corporate jargon, repetitive sentence shapes, excessive bullets, empty conclusions, manufactured drama and clickbait. Be strict and concrete.`,
    user: `HEADLINE: ${input.headline}
${input.standfirst ? `KICKER: ${input.standfirst}\n` : ""}INDEPENDENT SOURCES USED: ${input.sourceCount}

ARTICLE:
${input.body.slice(0, 12000)}`,
    schema: {
      type: "object",
      properties: {
        scores: {
          type: "object",
          properties: Object.fromEntries(
            Object.keys(QUALITY_WEIGHTS).map((k) => [k, { type: "number" }]),
          ),
          required: Object.keys(QUALITY_WEIGHTS),
          additionalProperties: false,
        },
        fixes: { type: "array", items: { type: "string" } },
        reader_first_failures: { type: "array", items: { type: "string" } },
      },
      required: ["scores", "fixes", "reader_first_failures"],
      additionalProperties: false,
    },
  });

  const scores = ai?.scores ?? {};
  let weighted = 0;
  const breakdown: Record<string, number> = {};
  for (const [k, w] of Object.entries(QUALITY_WEIGHTS)) {
    const v = Math.max(0, Math.min(100, Number(scores[k] ?? 80)));
    breakdown[k] = v;
    weighted += v * w;
  }
  // Deterministic style faults and failed reader-first questions cost real points.
  const failures = ai?.reader_first_failures ?? [];
  const score = Math.max(
    0,
    Math.round(weighted - deterministic.length * 4 - Math.max(0, failures.length - 1) * 3),
  );

  return {
    score,
    breakdown,
    fixes: [...deterministic, ...(ai?.fixes ?? [])].slice(0, 12),
    reader_first_failures: failures.slice(0, 10),
  };
}

/** Records the final quality verdict against the opportunity, when there is one. */
export async function recordEvergreenQuality(leadId: string, q: EvergreenQuality): Promise<void> {
  try {
    await firestoreAdmin
      .from("evergreen_opportunities")
      .update({
        quality_score: q.score,
        quality_breakdown: {
          ...q.breakdown,
          fixes: q.fixes,
          reader_first_failures: q.reader_first_failures,
        } as never,
        updated_at: new Date().toISOString(),
      } as never)
      .eq("lead_id", leadId);
  } catch {
    /* best effort */
  }
}
