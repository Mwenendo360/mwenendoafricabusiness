import { defineTool } from "../framework";
import { z } from "zod";

import { PAID_IMAGE_EDITOR_ONLY } from "@/lib/newsroom/agent-image-spec";

export default defineTool({
  name: "generate_image",
  title: "Generate a picture in-app",
  description: PAID_IMAGE_EDITOR_ONLY,
  inputSchema: {
    prompt: z.string().trim().min(10).max(2000),
    purpose: z.enum(["article_cover", "picture_post"]),
    story_id: z.string().uuid().optional(),
    aspect: z.enum(["16:9", "1:1", "4:5"]).default("16:9"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  handler: async (_input, ctx) => {
    if (!ctx.isAuthenticated())
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    return { content: [{ type: "text", text: PAID_IMAGE_EDITOR_ONLY }], isError: true };
  },
});
