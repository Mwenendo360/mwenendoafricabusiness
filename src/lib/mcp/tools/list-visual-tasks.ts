import { defineTool } from "../framework";
import { z } from "zod";
import { listPendingVisualTasks } from "@/lib/newsroom/visual-queue.server";

export default defineTool({
  name: "list_visual_tasks",
  title: "List visual tasks waiting in the newsroom queue",
  description:
    "Return the visual assets Mwenendo currently needs: article images, picture-post images, infographics, collage components and social adaptations. Each task names the article, the asset type, the required dimensions and the instructions. Mwenendo only queues a task when no existing asset can be reused, so every task here is genuinely required. Claim a task with claim_visual_task before producing anything.",
  inputSchema: {
    limit: z.number().int().min(1).max(20).default(5).describe("How many tasks to return."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ limit }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    const tasks = await listPendingVisualTasks(limit);
    if (tasks.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: "No visual tasks are waiting. Nothing needs to be produced right now.",
          },
        ],
        structuredContent: { tasks: [] },
      };
    }
    const text = tasks
      .map(
        (t) =>
          `- ${t.id}\n  type: ${t.asset_type}\n  article: ${t.article_id ?? t.story_id}\n  size: ${t.aspect}${t.width && t.height ? ` (${t.width}x${t.height})` : ""}\n  priority: ${t.priority}\n  instructions: ${t.instructions ?? "(none)"}\n  brief: ${t.prompt.slice(0, 700)}`,
      )
      .join("\n\n");
    return { content: [{ type: "text", text }], structuredContent: { tasks } };
  },
});
