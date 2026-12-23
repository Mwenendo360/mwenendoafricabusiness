import { defineTool } from "../framework";
import { z } from "zod";
import { dbForUser } from "../firebase";

const blankToNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);

export default defineTool({
  name: "review_picture_post",
  title: "Review, polish and clear a Picture Post",
  description:
    "Only acts while social publishing is AUTOMATIC; in manual or hybrid mode it refuses and you must stand down. Polish the strap (10 to 15 words, named actor, strong verb, the strongest accurate hook, never a question, no em dash, British English) and the per-platform social leads (specific, accurate, no boilerplate). Judge the picture yourself: it must be present, relevant to the story and of good quality. PICTURE POSTS NEVER RECYCLE IMAGES: never take a picture from `search_image_library` or another story. Reuse the same story’s existing picture if suitable, or upload a supplied picture; if neither is suitable, leave it for an editor. Paid picture generation is editor-only. Pictures already used by another story are refused. The post is cleared only when every house check passes and you confirm image_relevant and image_quality_ok.",
  inputSchema: {
    queue_id: z.string().uuid().describe("queue_id from list_clearance_queue."),
    strap: z
      .preprocess(blankToNull, z.string().trim().min(20).max(160).nullish())
      .describe("Improved strap burned onto the card. Omit to keep."),
    captions: z
      .record(
        z.enum(["facebook", "twitter", "linkedin", "whatsapp"]),
        z.string().trim().min(20).max(2000),
      )
      .nullish()
      .describe("Improved social lead per platform. Omit platforms to keep."),
    image_url: z
      .preprocess(blankToNull, z.string().url().nullish())
      .describe(
        "An existing or supplied picture for this story. Never reuse another story’s picture or request paid generation.",
      ),
    generate_image: z
      .boolean()
      .default(false)
      .describe("Must stay false. Paid picture generation is editor-only; true is refused."),
    image_direction: z
      .preprocess(blankToNull, z.string().max(400).nullish())
      .describe("Short art direction for in-app generation."),
    image_relevant: z
      .boolean()
      .describe("You confirm the final picture depicts this story's subject."),
    image_quality_ok: z
      .boolean()
      .describe(
        "You confirm the final picture is sharp, well composed and free of baked-in text or watermarks.",
      ),
    review_note: z
      .string()
      .trim()
      .min(5)
      .max(400)
      .describe("One line on what you changed and why."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    if (!ctx.isAuthenticated())
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    const { reviewPicturePost } = await import("@/lib/newsroom/agent-clearance.server");
    const result = await reviewPicturePost(
      dbForUser(ctx),
      ctx.getUserId?.() ?? ctx.userId ?? "",
      {
      ...input,
      captions: (input.captions ?? null) as Record<string, string> | null,
    });
    const content: Array<
      { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
    > = [{ type: "text", text: JSON.stringify(result) }];
    const photoUrl = (result as { photo_url?: string | null }).photo_url;
    if (photoUrl) {
      const { imageBlocks } = await import("../image-content");
      content.push(...(await imageBlocks(photoUrl, "Picture now on this post")));
    }
    return { content, structuredContent: result, isError: !result.ok };
  },
});
