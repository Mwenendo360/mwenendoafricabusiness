import { defineTool } from "../framework";
import { z } from "zod";
import { ingestDevelopments } from "@/lib/newsroom/intelligence-feed.server";
import { clientLabel } from "../dedupe";

const dataCardEvidence = z.object({
  figure: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .describe("Exact dominant figure as published, with no estimation or loose rounding."),
  unit: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe("Currency, percentage, people, tonnes or other unit."),
  period: z.string().trim().min(2).max(120).describe("Exact period covered by the figure."),
  comparison_figure: z
    .string()
    .trim()
    .max(80)
    .nullish()
    .describe(
      "The same measure for the previous period (last month, quarter, year or meeting). Research it from the primary source when the story omits it. Use 'Not reported' only when that research finds nothing; never invent one.",
    ),
  comparison_period: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .describe(
      "The previous period the comparison figure covers, e.g. 'August 2026' or 'Previous meeting (July)'. 'Not reported' only after research finds nothing.",
    ),
  qualifier: z
    .string()
    .trim()
    .max(160)
    .nullish()
    .describe("Any material caveat attached to the figure."),
  geography: z.string().trim().min(2).max(100).describe("Country or region covered."),
  context: z
    .string()
    .trim()
    .min(8)
    .max(160)
    .describe(
      "One short plain-English sentence explaining why the figure matters. Keep the card uncluttered.",
    ),
});

const development = z.object({
  headline: z
    .string()
    .trim()
    .min(8)
    .max(200)
    .describe("What happened, in one declarative line. Never start with a question word."),
  summary: z
    .string()
    .trim()
    .max(1200)
    .nullish()
    .describe("Two or three sentences on the development."),
  what_happened: z
    .string()
    .trim()
    .max(1200)
    .nullish()
    .describe("The facts, as reported by the source."),
  why_it_matters: z
    .string()
    .trim()
    .max(1200)
    .nullish()
    .describe("The consequence for Kenyan and African readers, businesses or investors."),
  category: z
    .string()
    .trim()
    .nullish()
    .describe(
      "One of african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs.",
    ),
  subcategory: z.string().trim().nullish().describe("Shelf within the category, if known."),
  geography: z.string().trim().nullish().describe("Country or region the development belongs to."),
  sector: z.string().trim().nullish().describe("Industry, e.g. banking, energy, telecoms."),
  companies: z.array(z.string().trim()).max(10).nullish().describe("Companies involved."),
  people: z.array(z.string().trim()).max(10).nullish().describe("People involved."),
  source_name: z
    .string()
    .trim()
    .nullish()
    .describe("Primary source, preferably the original institution."),
  source_url: z.string().url().nullish().describe("Link to the primary source."),
  supporting_urls: z.array(z.string().url()).max(8).nullish().describe("Corroborating links."),
  event_at: z.string().trim().nullish().describe("When it happened, ISO 8601."),
  importance: z
    .number()
    .int()
    .min(0)
    .max(100)
    .nullish()
    .describe("How much this matters to Mwenendo readers."),
  confidence: z.number().int().min(0).max(100).nullish().describe("How solid the reporting is."),
  breaking: z
    .boolean()
    .nullish()
    .describe("True only for a genuinely urgent, verified development."),
  developing: z.boolean().nullish().describe("True when the situation is still unfolding."),
  checkable_claim: z
    .string()
    .trim()
    .max(400)
    .nullish()
    .describe("A specific claim that could be fact checked."),
  suggested_angle: z.string().trim().max(400).nullish().describe("The angle Mwenendo should take."),
  suggested_format: z
    .string()
    .trim()
    .nullish()
    .describe("news-story, analysis, explainer, fact-check, opinion, data-story and so on."),
  verification_status: z
    .string()
    .trim()
    .nullish()
    .describe("unverified, corroborated or verified."),
  visual_opportunity: z
    .string()
    .trim()
    .max(400)
    .nullish()
    .describe("Chart, map or picture the story would benefit from."),
  data_card_evidence: dataCardEvidence
    .nullish()
    .describe(
      "Evidence for a standalone Data Card. Fill every field. Use 'Not reported' for an unavailable comparison figure and period, never invented numbers. Use only facts supported by the named exact source URL and keep context to one short sentence.",
    ),
  override_duplicate: z
    .boolean()
    .nullish()
    .describe(
      "Set true to file despite a duplicate refusal you believe is wrong (not available for identical source URLs). Requires override_reason.",
    ),
  override_reason: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .describe(
      "Why this is a genuinely new development (new period, country, fact or decision). Logged for the desk.",
    ),
});

export default defineTool({
  name: "submit_intelligence",
  title: "File developments into the Mwenendo Hourly News Brief",
  description:
    "File current Kenya and Africa business developments onto Mwenendo's internal intelligence board, the Hourly News Brief. This is not a published roundup: it is the desk's working board of what to cover next. Items are refused only when they repeat something in hand: the same source URL, the same data release (country, indicator and period), or a near-identical story in the same country. Each refusal names the matched item, its id, URL and score. Borderline overlaps are accepted and flagged possible_duplicate_of for the desk. The data-release period is read only from data_card_evidence.period, never from comparison fields or month names in the text, and releases with different figures never match. OVERRIDE: if a refusal is wrong, refile that development with override_duplicate: true and override_reason: a short sentence naming what is new (period, country, figure or decision). Overrides are logged for the desk and never work for an identical source URL. Never submit finished articles here. Appearing on the board does not mean a claim is verified.",
  inputSchema: {
    developments: z
      .array(development)
      .min(1)
      .max(20)
      .describe(
        "The developments to file. Each item may carry override_duplicate (boolean) and override_reason (string, required with override) to refile an item wrongly refused as a duplicate.",
      ),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async ({ developments }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const client = clientLabel(ctx);
    const channel = client ? `mcp:${client}` : "mcp";
    const { recordFeedDelivery } = await import("@/lib/newsroom/feed-health.server");
    let result: Awaited<ReturnType<typeof ingestDevelopments>>;
    try {
      result = await ingestDevelopments(
        developments.map((d) => ({ ...d })),
        channel,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await recordFeedDelivery(channel, { ok: false, error: message });
      return {
        content: [{ type: "text", text: `Could not file the developments: ${message}` }],
        isError: true,
      };
    }
    await recordFeedDelivery(channel, { ok: true, items: result.accepted.length });

    const lines = [
      `Filed ${result.accepted.length} development${result.accepted.length === 1 ? "" : "s"} onto the Hourly News Brief.`,
      ...result.accepted.map(
        (a) =>
          `- ${a.headline} (id ${a.id}, shelf: ${a.shelf})${a.possible_duplicate_of ? ` [flagged: possible duplicate of "${a.possible_duplicate_of.matched_title}", score ${a.possible_duplicate_of.similarity_score}]` : ""}${a.override_reason ? " [override logged]" : ""}`,
      ),
      ...(result.skipped.length ? ["", "Refused:"] : []),
      ...result.skipped.map(
        (s) => `- ${s.headline}: ${s.reason}${s.matched_url ? ` ${s.matched_url}` : ""}`,
      ),
      "",
      "Commissioned items move to the Writing Desk; intelligence_brief lists them with their lead ids under Promoted to Writing Desk.",
    ];

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: { accepted: result.accepted, skipped: result.skipped },
    };
  },
});
