import { describe, expect, it } from "vitest";
import { NARRATION_LEAD_MS, NARRATION_TAIL_MS, planReel } from "./card-motion";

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

const SCRIPT = [
  "Fuel prices rose by KSh 4.56 a litre on Monday.",
  "Drivers in Nairobi will pay the most.",
  "The regulator blamed a weaker shilling.",
];

describe("The narrator is never cut short", () => {
  it("A video whose script takes 30 seconds to read runs for the whole reading plus a one-second pause", () => {
    const reading = clip([
      [true, 9000],
      [false, 600],
      [true, 9000],
      [false, 600],
      [true, 10_800],
    ]);
    expect(planReel(SCRIPT, 3, reading).durationMs).toBe(
      NARRATION_LEAD_MS + 30_000 + NARRATION_TAIL_MS,
    );
  });
  it("The last word of the script is said at least one second before the video ends", () => {
    const reading = clip([
      [true, 9000],
      [false, 600],
      [true, 9000],
      [false, 600],
      [true, 10_800],
    ]);
    const plan = planReel(SCRIPT, 3, reading);
    const lastWord = plan.words.flat().at(-1)!;
    expect(plan.durationMs - lastWord.endMs).toBeGreaterThanOrEqual(NARRATION_TAIL_MS);
  });
  it("A short reading never makes the video shorter than 21 seconds", () => {
    const reading = clip([
      [true, 3000],
      [false, 500],
      [true, 3000],
      [false, 500],
      [true, 3000],
    ]);
    expect(planReel(SCRIPT, 3, reading).durationMs).toBe(21_000);
  });
});
