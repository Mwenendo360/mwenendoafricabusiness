import { defineTool } from "../framework";
import { z } from "zod";
import { claimVisualTask } from "@/lib/newsroom/visual-queue.server";
import { clientLabel } from "../dedupe";

export default defineTool({
  name: "claim_visual_task",
  title: "Claim a visual task",
  description:
    "Take ownership of one visual task before producing it. A task can only be held by one assistant at a time, so a claim that returns nothing means another assistant already has it: move on to the next task. The claim expires after ten minutes if no asset is returned.",
  inputSchema: {
    task_id: z.string().uuid().describe("The task ID from list_visual_tasks."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async ({ task_id }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const task = await claimVisualTask(task_id, clientLabel(ctx) ?? "assistant");
    if (!task) {
      return {
        content: [
          {
            type: "text",
            text: "That task is already being handled by another assistant, or no longer exists.",
          },
        ],
        structuredContent: { claimed: false },
        isError: true,
      };
    }
    return {
      content: [
        {
          type: "text",
          text: `Claimed ${task.id}.\ntype: ${task.asset_type}\nsize: ${task.aspect}\ninstructions: ${task.instructions ?? "(none)"}\n\nBRIEF\n${task.prompt}\n\nReturn the finished picture with submit_visual_asset, using a publicly reachable image URL.`,
        },
      ],
      structuredContent: { claimed: true, task },
    };
  },
});
