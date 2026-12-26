// Top-Story Follow-Up Engine — turns audience performance into new reporting.
//
// Articles that clear the pageview threshold are re-examined: what did readers
// clearly want to know, what has moved since publication, and what genuinely
// NEW piece (update, explainer, analysis, backgrounder, related story,
// interview, fact-check) is worth commissioning. Repetition is explicitly
// forbidden — every follow-up must add information, context or value.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJsonOptional, clusterKeyFor, googleNews } from "./ai.server";
import { fingerprint } from "./dedupe";
import { getNewsroomAnalyticsData } from "./analytics.server";
import type { NewsroomConfig } from "./config";

export async function runFollowUpScan(cfg: NewsroomConfig) {
  const icfg = cfg.intelligence;
  if (!icfg?.enabled || !icfg.followups_enabled) return { skipped: "disabled" as const };

  // In archive-first mode the whole engine runs off published Mwenendo coverage,
  // so performance is not a gate: every recent story is a follow-up candidate.
  const archiveFirst = (cfg.autonomous_mode ?? "full_news") === "followups_only";
  const minViews = archiveFirst ? 0 : (icfg.followup_min_views ?? 1000);
  const analytics = await getNewsroomAnalyticsData("30d");
  let candidates = analytics.topArticles.filter((a) => a.views >= minViews).slice(0, 8);

  if (candidates.length < 8) {
    // Analytics only knows about read articles. Fill the rest of the slate from
    // the most recent published stories so nothing is left unwatched. This also
    // covers quiet periods where no story has cleared the pageview threshold:
    // a young newsroom still deserves follow-up recommendations, so recent
    // coverage is considered regardless of views.
    const known = new Set(candidates.map((c) => c.slug));
    const { data: recent } = await firestoreAdmin
      .from("news_posts")
      .select("id, slug, title, category, published_at")
      .not("published_at", "is", null)
      .order("published_at", { ascending: false })
      .limit(20);
    for (const r of (recent ?? []) as any[]) {
      if (candidates.length >= 8) break;
      if (!r.slug || known.has(r.slug)) continue;
      known.add(r.slug);
      candidates.push({
        post_id: r.id,
        slug: r.slug,
        title: String(r.title ?? ""),
        topic: String(r.category ?? "general"),
        views: 0,
        visitors: 0,
        velocity: 0,
        published_at: r.published_at ?? null,
      } as (typeof candidates)[number]);
    }
  }

  if (!candidates.length) return { candidates: 0, recommended: 0, injected: 0 };

  const { data: existing } = await firestoreAdmin
    .from("newsroom_followups")
    .select("post_id, slug, followup_type, status")
    .limit(500);
  const seen = new Set(
    ((existing ?? []) as any[]).map((r) => `${r.post_id ?? r.slug}::${r.followup_type}`),
  );

  // What has moved since publication? A quick wire check per candidate keeps
  // recommendations grounded in real developments rather than invention.
  const developments = await Promise.all(
    candidates.map(async (a) => {
      const items = await googleNews({ query: a.title.slice(0, 120), withinHours: 72 }).catch(
        () => [],
      );
      return items
        .slice(0, 4)
        .map((i: any) => ({
          url: String(i.url ?? ""),
          title: String(i.title ?? ""),
          source: i.source ? String(i.source) : undefined,
          domain: i.domain ? String(i.domain) : undefined,
          published_at: (i.published_at ?? null) as string | null,
          snippet: i.snippet ? String(i.snippet) : "",
          tier: 2,
        }))
        .filter((i: any) => /^https?:\/\//i.test(i.url));
    }),
  );

  const rec = await aiJsonOptional<{
    items: Array<{
      index: number;
      worth_following: boolean;
      followup_type: string;
      headline: string;
      angle: string;
      rationale: string;
      questions: string[];
      priority: number;
    }>;
  }>({
    name: "recommend_followups",
    // Mechanical, templated judgement: always runs on the cheapest model.
    routine: true,
    tier: "lite",
    maxTokens: 1500,
    system: `You are the Mwenendo commissioning editor. You are shown the newsroom's best-performing recent articles with their audience metrics and any newer wire reports on the same story.

For each, decide whether a FOLLOW-UP is genuinely justified, and if so what kind:
update | explainer | analysis | backgrounder | related | interview | fact_check.

Hard rules:
- Never recommend a rewrite or a near-duplicate of the original article.
- A follow-up must add new information, new context, new voices or new analysis.
- High traffic alone is not a reason. Reader interest plus substance is.
- Newer wire reports are NOT required: an explainer, analysis, backgrounder or opinion follow-up is justified whenever the original story leaves an important unanswered question of public interest (how a policy affects ordinary people, what a figure really means, who benefits, what happens next). Reserve update/related/fact_check for stories where something has actually moved.
- Do not recommend a follow-up for a story published in the last 24 hours unless there is a genuine new development.
- questions: the specific unanswered questions the follow-up must answer.
- priority 1-5 (5 = commission immediately).`,
    user: candidates
      .map(
        (a, i) =>
          `[${i}] "${a.title}"
Topic: ${a.topic} · Published: ${a.published_at ?? "unknown"}
Pageviews: ${a.views} · Unique readers: ${a.visitors} · Velocity: ${a.velocity} views/hour
Newer reports on this story: ${developments[i]?.length ? developments[i].map((d) => `${d.title} (${d.source ?? d.domain ?? ""})`).join(" | ") : "none found"}`,
      )
      .join("\n\n"),
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              index: { type: "number" },
              worth_following: { type: "boolean" },
              followup_type: { type: "string" },
              headline: { type: "string" },
              angle: { type: "string" },
              rationale: { type: "string" },
              questions: { type: "array", items: { type: "string" } },
              priority: { type: "number" },
            },
            required: [
              "index",
              "worth_following",
              "followup_type",
              "headline",
              "angle",
              "rationale",
              "questions",
              "priority",
            ],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  }).catch((e) => {
    console.warn(
      "[followups] recommend_followups failed:",
      e instanceof Error ? e.message : String(e),
    );
    return { items: [] as any[] };
  });

  // Daily injection cap.
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  const { count: todayInjected } = await firestoreAdmin
    .from("newsroom_followups")
    .select("id", { count: "exact", head: true })
    .eq("status", "queued")
    .gte("updated_at", dayAgo);
  let budget = Math.max(0, (icfg.followup_max_per_day ?? 3) - (todayInjected ?? 0));

  let recommended = 0;
  let injected = 0;

  for (const r of (rec?.items ?? []).sort((a, b) => b.priority - a.priority)) {
    const a = candidates[r.index];
    if (!a || !r.worth_following) continue;
    const key = `${a.post_id ?? a.slug}::${r.followup_type}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let leadId: string | null = null;
    if (budget > 0 && r.priority >= 4) {
      leadId = await injectFollowUpLead(cfg, {
        headline: r.headline,
        angle: r.angle,
        topic: a.topic,
        slug: a.slug,
        followupType: r.followup_type,
        questions: r.questions,
        parent: {
          postId: a.post_id ?? null,
          title: a.title,
          url: a.slug ? `/news/${a.slug}` : null,
          publishedAt: (a as any).published_at ?? null,
          covered: a.title,
          development: r.rationale,
          newSources: developments[r.index] ?? [],
        },
      });
      if (leadId) {
        injected++;
        budget--;
      }
    }

    await firestoreAdmin.from("newsroom_followups").insert({
      post_id: a.post_id,
      slug: a.slug,
      title: r.headline.slice(0, 300),
      topic: a.topic,
      views: a.views,
      velocity: a.velocity,
      followup_type: r.followup_type,
      angle: r.angle,
      rationale: r.rationale,
      questions: (r.questions ?? []) as never,
      priority: Math.max(1, Math.min(5, Math.round(r.priority || 3))),
      status: leadId ? "queued" : "pending",
      lead_id: leadId,
    } as never);
    recommended++;
  }

  return { candidates: candidates.length, recommended, injected };
}

/** A source already established by the original Mwenendo coverage. */
export type PriorSource = {
  url: string;
  title?: string;
  source?: string;
  domain?: string;
  published_at?: string | null;
  snippet?: string;
  tier?: number;
};

export async function injectFollowUpLead(
  cfg: NewsroomConfig,
  args: {
    headline: string;
    angle: string;
    topic: string;
    slug: string | null;
    followupType: string;
    questions: string[];
    /** The already-published Mwenendo story this builds on. */
    parent?: {
      leadId?: string | null;
      postId?: string | null;
      storyId?: string | null;
      title?: string | null;
      url?: string | null;
      publishedAt?: string | null;
      summary?: string | null;
      /** What was already reported, so the follow-up does not repeat it. */
      covered?: string | null;
      /** What is new since publication. */
      development?: string | null;
      /** Research and sources to reuse instead of starting from scratch. */
      priorSources?: PriorSource[];
      /** Sources carrying the new development. */
      newSources?: PriorSource[];
    };
  },
): Promise<string | null> {
  const title = args.headline.slice(0, 300);
  const p = args.parent;
  const asSignal = (s: PriorSource, fresh: boolean) => ({
    kind: "cluster_source",
    url: s.url,
    title: s.title ?? "",
    source: s.source ?? s.domain ?? "",
    domain: s.domain ?? "",
    published_at: s.published_at ?? null,
    snippet: s.snippet ?? "",
    tier: s.tier ?? 2,
    prior_coverage: !fresh,
    new_development: fresh,
  });
  const signals = [
    ...(p
      ? [
          {
            kind: "prior_mwenendo_coverage",
            lead_id: p.leadId ?? null,
            post_id: p.postId ?? null,
            story_id: p.storyId ?? null,
            title: p.title ?? null,
            url: p.url ?? (args.slug ? `/news/${args.slug}` : null),
            published_at: p.publishedAt ?? null,
            summary: p.summary ?? null,
            covered: p.covered ?? null,
            development: p.development ?? null,
          },
        ]
      : []),
    ...(p?.priorSources ?? []).map((s) => asSignal(s, false)),
    ...(p?.newSources ?? []).map((s) => asSignal(s, true)),
  ];
  const { data: inserted } = await firestoreAdmin
    .from("newsroom_leads")
    .insert({
      cluster_key: clusterKeyFor(title),
      title_fingerprint: fingerprint(title),
      title,
      url: args.slug ? `https://mwenendoafrica.business/${args.slug}` : (p?.url ?? null),
      domain: "mwenendoafrica.business",
      source_tier: 2,
      topic: args.topic || "general",
      region: "KE",
      format_slug: args.followupType === "analysis" ? "analysis" : cfg.default_format,
      content_type: args.followupType === "update" ? "developing" : args.followupType,
      summary:
        `Follow-up (${args.followupType}) to Mwenendo coverage${p?.development ? `. New development: ${p.development}` : ""}${args.questions.length ? `. Must answer: ${args.questions.join("; ")}` : ""}`.slice(
          0,
          2000,
        ),
      angle: args.angle,
      priority: 4,
      risk_flags: [],
      status: "discovered",
      origin: "followup",
      needs_review: false,
      signals: signals as never,
    } as never)
    .select("id")
    .maybeSingle();

  const id = (inserted?.id as string | undefined) ?? null;
  if (id) {
    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: id,
      stage: "discover",
      level: "info",
      message: `Follow-up commissioned from audience performance (${args.followupType}).`.slice(
        0,
        400,
      ),
      payload: { questions: args.questions, source_slug: args.slug } as never,
    } as never);
  }
  return id;
}

/** Manually promote a pending follow-up recommendation into the queue. */
export async function promoteFollowUp(id: string, cfg: NewsroomConfig) {
  const { data: row } = await firestoreAdmin
    .from("newsroom_followups")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!row) throw new Error("Follow-up not found");
  const f = row as Record<string, any>;
  if (f.lead_id) return { lead_id: f.lead_id as string, already: true };

  const leadId = await injectFollowUpLead(cfg, {
    headline: String(f.title),
    angle: String(f.angle ?? ""),
    topic: String(f.topic ?? "general"),
    slug: (f.slug as string | null) ?? null,
    followupType: String(f.followup_type ?? "update"),
    questions: Array.isArray(f.questions) ? f.questions.map(String) : [],
  });
  await firestoreAdmin
    .from("newsroom_followups")
    .update({ status: leadId ? "queued" : "pending", lead_id: leadId } as never)
    .eq("id", id);
  return { lead_id: leadId, already: false };
}
