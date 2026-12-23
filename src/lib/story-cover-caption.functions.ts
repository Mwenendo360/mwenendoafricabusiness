import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { firestoreAdmin } from "@/lib/firebase/db.server";
import { GEMINI_MODELS, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";

/**
 * Generate an SEO-compliant, single-sentence caption for a news story's
 * cover image using Gemini vision + story context. Persists the result to
 * news_stories.cover_alt (used as alt + caption downstream on publish).
 */
export const generateStoryCoverCaption = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: story, error } = await context.db
      .from("news_stories")
      .select("id, user_id, title, headline, dek, cover_image_url, seo_json")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!story) throw new Error("Story not found");
    if (story.user_id !== context.userId) {
      const [{ data: a }, { data: m }] = await Promise.all([
        context.db.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
        context.db.rpc("has_role", { _user_id: context.userId, _role: "moderator" }),
      ]);
      if (a !== true && m !== true) throw new Error("Not allowed");
    }
    if (!story.cover_image_url) throw new Error("This story has no cover image");

    if (!hasGeminiApiKey()) throw new Error("GEMINI_API_KEY is not configured");

    const seo = (story.seo_json ?? {}) as Record<string, unknown>;
    const keywords = Array.isArray(seo.keywords)
      ? (seo.keywords as string[]).slice(0, 6).join(", ")
      : "";

    const system =
      "You are a newsroom photo editor writing SEO-friendly captions. " +
      "Write ONE caption sentence (max 160 characters) describing what is visible in the photograph " +
      "and tying it to the article's topic. Naturally incorporate 1–2 of the provided keywords when relevant. " +
      "Be factual, neutral, concrete, present tense. No emojis, hashtags, quotes, attribution prefix, or 'Caption:' label. " +
      "Do not invent identities of unrecognizable people or places.";

    const userText = [
      story.headline ? `Headline: ${story.headline}` : `Title: ${story.title}`,
      story.dek ? `Dek: ${story.dek}` : null,
      keywords ? `Target keywords: ${keywords}` : null,
      "Write the SEO caption for the attached image.",
    ]
      .filter(Boolean)
      .join("\n");

    let imageUrl: string = story.cover_image_url;
    if (!imageUrl.startsWith("data:")) {
      try {
        const imgRes = await fetch(imageUrl, { headers: { Accept: "image/*" } });
        if (!imgRes.ok) throw new Error(`image fetch ${imgRes.status}`);
        const buf = new Uint8Array(await imgRes.arrayBuffer());
        if (buf.byteLength > 12 * 1024 * 1024) throw new Error("image too large");
        const mime = (imgRes.headers.get("content-type") ?? "image/jpeg").split(";")[0];
        imageUrl = `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
      } catch {
        throw new Error("Could not read the cover image. Re-upload it and try again.");
      }
    }

    const raw = await geminiText({
      model: GEMINI_MODELS.text,
      system,
      user: userText,
      image: imageUrl,
    });
    const caption = raw
      .replace(/^["']+|["']+$/g, "")
      .replace(/^\s*caption\s*:\s*/i, "")
      .trim()
      .slice(0, 300);
    if (!caption) throw new Error("AI returned no caption");

    const { error: upErr } = await firestoreAdmin
      .from("news_stories")
      .update({ cover_alt: caption })
      .eq("id", story.id);
    if (upErr) throw new Error(upErr.message);

    return { caption };
  });
