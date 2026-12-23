import { defineTool } from "../framework";
import { z } from "zod";

export default defineTool({
  name: "upload_image",
  title: "Upload a picture made elsewhere",
  description:
    "Store a picture you generated with your own image engine (ChatGPT, Grok, Claude or any other) on Mwenendo's permanent public host. For a picture generated inside your chat (a local file such as /mnt/data/image.png), read the file and send its bytes as image_base64: Mwenendo cannot reach files in your sandbox. In Python: base64.b64encode(open(path,'rb').read()).decode(). Use image_url only for a public http(s) link (even a temporary one; Mwenendo downloads it now). Returns a permanent URL to pass as image_url to `review_picture_post` or cover_image_url to `submit_article` / `revise_article`, plus the picture itself so you can check it. A stored picture counts as new and can be used on one Picture Post only.",
  inputSchema: {
    image_url: z
      .string()
      .optional()
      .describe(
        "Public http(s) link to the picture, or a data: URI. Never a local file path; send local files as image_base64.",
      ),
    image_base64: z
      .string()
      .min(100)
      .optional()
      .describe("The image bytes, base64 encoded (a data: prefix is allowed)."),
    mime_type: z
      .enum(["image/png", "image/jpeg", "image/webp"])
      .optional()
      .describe("Optional; detected from the file itself."),
    purpose: z.enum(["article_cover", "picture_post"]),
    story_id: z.string().uuid().optional().describe("The article this picture is for."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  handler: async ({ image_url, image_base64, mime_type, purpose, story_id }, ctx) => {
    if (!ctx.isAuthenticated())
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    const fail = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });
    if (image_url && /^data:image\//i.test(image_url.trim())) {
      image_base64 = image_url.trim();
      image_url = undefined;
    }
    if (image_url && !/^https?:\/\//i.test(image_url.trim())) {
      return fail(
        "That is a local file reference, which Mwenendo's server cannot reach. Read the file and send its bytes as image_base64 instead, for example in Python: base64.b64encode(open('/mnt/data/image.png','rb').read()).decode(). mime_type is optional.",
      );
    }
    if (!image_url && !image_base64)
      return fail("Send image_base64 (for a picture made in your chat) or a public image_url.");
    const m = await import("@/lib/mcp/external-image.server");
    let bytes: Uint8Array;
    if (image_url) {
      if (!/^https?:\/\//i.test(image_url)) return fail("image_url must be an http(s) link.");
      try {
        const res = await fetch(image_url, {
          redirect: "follow",
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; MwenendoImageBot/1.0)",
            Accept: "image/*",
          },
        });
        if (!res.ok) return fail(`Could not download the picture (${res.status}).`);
        const len = Number(res.headers.get("content-length") ?? 0);
        if (len > m.MAX_UPLOAD_BYTES) return fail("Picture is larger than 10 MB.");
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        return fail(`Could not download the picture: ${(e as Error).message}`);
      }
    } else {
      try {
        bytes = m.base64ToBytes(image_base64!);
      } catch {
        return fail("image_base64 is not valid base64.");
      }
    }
    if (bytes.length > m.MAX_UPLOAD_BYTES) return fail("Picture is larger than 10 MB.");
    const actual = m.sniffMime(bytes);
    if (!actual) return fail("Only PNG, JPEG or WebP pictures are accepted.");
    if (image_base64 && !image_url) {
      if (mime_type && actual !== mime_type)
        return fail(`mime_type says ${mime_type} but the file is ${actual}.`);
    }
    try {
      const saved = await m.storeGeneratedImage({
        bytes,
        mime: actual,
        purpose,
        storyId: story_id,
        provider: "upload",
        aspect: "custom",
      });
      let b64 = "";
      if (bytes.length <= 1_500_000) {
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
        b64 = btoa(bin);
      }
      const preview = b64 ? [{ type: "image" as const, data: b64, mimeType: actual }] : [];
      return {
        content: [{ type: "text", text: `Stored. Permanent URL: ${saved.url}` }, ...preview],
        structuredContent: {
          url: saved.url,
          asset_id: saved.id,
          purpose,
          story_id: story_id ?? null,
          source: image_url ? "url" : "base64",
        },
      };
    } catch (e) {
      return fail((e as Error).message);
    }
  },
});
