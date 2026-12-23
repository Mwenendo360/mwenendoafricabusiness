// Browser-safe rules for a story video's script. The script is the whole story
// in the narrator's words, laid out beat by beat: each beat has the words that
// are read (one sentence or a few), a subtitle (strap line) under the headline
// box and, optionally, a title of its own for the box while it is read. Beats
// are stored as ReelSlide entries: `explainer` is what is read, `headline` the
// subtitle, `title` the beat's own title.
import { headlineHook, storyLabel } from "./video-label";
import { formatCardLabel } from "./format-label";
import type { CardSpec, ReelSlide } from "./card-canvas";
import { MAX_REEL_BEATS, MIN_REEL_BEATS, cleanSlideText, type ReelStory } from "./card-motion";
import { ANGLE_LABELS, angleHeadline, shortSlideHeadline } from "./reel-autofill";

/** The headline in the white box: long enough to say the story, short enough for two lines. */
export const VIDEO_HEADLINE_MAX_WORDS = 12;
/** A beat's own title takes the headline's place in the box, so it has the same room. */
export const BEAT_TITLE_MAX_WORDS = 12;
/** A subtitle (strap line) is one line under the headline box. */
export const STRAP_MAX_WORDS = 14;
/** One beat is a sentence or a few that belong together. */
export const BEAT_MAX_WORDS = 60;
/** A script shorter than this cannot tell the story; one longer than this runs well past a minute. */
export const SCRIPT_MIN_WORDS = 24;
export const SCRIPT_MAX_WORDS = 700;

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const key = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const sentenceCase = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : t);

/** Straps offered to the opening beat before the general angles. */
const OPENING_STRAPS = ["THE MAIN DEVELOPMENT", "THE STORY TODAY"];

/** How many words the narrator will read. */
export function scriptWordCount(beats: ReelSlide[]): number {
  return beats.reduce((a, beat) => a + words(beat.explainer).length, 0);
}

/** The script as it is laid out for editing: each beat with its title, subtitle and the words that are read. */
export function scriptText(beats: ReelSlide[]): string {
  return beats
    .filter((beat) => beat.explainer.trim())
    .map((beat, i) =>
      [
        `BEAT ${i + 1}`,
        `TITLE: ${(beat.title ?? "").trim()}`,
        `SUBTITLE: ${beat.headline.trim()}`,
        ...(beat.visual?.trim() ? [`VISUAL: ${beat.visual.trim()}`] : []),
        `SCRIPT: ${beat.explainer.trim()}`,
      ].join("\n"),
    )
    .join("\n\n");
}

const MARKER = /^(?:scene|beat|part)\s*\d*\s*[:.)-]?$/i;
const LABEL =
  /^(title|headline|subtitle|strap(?:\s*line)?|script|narration|voice\s*-?over|vo)\s*:\s*(.*)$/i;
const PRODUCTION_LABEL =
  /^(?:visuals?|on[- ]screen(?:\s+text)?|captions?|sfx|sound(?:\s+effects?)?|music|duration|transition|camera|shot|direction|editor(?:\s+notes?)?|production(?:\s+notes?)?)\s*:/i;
const flat = (t: string) => t.replace(/\s+/g, " ").trim();
type Draft = { title: string; strap: string; text: string; visual: string };
const VISUAL_LABEL = /^visuals?\s*:\s*(.*)$/i;
const withVisual = (visual: string | undefined) =>
  visual?.trim() ? { visual: visual.trim() } : {};

