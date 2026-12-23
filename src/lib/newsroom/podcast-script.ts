// Browser-safe rules for a podcast episode: who may sit in it, how its script
// is laid out (one speaker per line, "Name: words", "Name (cutting in): words"
// for an interruption) and what stops an episode being made. The studio screen,
// the script writer and the save all read these, so they cannot disagree.
import { spokenOnly } from "@/lib/conversation/script-parser";
import { REEL_VOICES, isReelVoice, type ReelVoice } from "./reel-narration";

export const PODCAST_FORMATS = [
  {
    id: "interview",
    label: "Interview",
    about: "A host draws one guest out with questions and follow-ups.",
    minSpeakers: 2,
    maxSpeakers: 3,
  },
  {
    id: "panel",
    label: "Panel discussion",
    about: "A host steers two or three voices who build on and challenge each other.",
    minSpeakers: 3,
    maxSpeakers: 4,
  },
  {
    id: "debate",
    label: "Debate",
    about: "A moderator referees two sides that disagree and answer each other directly.",
    minSpeakers: 3,
    maxSpeakers: 4,
  },
] as const;
export type PodcastFormat = (typeof PODCAST_FORMATS)[number];
export type PodcastFormatId = PodcastFormat["id"];
export const PODCAST_FORMAT_IDS = PODCAST_FORMATS.map((f) => f.id) as [
  PodcastFormatId,
  ...PodcastFormatId[],
];
export function podcastFormat(id: string | null | undefined): PodcastFormat {
  return PODCAST_FORMATS.find((f) => f.id === id) ?? PODCAST_FORMATS[0];
}

export const PODCAST_SEATS = [
  { id: "host", label: "Host" },
  { id: "co_presenter", label: "Co-presenter" },
  { id: "guest", label: "Guest" },
] as const;
export type PodcastSeat = (typeof PODCAST_SEATS)[number]["id"];
export const PODCAST_SEAT_IDS = PODCAST_SEATS.map((s) => s.id) as [PodcastSeat, ...PodcastSeat[]];
export const seatLabel = (seat: string) =>
  PODCAST_SEATS.find((s) => s.id === seat)?.label ?? "Guest";

/** The picture an episode is made in: wide for Mwenendo TV and YouTube, vertical for phones. */
export const PODCAST_SHAPES = [
  { id: "wide", label: "Wide (16:9)", w: 1280, h: 720 },
  { id: "tall", label: "Vertical (9:16)", w: 720, h: 1280 },
] as const;
export type PodcastShapeId = (typeof PODCAST_SHAPES)[number]["id"];
export const PODCAST_SHAPE_IDS = PODCAST_SHAPES.map((s) => s.id) as [
  PodcastShapeId,
  ...PodcastShapeId[],
];
export function podcastShape(id: string | null | undefined) {
  return PODCAST_SHAPES.find((s) => s.id === id) ?? PODCAST_SHAPES[0];
}

export const PODCAST_LENGTHS = [
  {
    id: "short",
    label: "Clip, about 1 minute",
    seconds: 60,
    minWords: 130,
    maxWords: 170,
    minTurns: 8,
    maxTurns: 16,
  },
  {
    id: "standard",
    label: "Episode, about 2 minutes",
    seconds: 120,
    minWords: 260,
    maxWords: 330,
    minTurns: 14,
    maxTurns: 28,
  },
  {
    id: "feature",
    label: "Full conversation, about 4 minutes",
    seconds: 240,
    minWords: 520,
    maxWords: 640,
    minTurns: 26,
    maxTurns: 52,
  },
] as const;
export type PodcastLength = (typeof PODCAST_LENGTHS)[number];
export type PodcastLengthId = PodcastLength["id"];
export const PODCAST_LENGTH_IDS = PODCAST_LENGTHS.map((l) => l.id) as [
  PodcastLengthId,
  ...PodcastLengthId[],
];
export function podcastLength(id: string | null | undefined): PodcastLength {
  return PODCAST_LENGTHS.find((l) => l.id === id) ?? PODCAST_LENGTHS[1];
}

