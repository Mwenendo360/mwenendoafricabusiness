import { describe, expect, it } from "vitest";
import {
  MAX_REEL_SHOTS,
  MIN_REEL_MS,
  planReel,
  reelReadiness,
  sharpEnough,
  shotAtLengths,
} from "./card-motion";

const SHORT = [
  "Fuel prices rose on Monday.",
  "Drivers will pay more.",
  "The regulator blamed the shilling.",
];

describe("Picture Post reels run at least 21 seconds with three different pictures", () => {
  it("A video with a short script still lasts at least 21 seconds", () => {
    expect(planReel(SHORT, 3).durationMs).toBe(21_000);
    expect(MIN_REEL_MS).toBe(21_000);
  });
  it("An editor with only the main photograph cannot make a reel", () => {
    expect(reelReadiness(["main.jpg", null, null])).not.toBeNull();
  });
  it("An editor who adds the same picture twice cannot make a reel", () => {
    expect(reelReadiness(["main.jpg", "main.jpg", "second.jpg"])).not.toBeNull();
  });
  it("An editor with three different pictures can make a reel", () => {
    expect(reelReadiness(["main.jpg", "second.jpg", "third.jpg"])).toBeNull();
  });
  it("Every one of the three pictures appears on screen during the reel", () => {
    const plan = planReel(SHORT, 3);
    const d = plan.durationMs;
    const seen = new Set(
      [0, d * 0.25, d * 0.5, d * 0.75, d - 1].map(
        (ms) => shotAtLengths(ms, plan.sceneLengths).index,
      ),
    );
    expect([...seen].sort()).toEqual([0, 1, 2]);
  });
  it("A 600px-wide picture is refused as not sharp enough", () => {
    expect(sharpEnough(600, 400)).toBe(false);
    expect(sharpEnough(1600, 1066)).toBe(true);
  });
  it("Adding scenes shares the same running time between them instead of lengthening the video", () => {
    expect(planReel(SHORT, 5).durationMs).toBe(planReel(SHORT, 3).durationMs);
    expect(planReel(SHORT, 5).sceneLengths).toEqual([4200, 4200, 4200, 4200, 4200]);
  });
  it("An editor who adds a fourth scene without its picture cannot make a reel", () => {
    expect(reelReadiness(["main.jpg", "second.jpg", "third.jpg", null])).toMatch(
      /1 more different picture/,
    );
  });
  it("An editor with four different pictures for four scenes can make a reel", () => {
    expect(reelReadiness(["main.jpg", "second.jpg", "third.jpg", "fourth.jpg"])).toBeNull();
  });
  it("Every one of five pictures appears on screen during a five-scene reel", () => {
    const plan = planReel(SHORT, 5);
    const seen = new Set(
      [0.1, 0.3, 0.5, 0.7, 0.9].map(
        (f) => shotAtLengths(plan.durationMs * f, plan.sceneLengths).index,
      ),
    );
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });
  it("A reel takes thirty scenes at most", () => {
    expect(MAX_REEL_SHOTS).toBe(30);
  });
});
