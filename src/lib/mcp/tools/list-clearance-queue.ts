import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";

export default defineTool({
  name: "list_clearance_queue",
  title: "List Picture Posts and Data Cards waiting for clearance",
  description:
    "Only works while Mwenendo's social publishing mode is AUTOMATIC. Returns the Picture Posts and Data Cards waiting for clearance, with each item's strap, social leads, picture and the house checks it still fails. When the mode is hybrid or manual it returns active false and no items: stand down and leave clearance to the desk.",
  inputSchema: {
    limit: z.number().int().min(1).max(30).default(15).describe("Maximum items of each kind."),
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    if (!ctx.isAuthenticated())
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    const { listClearanceQueue } = await import("@/lib/newsroom/agent-clearance.server");
    const result = await listClearanceQueue(dbForUser(ctx), input.limit);
    const { imageBlocksFor } = await import("../image-content");
    const pictures = await imageBlocksFor([
      ...result.picture_posts.map((p) => ({
        url: p.photo_url,
        label: `Picture Post ${p.queue_id} picture ("${p.headline ?? ""}")`,
      })),
      ...(
        result.data_cards as Array<{
          id: string;
          headline?: string | null;
          photo_url?: string | null;
        }>
      ).map((c) => ({
        url: c.photo_url ?? null,
        label: `Data Card ${c.id} picture ("${c.headline ?? ""}")`,
      })),
    ]);
    return {
      content: [{ type: "text", text: JSON.stringify(result) }, ...pictures],
      structuredContent: result,
    };
  },
});
