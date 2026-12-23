import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";
import { isObviousJunk, hasSubstantiveSource } from "@/lib/newsroom/heuristics";
import { deskRelevance, macroThemeKey } from "@/lib/newsroom/african-angle";

/**
 * Statuses that genuinely sit at the writing desk. Anything already published,
 * publishing, under post-publication monitoring, archived or closed is not a
 * writing task and must never be handed to the writer as fresh work.
 *
 * "failed" is deliberately excluded: those are abandoned automated pipeline
 * attempts, not editorial assignments, and recycling them is what filled the
 * queue with generic global wire copy.
 */
const OPEN_FOR_WRITING = ["writing", "scored", "needs_review"];

type LeadRow = {
  id: string;
  title: string;
  summary: string | null;
  url: string | null;
  domain: string | null;
  angle: string | null;
  topic: string | null;
  content_type: string | null;
  format_slug: string | null;
  region: string | null;
  priority: number | null;
  confidence: number | null;
  status: string;
  origin: string | null;
  created_at: string;
  evidence: unknown;
  cluster_key: string | null;
  risk_flags: string[] | null;
};

/** Loose topic key so near-identical stories are only offered once. */
function topicKey(row: LeadRow): string {
  // Recurring market wraps collapse to one theme, so bond yields, Treasury
  // yields and "the end of the bond-stock correlation" cannot all be assigned.
  const macro = macroThemeKey(`${row.title} ${row.summary ?? ""}`);
  if (macro) return macro;
  if (row.cluster_key) return row.cluster_key.toLowerCase();
  return row.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 6)
    .sort()
    .join("-");
}

type EvidenceItem = {
  title?: string;
  url?: string;
  source?: string;
  snippet?: string;
  quote?: string;
};

function evidenceLinks(
  evidence: unknown,
): Array<{ source: string | null; url: string; note: string | null }> {
  const raw = Array.isArray(evidence)
    ? evidence
    : evidence &&
        typeof evidence === "object" &&
        Array.isArray((evidence as { items?: unknown }).items)
      ? ((evidence as { items: unknown[] }).items as unknown[])
      : [];
  return raw
    .slice(0, 8)
    .map((e) => e as EvidenceItem)
    .filter((e) => typeof e?.url === "string" && e.url)
    .map((e) => ({
      source: e.source ?? e.title ?? null,
      url: e.url as string,
      note: (e.snippet ?? e.quote ?? null)?.slice(0, 280) ?? null,
    }));
}

