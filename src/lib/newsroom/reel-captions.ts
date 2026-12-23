// Browser-safe captions for story videos: the script shown word by word at
// the top of the frame, each word lit as the narrator says it. The timing is
// worked out from the narrator clip itself (where the voice starts, pauses and
// stops), so it needs no AI and costs nothing.
import { CARD_CRIMSON } from "./card-canvas";
import { tvTitleFont } from "./reel-template";
import { narrationText } from "./reel-narration";

/** One caption word and when the narrator says it, measured from the start of the clip. */
export type CaptionWord = { text: string; startMs: number; endMs: number };
/** Where the voice is in a clip: first sound, last sound and the silences between. */
export type SpeechShape = {
  startMs: number;
  endMs: number;
  pauses: Array<{ startMs: number; endMs: number }>;
};

const MONEY = String.raw`(?:KSh\.?|Ksh\.?|KES|US\$|USD|\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?[KMBT]\b|\s(?:thousand|million|billion|trillion)\b)?[.,;:!?]*`;
const WINDOW_MS = 10;
/** A silence shorter than this is a gap between syllables, not a pause. */
const MIN_PAUSE_MS = 160;
/** A pause is pinned to a comma or full stop only when it falls this close to where one is expected. */
const PAUSE_REACH_MS = 500;

/**
 * The explainer split into caption words, in order. A money amount stays one
 * word as written (KSh 250M) and is lit for as long as the narrator takes to
 * say it in full.
 */
export function captionTokens(explainer: string): Array<{ text: string; spoken: string }> {
  const clean = explainer
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  return (clean.match(new RegExp(`${MONEY}|\\S+`, "g")) ?? []).map((text) => ({
    text,
    spoken: narrationText(text),
  }));
}

/** Roughly how long a caption word takes to say, in syllables. */
function spokenWeight(spoken: string): number {
  let total = 0;
  for (const part of spoken.split(/\s+/)) {
    const digits = part.replace(/\D/g, "").length;
    if (digits) total += digits * 1.7 + (part.includes(".") ? 1 : 0) + (part.includes("%") ? 2 : 0);
    else
      total +=
        Math.max(
          1,
          (
            part
              .toLowerCase()
              .replace(/[^a-z]/g, "")
              .match(/[aeiouy]+/g) ?? []
          ).length,
        ) + 0.35;
  }
  return Math.max(1, total);
}

/** Finds where the voice starts, stops and pauses in a narrator clip. */
export function speechShape(samples: Float32Array, sampleRate: number): SpeechShape {
  const size = Math.max(1, Math.round((sampleRate * WINDOW_MS) / 1000));
  const levels: number[] = [];
  for (let at = 0; at < samples.length; at += size) {
    let sum = 0;
    const end = Math.min(samples.length, at + size);
    for (let i = at; i < end; i += 1) sum += (samples[i] ?? 0) ** 2;
    levels.push(Math.sqrt(sum / Math.max(1, end - at)));
  }
  const totalMs = (samples.length / sampleRate) * 1000;
  const peak = levels.reduce((a, b) => Math.max(a, b), 0);
  if (!peak) return { startMs: 0, endMs: totalMs, pauses: [] };
  const quiet = peak * 0.06;
  const first = levels.findIndex((l) => l > quiet);
  let last = levels.length - 1;
  while (last > first && (levels[last] ?? 0) <= quiet) last -= 1;
  const pauses: SpeechShape["pauses"] = [];
  let run = -1;
  for (let i = first; i <= last; i += 1) {
    const silent = (levels[i] ?? 0) <= quiet;
    if (silent && run < 0) run = i;
    if (!silent && run >= 0) {
      if ((i - run) * WINDOW_MS >= MIN_PAUSE_MS)
        pauses.push({ startMs: run * WINDOW_MS, endMs: i * WINDOW_MS });
      run = -1;
    }
  }
  return { startMs: first * WINDOW_MS, endMs: Math.min(totalMs, (last + 1) * WINDOW_MS), pauses };
}

/** Spreads words over the time the voice is actually speaking between two moments, skipping silences. */
function spread(
  tokens: Array<{ text: string; spoken: string }>,
  from: number,
  to: number,
  pauses: SpeechShape["pauses"],
): CaptionWord[] {
  const inside = pauses.filter((p) => p.startMs >= from && p.endMs <= to);
  const voiced = Math.max(1, to - from - inside.reduce((a, p) => a + p.endMs - p.startMs, 0));
  // Voiced time back to clock time: every silence already passed is added on.
  const clock = (v: number, starting: boolean) => {
    let t = from + v;
    for (const p of inside) {
      if (t > p.startMs || (starting && t >= p.startMs)) t += p.endMs - p.startMs;
    }
    return Math.min(to, t);
  };
  const weights = tokens.map((t) => spokenWeight(t.spoken));
  const total = weights.reduce((a, b) => a + b, 0);
  let done = 0;
  return tokens.map((token, i) => {
    const startMs = clock((done / total) * voiced, true);
    done += weights[i] ?? 1;
    return {
      text: token.text,
      startMs,
      endMs: Math.max(startMs, clock((done / total) * voiced, false)),
    };
  });
}

