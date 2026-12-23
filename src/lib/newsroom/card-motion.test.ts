import { describe, expect, it } from "vitest";
import { DEFAULT_CARD_SPEC } from "./card-canvas";
import { motionPhotoFrame, shotAt, shotAtLengths, SLIDE_MS } from "./card-motion";

describe("motion reel framing", () => {
  it("zooms from 1.00 to 1.07 over the first shot", () => {
    expect(motionPhotoFrame(DEFAULT_CARD_SPEC, 0).zoom).toBe(1);
    expect(motionPhotoFrame(DEFAULT_CARD_SPEC, 1).zoom).toBeCloseTo(1.07);
  });
  it("dissolves into the next shot just before each cut", () => {
    expect(shotAt(SLIDE_MS - 100, 3).mix).toBeGreaterThan(0);
    expect(shotAt(2000, 3).mix).toBe(0);
  });
});

describe("scene timing", () => {
  it("cuts to the next scene only when the longer scene is over", () => {
    const lengths = [7000, 10_300, 7000];
    expect(shotAtLengths(7000, lengths).index).toBe(1);
    expect(shotAtLengths(17_200, lengths).index).toBe(1);
    expect(shotAtLengths(17_300, lengths).index).toBe(2);
    expect(shotAtLengths(999_999, lengths).index).toBe(2);
  });
});
