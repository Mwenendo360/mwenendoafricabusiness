// Browser-safe narrator settings for story videos: the voices on offer and the
// words the narrator actually reads. The narrator reads the script; the
// headline and strap lines stay on screen only.

export const REEL_VOICES = [
  { id: "onyx", label: "Onyx: deep, authoritative" },
  { id: "ash", label: "Ash: warm, steady" },
  { id: "sage", label: "Sage: calm, clear" },
  { id: "coral", label: "Coral: bright, friendly" },
  { id: "echo", label: "Echo: crisp, even" },
  { id: "alloy", label: "Alloy: balanced, neutral" },
  { id: "fable", label: "Fable: expressive, British" },
  { id: "nova", label: "Nova: warm, lively" },
  { id: "shimmer", label: "Shimmer: clear, expressive" },
  { id: "ballad", label: "Ballad: warm, conversational" },
  { id: "verse", label: "Verse: articulate, measured" },
  { id: "marin", label: "Marin: crisp, polished" },
  { id: "cedar", label: "Cedar: resonant, grounded" },
] as const;

export type ReelVoice = (typeof REEL_VOICES)[number]["id"];
export const DEFAULT_REEL_VOICE: ReelVoice = "onyx";

export function isReelVoice(value: unknown): value is ReelVoice {
  return REEL_VOICES.some((v) => v.id === value);
}

const SCALE: Record<string, string> = { K: "thousand", M: "million", B: "billion", T: "trillion" };
const AMOUNT = String.raw`(\d[\d,]*(?:\.\d+)?)(?:\s?([KMBT])\b|\s(thousand|million|billion|trillion)\b)?`;

function speakMoney(text: string, prefix: string, one: string, many: string): string {
  return text.replace(
    new RegExp(`(?:${prefix})\\s?${AMOUNT}`, "g"),
    (_m, n: string, letter?: string, word?: string) => {
      const scale = letter ? SCALE[letter] : word;
      return `${n}${scale ? ` ${scale}` : ""} ${!scale && n === "1" ? one : many}`;
    },
  );
}

/** The explainer as the narrator says it: money written for the eye is spelt out for the ear. */
export function narrationText(explainer: string): string {
  let text = explainer
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  text = speakMoney(text, String.raw`KSh\.?|Ksh\.?|KES`, "Kenyan shilling", "Kenyan shillings");
  text = speakMoney(text, String.raw`US\$|USD|\$`, "US dollar", "US dollars");
  return text;
}

/** The most the narrator is given to read in one go. */
export const NARRATION_PART_CHARS = 1500;
/** The quiet between two parts of a long reading when they are joined, in milliseconds. */
export const NARRATION_JOIN_MS = 250;

/**
 * A script in parts the narrator can read: whole sentences, in order, each part
 * short enough for one reading. Joined with spaces the parts are the script
 * again, so no word is dropped or read twice.
 */
export function narrationParts(texts: string[], maxChars = NARRATION_PART_CHARS): string[] {
  const units: string[] = [];
  for (const text of texts.map((t) => t.trim()).filter(Boolean)) {
    if (text.length <= maxChars) {
      units.push(text);
      continue;
    }
    for (const sentence of text.split(/(?<=[.!?]["')\]]?)\s+/)) {
      if (sentence.length <= maxChars) {
        units.push(sentence);
        continue;
      }
      let run = "";
      for (const word of sentence.split(/\s+/)) {
        if (run && run.length + 1 + word.length > maxChars) {
          units.push(run);
          run = "";
        }
        run = run ? `${run} ${word}` : word;
      }
      if (run) units.push(run);
    }
  }
  const parts: string[] = [];
  for (const unit of units) {
    const last = parts[parts.length - 1];
    if (last !== undefined && last.length + 1 + unit.length <= maxChars)
      parts[parts.length - 1] = `${last} ${unit}`;
    else parts.push(unit);
  }
  return parts;
}
