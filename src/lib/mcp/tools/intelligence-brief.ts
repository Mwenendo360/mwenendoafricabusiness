import { defineTool } from "../framework";
import { z } from "zod";
import { briefBoard, deskNeeds } from "@/lib/newsroom/intelligence-feed.server";

export default defineTool({
  name: "intelligence_brief",
  title: "Read the Mwenendo Hourly News Brief board",
  description:
    "Read Mwenendo's internal intelligence board: the developments and editorial opportunities currently on each shelf, plus what the desk is short of. Call this before filing anything so you add what is missing rather than repeating what is already there. The board is internal working intelligence, never published as an article.",
  inputSchema: {
    per_shelf: z
      .number()
      .int()
      .min(1)
      .max(10)
      .default(5)
      .describe("How many items to show per shelf."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ per_shelf }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const { feedHealth } = await import("@/lib/newsroom/feed-health.server");
    const [board, needs, health] = await Promise.all([
      briefBoard(per_shelf),
      deskNeeds(),
      feedHealth(),
    ]);
    const agent = health.agent;

    const text = [
      agent.status === "healthy"
        ? `Filing record: on schedule, last filing ${agent.hoursSince ?? 0} hour(s) ago. File again this hour.`
        : `Filing record: ${agent.message} The desk expects one submit_intelligence call every hour. File now.`,
      "",
      `Hourly News Brief: ${board.total} open item${board.total === 1 ? "" : "s"}.`,
      ...board.shelves
        .filter((s) => s.items.length)
        .map((s) =>
          [
            `\n${s.label}`,
            ...s.items.map(
              (i) =>
                `- ${i.headline} [${i.suggested_format ?? "unfiled"}, importance ${i.importance}, ${i.verification_status}]${i.source_name ? ` (${i.source_name})` : ""}`,
            ),
          ].join("\n"),
        ),
      ...(board.promoted?.length
        ? [
            "",
            "Promoted to Writing Desk (last 6 hours):",
            ...board.promoted.map(
              (p) =>
                `- ${p.headline} [lead ${p.lead_id ?? "pending"}, ${p.format ?? "news-story"}]`,
            ),
          ]
        : []),
      "",
      "Thinnest shelves over the last seven days:",
      ...needs.thin_categories.map((c) => `- ${c.category}: ${c.published_last_7_days} published`),
      `Leads in production: ${needs.queued_leads}.`,
    ].join("\n");

    return {
      content: [{ type: "text", text }],
      structuredContent: { board, needs, filing: agent },
    };
  },
});
