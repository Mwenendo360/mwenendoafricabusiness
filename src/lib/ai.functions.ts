import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";

// ─── aiSummarize ─────────────────────────────────────────────────────────────
export const aiSummarize = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(20).max(60_000),
        style: z.enum(["tldr", "bullets", "paragraph", "headline", "dek"]).default("bullets"),
        maxWords: z.number().int().min(20).max(500).default(120),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const styleHint = {
      tldr: "Write a 1–2 sentence TL;DR.",
      bullets: "Write 3–5 concise bullet points (use '- ' for each).",
      paragraph: "Write one tight paragraph.",
      headline: "Write a single punchy headline (max 12 words). No punctuation at the end.",
      dek: "Write a single-sentence dek/subhead (max 25 words) that complements a news headline.",
    }[data.style];
    const summary = await geminiText({
      system:
        `You are an expert editor. Summarize the user's text faithfully. ${styleHint} ` +
        `Keep it under ${data.maxWords} words. Do not invent facts. Output only the summary.`,
      user: data.text,
      maxTokens: 800,
    });
    return { summary };
  });

// ─── aiTranslate ─────────────────────────────────────────────────────────────
export const aiTranslate = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(1).max(60_000),
        targetLang: z.string().trim().min(2).max(40),
        preserveFormatting: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const translation = await geminiText({
      system:
        `You are an expert translator. Translate the user's text into ${data.targetLang}. ` +
        (data.preserveFormatting
          ? "Preserve markdown headings, bullet lists, and paragraph breaks exactly."
          : "Use clear natural prose.") +
        " Output only the translation with no commentary.",
      user: data.text,
      maxTokens: 3500,
    });
    return { translation };
  });

// ─── aiProofread ─────────────────────────────────────────────────────────────
export const aiProofread = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(5).max(60_000),
        tone: z.enum(["standard", "crisp", "formal", "warm", "editorial"]).default("standard"),
        british: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const toneNote = {
      standard: "Clean, idiomatic grammar and punctuation.",
      crisp: "Tighten wordiness and passive voice; keep every fact intact.",
      formal: "Formal publication register.",
      warm: "Clear, approachable, reader-friendly tone.",
      editorial: "Authoritative business journalism register, like FT or The Economist.",
    }[data.tone];
    const corrected = await geminiText({
      system:
        `Proofread and refine the user's text. ${toneNote} ` +
        (data.british ? "Use British English spelling. " : "") +
        "Preserve markdown structure. Output only the revised text.",
      user: data.text,
      maxTokens: 3500,
    });
    return { corrected };
  });

// ─── aiDraftPost ─────────────────────────────────────────────────────────────
export const aiDraftPost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().trim().min(3).max(500),
        kind: z.enum(["news", "blog", "howto", "analysis", "opinion"]).default("news"),
        angle: z.string().trim().max(400).optional(),
        audience: z.string().trim().max(200).optional(),
        lengthWords: z.number().int().min(150).max(2000).default(550),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const kindGuide = {
      news: "Inverted-pyramid news report: punchy headline, 1-sentence standfirst, crisp dateline-free lede, key figures & attribution.",
      blog: "Engaging editorial blog post with a compelling hook, scannable H2 subheadings, and a clear takeaway.",
      howto: "Practical step-by-step guide with numbered actions and concrete tips.",
      analysis: "Deep analytical piece framing what happened, why it matters, and what comes next.",
      opinion: "Thoughtful signed-style column with a clear thesis supported by reasoned argument.",
    }[data.kind];

    const raw = await geminiText({
      system:
        `You are a senior editor drafting an original piece of journalism/writing. ${kindGuide}\n` +
        (data.angle ? `Editorial angle: ${data.angle}\n` : "") +
        (data.audience ? `Target readers: ${data.audience}\n` : "") +
        `Target length: roughly ${data.lengthWords} words.\n` +
        `Do not fabricate specific statistics or quotes; use "[verify figure]" placeholders if needed.\n` +
        `Format your response strictly as:\nTITLE: <one line title>\nEXCERPT: <one sentence summary>\nBODY:\n<markdown body with ## subheadings>`,
      user: `Topic: ${data.topic}`,
      maxTokens: 2800,
    });

    const titleMatch = raw.match(/^TITLE:\s*(.+)$/m);
    const excerptMatch = raw.match(/^EXCERPT:\s*(.+)$/m);
    const bodyMatch = raw.split(/^BODY:\s*\n?/m)[1];
    return {
      title: (titleMatch?.[1] ?? data.topic).trim(),
      excerpt: (excerptMatch?.[1] ?? "").trim(),
      body: (bodyMatch ?? raw).trim(),
    };
  });

// ─── aiRewriteSelection ──────────────────────────────────────────────────────
export const aiRewriteSelection = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(5).max(15_000),
        instruction: z
          .enum(["shorter", "clearer", "punchier", "expand", "simplify", "british"])
          .default("clearer"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const instr = {
      shorter: "Cut word count by roughly a third without losing any meaning.",
      clearer: "Make the sentence structure sharper and easier to read on the first pass.",
      punchier: "Give it sharper verbs and stronger editorial rhythm.",
      expand: "Flesh this out cleanly with one or two extra explanatory sentences.",
      simplify: "Explain this in plain everyday English for a broad audience.",
      british: "Convert spelling and idiom to clean British English.",
    }[data.instruction];
    const rewritten = await geminiText({
      system: `Rewrite the provided passage. ${instr} Return only the rewritten passage.`,
      user: data.text,
      maxTokens: 1500,
    });
    return { rewritten };
  });

// ─── aiGenerateScript ────────────────────────────────────────────────────────
export const aiGenerateScript = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().trim().min(3).max(500),
        format: z.enum(["video_reel", "podcast", "explainer", "voiceover"]).default("video_reel"),
        durationSec: z.number().int().min(15).max(600).default(45),
        style: z.string().trim().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiText } = await import("@/lib/gemini/server");
    const targetWords = Math.round((data.durationSec / 60) * 145);
    const script = await geminiText({
      system:
        `Write a spoken script for a ${data.format.replace("_", " ")} running roughly ${data.durationSec} seconds (~${targetWords} words). ` +
        (data.style ? `Style: ${data.style}. ` : "") +
        "Include brief [VISUAL] or [BEAT] cues where helpful. Keep sentences short and speakable.",
      user: `Subject: ${data.topic}`,
      maxTokens: 2000,
    });
    return { script };
  });

// ─── aiSpeakText (Gemini TTS) ────────────────────────────────────────────────
export const aiSpeakText = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(2).max(4000),
        voice: z
          .enum([
            "alloy",
            "ash",
            "ballad",
            "coral",
            "echo",
            "fable",
            "nova",
            "onyx",
            "sage",
            "shimmer",
            "verse",
          ])
          .default("onyx"),
        style: z.string().trim().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { geminiSpeak } = await import("@/lib/gemini/server");
    const audio = await geminiSpeak({
      text: data.text,
      voice: data.voice,
      style: data.style ?? "Clear, authoritative news anchor with a measured pace.",
    });
    return { audioBase64: audio.base64, mimeType: audio.mimeType };
  });
