import { describe, expect, it } from "vitest";
import {
  fitTitle,
  portraitBox,
  presenterPose,
  studioLayout,
  studioTiles,
} from "./podcast-template";

const SIZES = [
  { w: 1280, h: 720 },
  { w: 720, h: 1280 },
];
// A fixed-width stand-in for the canvas: every character is 0.56 of the type size wide.
const measure = (text: string, px: number) => text.length * px * 0.56;

describe("podcast studio layout", () => {
  it("puts the episode title in the bottom third, under the speakers and the captions", () => {
    for (const { w, h } of SIZES) {
      const layout = studioLayout(w, h);
      expect(layout.title.y).toBeGreaterThan(h * 0.66);
      expect(layout.title.y + layout.title.h).toBeLessThanOrEqual(h - layout.stripe);
      expect(layout.caption.centreY).toBeLessThan(layout.title.y);
      for (let count = 2; count <= 4; count += 1) {
        for (const tile of studioTiles(count, w, h)) {
          expect(tile.y).toBeGreaterThanOrEqual(layout.head.y + layout.head.logo);
          expect(tile.y + tile.h).toBeLessThan(layout.caption.centreY);
          expect(tile.h).toBeGreaterThan(120);
        }
      }
    }
  });
  it("keeps a short title large and on one line", () => {
    const fitted = fitTitle(measure, "The Fuel Price Freeze", 1100, 2, 44, 24);
    expect(fitted).toEqual({ lines: ["The Fuel Price Freeze"], px: 44 });
  });
  it("shrinks and wraps a long title to the lines allowed", () => {
    const fitted = fitTitle(
      measure,
      "Kenya's EPRA Leaves Fuel Pump Prices Unchanged for the Third Consecutive Month as Shilling Holds Firm Against the Dollar",
      1100,
      2,
      44,
      24,
    );
    expect(fitted.lines).toHaveLength(2);
    expect(fitted.px).toBeLessThan(44);
  });
});

describe("presenter movement", () => {
  const moments = Array.from({ length: 600 }, (_, i) => i * 137);
  it("keeps every presenter moving, each at their own pace", () => {
    const first = moments.map((ms) => presenterPose(0, 0, 0, ms, 0, 1).dy);
    const second = moments.map((ms) => presenterPose(1, 0, 0, ms, 0, 1).dy);
    expect(Math.max(...first) - Math.min(...first)).toBeGreaterThan(2);
    expect(first.filter((dy, i) => Math.abs(dy - (second[i] ?? 0)) > 0.2).length).toBeGreaterThan(
      moments.length / 2,
    );
  });
  it("brings the speaker forward and dips with a louder voice", () => {
    for (const ms of moments) {
      const listening = presenterPose(0, 0, 0, ms, 0, 1);
      const quiet = presenterPose(0, 1, 0, ms, 0, 1);
      const loud = presenterPose(0, 1, 1, ms, 0, 1);
      expect(quiet.scale).toBeGreaterThan(listening.scale + 0.02);
      expect(loud.dy).toBeGreaterThan(quiet.dy + 3);
    }
  });
  it("turns a listener towards the speaker and never moves a listener with the voice", () => {
    for (const ms of moments) {
      const left = presenterPose(1, 0, 0, ms, -1, 1);
      const right = presenterPose(1, 0, 0, ms, 1, 1);
      expect(right.rotate).toBeGreaterThan(left.rotate);
      expect(right.dx).toBeGreaterThan(left.dx);
      expect(presenterPose(1, 0, 1, ms, 1, 1)).toEqual(right);
    }
  });
  it("gives a listener a nod every few seconds and none to the speaker", () => {
    // Presenter 0 nods at the start of every six seconds; the breath is taken out by comparing with the speaker's own rest.
    const nodding =
      presenterPose(0, 0, 0, 400, 0, 1).dy - presenterPose(0, 0, 0, 400 + 3000, 0, 1).dy;
    const breathOnly =
      -1.6 * (Math.sin((400 / 3600) * Math.PI * 2) - Math.sin((3400 / 3600) * Math.PI * 2));
    expect(nodding - breathOnly).toBeCloseTo(1.8, 1);
    const speaking = presenterPose(0, 1, 0, 400, 0, 1).dy - presenterPose(0, 1, 0, 3400, 0, 1).dy;
    expect(speaking - breathOnly).toBeCloseTo(0, 5);
  });
  // Photo shapes an editor might upload: near square, tall, very tall and wide.
  const PHOTOS = [
    { pw: 1199, ph: 1312 },
    { pw: 900, ph: 1200 },
    { pw: 720, ph: 1280 },
    { pw: 1600, ph: 900 },
    { pw: 1000, ph: 1000 },
  ];
  it("shows the whole photo in its frame, in its own proportions, as large as the frame allows", () => {
    for (const { w, h } of SIZES) {
      for (let count = 2; count <= 4; count += 1) {
        for (const tile of studioTiles(count, w, h)) {
          for (const { pw, ph } of PHOTOS) {
            const box = portraitBox(pw, ph, tile);
            expect(box.w / box.h).toBeCloseTo(pw / ph, 5);
            expect(box.x).toBeGreaterThan(tile.x);
            expect(box.y).toBeGreaterThan(tile.y);
            expect(box.x + box.w).toBeLessThan(tile.x + tile.w);
            expect(box.y + box.h).toBeLessThan(tile.y + tile.h);
            // It fills most of the frame one way or the other, and sits in the middle.
            expect(Math.max(box.w / tile.w, box.h / tile.h)).toBeGreaterThan(0.9);
            expect(box.x - tile.x).toBeCloseTo(tile.x + tile.w - box.x - box.w, 5);
          }
        }
      }
    }
  });
  it("never lets a photo cross the edge of its frame, whatever the movement", () => {
    for (const { w, h } of SIZES) {
      for (let count = 2; count <= 4; count += 1) {
        studioTiles(count, w, h).forEach((tile, index) => {
          const pivotX = tile.x + tile.w / 2;
          const pivotY = tile.y + tile.h * 0.62;
          for (const { pw, ph } of PHOTOS) {
            const box = portraitBox(pw, ph, tile);
            for (const ms of moments.filter((_, i) => i % 6 === 0)) {
              for (const [lit, energy, toward] of [
                [0, 0, -1],
                [0, 0, 1],
                [1, 1, 0],
                [1, 0, 0],
                [0.5, 1, 1],
              ] as const) {
                const pose = presenterPose(index, lit, energy, ms, toward, tile.h / 600);
                // Each corner of the photo, moved as the picture is moved, must still lie inside the frame.
                for (const [cx, cy] of [
                  [box.x, box.y],
                  [box.x + box.w, box.y],
                  [box.x, box.y + box.h],
                  [box.x + box.w, box.y + box.h],
                ] as const) {
                  const px = (cx - pivotX) * pose.scale;
                  const py = (cy - pivotY) * pose.scale;
                  const atX =
                    px * Math.cos(pose.rotate) - py * Math.sin(pose.rotate) + pivotX + pose.dx;
                  const atY =
                    px * Math.sin(pose.rotate) + py * Math.cos(pose.rotate) + pivotY + pose.dy;
                  expect(atX).toBeGreaterThanOrEqual(tile.x);
                  expect(atX).toBeLessThanOrEqual(tile.x + tile.w);
                  expect(atY).toBeGreaterThanOrEqual(tile.y);
                  expect(atY).toBeLessThanOrEqual(tile.y + tile.h);
                }
              }
            }
          }
        });
      }
    }
  }, 20_000);
});