/** Reads a script typed or pasted beat by beat (BEAT or SCENE, then TITLE, SUBTITLE and SCRIPT lines); null when it is plain lines. */
function parseLaidOut(text: string): { headline: string | null; beats: Draft[] } | null {
  const lines = text.split(/\n/).map(flat);
  if (!lines.some((line) => MARKER.test(line) || LABEL.test(line))) return null;
  const explicitScript = lines.some((line) =>
    /^(?:script|narration|voice\s*-?over|vo)\s*:/i.test(line),
  );
  let readingScript = !explicitScript;
  let headline: string | null = null;
  const beats: Draft[] = [];
  const at: { beat: Draft | undefined } = { beat: undefined };
  const open = (): Draft => {
    const beat: Draft = { title: "", strap: "", text: "", visual: "" };
    beats.push(beat);
    at.beat = beat;
    return beat;
  };
  for (const line of lines) {
    if (!line) continue;
    if (MARKER.test(line)) {
      open();
      readingScript = !explicitScript;
      continue;
    }
    // Production directions and their continuation lines are never spoken.
    if (PRODUCTION_LABEL.test(line)) {
      readingScript = false;
      // A VISUAL line is kept as the beat's picture brief; it is still never read aloud.
      const visual = VISUAL_LABEL.exec(line)?.[1]?.trim();
      if (visual) (at.beat ?? open()).visual = visual;
      continue;
    }
    const cur = at.beat;
    const label = LABEL.exec(line);
    if (!label) {
      if (readingScript) {
        const beat = cur ?? open();
        beat.text = flat(`${beat.text} ${line}`);
      }
      continue;
    }
    const kind = (label[1] ?? "").toLowerCase();
    const value = label[2] ?? "";
    if (kind === "title" || kind === "headline") {
      readingScript = !explicitScript;
      // A title before the first beat is the video's own headline.
      if (!cur && headline === null) {
        headline = value;
        continue;
      }
      const beat = !cur || cur.text ? open() : cur;
      beat.title = value;
    } else if (kind.startsWith("sub") || kind.startsWith("strap")) {
      readingScript = !explicitScript;
      (cur ?? open()).strap = value;
    } else {
      readingScript = true;
      const beat = cur ?? open();
      beat.text = flat(`${beat.text} ${value}`);
    }
  }
  return { headline, beats };
}

/** The video headline given at the top of a laid-out script, when there is one. */
export function scriptHeadline(text: string): string | null {
  const title = parseLaidOut(text)?.headline?.trim();
  return title ? title : null;
}

/** A strap as the video shows it: built-in angles in sentence case, anything an editor typed exactly as typed. */
export function displayStrap(strap: string): string {
  const clean = cleanSlideText(strap);
  return ANGLE_LABELS.has(clean) || OPENING_STRAPS.includes(clean) ? sentenceCase(clean) : clean;
}

/** Gives every beat without a subtitle one that names its angle. Subtitles and titles an editor wrote are kept as written. */
export function tidyStraps(beats: ReelSlide[]): ReelSlide[] {
  const used = new Set(beats.map((beat) => key(beat.headline)).filter(Boolean));
  return beats.map((beat, i) => {
    const text = beat.explainer.trim();
    let strap = beat.headline.trim();
    if (text && !strap) {
      strap = displayStrap(angleHeadline(text, used, i === 0 ? OPENING_STRAPS : []));
      if (strap) used.add(key(strap));
    }
    return {
      ...(beat.title?.trim() ? { title: beat.title } : {}),
      headline: strap,
      explainer: beat.explainer,
      ...withVisual(beat.visual),
    };
  });
}

/**
 * Turns the typed script back into beats. A script laid out beat by beat is
 * taken as written. In a script of plain lines, each line is a beat: a line
 * that was already there keeps its title and subtitle, as does a line reworded
 * in place. A beat left without a subtitle gets one of its own.
 */
export function applyScriptText(beats: ReelSlide[], text: string): ReelSlide[] {
  const laidOut = parseLaidOut(text);
  if (laidOut) {
    return tidyStraps(
      laidOut.beats
        .filter((beat) => beat.text)
        .map((beat) => ({
          ...(beat.title ? { title: beat.title } : {}),
          headline: beat.strap,
          explainer: beat.text,
          ...withVisual(beat.visual),
        })),
    );
  }
  const lines = text.split(/\n+/).map(flat).filter(Boolean);
  const spare = beats.map((beat) => ({ ...beat, taken: false }));
  const sameLength = lines.length === beats.filter((beat) => beat.explainer.trim()).length;
  const next = lines.map((line, i): ReelSlide => {
    const match = spare.find((beat) => !beat.taken && key(beat.explainer) === key(line));
    if (match) {
      match.taken = true;
      return {
        ...(match.title ? { title: match.title } : {}),
        headline: match.headline,
        explainer: line,
        ...withVisual(match.visual),
      };
    }
    const old = sameLength ? beats[i] : undefined;
    return {
      ...(old?.title ? { title: old.title } : {}),
      headline: old?.headline ?? "",
      explainer: line,
      ...withVisual(old?.visual),
    };
  });
  return tidyStraps(next);
}

