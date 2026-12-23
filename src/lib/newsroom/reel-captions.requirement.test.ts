import { describe, expect, it } from "vitest";
import {
  captionAt,
  captionsForClip,
  estimateScriptWords,
  speechShape,
  timeCaptionWords,
  timeScriptWords,
} from "./reel-captions";

const RATE = 8000;
/** A made-up narrator clip: sound and silence, in milliseconds. */
function clip(parts: Array<[sound: boolean, ms: number]>) {
  const samples = new Float32Array(parts.reduce((a, [, ms]) => a + (ms * RATE) / 1000, 0));
  let at = 0;
  for (const [sound, ms] of parts) {
    const n = (ms * RATE) / 1000;
    if (sound) for (let i = 0; i < n; i += 1) samples[at + i] = Math.sin(i / 3) * 0.5;
    at += n;
  }
  return { duration: samples.length / RATE, sampleRate: RATE, getChannelData: () => samples };
}
const EXPLAINER = "Fuel prices rose by KSh 4.56 a litre, so drivers will pay more from Monday.";
// Quiet for 0.3s, speech for 2s, a 0.5s pause at the comma, speech for 2s, quiet for 0.4s.
const voice = clip([
  [false, 300],
  [true, 2000],
  [false, 500],
  [true, 2000],
  [false, 400],
]);

describe("Video captions follow the narrator word for word", () => {
  it("Every word of the explainer is captioned once, in the order the narrator reads it", () => {
    const words = captionsForClip(EXPLAINER, voice) ?? [];
    expect(words.map((w) => w.text).join(" ")).toBe(EXPLAINER);
  });
  it("No word lights up before the narrator starts or after the narrator stops", () => {
    const words = captionsForClip(EXPLAINER, voice) ?? [];
    expect(words[0]?.startMs).toBe(300);
    expect(words[words.length - 1]?.endMs).toBe(4800);
    words.forEach((w, i) => {
      if (i) expect(w.startMs).toBeGreaterThanOrEqual(words[i - 1]?.endMs ?? 0);
    });
  });
  it("The word after a comma waits until the narrator speaks again", () => {
    const words = captionsForClip(EXPLAINER, voice) ?? [];
    const comma = words.findIndex((w) => w.text === "litre,");
    expect(words[comma]?.endMs).toBe(2300);
    expect(words[comma + 1]).toMatchObject({ text: "so", startMs: 2800 });
  });
  it("A money amount is captioned as written and stays lit while the narrator says it in full", () => {
    const words = captionsForClip(EXPLAINER, voice) ?? [];
    const money = words.find((w) => w.text === "KSh 4.56");
    const plain = words.find((w) => w.text === "by");
    expect(money).toBeDefined();
    expect((money?.endMs ?? 0) - (money?.startMs ?? 0)).toBeGreaterThan(
      3 * ((plain?.endMs ?? 0) - (plain?.startMs ?? 0)),
    );
  });
  it("The word being spoken is the one highlighted on screen", () => {
    const words = timeCaptionWords(EXPLAINER, speechShape(voice.getChannelData(), RATE));
    const target = words[1]!;
    const shown = captionAt(words, (target.startMs + target.endMs) / 2);
    expect(shown?.group[shown.active]?.text).toBe("prices");
  });
  it("A slide without a narrator clip gets no captions", () => {
    expect(captionsForClip(EXPLAINER, null)).toBeNull();
  });
  it("Each sentence of a script read in one take is captioned from the moment the narrator starts it", () => {
    // Three sentences of 2s each, with a 0.6s breath between them.
    const reading = clip([
      [false, 200],
      [true, 2000],
      [false, 600],
      [true, 2000],
      [false, 600],
      [true, 2000],
      [false, 300],
    ]);
    const beats = timeScriptWords(
      [
        "Fuel prices rose again on Monday.",
        "Drivers in Nairobi will pay the most.",
        "The regulator blamed a weaker shilling.",
      ],
      speechShape(reading.getChannelData(), RATE),
    );
    expect(beats.map((words) => words[0]?.startMs)).toEqual([200, 2800, 5400]);
    expect(beats.map((words) => words.at(-1)?.endMs)).toEqual([2200, 4800, 7400]);
    expect(beats.map((words) => words.map((w) => w.text).join(" "))).toEqual([
      "Fuel prices rose again on Monday.",
      "Drivers in Nairobi will pay the most.",
      "The regulator blamed a weaker shilling.",
    ]);
  });
  it("A video made without the narrator still shows every word of the script, paced for reading", () => {
    const beats = estimateScriptWords([
      "Fuel prices rose again on Monday.",
      "Drivers in Nairobi will pay the most.",
    ]);
    expect(
      beats
        .flat()
        .map((w) => w.text)
        .join(" "),
    ).toBe("Fuel prices rose again on Monday. Drivers in Nairobi will pay the most.");
    expect(beats[1]?.[0]?.startMs).toBeGreaterThan(beats[0]?.at(-1)?.endMs ?? 0);
  });
});
