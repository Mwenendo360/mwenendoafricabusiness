import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";

const blankToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);

export default defineTool({
  name: "review_data_card",
  title: "Review and clear a Data Card",
  description:
    "Only acts while social publishing is AUTOMATIC; in manual or hybrid mode it refuses and you must stand down. Check the card's figure, comparison and explanation against its source, polish the social lead (specific, accurate, KSh first with dollars, no em dash), and confirm the background picture is present, relevant and of good quality. Pass a reusable image_url from `search_image_library` to replace a missing or weak background. The card is cleared into the paced queue only when you confirm the picture.",
  inputSchema: {
    card_id: z.string().uuid().describe("Data Card id from list_clearance_queue."),
    social_lead: z
      .preprocess(blankToNull, z.string().trim().min(20).max(1500).nullish())
      .describe("Improved social lead. Omit to keep."),
    image_url: z
      .preprocess(blankToNull, z.string().url().nullish())
      .describe("Replacement background picture."),
    image_relevant: z
      .boolean()
      .describe("You confirm the background picture fits this card's subject."),
    image_quality_ok: z
      .boolean()
      .describe("You confirm the background picture is sharp and free of baked-in text."),
    platforms: z
      .array(z.enum(["facebook", "twitter", "linkedin", "whatsapp"]))
      .min(1)
      .default(["facebook", "twitter", "linkedin"]),
    review_note: z
      .string()
      .trim()
      .min(5)
      .max(400)
      .describe("One line on what you checked or changed."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    if (!ctx.isAuthenticated())
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    const { reviewDataCard } = await import("@/lib/newsroom/agent-clearance.server");
    const result = await reviewDataCard(dbForUser(ctx), input);
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError: !result.ok,
    };
  },
});
