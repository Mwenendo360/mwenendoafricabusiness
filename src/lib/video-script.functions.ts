import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { GEMINI_MODELS, geminiText, hasGeminiApiKey } from "@/lib/gemini/server";
import { applyCastToScript } from "@/lib/conversation/script-cast";
import { spokenOnly } from "@/lib/conversation/script-parser";
import { normaliseBritishSpelling, stripEmDashes } from "@/lib/newsroom/editorial-text";

const InputSchema = z.object({
  title: z.string().trim().min(2).max(300),
  body: z.string().trim().min(40).max(24000),
  category: z.string().trim().max(60).optional(),
  /** Video format id, so the script matches the intended final video. */
  format: z.string().trim().max(40).optional(),
  /** Extra creative direction from the format screen (tone, audience, etc). */
  style: z.string().trim().max(600).optional(),
  /** Named speakers for multi-character formats; script becomes a dialogue. */
  speakers: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
  /** Target runtime of the finished video, in seconds. */
  seconds: z.number().int().min(30).max(1200).default(240),
});

const INTRO = "Hello and welcome. I'm your Mwenendo presenter.";
const OUTRO =
  "That has been your report for today. For more news and updates, follow Mwenendo. I'm your presenter. Thank you for watching.";

/** Deterministic dialogue fallback: intro, topic setup, body beats, sign off. */
function deterministicDialogue(title: string, body: string, cast: string[]): string {
  const host = cast[0]!;
  const guest = cast[1]!;
  const clean = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_>`]/g, " ")
    .replace(/\u2014/g, ", ")
    .replace(/[ \t]+/g, " ")
    .trim();
  const beats = clean
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 30);
  const lines: string[] = [
    `${host}: Hello and welcome. I'm ${host}. Today, we look at ${title}. Joining me is ${guest}. Welcome.`,
    `${guest}: Thank you, ${host}. It's great to be here.`,
  ];
  beats.forEach((beat, i) => {
    const speaker = cast[(i % (cast.length - 1)) + 1] ?? guest;
    lines.push(`${speaker}: ${beat}`);
  });
  lines.push(
    `${host}: ${guest}, thank you for joining us.`,
    `${guest}: Thank you, ${host}.`,
    `${host}: And that's the conversation. I'm ${host}. Stay informed, and we'll see you in the next episode.`,
  );
  return lines.join("\n\n");
}