/** A short video headline cut cleanly from the story's headline, for the editor to improve. A hook that became the label is not shown twice. */
export function draftVideoHeadline(headline: string, breaking = false): string {
  const hook = breaking ? null : headlineHook(headline);
  return shortSlideHeadline(hook ? hook.rest : headline, VIDEO_HEADLINE_MAX_WORDS);
}

/** The red label above the headline: FACT CHECK or OPINION for those formats, then breaking news, else a label from the story's own headline, else its section or country. */
export function defaultKicker(
  spec: Pick<CardSpec, "breaking" | "category" | "country"> & { headline?: string },
): string {
  const format = formatCardLabel(spec.category);
  if (format) return format;
  if (spec.breaking) return "BREAKING NEWS";
  const own = storyLabel(spec.headline ?? "");
  if (own) return own;
  const section = spec.category.trim();
  if (section && !/^(news|mwenendo)$/i.test(section)) return section.toUpperCase();
  return (spec.country?.trim() || "MWENENDO").toUpperCase();
}

/** The script as the video draws it. */
export function reelStory(headline: string, kicker: string, beats: ReelSlide[]): ReelStory {
  const told = beats.filter((beat) => beat.explainer.trim());
  return {
    headline: cleanSlideText(headline).toUpperCase(),
    kicker: cleanSlideText(kicker).toUpperCase(),
    titles: told.map((beat) => cleanSlideText(beat.title ?? "").toUpperCase()),
    straps: told.map((beat) => displayStrap(beat.headline)),
    texts: told.map((beat) => cleanSlideText(beat.explainer)),
  };
}

/** Why the script cannot make a video yet, or null when it is ready. */
export function scriptReadiness(
  headline: string,
  beats: Array<ReelSlide | null | undefined>,
): string | null {
  const title = cleanSlideText(headline);
  if (!title) return "The video needs a headline: a short phrase for the white box.";
  if (words(title).length > VIDEO_HEADLINE_MAX_WORDS)
    return `The video headline is too long: keep it to ${VIDEO_HEADLINE_MAX_WORDS} words or fewer.`;
  const told = beats.flatMap((beat) =>
    beat && cleanSlideText(beat.explainer)
      ? [
          {
            title: cleanSlideText(beat.title ?? ""),
            strap: cleanSlideText(beat.headline),
            text: cleanSlideText(beat.explainer),
          },
        ]
      : [],
  );
  if (told.length < MIN_REEL_BEATS)
    return `The script needs at least ${MIN_REEL_BEATS} beats: give each part of the story a beat of its own.`;
  if (told.length > MAX_REEL_BEATS)
    return `The script takes ${MAX_REEL_BEATS} beats at most: join or remove one.`;
  const total = told.reduce((a, beat) => a + words(beat.text).length, 0);
  if (total < SCRIPT_MIN_WORDS)
    return `The script is too short to tell the story: write at least ${SCRIPT_MIN_WORDS} words.`;
  if (total > SCRIPT_MAX_WORDS)
    return `The script is too long: keep it to ${SCRIPT_MAX_WORDS} words or fewer so the video stays within five minutes.`;
  const seen = new Set<string>();
  for (const [i, beat] of told.entries()) {
    const n = i + 1;
    if (words(beat.text).length > BEAT_MAX_WORDS)
      return `Beat ${n} is too long: keep each beat to ${BEAT_MAX_WORDS} words or fewer, or split it in two.`;
    if (seen.has(key(beat.text)))
      return `Beat ${n} repeats an earlier line: give each beat a point of its own.`;
    seen.add(key(beat.text));
    if (words(beat.title).length > BEAT_TITLE_MAX_WORDS)
      return `Title ${n} is too long: keep it to ${BEAT_TITLE_MAX_WORDS} words or fewer.`;
    if (!beat.strap) return `Beat ${n} needs a subtitle: the line under the headline box.`;
    if (words(beat.strap).length > STRAP_MAX_WORDS)
      return `Subtitle ${n} is too long: keep it to ${STRAP_MAX_WORDS} words or fewer.`;
  }
  return null;
}
