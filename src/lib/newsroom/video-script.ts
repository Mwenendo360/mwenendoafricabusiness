// Browser-safe rules for a script rewritten for video from an article: the
// lengths an editor can choose and the checks a rewrite must pass before it is
// offered. No drawing code is imported, so server code can read it cheaply.
import type { ReelSlide } from "./card-canvas";
import { labelIssue, tidyLabel } from "./video-label";
import { highlightSentences } from "./key-highlights";

export const VIDEO_LENGTHS = [
  {
    id: "short",
    label: "Short reel, about 30 seconds",
    seconds: 30,
    minWords: 60,
    maxWords: 85,
    minBeats: 3,
    maxBeats: 5,
  },
  {
    id: "standard",
    label: "Reel, about 1 minute",
    seconds: 60,
    minWords: 125,
    maxWords: 160,
    minBeats: 5,
    maxBeats: 8,
  },
  {
    id: "explainer",
    label: "Explainer, about 2 minutes",
    seconds: 120,
    minWords: 250,
    maxWords: 310,
    minBeats: 8,
    maxBeats: 14,
  },
  {
    id: "feature",
    label: "Feature, about 4 minutes",
    seconds: 240,
    minWords: 520,
    maxWords: 620,
    minBeats: 14,
    maxBeats: 24,
  },
] as const;
export type VideoLength = (typeof VIDEO_LENGTHS)[number];
export type VideoLengthId = VideoLength["id"];
export const VIDEO_LENGTH_IDS = VIDEO_LENGTHS.map((l) => l.id) as [
  VideoLengthId,
  ...VideoLengthId[],
];
export const DEFAULT_VIDEO_LENGTH: VideoLengthId = "standard";
export function videoLength(id: string | null | undefined): VideoLength {
  return VIDEO_LENGTHS.find((l) => l.id === id) ?? VIDEO_LENGTHS[1];
}

export type ScriptArticle = { title: string; excerpt: string; body: string };
export type VideoScriptDraft = { label: string; headline: string; beats: ReelSlide[] };

/** The opening line must land before a viewer scrolls on. */
export const HOOK_MAX_WORDS = 30;
const HEADLINE_MAX_WORDS = 12;
/** Six words in a row found in the article count as lifted wording. */
const GRAM = 6;