export default defineTool({
  name: "list_writing_tasks",
  title: "List stories waiting to be written",
  description:
    "TOP PRIORITY: check at least every 30 minutes and immediately when tasks arrive, and empty this queue before any other work. Returned highest priority first. List every story on the Mwenendo desk waiting for the editorial writing stage: leads the newsroom found itself through radar, feeds and monitoring, and leads filed from outside intelligence. Each task carries the verified facts, source links and angle already gathered, so no fresh research cycle is needed. Take one task, write it to the Editorial Guide, then file the finished article with `submit_article` quoting the task id.",
  inputSchema: {
    limit: z.number().int().min(1).max(30).default(10).describe("How many open tasks to return."),
    origin: z
      .enum(["all", "internal", "assistant"])
      .default("all")
      .describe(
        "all, internal (radar, feeds, monitoring) or assistant (filed over this connection).",
      ),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ limit, origin }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    const { deskNeeds } = await import("@/lib/newsroom/intelligence-feed.server");

    const [{ data, error }, needs] = await Promise.all([
      db
        .from("newsroom_leads")
        .select(
          "id, title, summary, url, domain, angle, topic, content_type, format_slug, region, priority, confidence, status, origin, created_at, evidence, cluster_key, risk_flags",
        )
        .in("status", OPEN_FOR_WRITING)
        .order("priority", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(limit * 5),
      deskNeeds().catch(() => null),
    ]);
    // Stories already live are never handed out again, however the lead is worded.
    const { sameStory } = await import("@/lib/newsroom/story-match");
    const { data: livePosts } = await db
      .from("news_posts")
      .select("title, source_article_url, published_at")
      .eq("status", "published")
      .gte("published_at", new Date(Date.now() - 14 * 86_400_000).toISOString())
      .order("published_at", { ascending: false })
      .limit(400);
    const live = (
      (livePosts ?? []) as Array<{
        title: string;
        source_article_url: string | null;
        published_at: string | null;
      }>
    ).map((p) => ({
      title: p.title,
      url: p.source_article_url,
      recent: !!p.published_at && Date.parse(p.published_at) >= Date.now() - 7 * 86_400_000,
    }));

    if (error) {
      return {
        content: [{ type: "text", text: `Could not read the desk: ${error.message}` }],
        isError: true,
      };
    }

    const rows = (data ?? []) as LeadRow[];
    const seen = new Set<string>();
    const filtered = rows.filter((r) => {
      const fromAssistant = String(r.origin ?? "").startsWith("mcp");
      const assigned =
        fromAssistant ||
        String(r.origin ?? "").startsWith("webhook") ||
        r.origin === "intelligence" ||
        r.risk_flags?.includes("agent_triaged");
      if (origin === "internal" && fromAssistant) return false;
      if (origin === "assistant" && !fromAssistant) return false;
      // Statistical tables and other obvious non-stories are never assignments.
      if (!assigned && isObviousJunk(r.title, r.summary ?? "")) return false;
      // Aggregator headlines with no credible news source are not assignments.
      if (
        !hasSubstantiveSource({
          url: r.url,
          source: r.domain,
          domain: r.domain,
          evidence: r.evidence,
        })
      )
        return false;
      // Fresh Kenyan and African commercial developments first: global copy
      // only earns a slot when it carries a clear African reader angle.
      // Leads the agent filed itself are never dropped on keyword grounds.
      if (
        !assigned &&
        !deskRelevance({ title: r.title, summary: r.summary, angle: r.angle, region: r.region })
          .keep
      )
        return false;
      // Already published: not a writing task. Follow-ups carry a new angle.
      if (
        r.origin !== "followup" &&
        live.some((p) => sameStory({ title: r.title, url: r.url }, p, p.recent))
      )
        return false;
      // One task per topic: no duplicate or overlapping assignments.
      const key = topicKey(r);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const tasks = filtered.slice(0, limit).map((r) => ({
      task_id: r.id,
      title: r.title,
      summary: r.summary ?? "",
      angle: r.angle ?? null,
      topic: r.topic ?? null,
      region: r.region ?? null,
      source_url: r.url ?? null,
      source_name: r.domain ?? null,
      sources: evidenceLinks(r.evidence),
      suggested_format: r.format_slug || r.content_type || null,
      priority: r.priority ?? null,
      confidence: r.confidence ?? null,
      found_by: String(r.origin ?? "").startsWith("mcp") ? "assistant" : "newsroom",
      status: r.status,
      filed_at: r.created_at,
    }));

    const text = [
      tasks.length
        ? `${tasks.length} story task${tasks.length === 1 ? "" : "s"} waiting to be written. Every one is yours to write.`
        : "No open writing tasks. File fresh intelligence, or write from the thinnest shelves below.",
      ...tasks.map((t) =>
        [
          `\n[${t.task_id}] ${t.title}`,
          `  Found by: ${t.found_by}${t.priority != null ? `, priority ${t.priority}` : ""}${t.confidence != null ? `, confidence ${t.confidence}` : ""}`,
          t.summary ? `  ${t.summary}` : "",
          t.angle ? `  Angle: ${t.angle}` : "",
          t.suggested_format ? `  Format: ${t.suggested_format}` : "",
          t.source_url ? `  Source: ${t.source_url}` : "",
          ...t.sources.map(
            (s) =>
              `  Evidence: ${s.source ? `${s.source} ` : ""}${s.url}${s.note ? `: ${s.note}` : ""}`,
          ),
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      "",
      ...(needs
        ? [
            "Thinnest shelves over the last seven days:",
            ...needs.thin_categories.map(
              (c) => `- ${c.category}: ${c.published_last_7_days} published`,
            ),
          ]
        : []),
      "",
      "Write from the facts and sources already attached: no fresh research cycle is needed unless something is missing. Read `get_editorial_guide`, lint with `check_house_style`, then file with `submit_article` quoting the task id. Under full automation a clean, well-scored article with a picture goes live immediately.",
    ].join("\n");

    return {
      content: [{ type: "text", text }],
      structuredContent: { tasks, thin_shelves: needs?.thin_categories ?? [] },
    };
  },
});