/**
 * When the narrator says each word of the explainer. Words are spread over the
 * time the voice is speaking, and a comma or full stop is pinned to the pause
 * the narrator really makes there, so the caption waits when the voice waits.
 */
export function timeCaptionWords(explainer: string, shape: SpeechShape): CaptionWord[] {
  const tokens = captionTokens(explainer);
  if (!tokens.length) return [];
  const rough = spread(tokens, shape.startMs, shape.endMs, shape.pauses);
  const marks = tokens.flatMap((token, i) =>
    i < tokens.length - 1 && /[.,;:!?]$/.test(token.text) ? [i] : [],
  );
  const pins: Array<{ after: number; pause: { startMs: number; endMs: number } }> = [];
  if (marks.length === shape.pauses.length) {
    // One pause for each comma or full stop: they belong together, in order.
    marks.forEach((after, n) => {
      const pause = shape.pauses[n];
      if (pause) pins.push({ after, pause });
    });
  } else {
    // Otherwise pin each mark to the nearest real pause close to where it is expected.
    let nextPause = 0;
    for (const after of marks) {
      const expected = rough[after]?.endMs ?? 0;
      let best = -1;
      for (let p = nextPause; p < shape.pauses.length; p += 1) {
        const gap = Math.abs((shape.pauses[p]?.startMs ?? 0) - expected);
        if (
          gap <= PAUSE_REACH_MS &&
          (best < 0 || gap < Math.abs((shape.pauses[best]?.startMs ?? 0) - expected))
        )
          best = p;
      }
      const pause = shape.pauses[best];
      if (pause) {
        pins.push({ after, pause });
        nextPause = best + 1;
      }
    }
  }
  const words: CaptionWord[] = [];
  let from = shape.startMs;
  let first = 0;
  for (const pin of [...pins, null]) {
    const last = pin ? pin.after : tokens.length - 1;
    const to = pin ? pin.pause.startMs : shape.endMs;
    words.push(...spread(tokens.slice(first, last + 1), from, Math.max(from, to), shape.pauses));
    if (pin) {
      from = pin.pause.endMs;
      first = last + 1;
    }
  }
  return words;
}

/** Caption words for a narrator clip, or none when the slide has no voice. */
export function captionsForClip(
  explainer: string,
  clip:
    | { duration: number; sampleRate: number; getChannelData(channel: number): Float32Array }
    | null
    | undefined,
): CaptionWord[] | null {
  if (!clip || !explainer.trim()) return null;
  const words = timeCaptionWords(explainer, speechShape(clip.getChannelData(0), clip.sampleRate));
  return words.length ? words : null;
}

/** A silence this long is treated as the narrator's breath between two sentences. */
const BEAT_PAUSE_MS = 200;

/**
 * When the narrator says each word of a whole script read in one take. Each
 * beat (one sentence of the script) is first pinned to the pause the narrator
 * makes after it, working forward from the last pause found, so the captions
 * cannot drift over a long reading; its words are then timed inside it.
 */
export function timeScriptWords(beats: string[], shape: SpeechShape): CaptionWord[][] {
  const weights = beats.map((beat) =>
    captionTokens(beat).reduce((a, t) => a + spokenWeight(t.spoken), 0),
  );
  const out: CaptionWord[][] = [];
  let from = shape.startMs;
  beats.forEach((beat, i) => {
    let to = shape.endMs;
    let next = shape.endMs;
    if (i < beats.length - 1) {
      const ahead = shape.pauses.filter((p) => p.startMs >= from);
      const voiced = Math.max(
        1,
        shape.endMs - from - ahead.reduce((a, p) => a + p.endMs - p.startMs, 0),
      );
      const left = weights.slice(i).reduce((a, b) => a + b, 0) || 1;
      // Where this beat should end by its share of what is left to read, with the silences on the way added back.
      let expected = from + ((weights[i] ?? 0) / left) * voiced;
      for (const p of ahead) if (p.startMs < expected) expected += p.endMs - p.startMs;
      const reach = Math.max(1500, (expected - from) * 0.45);
      let best: { startMs: number; endMs: number } | null = null;
      let bestScore = Infinity;
      for (const p of ahead) {
        const length = p.endMs - p.startMs;
        const gap = Math.abs(p.startMs - expected);
        if (length < BEAT_PAUSE_MS || gap > reach) continue;
        // A longer silence is more likely to be the end of a sentence than a comma.
        const score = gap - Math.min(length, 800);
        if (score < bestScore) {
          best = p;
          bestScore = score;
        }
      }
      to = best ? best.startMs : Math.min(shape.endMs, expected);
      next = best ? best.endMs : to;
    }
    const end = Math.max(from, to);
    out.push(
      timeCaptionWords(beat, {
        startMs: from,
        endMs: end,
        pauses: shape.pauses.filter((p) => p.startMs >= from && p.endMs <= end),
      }),
    );
    from = Math.max(from, next);
  });
  return out;
}