export const MIN_PODCAST_SPEAKERS = 2;
export const MAX_PODCAST_SPEAKERS = 4;
export const MIN_PODCAST_TURNS = 6;
export const MAX_PODCAST_TURNS = 70;
/** A single turn longer than this is a speech, not a conversation. */
export const TURN_MAX_WORDS = 80;
/** About five minutes of talk, the longest an episode runs. */
export const PODCAST_MAX_WORDS = 760;

/** One person in an episode, as saved with it. */
export type PodcastSpeaker = {
  id: string;
  name: string;
  title: string;
  seat: PodcastSeat;
  voice: ReelVoice;
  portraitUrl?: string | null;
};
/** One thing one person says. `cutIn` means they come in over the previous speaker; `tone` is how the line is said ("amused", "firmly"), when the script marks it. */
export type PodcastTurn = { speaker: number; text: string; cutIn: boolean; tone?: string };

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);
export const turnWords = (turn: PodcastTurn) => words(turn.text).length;
export const podcastWordCount = (turns: PodcastTurn[]) =>
  turns.reduce((a, t) => a + turnWords(t), 0);
/** Roughly how long the conversation takes to say, in seconds. */
export const podcastSeconds = (turns: PodcastTurn[]) =>
  Math.round((podcastWordCount(turns) / 150) * 60 + turns.length * 0.3);

const CUT_IN = /\b(?:cutting in|cuts in|interrupting|interrupts|jumping in)\b/gi;
export const TONE_MAX_CHARS = 40;

/** What stands in brackets after a speaker's name: whether they cut in, and how the line is said. */
export function readCues(label: string): { cutIn: boolean; tone: string } {
  const cues = [...label.matchAll(/\(([^)]*)\)/g)].map((m) => m[1] ?? "").join(", ");
  const cutIn = cues.search(CUT_IN) >= 0;
  return { cutIn, tone: tidyTone(cues.replace(CUT_IN, " ")) };
}

/** A tone cue as it is kept: a few plain lower-case words, nothing that could be read as an instruction. */
export function tidyTone(raw: string): string {
  const clean = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z ,'-]+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^[ ,]+|[ ,]+$/g, "");
  return clean
    .split(" ")
    .slice(0, 5)
    .join(" ")
    .slice(0, TONE_MAX_CHARS)
    .replace(/[ ,]+$/, "");
}
const key = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Which speaker a script label names: the full name, or a first name only one of them has. */
function speakerIndex(label: string, speakers: PodcastSpeaker[]): number {
  const wanted = key(label);
  if (!wanted) return -1;
  const exact = speakers.findIndex((s) => key(s.name) === wanted);
  if (exact >= 0) return exact;
  const first = speakers
    .map((s, i) => ({ i, first: key(s.name).split(" ")[0] ?? "" }))
    .filter((s) => s.first === wanted);
  return first.length === 1 ? (first[0]?.i ?? -1) : -1;
}

