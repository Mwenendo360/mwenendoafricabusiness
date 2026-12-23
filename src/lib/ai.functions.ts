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
    const [
      { geminiText },
      {
        PUNCTUATION_DIRECTIVE,
        VOICE_DIRECTIVE,
        HEADLINE_DIRECTIVE,
        KEY_HIGHLIGHTS_DIRECTIVE,
        scrubHouseStyle,
        opensWithQuestionWord,
        repairQuestionHeadline,
        stripAsteriskEmphasis,
      },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const styleHint = {
      tldr: "Write a 1 to 2 sentence TL;DR.",
      bullets: "Write 3 to 5 concise bullet points (use '- ' for each).",
      paragraph: "Write one tight paragraph.",
      headline:
        "Write a single punchy declarative headline (8 to 16 words). NEVER open with a question word (Why, How, What, When, Where, Who, Which) and never end with punctuation. " +
        HEADLINE_DIRECTIVE,
      dek:
        "Write a single-sentence teaser dek/Key Highlight (12 to 18 words) that complements a news headline without repeating the lead paragraph. " +
        KEY_HIGHLIGHTS_DIRECTIVE,
    }[data.style];

    const raw = await geminiText({
      system:
        `You are a senior Mwenendo editor. Summarise the user's text faithfully in British English. ${styleHint}\n` +
        `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
        `Keep it under ${data.maxWords} words. Do not invent facts or use em dashes. Output only the summary.`,
      user: data.text,
      maxTokens: 800,
    });

    let summary = normaliseBritishSpelling(scrubHouseStyle(raw)).trim();
    if (data.style === "headline") {
      summary = summary.replace(/[.!?]+$/, "").trim();
      if (opensWithQuestionWord(summary)) {
        summary = repairQuestionHeadline(summary);
      }
    } else if (data.style === "dek") {
      summary = stripAsteriskEmphasis(summary);
    }
    return { summary };
  });

// ─── aiTranslate ─────────────────────────────────────────────────────────────
export const aiTranslate = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(1).max(60_000),
        targetLang: z.string().trim().min(2).max(40).optional(),
        targetLanguage: z.string().trim().min(2).max(40).optional(),
        tone: z.string().trim().max(40).optional(),
        preserveFormatting: z.boolean().default(true),
      })
      .transform((v) => ({
        text: v.text,
        targetLang: v.targetLang ?? v.targetLanguage ?? "English",
        tone: v.tone,
        preserveFormatting: v.preserveFormatting,
      }))
      .parse(d),
  )
  .handler(async ({ data }) => {
    const [
      { geminiText },
      { PUNCTUATION_DIRECTIVE, scrubHouseStyle, stripEmDashes },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const isEnglish = /english/i.test(data.targetLang);
    const raw = await geminiText({
      system:
        `You are an expert newsroom translator. Translate the user's text faithfully into ${data.targetLang}. ` +
        (isEnglish ? "Use clean British English spelling. " : "") +
        (data.tone ? `Register: ${data.tone}. ` : "") +
        (data.preserveFormatting
          ? "Preserve markdown headings, links, bullet lists, and paragraph breaks exactly."
          : "Use clear natural prose.") +
        `\n${PUNCTUATION_DIRECTIVE}\nOutput only the translation with no commentary.`,
      user: data.text,
      maxTokens: 3500,
    });

    const translation = isEnglish
      ? normaliseBritishSpelling(scrubHouseStyle(raw)).trim()
      : stripEmDashes(raw).trim();
    return { translation, translated: translation };
  });

