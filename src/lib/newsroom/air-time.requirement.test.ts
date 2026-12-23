import { describe, expect, it } from "vitest";
import { airTimeOf, stampAirTime } from "./air-time.server";

type Row = Record<string, unknown>;
/** A stand-in queue that records every change made to it. */
function queue(rows: Row[]) {
  const changes: Array<{ id: string; fields: Row }> = [];
  const db = {
    from: () => ({
      update: (fields: Row) => ({
        eq: async (_col: string, id: string) => {
          changes.push({ id, fields });
          return { error: null };
        },
      }),
    }),
  };
  return { db, changes, rows };
}
const post = (id: string, more: Row = {}): Row => ({
  id,
  platform: "facebook",
  status: "pending",
  approval_state: "approved",
  card_spec: { podcast: true, podcastEpisodeId: "e1", videoUrl: "https://media.example/e.mp4" },
  ...more,
});
const AIR = "2026-12-06T15:00:00.000Z";

describe("An air time is a plan shown on the Mwenendo TV ticker and nothing is posted when it arrives", () => {
  it("An editor setting an air time changes only the planned time on the waiting posts, never their status or clearance", async () => {
    const q = queue([post("a"), post("b", { platform: "youtube" })]);
    await stampAirTime(q.db, q.rows, AIR);
    expect(q.changes.map((c) => c.id)).toEqual(["a", "b"]);
    for (const c of q.changes) {
      expect(Object.keys(c.fields)).toEqual(["card_spec"]);
      expect(c.fields["card_spec"]).toEqual({
        podcast: true,
        podcastEpisodeId: "e1",
        videoUrl: "https://media.example/e.mp4",
        airAt: AIR,
      });
    }
  });

  it("An editor cannot set an air time on an episode or chart that has not been cleared", async () => {
    const q = queue([post("a", { approval_state: "pending" })]);
    await expect(stampAirTime(q.db, q.rows, AIR)).rejects.toThrow(/Clear it first/);
    expect(q.changes).toEqual([]);
  });

  it("An editor setting an air time leaves posts that have already gone out untouched", async () => {
    const q = queue([
      post("sent", { status: "published" }),
      post("waiting", { platform: "twitter" }),
    ]);
    await stampAirTime(q.db, q.rows, AIR);
    expect(q.changes.map((c) => c.id)).toEqual(["waiting"]);
  });

  it("An editor removing an air time takes it off the waiting posts", async () => {
    const q = queue([post("a", { card_spec: { podcast: true, airAt: AIR } })]);
    expect(airTimeOf(q.rows)).toBe(AIR);
    await stampAirTime(q.db, q.rows, null);
    expect(q.changes[0]?.fields["card_spec"]).toEqual({ podcast: true });
  });
});