/** Reading pace used when there is no narrator to time against. */
const READ_MS_PER_SYLLABLE = 175;
const READ_BEAT_GAP_MS = 400;

/** Caption timing for a video without a narrator: each beat is given the time it takes to read at a steady pace. */
export function estimateScriptWords(beats: string[]): CaptionWord[][] {
  let from = 0;
  return beats.map((beat) => {
    const length =
      captionTokens(beat).reduce((a, t) => a + spokenWeight(t.spoken), 0) * READ_MS_PER_SYLLABLE;
    const words = timeCaptionWords(beat, { startMs: from, endMs: from + length, pauses: [] });
    from += length + READ_BEAT_GAP_MS;
    return words;
  });
}

const GROUP_MAX_WORDS = 4;
const GROUP_MAX_CHARS = 26;

/** Words shown together in the capsule: a few at a time, ending at a comma or full stop where one falls. */
export function captionGroups(words: CaptionWord[]): CaptionWord[][] {
  const groups: CaptionWord[][] = [];
  let group: CaptionWord[] = [];
  for (const word of words) {
    const chars = group.reduce((a, w) => a + w.text.length + 1, 0);
    if (
      group.length &&
      (group.length >= GROUP_MAX_WORDS || chars + word.text.length > GROUP_MAX_CHARS)
    ) {
      groups.push(group);
      group = [];
    }
    group.push(word);
    if (group.length >= 2 && /[.,;:!?]$/.test(word.text)) {
      groups.push(group);
      group = [];
    }
  }
  if (group.length) groups.push(group);
  return groups;
}

/** The opening words of a beat appear this long before the narrator reaches them. */
const CAPTION_LEAD_IN_MS = 700;

/** The group on screen at a moment in the clip, and which of its words is being said (-1 before the first is reached). */
export function captionAt(
  words: CaptionWord[],
  ms: number,
): { group: CaptionWord[]; active: number; sinceMs: number } | null {
  const groups = captionGroups(words);
  for (let g = 0; g < groups.length; g += 1) {
    const group = groups[g] ?? [];
    const start = group[0]?.startMs ?? 0;
    const next = groups[g + 1]?.[0]?.startMs;
    // A group stays up until the next one starts; the last lingers briefly after the final word.
    const end = next ?? (group[group.length - 1]?.endMs ?? 0) + 600;
    // The first words of a beat are up just before they are read, unlit, so the caption opens with the video.
    const shown = g === 0 ? start - CAPTION_LEAD_IN_MS : start;
    if (ms < shown || ms >= end) continue;
    let active = -1;
    group.forEach((w, i) => {
      if (ms >= w.startMs) active = i;
    });
    return { group, active, sinceMs: ms - shown };
  }
  return null;
}

/**
 * Draws the caption capsule at the top of a slide: a dark rounded pill, words
 * already said in white, the word being said on a red badge, words to come dimmed.
 */
export function drawCaption(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  margin: number,
  words: CaptionWord[],
  ms: number,
  place?: { centreY: number; size: number },
) {
  const now = captionAt(words, ms);
  if (!now) return;
  const tall = h >= 900;
  // Tall slides carry the capsule under the logo; wide ones beside it, clear of the title.
  // A template with its own layout (the podcast studio) says where the capsule sits instead.
  const left = place ? margin : tall ? margin : margin + 150;
  const room = w - left - margin;
  const centreX = left + room / 2;
  const centreY = place?.centreY ?? (tall ? 236 : 122);
  let size = place?.size ?? (tall ? 46 : 36);
  const measure = () => {
    ctx.font = tvTitleFont(700, size);
    const space = size * 0.3;
    const padX = size * 0.34;
    const widths = now.group.map((word) => ctx.measureText(word.text).width + padX * 2);
    return {
      widths,
      space,
      padX,
      total: widths.reduce((a, b) => a + b, 0) + space * (widths.length - 1),
    };
  };
  let m = measure();
  const pillPad = 22;
  while (m.total + pillPad * 2 > room && size > 22) {
    size -= 2;
    m = measure();
  }
  const pillH = Math.round(size * 1.9);
  const pillW = m.total + pillPad * 2;
  ctx.save();
  ctx.globalAlpha = Math.min(1, now.sinceMs / 120 + 0.25);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 18;
  ctx.fillStyle = "rgba(11,11,12,0.84)";
  ctx.beginPath();
  ctx.roundRect(centreX - pillW / 2, centreY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = 2;
  ctx.stroke();
  let x = centreX - m.total / 2;
  now.group.forEach((word, i) => {
    const width = m.widths[i] ?? 0;
    if (i === now.active) {
      const badgeH = Math.round(size * 1.36);
      ctx.fillStyle = CARD_CRIMSON;
      ctx.beginPath();
      ctx.roundRect(x, centreY - badgeH / 2, width, badgeH, badgeH * 0.28);
      ctx.fill();
    }
    ctx.fillStyle = i <= now.active ? "#FFFFFF" : "rgba(255,255,255,0.58)";
    ctx.fillText(word.text, x + m.padX, centreY + size * 0.04);
    x += width + m.space;
  });
  ctx.restore();
}
