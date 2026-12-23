import { defineTool } from "../framework";
import { z } from "zod";
import { completeVisualTask, failVisualTask } from "@/lib/newsroom/visual-queue.server";
import { AGENT_IMAGE_BRIEF, isFragileImageHost } from "@/lib/newsroom/agent-image-spec";
import { isDefaultPlaceholderImage } from "@/lib/newsroom/picture-checklist";

export default defineTool({
  name: "submit_visual_asset",
  title: "Return a finished visual asset",
  description:
    "Hand a finished picture back to Mwenendo for a claimed visual task. Search `search_image_library` first and reuse a photograph marked reusable; if nothing suits, generate a new picture with your own image engine (ChatGPT or Grok) to the Mwenendo picture standard and host it at a permanent public URL. Mwenendo stores the asset and reuses it for the article preview, the link post and the social cards, so do not produce separate versions per platform. If the task cannot be completed, send it back with failed = true and a short reason instead of returning an unsuitable picture.",
  inputSchema: {
    task_id: z.string().uuid().describe("The claimed task ID."),
    asset_url: z
      .string()
      .optional()
      .describe(
        "Permanent public URL of the finished image. Never a link from a social network, a search result or the source article: those expire and leave the card blank.",
      ),
    asset_base64: z
      .string()
      .min(100)
      .optional()
      .describe(
        "The finished picture's bytes, base64 encoded, for a picture generated inside your chat (local files cannot be fetched). Use instead of asset_url.",
      ),
    failed: z.boolean().default(false).describe("True when the task could not be completed."),
    reason: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("Short explanation when the task failed."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async ({ task_id, asset_url, asset_base64, failed, reason }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    if (!failed && asset_base64) {
      try {
        const m = await import("@/lib/mcp/external-image.server");
        const bytes = m.base64ToBytes(asset_base64);
        const mime = m.sniffMime(bytes);
        if (!mime || bytes.length > m.MAX_UPLOAD_BYTES) {
          return {
            content: [
              { type: "text", text: "asset_base64 must be a PNG, JPEG or WebP under 10 MB." },
            ],
            isError: true,
          };
        }
        asset_url = (
          await m.storeGeneratedImage({
            bytes,
            mime,
            purpose: "article_cover",
            provider: "upload",
            aspect: "custom",
          })
        ).url;
      } catch (e) {
        return {
          content: [{ type: "text", text: `Could not store the picture: ${(e as Error).message}` }],
          isError: true,
        };
      }
    } else if (
      !failed &&
      asset_url &&
      isFragileImageHost(asset_url) &&
      /^https?:\/\//i.test(asset_url)
    ) {
      // Temporary links (for example ChatGPT image links) are copied into permanent storage now.
      const { archiveExternalImage } = await import("@/lib/newsroom/visual-assets.server");
      const kept = await archiveExternalImage({
        url: asset_url,
        ref: {},
        purpose: "source-photo",
        source: "agent",
      });
      if (kept !== asset_url) asset_url = kept;
    }
    if (failed || !asset_url) {
      await failVisualTask(task_id, reason || "No asset returned.");
      return {
        content: [
          {
            type: "text",
            text: "Recorded as failed. Mwenendo will fall back to its own renderer.",
          },
        ],
        structuredContent: { completed: false },
      };
    }
    if (isFragileImageHost(asset_url) || isDefaultPlaceholderImage(asset_url)) {
      return {
        content: [
          {
            type: "text",
            text: `Not accepted. That link is a placeholder or sits on a host whose pictures expire, so the card would go out blank. Reuse a gallery photograph from \`search_image_library\`, or generate a new one with ChatGPT or Grok and host it permanently.\n\n${AGENT_IMAGE_BRIEF}`,
          },
        ],
        structuredContent: { completed: false, reason: "unusable_image" },
        isError: true,
      };
    }

    const task = await completeVisualTask(task_id, asset_url);
    if (!task) {
      return {
        content: [{ type: "text", text: "That task could not be completed: it no longer exists." }],
        structuredContent: { completed: false },
        isError: true,
      };
    }
    return {
      content: [
        {
          type: "text",
          text: `Asset accepted for ${task.asset_type} on article ${task.article_id ?? task.story_id}.`,
        },
      ],
      structuredContent: { completed: true, task },
    };
  },
});