/** Deterministic house script, used whenever AI is unavailable. */
function deterministicScript(title: string, body: string, seconds: number): string {
  const clean = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_>`]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 30);
  const sentences = clean
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30);
  // Cover the whole story: never drop material just to hit a runtime target.
  const beats = paragraphs.length >= 3 ? paragraphs : sentences;
  // Plain read-aloud script: no labels, no numbering, one idea per paragraph.
  return [INTRO, "", `Today, we look at ${title}.`, "", ...beats, "", OUTRO].join("\n");
}

/**
 * Cleans any AI or legacy script into a pure read-aloud script: strips
 * section labels (INTRO, BODY, OUTRO), leading beat numbers ("1. ", "12) "),
 * and markdown markers, so the presenter sees only the words to speak.
 */
export function toReadAloudScript(script: string): string {
  const cleaned = stripEmDashes(script)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !/^(INTRO|BODY|OUTRO)\s*[:-]?\s*$/i.test(line))
    .map((line) => line.replace(/^\s*(?:\d{1,2}[.)]|[-*•])\s+/, ""))
    .map((line) => line.replace(/^(?:INTRO|BODY|OUTRO)\s*[:-]\s*/i, ""))
    // Keep only words the narrator should actually say: stage directions,
    // bracketed notes and camera cues are never read aloud.
    .map((line) => spokenOnly(line))
    .filter((line) => line.length > 0)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return normaliseBritishSpelling(cleaned);
}

/**
 * Turns a published article into a presenter-ready video script. The script
 * always opens with an Mwenendo intro and closes with a sign off, and follows
 * house style: plain spoken sentences, no em dash, no invented facts.
 */
export const generateVideoScript = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data }) => {
    // Multi-character formats: the script must be a dialogue between the
    // named cast members, so every line carries its speaker.
    const cast = (data.speakers ?? []).map((s) => s.trim()).filter(Boolean);
    const isDialogue = cast.length >= 2;
    const finish = (text: string) => (isDialogue ? applyCastToScript(text, cast) : text);
    const fallback = () =>
      isDialogue
        ? deterministicDialogue(data.title, data.body, cast)
        : deterministicScript(data.title, data.body, data.seconds);

    if (!hasGeminiApiKey()) {
      return {
        script: isDialogue ? fallback() : finish(fallback()),
        source: "house" as const,
      };
    }

    // News formats keep the Mwenendo bulletin greeting and sign off. Every other
    // format gets direction that matches how that video is normally written.
    const NEWS_FORMATS = new Set(["news_broadcast", "presenter", ""]);
    const formatId = data.format ?? "";
    const newsStyle = NEWS_FORMATS.has(formatId) && !isDialogue;

    const FORMAT_DIRECTION: Record<string, string> = {
      explainer:
        "Write an explainer: set the question up front, then explain the concept in ordered, easy steps with concrete examples, and close with a short recap of what the viewer now knows.",
      documentary:
        "Write documentary narration: longer form storytelling, deliberate pacing, scene setting and context, with a reflective closing thought.",
      social_video:
        "Write a short social video script: hook in the first sentence, fast punchy beats, spoken plainly, and a clear closing line.",
      promotional:
        "Write a promotional script: lead with the benefit, show it in action, build desire, and close on one strong call to action.",
      educational:
        "Write a lesson: state the objective, teach the material with examples, then check understanding with a recap.",
      training:
        "Write a training module: objective, modules with worked examples, then key takeaways.",
      cinematic:
        "Write cinematic narration written to be heard over generated footage: evocative, visual, unhurried.",
      product_demo:
        "Write a product walkthrough: the problem, then each key feature in use, then a clear call to action.",
      storytelling: "Write a narrative: hook, rising tension, turning point, resolution.",
      podcast: "Write a relaxed long-form spoken segment, conversational and unhurried.",
    };

    const [{ PUNCTUATION_DIRECTIVE, VOICE_DIRECTIVE, scrubHouseStyle, limitEditorialDecimals }] =
      await Promise.all([import("@/lib/newsroom/style-guide.server")]);

    const system =
      (newsStyle
        ? "You are a broadcast news scriptwriter for Mwenendo. You turn a written article into a full spoken presenter script for a video news report. "
        : "You are a senior video scriptwriter. You turn source material into a complete spoken script for the requested video format. ") +
      (newsStyle
        ? ""
        : `${FORMAT_DIRECTION[formatId] ?? "Write a clear spoken script that suits the requested format."} `) +
      (data.style ? `Creative direction: ${data.style}. ` : "") +
      "House rules: use only facts present in the article, never invent details, names, figures or quotes. " +
      "Cover the ENTIRE article: every fact, figure, quote, cause, consequence and piece of context, in the article's own order. Do not summarise into a few bullet briefs, do not skip sections, do not stop early. " +
      "Write in the classic explainer news style in British English: short spoken sentences, one idea per paragraph of one to three sentences, plain English, active voice, no jargon, no clickbait, no emoji, no markdown, no banned AI phrasing ('it is worth noting', 'delve', 'landscape', 'underscore', 'this matters because'). Explain causes, consequences and context step by step so a viewer who has not read the article understands the story fully, for example what something means, why it matters and what happens next. " +
      `${PUNCTUATION_DIRECTIVE}\n${VOICE_DIRECTIVE}\n` +
      (newsStyle
        ? `The script MUST open with the presenter greeting viewers and introducing themself, beginning exactly with "${INTRO}", then a fresh paragraph that sets up the day's story, in the style of "Today, we look at ..." using the headline. `
        : "Open with a line that immediately earns attention, without any generic greeting. ") +
      "The body must be plain spoken paragraphs, one idea per paragraph, as many as the material needs. " +
      (newsStyle
        ? `The script MUST close exactly with this sign off, as its own paragraphs: "${OUTRO}". `
        : "Close with a single clear closing line that resolves the video. ") +
      (isDialogue
        ? `This is a multi-character ${formatId || "conversation"} video with exactly these speakers: ${cast.join(", ")}. ` +
          `Give each speaker a befitting role title that matches the topic (for example "${cast[1] ?? cast[0]}, Global Risk & Security Analyst" or "${cast[0]}, Host"). ` +
          `Write it as a natural dialogue between them, giving every speaker a fair share of the material. Every single line MUST begin with the speaker's exact name followed by a colon, for example "${cast[0]}: ...". Use only these names, never add a narrator or any other speaker. Keep turns short and conversational. ` +
          `Structure: ${cast[0]} MUST open the video with a warm greeting and self-introduction ("Hello and welcome... I'm ${cast[0]}."), then state the day's question or topic, then introduce the other speaker(s) by name and role title and welcome them; the introduced speaker thanks them briefly. ` +
          `The body flows as a question-and-answer conversation: ${cast[0]} asks clear questions, the other speaker(s) answer with the article's facts, with natural back and forth. ` +
          `${cast[0]} MUST close the video: thank the other speaker(s) by name, they reply with a short thank you, then ${cast[0]} delivers the sign off ("And that's the conversation. I'm ${cast[0]}... Stay informed, and we'll see you in the next episode."). `
        : "Return ONLY the exact words the presenter will read aloud, as plain paragraphs. ") +
      "Absolutely NO section labels (no INTRO, BODY or OUTRO), NO numbering, NO bullet points, NO stage directions, NO markdown.";

    const user = [
      `Aim for roughly ${data.seconds} seconds when read aloud, but completeness matters more than the runtime: never truncate the story to fit.`,
      data.category ? `Category: ${data.category}` : "",
      `Headline: ${data.title}`,
      "Article:",
      data.body.slice(0, 20000),
    ]
      .filter(Boolean)
      .join("\n");

    try {
      let text = await geminiText({
        model: GEMINI_MODELS.text,
        system,
        user,
        maxTokens: 8000,
      });
      if (!text) throw new Error("empty");
      text = toReadAloudScript(
        limitEditorialDecimals(scrubHouseStyle(text.replace(/```/g, "").trim())),
      );
      // Guarantee the house greeting and sign off for news formats only.
      if (newsStyle) {
        if (!new RegExp(INTRO.slice(0, 30), "i").test(text))
          text = `${INTRO} ${data.title}.\n\n${text}`;
        if (!new RegExp(OUTRO.slice(0, 30), "i").test(text)) text = `${text}\n\n${OUTRO}`;
      }
      return { script: finish(text), source: "ai" as const };
    } catch {
      return { script: isDialogue ? fallback() : finish(fallback()), source: "house" as const };
    }
  });
