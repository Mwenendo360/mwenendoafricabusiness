// Server-only writer that retells an article as a video script. It runs only
// when an editor asks, through the shared AI layer, and offers nothing that
// fails the browser-safe checks in video-script.
import type { ReelSlide } from "./card-canvas";
import type { ScriptArticle, VideoLengthId } from "./video-script";

type Written = {
  label: string;
  headline: string;
  beats: Array<{ title: string; subtitle: string; script: string; visual: string }>;
};
export type VideoScriptResult =
  | { ok: true; label: string; headline: string; beats: ReelSlide[] }
  | { ok: false; message: string };

const SCHEMA = {
  type: "object",
  properties: {
    label: { type: "string" },
    headline: { type: "string" },
    beats: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          subtitle: { type: "string" },
          script: { type: "string" },
          visual: { type: "string" },
        },
        required: ["title", "subtitle", "script", "visual"],
        additionalProperties: false,
      },
    },
  },
  required: ["label", "headline", "beats"],
  additionalProperties: false,
};

export async function writeVideoScript(input: {
  article: ScriptArticle;
  length: VideoLengthId;
  portrait: boolean;
}): Promise<VideoScriptResult> {
  const { article } = input;
  if (!article.body.trim() && !article.excerpt.trim())
    return { ok: false, message: "This video has no article to write the script from." };
  const { seriousStory, tidyVideoScript, videoLength, videoScriptIssues } =
    await import("./video-script");
  const { scriptReadiness } = await import("./reel-script");
  const { VIDEO_SCRIPT_DIRECTIVE } = await import("./style-guide.server");
  const { aiJsonOptional } = await import("./ai.server");
  const length = videoLength(input.length);
  const serious = seriousStory(article);

  const system = [
    "You are the video scriptwriter for Mwenendo, an independent African business publication. You turn a published article into a script for a narrated video on Mwenendo TV and social platforms.",
    VIDEO_SCRIPT_DIRECTIVE.trim(),
  ].join("\n\n");
  const brief = [
    `Format: ${input.portrait ? "vertical reel watched on a phone with the sound often off at first, so the first words and the first title must grab at once" : "widescreen video for Mwenendo TV and YouTube, with a little more room to set the scene"}.`,
    `Length: ${length.label}. Write ${length.minWords} to ${length.maxWords} spoken words in ${length.minBeats} to ${length.maxBeats} beats. ${length.seconds <= 60 ? "Every beat is one or two short sentences; move fast and keep only what the story cannot do without." : "Beats may run to three sentences. Give the story room to build, renew the viewer's curiosity every few beats with a fresh turn or question, and never pad."} If the article does not hold enough for this length, write a shorter script rather than repeat yourself or add background.`,
    `Timing budget: 0-3 seconds is the hook, at most eight words in its opening sentence. ${length.seconds <= 60 ? `For this ${length.seconds}-second reel, put the setup in the first quarter, build through the middle, deliver the held-back payoff in the last quarter, and keep the final useful ending brief. If it is a sourced ranking, scale the guide's 40-second countdown windows to ${length.seconds} seconds; otherwise use ordinary story development.` : "Keep the chosen longer duration; do not squeeze an explainer or feature into 40 seconds. Renew attention about every 10 seconds and build towards a late payoff."} Estimate natural spoken timing internally, including names and money spoken in full; do not output timecodes or production notes in narrated text. Actual playback follows the recorded voice, never a forced cutoff.`,
    `Tone: ${serious ? "this is a serious story. Tell it with care and restraint; no wit, no wordplay." : "conversational and warm, with a light touch of wit only where it comes naturally."}`,
    "",
    `Article headline: ${article.title}`,
    article.excerpt.trim() ? `Key Highlights:\n${article.excerpt.trim()}` : "",
    article.body.trim() ? `Article:\n${article.body.slice(0, 12_000)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  let refused = "";
  let previous = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const out = await aiJsonOptional<Written>({
      name: "video_script",
      tier: "standard",
      temperature: 0.8,
      maxTokens: 900 + Math.round(length.maxWords * 2.5) + length.maxBeats * 45,
      essential: true,
      system,
      user: refused
        ? `${brief}\n\nYour last script was refused for these reasons. Write it again and fix every one:\n${refused}\n\nThe refused script:\n${previous}`
        : brief,
      schema: SCHEMA,
    });
    if (!out?.beats?.length)
      return {
        ok: false,
        message:
          "The script writer is unavailable right now. Your script has not been changed; try again shortly.",
      };
    const draft = tidyVideoScript({
      label: String(out.label ?? ""),
      headline: String(out.headline ?? ""),
      beats: out.beats.map((beat) => ({
        title: String(beat.title ?? ""),
        headline: String(beat.subtitle ?? ""),
        explainer: String(beat.script ?? ""),
        visual: String(beat.visual ?? ""),
      })),
    });
    const issues = videoScriptIssues(draft, article, length);
    const blocked = scriptReadiness(draft.headline, draft.beats);
    if (blocked) issues.push(blocked);
    if (!issues.length)
      return { ok: true, label: draft.label, headline: draft.headline, beats: draft.beats };
    refused = issues.map((issue) => `- ${issue}`).join("\n");
    previous = JSON.stringify(out).slice(0, 5_000);
  }
  const reason = refused.split("\n")[0]?.replace(/^- /, "") ?? "";
  return {
    ok: false,
    message: `The rewrite did not meet the script rules, so your script has not been changed. ${reason} Try again, or write it by hand.`,
  };
}