/** Tidies one spoken line: no stage directions, no em dash, single spaces. */
export function tidyTurnText(text: string): string {
  return spokenOnly(text.replace(/\s*\u2014\s*/g, ", "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Reads a script into turns. A line that starts with a speaker's name and a
 * colon starts a turn; lines without one carry on the turn above. Names that
 * belong to nobody in the episode are returned so the editor can fix them.
 */
export function parsePodcastScript(
  script: string,
  speakers: PodcastSpeaker[],
): { turns: PodcastTurn[]; unknown: string[] } {
  const turns: PodcastTurn[] = [];
  const unknown: string[] = [];
  // Held in an object so the turn being read can be changed from the helper below.
  const open: { turn: PodcastTurn | null } = { turn: null };
  const push = () => {
    if (open.turn) {
      const text = tidyTurnText(open.turn.text);
      if (text) turns.push({ ...open.turn, text });
    }
    open.turn = null;
  };
  for (const raw of script.split(/\r?\n/)) {
    const row = raw.replace(/\*\*/g, "").trim();
    if (!row) {
      push();
      continue;
    }
    const m = row.match(/^([^:]{1,70}):\s*(.*)$/);
    const label = m ? (m[1] ?? "").replace(/\([^)]*\)/g, "").trim() : "";
    // A label is a name, not the start of a sentence that happens to hold a colon.
    if (m && label && label.split(/\s+/).length <= 5 && !/[.!?,;]/.test(label)) {
      const index = speakerIndex(label, speakers);
      // An unmatched label counts as a name only when it is written like one ("Narrator", "Jane Doe").
      const nameLike = label.split(/\s+/).every((word) => /^[A-Z]/.test(word));
      if (index < 0 && !nameLike && open.turn) {
        open.turn = { ...open.turn, text: `${open.turn.text} ${row}` };
        continue;
      }
      push();
      if (index < 0) {
        if (!unknown.includes(label)) unknown.push(label);
        continue;
      }
      const cues = readCues(m[1] ?? "");
      open.turn = {
        speaker: index,
        text: m[2] ?? "",
        cutIn: cues.cutIn,
        ...(cues.tone ? { tone: cues.tone } : {}),
      };
      continue;
    }
    if (open.turn) open.turn = { ...open.turn, text: `${open.turn.text} ${row}` };
  }
  push();
  return { turns, unknown };
}

/** The turns written out the way an editor types them. */
export function podcastScriptText(turns: PodcastTurn[], speakers: PodcastSpeaker[]): string {
  return turns
    .map((turn) => {
      const cues = [turn.cutIn ? "cutting in" : "", tidyTone(turn.tone ?? "")]
        .filter(Boolean)
        .join(", ");
      return `${speakers[turn.speaker]?.name ?? "Speaker"}${cues ? ` (${cues})` : ""}: ${turn.text}`;
    })
    .join("\n\n");
}

/** Why this cast cannot make an episode, or null when it can. */
export function castIssue(speakers: PodcastSpeaker[], formatId: string): string | null {
  const format = podcastFormat(formatId);
  if (speakers.length < MIN_PODCAST_SPEAKERS)
    return "A podcast needs at least two speakers. Add another character.";
  if (speakers.length < format.minSpeakers)
    return `${format.label === "Debate" ? "A debate" : `A ${format.label.toLowerCase()}`} needs at least ${format.minSpeakers} speakers. Add another character or choose Interview.`;
  if (speakers.length > format.maxSpeakers)
    return `${format.label === "Interview" ? "An interview" : `A ${format.label.toLowerCase()}`} takes ${format.maxSpeakers} speakers at most.`;
  const hosts = speakers.filter((s) => s.seat === "host").length;
  if (hosts === 0) return "Choose one character as the host.";
  if (hosts > 1) return "An episode has one host. Make the other a co-presenter.";
  if (speakers.some((s) => !s.name.trim())) return "Every speaker needs a name.";
  if (new Set(speakers.map((s) => key(s.name))).size !== speakers.length)
    return "Two speakers share a name. Give each a different name.";
  if (speakers.some((s) => !isReelVoice(s.voice))) return "Choose a voice for every speaker.";
  if (new Set(speakers.map((s) => s.voice)).size !== speakers.length)
    return "Two speakers have the same voice. Give each a different one so listeners can tell them apart.";
  return null;
}

/** The first thing that stops this script being recorded, or null when it can be. */
export function podcastReadiness(
  speakers: PodcastSpeaker[],
  formatId: string,
  script: string,
): string | null {
  const cast = castIssue(speakers, formatId);
  if (cast) return cast;
  const { turns, unknown } = parsePodcastScript(script, speakers);
  if (unknown.length)
    return `The script names ${unknown.map((n) => `"${n}"`).join(", ")}, who ${unknown.length === 1 ? "is" : "are"} not in this episode. Start each line with a speaker's name.`;
  if (!turns.length) return "Write the conversation, or press Write the conversation.";
  if (turns.length < MIN_PODCAST_TURNS)
    return `A conversation needs at least ${MIN_PODCAST_TURNS} turns. This script has ${turns.length}.`;
  if (turns.length > MAX_PODCAST_TURNS)
    return `An episode takes ${MAX_PODCAST_TURNS} turns at most.`;
  const silent = speakers.filter((_, i) => !turns.some((t) => t.speaker === i));
  if (silent.length)
    return `${silent.map((s) => s.name).join(" and ")} never speak${silent.length === 1 ? "s" : ""}. Give everyone in the episode something to say, or take them out.`;
  const host = speakers.findIndex((s) => s.seat === "host");
  if (turns[0]?.speaker !== host)
    return `${speakers[host]?.name ?? "The host"} is the host and opens the episode.`;
  const long = turns.findIndex((t) => turnWords(t) > TURN_MAX_WORDS);
  if (long >= 0)
    return `Turn ${long + 1} (${speakers[turns[long]?.speaker ?? 0]?.name}) runs to ${turnWords(turns[long]!)} words. Break it up with a question or a reaction: ${TURN_MAX_WORDS} words a turn at most.`;
  const total = podcastWordCount(turns);
  if (total > PODCAST_MAX_WORDS)
    return `The conversation runs to ${total} words, longer than five minutes. Cut it to ${PODCAST_MAX_WORDS} words or fewer.`;
  return null;
}

const numbersIn = (text: string) =>
  (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((n) => String(Number(n.replace(/,/g, ""))))
    .filter((n) => n !== "NaN");
const GREETING_ONLY = /^(?:hello|hi|welcome|good (?:morning|afternoon|evening))\b/i;

/**
 * Why a written script is not a conversation yet: checks for the things that
 * make it sound like one narration cut into parts, and for figures the source
 * does not give. Used on a script the writer offers; an editor's own script is
 * only advised by these, never blocked.
 */
export function conversationIssues(
  turns: PodcastTurn[],
  speakers: PodcastSpeaker[],
  source: string,
  length: PodcastLength,
): string[] {
  const issues: string[] = [];
  if (!turns.length) return ["The script is empty."];
  const host = speakers.findIndex((s) => s.seat === "host");
  const total = podcastWordCount(turns);
  if (total > Math.round(length.maxWords * 1.2))
    issues.push(
      `The conversation runs to ${total} words; ${length.label.toLowerCase()} takes ${length.maxWords} at most.`,
    );
  if (total < Math.round(length.minWords * 0.6))
    issues.push(
      `The conversation is only ${total} words; ${length.label.toLowerCase()} needs about ${length.minWords}.`,
    );
  const counts = turns.map(turnWords);
  const questions = turns.filter((t) => t.speaker === host && /\?/.test(t.text)).length;
  const neededQuestions = Math.max(2, Math.floor(turns.length / 8));
  if (questions < neededQuestions)
    issues.push(
      `The host asks only ${questions} question${questions === 1 ? "" : "s"}. A host leads with questions and follow-ups; ask at least ${neededQuestions}.`,
    );
  const short = counts.filter((n) => n <= 14).length;
  if (short < Math.max(2, Math.floor(turns.length / 5)))
    issues.push(
      "Nearly every turn is long. Real talk has short reactions, follow-ups and quick answers between the longer points.",
    );
  const average = total / turns.length;
  if (average > 40)
    issues.push(
      `Turns average ${Math.round(average)} words, which reads as a narration shared out. Break the long turns into exchanges.`,
    );
  let run = 1;
  for (let i = 1; i < turns.length; i += 1) {
    run = turns[i]?.speaker === turns[i - 1]?.speaker ? run + 1 : 1;
    if (run >= 2) {
      issues.push(
        `${speakers[turns[i]?.speaker ?? 0]?.name ?? "A speaker"} has two turns in a row (turn ${i + 1}). Join them or let someone answer in between.`,
      );
      break;
    }
  }
  const guests = speakers.map((_, i) => i).filter((i) => i !== host);
  if (
    guests.length >= 2 &&
    !turns.some(
      (t, i) => i > 0 && guests.includes(t.speaker) && guests.includes(turns[i - 1]?.speaker ?? -1),
    )
  ) {
    issues.push(
      "The guests only ever answer the host. Let them respond to each other at least once.",
    );
  }
  if (turns.at(-1)?.speaker !== host)
    issues.push("The host has the last word and closes the episode.");
  if (GREETING_ONLY.test(turns[0]?.text ?? "") && turnWords(turns[0]!) < 12)
    issues.push(
      "The opening is only a greeting. The host opens by naming the topic and why it matters.",
    );
  const figures = new Set(numbersIn(source));
  const stray = [...new Set(turns.flatMap((t) => numbersIn(t.text)))].filter(
    (n) => !figures.has(n),
  );
  if (source.trim() && stray.length)
    issues.push(`The conversation gives figures the source does not: ${stray.join(", ")}.`);
  return issues;
}

/**
 * The silence before a turn starts, in milliseconds. Real talk is uneven:
 * almost nothing when someone cuts in, a quick comeback for a short reaction,
 * a beat to think after a question or a long point.
 */
export function turnGapMs(turn: PodcastTurn, previous: PodcastTurn | undefined): number {
  if (!previous) return 0;
  if (turn.cutIn) return 70;
  // A few milliseconds either way, fixed by the words, so the rhythm is never metronomic.
  const sway = (turn.text.length % 5) * 14;
  if (turn.speaker === previous.speaker) return 220 + sway;
  if (/\?\s*$/.test(previous.text)) return 430 + sway;
  if (turnWords(turn) <= 4) return 150 + sway;
  if (turnWords(previous) >= 35) return 380 + sway;
  return 280 + sway;
}

/** How a line is delivered, worked out from where it falls in the talk. The voice is briefed with it, turn by turn. */
export const PODCAST_DELIVERIES = [
  "opening",
  "question",
  "follow_up",
  "reaction",
  "cut_in",
  "pushback",
  "explaining",
  "answer",
  "closing",
] as const;
export type PodcastDelivery = (typeof PODCAST_DELIVERIES)[number];
const PUSHBACK =
  /^(?:but|well|hold on|hang on|actually|no|not quite|not really|wait|i'm not sure|i disagree|that's not)\b/i;

export function turnDelivery(
  turns: PodcastTurn[],
  index: number,
  speakers: PodcastSpeaker[],
): PodcastDelivery {
  const turn = turns[index];
  if (!turn) return "answer";
  const count = turnWords(turn);
  if (index === 0) return "opening";
  if (turn.cutIn) return "cut_in";
  if (
    index === turns.length - 1 ||
    (index >= turns.length - 3 && /\bthank(?:s| you)\b/i.test(turn.text))
  )
    return "closing";
  if (count <= 5) return "reaction";
  if (PUSHBACK.test(turn.text)) return "pushback";
  if (/\?\s*$/.test(turn.text))
    return speakers[turn.speaker]?.seat === "host" && count <= 14 ? "follow_up" : "question";
  return count >= 28 ? "explaining" : "answer";
}

/** A speaker as stored, read back safely from saved data. */
export function readSpeakers(raw: unknown): PodcastSpeaker[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): PodcastSpeaker[] => {
    const r = (item ?? {}) as Record<string, unknown>;
    const name = String(r["name"] ?? "").trim();
    if (!name) return [];
    const seat = PODCAST_SEAT_IDS.find((s) => s === r["seat"]) ?? "guest";
    const voice = isReelVoice(r["voice"]) ? r["voice"] : (REEL_VOICES[0]?.id ?? "onyx");
    const portrait =
      typeof r["portraitUrl"] === "string" && r["portraitUrl"] ? r["portraitUrl"] : null;
    return [
      {
        id: String(r["id"] ?? name),
        name,
        title: String(r["title"] ?? ""),
        seat,
        voice,
        portraitUrl: portrait,
      },
    ];
  });
}
