import { describe, expect, it } from "vitest";
import { MOTION_FPS, planReel } from "./card-motion";
import { captionAt } from "./reel-captions";
import { reelFrameTimes, reelSoundSamples } from "./reel-encode";

const SCRIPT = [
  "State House wants Parliament to add KSh8.427 billion to its proposed budget.",
  "Most of the additional money is intended for day-to-day operations.",
  "Parliament must examine the proposed costs before deciding whether to approve the extra funding.",
];

describe("Videos play smoothly and stay in step from the first frame", () => {
  it("The first caption is already on screen when the video opens, before the narrator's first word", () => {
    const plan = planReel(SCRIPT, 3);
    const opening = captionAt(plan.words[0] ?? [], 0);
    expect(opening?.group[0]?.text).toBe("State");
    expect(opening?.active).toBe(-1);
  });

  it("No caption word is lit until the narrator reaches it", () => {
    const plan = planReel(SCRIPT, 3);
    const first = plan.words[0]?.[0];
    expect(captionAt(plan.words[0] ?? [], (first?.startMs ?? 0) - 1)?.active).toBe(-1);
    expect(captionAt(plan.words[0] ?? [], first?.startMs ?? 0)?.active).toBe(0);
  });

  it("A 46-second video has a picture for every thirtieth of a second, with none skipped", () => {
    const times = reelFrameTimes(46_000, MOTION_FPS);
    expect(times).toHaveLength(46 * MOTION_FPS);
    times.forEach((ms, i) => expect(ms).toBeCloseTo((i * 1000) / MOTION_FPS, 6));
  });

  it("The sound of a video ends on its last frame, neither earlier nor later", () => {
    const frames = reelFrameTimes(47_300, MOTION_FPS).length;
    expect(reelSoundSamples(47_300, MOTION_FPS, 48_000) / 48_000).toBeCloseTo(
      frames / MOTION_FPS,
      3,
    );
  });
});
