// ── Autonomous Evergreen Desk ──────────────────────────────────────────────
// In the human-directed model the engine no longer discovers news on its own.
// Instead it commissions evergreen, non-news content — explainers, guides,
// backgrounders, educational pieces — which still runs through the full
// research, fact-check and verification pipeline.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJson, clusterKeyFor } from "./ai.server";
import { EVERGREEN_FORMATS, NEWSROOM_TOPICS, type NewsroomConfig } from "./config";
import { fingerprint } from "./dedupe";
import { opensWithQuestionWord, repairQuestionHeadline } from "./style-guide.server";

const FORMAT_TO_CONTENT_TYPE: Record<string, string> = {
  explainer: "explainer",
  guide: "explainer",
  backgrounder: "explainer",
  analysis: "analysis",
  "how-to": "explainer",
  educational: "explainer",
};

function startOfDayIso() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
}

/** Titles already covered recently, so the desk never repeats itself. */
async function recentSubjects(): Promise<string[]> {
  const [{ data: posts }, { data: leads }] = await Promise.all([
    firestoreAdmin
      .from("news_posts")
      .select("title")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(60),
    firestoreAdmin
      .from("newsroom_leads")
      .select("title")
      .eq("origin", "evergreen")
      .order("discovered_at", { ascending: false })
      .limit(40),
  ]);
  return [
    ...((posts ?? []) as Array<{ title: string }>).map((p) => p.title),
    ...((leads ?? []) as Array<{ title: string }>).map((l) => l.title),
  ].filter(Boolean);
}

export async function commissionEvergreenLeads(cfg: NewsroomConfig, opts: { limit?: number } = {}) {
  const perDay = Math.max(0, cfg.evergreen_per_day ?? 3);
  if (perDay === 0) return { skipped: "disabled" as const };

  const { count: today } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id", { count: "exact", head: true })
    .eq("origin", "evergreen")
    .gte("discovered_at", startOfDayIso());
  const remaining = perDay - (today ?? 0);
  if (remaining <= 0) return { skipped: "daily_cap" as const, commissioned: 0, today: today ?? 0 };

  const want = Math.max(1, Math.min(opts.limit ?? 1, remaining));
  const formats = (
    cfg.evergreen_formats?.length ? cfg.evergreen_formats : EVERGREEN_FORMATS.map((f) => f.value)
  ).filter(Boolean);
  const avoid = await recentSubjects();

  let ideas: Array<{
    title: string;
    angle: string;
    summary: string;
    topic: string;
    region: string;
    format: string;
  }> = [];
  try {
    const res = await aiJson<{ ideas: typeof ideas }>({
      name: "emit_evergreen_ideas",
      // Mechanical, templated judgement: always runs on the cheapest model.
      routine: true,
      // The avoid-list grows with every commission, so the key changes as soon
      // as real new work is needed; retries inside a cycle reuse the same ideas
      // instead of being re-billed.
      cacheable: true,
      dedupeKey: `evergreen:${want}:${formats.join(",")}:${avoid.length}:${fingerprint(avoid.slice(0, 12).join("|"))}`,
      cacheTtlMinutes: 360,
      temperature: 0.9,

      system: `You are the Mwenendo evergreen commissioning editor. Commission NON-NEWS, evergreen pieces that stay useful for months: explainers, guides, backgrounders, how-tos, educational and evergreen analysis.
Rules:
- Audience first: write for ordinary citizens, not specialists. Commission only topics a common reader can act on or understand: money, taxes, rights, health, schools, jobs, safety, public services, everyday law. Reject abstract, academic or insider subjects.
- Keep it simple: titles and angles must be clear to a non-expert in one read. No jargon, no vague generalised framings; every idea needs a concrete citizen stake.
- Localise: prefer Kenyan and East African subjects. Global topics only when the idea answers "what this means for a Kenyan reader".
- Never commission breaking, developing or time-pegged news.
- Every idea must be researchable from credible public sources; no speculation.
- Topics must be one of: ${NEWSROOM_TOPICS.join(", ")}.
- Formats must be one of: ${formats.join(", ")}.
- region: KE for Kenya-focused pieces, AF for Africa, otherwise WORLD. At least half should be useful to a Kenyan reader.
- Titles in sentence case, clear and practical. No clickbait. Never begin a title with "Why", "How", "What" or any question form; use an active declarative angle instead.
- Do not repeat any subject already covered.`,
      user: `Commission ${want} evergreen idea${want === 1 ? "" : "s"}.\n\nAlready covered (avoid):\n${avoid
        .slice(0, 60)
        .map((t) => `- ${t}`)
        .join("\n")}`,
      schema: {
        type: "object",
        properties: {
          ideas: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                angle: { type: "string" },
                summary: { type: "string" },
                topic: { type: "string" },
                region: { type: "string" },
                format: { type: "string" },
              },
              required: ["title", "angle", "summary", "topic", "region", "format"],
              additionalProperties: false,
            },
          },
        },
        required: ["ideas"],
        additionalProperties: false,
      },
    });
    ideas = res?.ideas ?? [];
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), commissioned: 0 };
  }

  let commissioned = 0;
  const titles: string[] = [];
  for (const idea of ideas.slice(0, want)) {
    // House rule: no commissioned title may open as a question.
    if (opensWithQuestionWord(idea.title)) idea.title = repairQuestionHeadline(idea.title);
    const format = formats.includes(idea.format) ? idea.format : formats[0];
    const { data, error } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKeyFor(idea.title),
        title: String(idea.title).slice(0, 220),
        topic: NEWSROOM_TOPICS.includes(idea.topic as never) ? idea.topic : "world",
        region: ["KE", "AF", "WORLD"].includes(idea.region) ? idea.region : "WORLD",
        format_slug: format,
        content_type: FORMAT_TO_CONTENT_TYPE[format] ?? "explainer",
        summary: String(idea.summary ?? "").slice(0, 1200),
        angle: String(idea.angle ?? "").slice(0, 500),
        status: "shortlisted",
        priority: 3,
        confidence: 60,
        needs_review: false,
        source_tier: 2,
        origin: "evergreen",
        title_fingerprint: fingerprint(String(idea.title)),
      } as never)
      .select("id")
      .maybeSingle();
    if (error || !data) continue;
    commissioned++;
    titles.push(idea.title);
    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: (data as { id: string }).id,
      stage: "discovery",
      level: "info",
      message: `Evergreen desk commissioned a ${format}`,
      payload: { angle: idea.angle } as never,
    } as never);
  }

  return { commissioned, titles, today: (today ?? 0) + commissioned, cap: perDay };
}
