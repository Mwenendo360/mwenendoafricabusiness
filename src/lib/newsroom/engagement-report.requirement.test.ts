import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ views: [] as Record<string, unknown>[] }));

vi.mock("@/lib/firebase/db.server", () => {
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "gte", "lte", "in", "eq"]) q[m] = () => q;
    q["then"] = (resolve: (v: unknown) => unknown) =>
      resolve({ data: table === "page_views" ? db.views : [], error: null });
    return q;
  };
  return { firestoreAdmin: { from: chain } };
});

import { getEngagementReportData } from "./engagement.server";

let id = 0;
const view = (over: Record<string, unknown>) => ({
  id: (id += 1),
  path: "/news/a-story",
  created_at: "2026-12-01T08:00:00Z",
  session_id: `s${id}`,
  visitor_id: `v${id}`,
  referrer: null,
  country: "KE",
  device: "desktop",
  engaged_seconds: 0,
  max_scroll: 0,
  completed: false,
  internal_clicks: 0,
  ...over,
});

beforeEach(() => {
  db.views = [];
});

describe("Visits with no sign of a reader are left out of the bounce rate", () => {
  it("A page opened directly on a desktop with no reading, scrolling or click is not counted as a bounce", async () => {
    db.views = [
      view({}),
      view({}),
      view({}),
      view({ engaged_seconds: 40, max_scroll: 90, completed: true }),
    ];
    const report = await getEngagementReportData("all");
    expect(report.totals.sessions).toBe(1);
    expect(report.totals.bounceRate).toBe(0);
    expect(report.tracking.automatedViews).toBe(3);
  });

  it("A reader who arrives from Facebook and leaves at once still counts as a bounce", async () => {
    db.views = [
      view({ referrer: "https://m.facebook.com/", device: "mobile" }),
      view({ engaged_seconds: 30, max_scroll: 80 }),
    ];
    const report = await getEngagementReportData("all");
    expect(report.totals.sessions).toBe(2);
    expect(report.totals.bounceRate).toBe(50);
    expect(report.tracking.automatedViews).toBe(0);
  });

  it("A phone reader who opens the story directly and leaves at once still counts as a bounce", async () => {
    db.views = [view({ device: "mobile" })];
    const report = await getEngagementReportData("all");
    expect(report.totals.sessions).toBe(1);
    expect(report.totals.bounceRate).toBe(100);
  });

  it("A desktop reader who opens the story directly and reads for three seconds is counted", async () => {
    db.views = [view({ engaged_seconds: 3 })];
    const report = await getEngagementReportData("all");
    expect(report.totals.sessions).toBe(1);
    expect(report.tracking.automatedViews).toBe(0);
  });
});