const wordsOf = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9.%]+/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
const plain = (md: string) =>
  String(md ?? "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#*_`>]+/g, " ");
const grams = (w: string[]) =>
  Array.from({ length: Math.max(0, w.length - GRAM + 1) }, (_, i) =>
    w.slice(i, i + GRAM).join(" "),
  );
/** Words a person said may be repeated exactly; everything else must be rewritten. */
const unquoted = (t: string) => t.replace(/["“][^"”]{0,400}["”]/g, " ");

const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const numbersIn = (t: string) => (t.match(NUMBER) ?? []).map((n) => n.replace(/,/g, ""));
function figureSupported(figure: string, article: Set<string>, raw: string[]): boolean {
  const value = String(Number(figure));
  if (article.has(value)) return true;
  // The house rule caps figures at two decimal places, so a longer figure may be shown rounded to two.
  return raw.some(
    (a) => (a.split(".")[1]?.length ?? 0) > 2 && String(Number(Number(a).toFixed(2))) === value,
  );
}

const QUESTION_WORD = /^(why|how|what|when|where|who|which)\b/i;
const WEAK_OPENING =
  /^(welcome|hello|hi\b|hey\b|good (morning|afternoon|evening)|in this video|in today'?s|today,? we|imagine|picture this|did you know)/i;
const SIGN_OFF =
  /\b(subscribe|follow us|like and share|thanks for watching|thank you for watching|stay tuned|see you next|that'?s all for|link in (the )?(bio|description)|don'?t forget to|smash that)\b/i;
const SERIOUS =
  /\b(dies|died|dead|death|deaths|killed|kills|murder\w*|massacre|tragedy|tragic|funeral|mourn\w*|obituary|attack\w*|shooting|bomb\w*|terror\w*|abduct\w*|kidnap\w*|rape\w*|suicide|famine|starv\w*|drown\w*|crash(?:ed|es)?|collapse[sd]? (?:kills|killing)|floods? kill\w*|epidemic|outbreak|war\b|genocide|layoffs?|retrench\w*|sacked)\b/i;

/** A story about loss or harm is told straight: no wit at all. */
export function seriousStory(article: ScriptArticle): boolean {
  return (
    SERIOUS.test(`${article.title} ${article.excerpt}`) ||
    (plain(article.body).match(new RegExp(SERIOUS.source, "gi"))?.length ?? 0) >= 3
  );
}

const meaning = (t: string) => new Set(wordsOf(t).filter((w) => w.length > 3));

/** Removes what house style never allows in a script, without changing what it says. */
export function tidyVideoScript(draft: VideoScriptDraft): VideoScriptDraft {
  const clean = (t: string) =>
    String(t ?? "")
      .replace(/\s*[—]\s*/g, ", ")
      .replace(/\*+/g, "")
      .replace(/\s+/g, " ")
      .trim();
  return {
    label: tidyLabel(draft.label),
    headline: clean(draft.headline).replace(/[.]+$/, ""),
    beats: draft.beats
      .map((beat) => {
        const title = clean(beat.title ?? "").replace(/[.]+$/, "");
        const visual = clean(beat.visual ?? "")
          .replace(/[.]+$/, "")
          .slice(0, 300);
        return {
          ...(title ? { title } : {}),
          headline: clean(beat.headline).replace(/[.]+$/, ""),
          explainer: clean(beat.explainer),
          ...(visual ? { visual } : {}),
        };
      })
      .filter((beat) => beat.explainer),
  };
}

/**
 * Why a script rewritten for video cannot be offered to the editor; empty when
 * it can. A rewrite must be told in new words, keep every figure the article
 * gives, open on a hook rather than a greeting and end without a sign-off.
 */
export function videoScriptIssues(
  draft: VideoScriptDraft,
  article: ScriptArticle,
  length: VideoLength,
): string[] {
  const issues: string[] = [];
  const source = `${article.title}\n${article.excerpt}\n${plain(article.body)}`;
  const sourceGrams = new Set(grams(wordsOf(source)));
  const rawFigures = numbersIn(source);
  const figures = new Set(rawFigures.map((n) => String(Number(n))));

  const headline = draft.headline.trim();
  if (!headline) issues.push("The video headline is missing.");
  else if (headline.split(/\s+/).length > HEADLINE_MAX_WORDS)
    issues.push(`The video headline is longer than ${HEADLINE_MAX_WORDS} words.`);
  else if (QUESTION_WORD.test(headline))
    issues.push("The video headline opens with a question word.");

  const label = labelIssue(draft.label, headline);
  if (label) issues.push(label);
  const strayLabel = numbersIn(draft.label).filter(
    (figure) => !figureSupported(figure, figures, rawFigures),
  );
  if (strayLabel.length)
    issues.push(`The label gives a figure the article does not: ${strayLabel.join(", ")}.`);

  const beats = draft.beats;
  const total = beats.reduce(
    (a, beat) => a + beat.explainer.trim().split(/\s+/).filter(Boolean).length,
    0,
  );
  if (total > Math.round(length.maxWords * 1.2))
    issues.push(
      `The script runs to ${total} words; ${length.label.toLowerCase()} takes ${length.maxWords} at most.`,
    );
  if (beats.length > length.maxBeats + 2)
    issues.push(
      `The script has ${beats.length} beats; this length takes ${length.maxBeats} at most.`,
    );

  const first = beats[0]?.explainer.trim() ?? "";
  const opening = highlightSentences(first)[0] ?? "";
  if (WEAK_OPENING.test(first))
    issues.push("The opening beat starts with a greeting or a stock phrase instead of the hook.");
  if (opening.split(/\s+/).filter(Boolean).length > 8)
    issues.push(
      "The opening sentence exceeds eight words; shorten it to the three-second hook budget.",
    );
  if (first && first.split(/\s+/).length > HOOK_MAX_WORDS)
    issues.push(
      `The opening beat is longer than ${HOOK_MAX_WORDS} words: the hook must land at once.`,
    );

  const seen: Array<Set<string>> = [];
  for (const [i, beat] of beats.entries()) {
    const n = i + 1;
    const text = beat.explainer;
    const w = wordsOf(unquoted(text));
    if (w.length >= 8) {
      const hits = grams(w).map((g) => sourceGrams.has(g));
      let run = 0;
      let longest = 0;
      for (const hit of hits) {
        run = hit ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      const share = hits.length ? hits.filter(Boolean).length / hits.length : 0;
      // Five overlapping matches in a row are ten consecutive words taken from the article.
      if (longest >= 5 || share >= 0.4)
        issues.push(`Beat ${n} lifts its wording from the article instead of retelling it.`);
    }
    if (SIGN_OFF.test(text))
      issues.push(`Beat ${n} carries a sign-off or a call to follow, which a script never has.`);
    const shown = `${text} ${beat.title ?? ""} ${beat.headline}`;
    const stray = numbersIn(shown).filter(
      (figure) => !figureSupported(figure, figures, rawFigures),
    );
    if (stray.length)
      issues.push(
        `Beat ${n} gives a figure the article does not: ${[...new Set(stray)].join(", ")}.`,
      );
    const mine = meaning(text);
    const twin = seen.findIndex((other) => {
      const smaller = Math.min(mine.size, other.size);
      if (smaller < 5) return false;
      let shared = 0;
      for (const word of mine) if (other.has(word)) shared += 1;
      return shared / smaller >= 0.7;
    });
    if (twin >= 0) issues.push(`Beat ${n} repeats the point made in beat ${twin + 1}.`);
    seen.push(mine);
  }
  const strayHeadline = numbersIn(headline).filter(
    (figure) => !figureSupported(figure, figures, rawFigures),
  );
  if (strayHeadline.length)
    issues.push(
      `The video headline gives a figure the article does not: ${strayHeadline.join(", ")}.`,
    );
  return issues;
}

/**
 * Which beat of the script a scene's picture belongs to. Scenes share the
 * video's time equally, so a scene shows the beat that is being read for the
 * longest part of its turn on screen. `endMs` is when the reading ends.
 */
export function sceneBeat(
  beatStarts: number[],
  endMs: number,
  scene: number,
  scenes: number,
): number {
  if (!beatStarts.length) return 0;
  const end = Math.max(endMs, (beatStarts.at(-1) ?? 0) + 1);
  const each = end / Math.max(1, scenes);
  const from = scene * each;
  const to = from + each;
  let best = 0;
  let longest = -1;
  beatStarts.forEach((start, i) => {
    const overlap = Math.min(to, beatStarts[i + 1] ?? end) - Math.max(from, start);
    if (overlap > longest) {
      longest = overlap;
      best = i;
    }
  });
  return best;
}

const quoteFree = (t: string, max: number) =>
  String(t ?? "")
    .replace(/["“”]+/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** The art direction for one scene's generated picture: what is being said and shown at that moment, not the story in general. */
export function sceneDirection(input: {
  scene: number;
  scenes: number;
  headline: string;
  beat: ReelSlide | undefined;
}): string {
  const { beat } = input;
  const said = quoteFree(beat?.explainer ?? "", 340);
  const onScreen = [beat?.title, beat?.headline]
    .map((t) => quoteFree(t ?? "", 90))
    .filter(Boolean)
    .join("; ");
  const visual = quoteFree(beat?.visual ?? "", 300);
  return [
    `SCENE ${input.scene + 1} OF ${input.scenes} IN A NARRATED NEWS VIDEO (this takes priority over the general story guidance): the picture must show exactly what the narrator is saying while it is on screen, not the story in general.`,
    said
      ? `Narration over this picture: "${said}"`
      : `The video is about: ${quoteFree(input.headline, 160)}.`,
    onScreen ? `Words on screen at that moment: ${onScreen}.` : "",
    visual
      ? `Show this: ${visual}.`
      : "Choose the one place, person or action this narration is about and show that.",
    "It must be a different scene from every other picture in the video, with its own place, people and action. Sharp focus, high resolution, documentary photograph, people in action with authentic emotion, no text.",
  ]
    .filter(Boolean)
    .join(" ");
}
