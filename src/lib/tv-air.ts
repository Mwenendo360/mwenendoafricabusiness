// Air times on Mwenendo TV: the planned time an editor gives a cleared podcast
// episode or chart, and the ticker that counts down to it. Browser-safe.
// An air time is a plan only: nothing is posted when it arrives.

export type UpNextKind = "podcast" | "chart";
export type UpNextItem = { kind: UpNextKind; title: string; airAt: string };

/** A slot that has just passed stays on the ticker this long, in case the editor is a little late. */
export const AIR_GRACE_MS = 30 * 60_000;
/** An air time can be planned this far ahead. */
export const AIR_MAX_AHEAD_MS = 30 * 24 * 60 * 60_000;

/** Why a time cannot be used as an air time, or null when it can. */
export function airTimeIssue(iso: string, nowMs: number): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "Choose a date and time for the air time.";
  if (at <= nowMs) return "Choose an air time that is still to come.";
  if (at - nowMs > AIR_MAX_AHEAD_MS) return "Choose an air time within the next 30 days.";
  return null;
}

/** How long until something airs, in the two largest units; null once its time has come. */
export function timeToAir(airAt: string, nowMs: number): string | null {
  const left = Math.floor((Date.parse(airAt) - nowMs) / 1000);
  if (!Number.isFinite(left) || left <= 0) return null;
  const d = Math.floor(left / 86_400);
  const h = Math.floor((left % 86_400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, "0")} s`;
  return `${s} s`;
}

/** The air time as readers see it, in Nairobi time. */
export function airClock(airAt: string): string {
  const d = new Date(airAt);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Africa/Nairobi",
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Nairobi",
  });
  return `${day}, ${time} EAT`;
}

export type AirRow = {
  title: string | null;
  airAt: string | null;
  episodeId: string | null;
  chartId: string | null;
};

/**
 * The next podcast and the next chart due to air, soonest first: at most one of each.
 * A podcast or chart waits as one post per social page, so its posts count once.
 */
export function pickUpNext(rows: AirRow[], nowMs: number): UpNextItem[] {
  const next = new Map<UpNextKind, UpNextItem>();
  for (const row of rows) {
    const kind: UpNextKind | null = row.episodeId ? "podcast" : row.chartId ? "chart" : null;
    const at = row.airAt ? Date.parse(row.airAt) : Number.NaN;
    if (!kind || !row.airAt || !Number.isFinite(at) || at < nowMs - AIR_GRACE_MS) continue;
    const held = next.get(kind);
    if (!held || at < Date.parse(held.airAt))
      next.set(kind, {
        kind,
        title:
          (row.title ?? "").trim() ||
          (kind === "podcast" ? "Mwenendo Podcast" : "Data infographic"),
        airAt: new Date(at).toISOString(),
      });
  }
  return [...next.values()].sort((a, b) => a.airAt.localeCompare(b.airAt));
}
