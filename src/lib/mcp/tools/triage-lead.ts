import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";
import { AGENT_WRITE_WINDOW_MINUTES, writeVerifyDeadline } from "@/lib/newsroom/workflow";

const PILLARS = [
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
] as const;

export default defineTool({
  name: "triage_lead",
  title: "Record an editorial triage decision",
  description:
    "Record your editorial judgement on a candidate lead from `list_triage_queue`: approve it for writing with a priority, reader-value angle, pillar and format, or reject it with a reason. Approved leads move straight into `list_writing_tasks`. Rejected leads leave the desk.",
  inputSchema: {
    lead_id: z.string().uuid().describe("The lead_id from list_triage_queue."),
    decision: z
      .enum(["approve", "reject"])
      .describe("approve sends it to the writing queue; reject spikes it."),
    reason: z
      .string()
      .trim()
      .min(10)
      .max(400)
      .describe("One or two sentences on why Mwenendo covers this, or why it does not."),
    priority: z
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3)
      .describe("1 lowest, 5 highest. Approvals only."),
    angle: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe(
        "The reader-value angle in one declarative sentence. Never a question. Approvals only.",
      ),
    category: z
      .enum(PILLARS)
      .optional()
      .describe("The Mwenendo pillar this belongs under. Approvals only."),
    format: z
      .string()
      .trim()
      .max(60)
      .optional()
      .describe("Editorial format, for example news-story, explainer, analysis. Approvals only."),
    compliance_notes: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe(
        "Anything the writer must handle: single source, claim needing corroboration, legal sensitivity.",
      ),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const db = dbForUser(ctx);
    const { data: lead, error: readError } = await db
      .from("newsroom_leads")
      .select("id, title, status, risk_flags, topic, angle, format_slug, priority")
      .eq("id", input.lead_id)
      .maybeSingle();

    if (readError) {
      return {
        content: [{ type: "text", text: `Could not read that lead: ${readError.message}` }],
        isError: true,
      };
    }
    if (!lead) {
      return {
        content: [{ type: "text", text: "No lead with that id is on the desk." }],
        isError: true,
      };
    }

    const flags = new Set<string>([
      ...((lead.risk_flags as string[] | null) ?? []),
      "agent_triaged",
    ]);
    if (input.compliance_notes) flags.add("agent_note");

    const approve = input.decision === "approve";
    const patch: Record<string, unknown> = {
      risk_flags: Array.from(flags),
      status: approve ? "writing" : "rejected",
      review_reason: [input.reason, input.compliance_notes].filter(Boolean).join(" ").slice(0, 300),
    };
    if (approve) {
      patch.priority = input.priority;
      patch.needs_review = false;
      patch.review_hold_until = null;
      // Approval is an assignment on the same clock as other agent tasks.
      patch.write_deadline_at = writeVerifyDeadline(AGENT_WRITE_WINDOW_MINUTES);
      if (input.angle) patch.angle = input.angle;
      if (input.format) patch.format_slug = input.format;
      if (input.category) patch.topic = input.category;
    }

    const { error } = await db
      .from("newsroom_leads")
      .update(patch as never)
      .eq("id", input.lead_id);
    if (error) {
      return {
        content: [{ type: "text", text: `Could not save the decision: ${error.message}` }],
        isError: true,
      };
    }

    const text = approve
      ? `Approved "${lead.title}" at priority ${input.priority}. It is now a writing task: pick it up with list_writing_tasks and file with submit_article.`
      : `Rejected "${lead.title}". It has left the desk.`;

    return {
      content: [{ type: "text", text }],
      structuredContent: {
        lead_id: input.lead_id,
        decision: input.decision,
        priority: approve ? input.priority : null,
        angle: approve ? (input.angle ?? null) : null,
        category: approve ? (input.category ?? null) : null,
      },
    };
  },
});