import { CAMERA_MIN_TURN_MS, cameraAt, focusTiles, listenSecondsAt } from "./podcast-camera";

describe("podcast camera", () => {
  // Four turns: a short opening, a long point by speaker 1, a quick reply by speaker 2, a closing turn.
  const starts = [0, 4000, 24000, 27000];
  const who = [0, 1, 2, 0];
  const at = (camera: string, ms: number) => cameraAt(camera, starts, 40000, who, ms);
  it("stays on everyone when the editor keeps the speakers side by side", () => {
    for (let ms = 0; ms < 40000; ms += 250) expect(at("wide", ms).amount).toBe(0);
  });
  it("moves in on the speaker of a long turn and is back on everyone when the next speaker starts", () => {
    expect(at("follow", 4000).amount).toBe(0);
    expect(at("follow", 14000)).toEqual({ focus: 1, amount: 1 });
    expect(at("follow", 23999).amount).toBeLessThan(0.01);
    let last = 0;
    for (let ms = 4000; ms < 24000; ms += 40) {
      const now = at("follow", ms).amount;
      expect(Math.abs(now - last)).toBeLessThan(0.12);
      last = now;
    }
  });
  it("keeps the opening, the closing and quick exchanges on everyone", () => {
    expect(starts[3]! - starts[2]!).toBeLessThan(CAMERA_MIN_TURN_MS);
    for (const ms of [2000, 25500, 33000]) expect(at("follow", ms).amount).toBe(0);
  });
  it("gives the speaker in focus most of the room while everyone stays on screen in the same order", () => {
    for (const { w, h } of SIZES) {
      for (const count of [2, 3]) {
        const even = studioTiles(count, w, h);
        const moved = focusTiles(even, { focus: 1, amount: 1 });
        const length = (t: { w: number; h: number }) => (h > w ? t.h : t.w);
        moved.forEach((tile, i) => {
          if (i !== 1) expect(length(tile)).toBeLessThan(length(moved[1]!));
          expect(tile.w).toBeGreaterThan(100);
          expect(tile.h).toBeGreaterThan(100);
          if (i > 0)
            expect(h > w ? tile.y : tile.x).toBeGreaterThan(
              h > w ? moved[i - 1]!.y : moved[i - 1]!.x,
            );
        });
        const first = moved[0]!;
        const end = moved[count - 1]!;
        const was = even[count - 1]!;
        expect(first.x).toBeCloseTo(even[0]!.x, 5);
        expect(end.x + end.w).toBeCloseTo(was.x + was.w, 5);
        expect(end.y + end.h).toBeCloseTo(was.y + was.h, 5);
        expect(focusTiles(even, { focus: 1, amount: 0 })).toEqual(even);
      }
    }
  });
  it("runs a listening clip forwards then backwards without a jump, each speaker at a different point", () => {
    let last = listenSecondsAt(0, 0, 8)!;
    for (let ms = 40; ms < 60000; ms += 40) {
      const now = listenSecondsAt(ms, 0, 8)!;
      expect(now).toBeGreaterThanOrEqual(0);
      expect(now).toBeLessThan(8);
      expect(Math.abs(now - last)).toBeLessThan(0.05);
      last = now;
    }
    expect(listenSecondsAt(5000, 0, 8)).not.toBe(listenSecondsAt(5000, 1, 8));
    expect(listenSecondsAt(5000, 0, 0)).toBeNull();
  });
});
