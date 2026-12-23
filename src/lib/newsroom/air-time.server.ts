// Stamps the planned air time on the waiting social posts of a cleared podcast
// episode or chart. The time feeds the Mwenendo TV ticker and nothing else:
// no sender reads it, so nothing is posted when it arrives.
type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const waiting = (row: Row) => row["status"] === "pending" && row["approval_state"] === "approved";

/** The air time on a podcast's or chart's waiting posts, if it has one. */
export function airTimeOf(rows: Row[]): string | null {
  for (const row of rows) {
    const at = (row["card_spec"] as Row | null)?.["airAt"];
    if (waiting(row) && typeof at === "string" && at) return at;
  }
  return null;
}

/** Sets the air time on every cleared, unsent post, or removes it with null. Refuses something no editor has cleared. */
export async function stampAirTime(db: Db, rows: Row[], airAt: string | null): Promise<void> {
  const cleared = rows.filter(waiting);
  if (!cleared.length) throw new Error("Clear it first, then set its air time.");
  for (const row of cleared) {
    const spec: Row = { ...((row["card_spec"] as Row | null) ?? {}) };
    if (airAt) spec["airAt"] = airAt;
    else delete spec["airAt"];
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ card_spec: spec } as never)
      .eq("id", String(row["id"]));
    if (error) throw new Error("The air time could not be saved.");
  }
}
