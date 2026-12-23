import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";
import { clientLabel, findOverlap, loadWorkInHand } from "../dedupe";
import { fingerprint } from "@/lib/newsroom/dedupe";
import { clusterKeyFor } from "@/lib/newsroom/ai.server";

export default defineTool({
  name: "submit_lead",
  title: "Submit a story lead",
  description:
    "Send a story idea or lead into the Mwenendo newsroom queue. Requires an editor account. The lead is checked against published articles, leads already queued and stories in production, and is rejected when it repeats one of them. Accepted leads enter the automated desk for writing and verification.",
  inputSchema: {
    title: z
      .string()
      .trim()
      .min(6)
      .max(200)
      .describe("Working headline or short description of the lead."),
    summary: z
      .string()
      .trim()
      .min(20)
      .max(2000)
      .describe("What the story is about and why it matters."),
    url: z.string().url().optional().describe("Primary source link, where one exists."),
    angle: z.string().trim().max(500).optional().describe("Suggested angle for the piece."),
    content_type: z
      .string()
      .trim()
      .optional()
      .describe("Intended format, e.g. news-story, analysis, explainer, opinion, editorial."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async ({ title, summary, url, angle, content_type }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    const client = clientLabel(ctx);

    // The newsroom is the referee: check the lead against everything in hand.
    const inHand = await loadWorkInHand(db);
    const overlap = findOverlap(title, inHand, url ?? null);

    if (overlap?.level === "close") {
      const where =
        overlap.item.kind === "published"
          ? `already published: "${overlap.item.title}"${overlap.item.url ? ` (${overlap.item.url})` : ""}`
          : `already in hand as a ${overlap.item.kind}${overlap.item.status ? ` (${overlap.item.status})` : ""}: "${overlap.item.title}"`;
      return {
        content: [
          {
            type: "text",
            text: `Not filed. This story is ${where}. File a genuine follow-up with a new development, a new number or a new voice instead of repeating it.`,
          },
        ],
        structuredContent: {
          filed: false,
          reason: "duplicate",
          match: overlap.item,
          score: overlap.score,
        },
        isError: true,
      };
    }

    const followUp = overlap?.level === "near" ? overlap.item : null;
    const signals = [
      { kind: "mcp_submission", client, submitted_at: new Date().toISOString() },
      ...(followUp
        ? [
            {
              kind: "possible_followup",
              title: followUp.title,
              url: followUp.url,
              of: followUp.kind,
            },
          ]
        : []),
    ];

    const { data, error } = await db
      .from("newsroom_leads")
      .insert({
        title,
        summary,
        url: url ?? null,
        angle: angle ?? null,
        content_type: content_type ?? null,
        origin: client ? `mcp:${client}` : "mcp",
        status: "new",
        title_fingerprint: fingerprint(title),
        cluster_key: clusterKeyFor(title),
        signals,
        ...(followUp ? { review_reason: `Possible follow-up of "${followUp.title}"` } : {}),
      })
      .select("id, title, status, created_at")
      .maybeSingle();

    if (error) {
      const denied = /permission|row-level security/i.test(error.message);
      return {
        content: [
          {
            type: "text",
            text: denied ? "This account is not allowed to file newsroom leads." : error.message,
          },
        ],
        isError: true,
      };
    }

    return {
      content: [
        {
          type: "text",
          text: followUp
            ? `Lead filed as a possible follow-up of "${followUp.title}": ${data?.title ?? title}`
            : `Lead filed: ${data?.title ?? title}`,
        },
      ],
      structuredContent: { filed: true, lead: data, follow_up_of: followUp?.title ?? null },
    };
  },
});