// ─── aiProofread ─────────────────────────────────────────────────────────────
export const aiProofread = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(5).max(60_000),
        tone: z.enum(["standard", "crisp", "formal", "warm", "editorial"]).default("standard"),
        british: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const [
      { geminiText },
      { PUNCTUATION_DIRECTIVE, VOICE_DIRECTIVE, scrubHouseStyle },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const toneNote = {
      standard: "Clean, idiomatic grammar and punctuation.",
      crisp: "Tighten wordiness and passive voice; keep every fact intact.",
      formal: "Formal publication register.",
      warm: "Clear, approachable, reader-friendly tone.",
      editorial: "Authoritative business journalism register, like FT or Mwenendo house style.",
    }[data.tone];

    const raw = await geminiText({
      system:
        `Proofread and refine the user's text to Mwenendo editorial standards. ${toneNote} ` +
        (data.british
          ? "Use British English spelling throughout (except official proper nouns). "
          : "") +
        `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
        "Preserve markdown structure, headings, and existing hyperlinks. Never invent facts. Output only the revised text.",
      user: data.text,
      maxTokens: 3500,
    });

    const scrubbed = scrubHouseStyle(raw).trim();
    const corrected = data.british ? normaliseBritishSpelling(scrubbed) : scrubbed;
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
    const [
      { geminiText },
      {
        articleStyleGuide,
        isConversationalFormat,
        CONVERSATIONAL_EXPLAINER_DIRECTIVE,
        scrubHouseStyle,
        limitEditorialDecimals,
        opensWithQuestionWord,
        repairQuestionHeadline,
        stripAsteriskEmphasis,
      },
      { normaliseBritishSpelling },
      { reviewArticleBody },
      { formatArticleBody },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
      import("@/lib/newsroom/prepublish-review"),
      import("@/lib/newsroom/format"),
    ]);

    const styleGuide = await articleStyleGuide();
    const formatSlug = data.kind === "howto" ? "how-to" : data.kind;
    const conversational = isConversationalFormat(formatSlug)
      ? `\n${CONVERSATIONAL_EXPLAINER_DIRECTIVE}`
      : "";

    const kindGuide = {
      news: "Inverted-pyramid news report: declarative headline, 12 to 18 word teaser standfirst, crisp dateline-free opening intro (no source citation in paragraph 1), key figures & inline attribution.",
      blog: "Engaging Mwenendo editorial feature with a compelling hook, story-specific ## subheadings every 250 to 300 words, and a concrete consequence.",
      howto:
        "Practical step-by-step explainer/guide with clear actions and everyday Kenyan/African context.",
      analysis: "Deep analytical piece framing what happened, why it matters, and what comes next.",
      opinion: "Signed-style column with a clear thesis supported by reasoned evidence.",
    }[data.kind];

    const raw = await geminiText({
      system:
        `You are a senior Mwenendo editor drafting an original piece of journalism. ${kindGuide}\n` +
        `${styleGuide}${conversational}\n` +
        (data.angle ? `Editorial angle: ${data.angle}\n` : "") +
        (data.audience ? `Target readers: ${data.audience}\n` : "") +
        `Target length: roughly ${data.lengthWords} words.\n` +
        `Do not fabricate specific statistics or quotes; use "[verify figure]" placeholders if a number is unavailable.\n` +
        `Format your response strictly as:\nTITLE: <one line declarative headline>\nEXCERPT: <one teaser highlight sentence, 12 to 18 words>\nBODY:\n<markdown body with story-specific ## subheadings every 250 to 300 words>`,
      user: `Topic: ${data.topic}`,
      maxTokens: 2800,
    });

    const titleMatch = raw.match(/^TITLE:\s*(.+)$/m);
    const excerptMatch = raw.match(/^EXCERPT:\s*(.+)$/m);
    const bodyMatch = raw.split(/^BODY:\s*\n?/m)[1];

    let title = normaliseBritishSpelling(scrubHouseStyle((titleMatch?.[1] ?? data.topic).trim()))
      .replace(/[.]+$/, "")
      .trim();
    if (opensWithQuestionWord(title, data.kind)) {
      title = repairQuestionHeadline(title);
    }

    const excerpt = normaliseBritishSpelling(
      stripAsteriskEmphasis(scrubHouseStyle((excerptMatch?.[1] ?? "").trim())),
    ).trim();

    const scrubbedBody = limitEditorialDecimals(scrubHouseStyle((bodyMatch ?? raw).trim()));
    const reviewed = reviewArticleBody(scrubbedBody);
    const body = formatArticleBody(reviewed.body);

    return { title, excerpt, body };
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
    const [
      { geminiText },
      { PUNCTUATION_DIRECTIVE, VOICE_DIRECTIVE, scrubHouseStyle },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const instr = {
      shorter: "Cut word count by roughly a third without losing any verified meaning or figure.",
      clearer: "Make the sentence structure sharper and easier to read on the first pass.",
      punchier: "Give it sharper verbs and stronger editorial rhythm without sensationalism.",
      expand:
        "Flesh this out cleanly with one or two extra explanatory sentences grounded in the passage.",
      simplify: "Explain this in plain everyday British English for a broad audience.",
      british: "Convert spelling and idiom to clean British English.",
    }[data.instruction];

    const raw = await geminiText({
      system:
        `Rewrite the provided passage in Mwenendo house style (British English, active voice). ${instr}\n` +
        `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
        "Keep every fact, number, quote, and markdown hyperlink accurate. Return only the rewritten passage.",
      user: data.text,
      maxTokens: 1500,
    });

    const rewritten = normaliseBritishSpelling(scrubHouseStyle(raw)).trim();
    return { rewritten };
  });

// ─── aiRewrite (freeform editor rewrite used by AIActionButton) ───────────────
export const aiRewrite = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().trim().min(5).max(20_000),
        instruction: z.string().trim().min(2).max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const [
      { geminiText },
      { PUNCTUATION_DIRECTIVE, VOICE_DIRECTIVE, scrubHouseStyle },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const raw = await geminiText({
      system:
        `Rewrite the provided passage according to the editor's instruction while following Mwenendo house style (British English, plain active prose).\n` +
        `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
        "Preserve all verified facts, numbers, quotes, and markdown hyperlinks unless the instruction explicitly changes scope. Output only the rewritten text.",
      user: `Instruction: ${data.instruction}\n\nText:\n${data.text}`,
      maxTokens: 2500,
    });

    const rewritten = normaliseBritishSpelling(scrubHouseStyle(raw)).trim();
    return { rewritten };
  });

// ─── aiQA (strictly context-grounded Q&A used by AIActionButton) ─────────────
export const aiQA = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        context: z.string().trim().min(10).max(60_000),
        question: z.string().trim().min(2).max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const [
      { geminiText },
      { PUNCTUATION_DIRECTIVE, VOICE_DIRECTIVE, scrubHouseStyle },
      { normaliseBritishSpelling },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
    ]);

    const raw = await geminiText({
      system:
        "You are a careful newsroom research assistant. Answer the question STRICTLY from the provided context. " +
        "Do not invent facts, figures, dates, or quotes. If the context does not contain enough information to answer, state that clearly.\n" +
        `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\nWrite concisely in British English.`,
      user: `Context:\n${data.context}\n\nQuestion: ${data.question}`,
      maxTokens: 1200,
    });

    const answer = normaliseBritishSpelling(scrubHouseStyle(raw)).trim();
    return { answer };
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
    const [
      { geminiText },
      {
        VIDEO_SCRIPT_DIRECTIVE,
        PODCAST_SCRIPT_DIRECTIVE,
        PUNCTUATION_DIRECTIVE,
        VOICE_DIRECTIVE,
        scrubHouseStyle,
      },
      { normaliseBritishSpelling },
      { spokenOnly },
    ] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/style-guide.server"),
      import("@/lib/newsroom/editorial-text"),
      import("@/lib/conversation/script-parser"),
    ]);

    const targetWords = Math.round((data.durationSec / 60) * 145);
    const formatDirective =
      data.format === "podcast" ? PODCAST_SCRIPT_DIRECTIVE : VIDEO_SCRIPT_DIRECTIVE;

    const raw = await geminiText({
      system:
        `Write a clean, read-aloud spoken script for a Mwenendo ${data.format.replace("_", " ")} running roughly ${data.durationSec} seconds (~${targetWords} words).\n` +
        `${formatDirective}\n${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
        (data.style ? `Style note: ${data.style}\n` : "") +
        "Return ONLY the spoken words in plain paragraphs. NEVER include [VISUAL], [BEAT], timings, pause instructions, camera cues, stage directions, markdown, or section labels.",
      user: `Subject: ${data.topic}`,
      maxTokens: 2000,
    });

    const cleaned = raw
      .split("\n")
      .map((line) => spokenOnly(line.trim()))
      .filter((line) => line.length > 0 && !/^(INTRO|BODY|OUTRO)\s*[:-]?\s*$/i.test(line))
      .join("\n\n");
    const script = normaliseBritishSpelling(scrubHouseStyle(cleaned)).trim();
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
    const [{ geminiSpeak }, { stripEmDashes }] = await Promise.all([
      import("@/lib/gemini/server"),
      import("@/lib/newsroom/editorial-text"),
    ]);
    const audio = await geminiSpeak({
      text: stripEmDashes(data.text),
      voice: data.voice,
      style: data.style ?? "Clear, authoritative news anchor with a measured pace.",
    });
    return { audioBase64: audio.base64, mimeType: audio.mimeType };
  });
