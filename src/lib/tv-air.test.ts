import { describe, expect, it } from "vitest";
import { airTimeIssue, pickUpNext, timeToAir } from "./tv-air";

const NOW = Date.parse("2026-12-05T09:00:00Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

describe("Mwenendo TV air times", () => {
  it("shows the next podcast and the next chart once each, soonest first", () => {
    const rows = [
      { title: "Shilling Under Pressure", airAt: at(180), episodeId: "e1", chartId: null },
      { title: "Shilling Under Pressure", airAt: at(180), episodeId: "e1", chartId: null },
      { title: "Later episode", airAt: at(600), episodeId: "e2", chartId: null },
      { title: "Africa's largest economies", airAt: at(45), episodeId: null, chartId: "c1" },
    ];
    expect(pickUpNext(rows, NOW)).toEqual([
      { kind: "chart", title: "Africa's largest economies", airAt: at(45) },
      { kind: "podcast", title: "Shilling Under Pressure", airAt: at(180) },
    ]);
  });

  it("leaves out anything with no air time, a story video and a slot missed by more than half an hour", () => {
    const rows = [
      { title: "No time", airAt: null, episodeId: "e1", chartId: null },
      { title: "Story video", airAt: at(30), episodeId: null, chartId: null },
      { title: "Missed", airAt: at(-31), episodeId: null, chartId: "c1" },
    ];
    expect(pickUpNext(rows, NOW)).toEqual([]);
  });

  it("keeps a slot that has just passed, with no time left to count", () => {
    expect(
      pickUpNext([{ title: "Just due", airAt: at(-5), episodeId: "e1", chartId: null }], NOW),
    ).toHaveLength(1);
    expect(timeToAir(at(-5), NOW)).toBeNull();
  });

  it("counts down in the two largest units", () => {
    expect(timeToAir(at(2 * 1440 + 4 * 60 + 9), NOW)).toBe("2 d 4 h");
    expect(timeToAir(at(134), NOW)).toBe("2 h 14 min");
    expect(timeToAir(new Date(NOW + 125_000).toISOString(), NOW)).toBe("2 min 05 s");
    expect(timeToAir(new Date(NOW + 45_000).toISOString(), NOW)).toBe("45 s");
  });

  it("refuses an air time in the past or more than 30 days ahead", () => {
    expect(airTimeIssue(at(-1), NOW)).toMatch(/still to come/);
    expect(airTimeIssue(at(31 * 1440), NOW)).toMatch(/30 days/);
    expect(airTimeIssue(at(60), NOW)).toBeNull();
  });
});
