import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";

/** Statuses where a lead is still waiting for an editorial triage decision. */
const OPEN = ["new", "discovered", "shortlisted"];

type LeadRow = {
  id: string;
  title: string;
  summary: string | null;
  url: string | null;
  domain: string | null;
  angle: string | null;
  topic: string | null;
  region: string | null;
  source_tier: number | null;
  content_type: string | null;
  format_slug: string | null;
  priority: number | null;
  status: string;
  origin: string | null;
  risk_flags: string[] | null;
  review_reason: string | null;
  created_at: string;
  signals: unknown;
};

function signalLinks(signals: unknown): Array<{ source: string | null; url: string }> {
  const raw = Array.isArray(signals) ? signals : [];
  return raw
    .slice(0, 6)
    .map((s) => s as { source?: string; url?: string })
    .filter((s) => typeof s?.url === "string" && s.url)
    .map((s) => ({ source: s.source ?? null, url: s.url as string }));
}

export default defineTool({
  name: "list_triage_queue",
  title: "List leads waiting for editorial triage",
  description:
    "List raw candidate leads the newsroom gathered from feeds, social monitoring and radar that still need an editorial judgement. Background triage runs on deterministic rules only, so you are the editor deciding what Mwenendo covers. Judge each candidate against the Editorial Guide, then record the decision with `triage_lead`.",
  inputSchema: {
    limit: z
      .number()
      .int()
      .min(1)
      .max(30)
      .default(12)
      .describe("How many untriaged candidates to return."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ limit }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    const { data, error } = await db
      .from("newsroom_leads")
      .select(
        "id, title, summary, url, domain, angle, topic, region, source_tier, content_type, format_slug, priority, status, origin, risk_flags, review_reason, created_at, signals",
      )
      .in("status", OPEN)
      .order("created_at", { ascending: false })
      .limit(limit * 3);

    if (error) {
      return {
        content: [{ type: "text", text: `Could not read the triage queue: ${error.message}` }],
        isError: true,
      };
    }

    const rows = ((data ?? []) as LeadRow[]).filter(
      (r) => !(r.risk_flags ?? []).includes("agent_triaged"),
    );

    const candidates = rows.slice(0, limit).map((r) => ({
      lead_id: r.id,
      title: r.title,
      summary: r.summary ?? "",
      source_name: r.domain ?? null,
      source_url: r.url ?? null,
      source_tier: r.source_tier ?? null,
      region: r.region ?? null,
      topic: r.topic ?? null,
      suggested_angle: r.angle ?? null,
      suggested_format: r.format_slug || r.content_type || null,
      rules_priority: r.priority ?? null,
      rules_note: r.review_reason ?? null,
      corroboration: signalLinks(r.signals),
      found_by: String(r.origin ?? "").startsWith("mcp") ? "assistant" : "newsroom",
      first_seen: r.created_at,
    }));

    const text = [
      candidates.length
        ? `${candidates.length} candidate${candidates.length === 1 ? "" : "s"} waiting for your triage decision.`
        : "Nothing is waiting for triage right now.",
      ...candidates.map((c) =>
        [
          `\n[${c.lead_id}] ${c.title}`,
          c.summary ? `  ${c.summary}` : "",
          `  Source: ${c.source_name ?? "unknown"}${c.source_url ? ` ${c.source_url}` : ""}${c.source_tier != null ? ` (tier ${c.source_tier})` : ""}`,
          c.region ? `  Region: ${c.region}` : "",
          c.rules_note ? `  Rules note: ${c.rules_note}` : "",
          ...c.corroboration.map((s) => `  Also reported: ${s.source ?? ""} ${s.url}`),
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      "",
      "Approve only genuine Kenya-first, Africa-second business, money, economy, markets, company and technology developments that are properly sourced and not already covered. Reject sport, celebrity, lifestyle fluff, unverified rumour, promotional copy and aggregation with nothing new. Record every decision with `triage_lead`; approved candidates then appear in `list_writing_tasks`.",
    ].join("\n");

    return { content: [{ type: "text", text }], structuredContent: { candidates } };
  },
});
