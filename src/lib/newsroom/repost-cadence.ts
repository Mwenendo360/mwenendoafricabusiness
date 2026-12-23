// Repeat-post timing, shared by the scheduling form and the server so both
// agree on when a post is due again. Browser-safe: no server imports.

export const REPOST_FREQUENCIES = [
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "bimonthly",
  "quarterly",
  "yearly",
  "custom",
] as const;
export type RepostFrequency = (typeof REPOST_FREQUENCIES)[number];

export const CUSTOM_UNITS = ["days", "weeks", "months", "years"] as const;
export type CustomUnit = (typeof CUSTOM_UNITS)[number];

export type RepostCadence = {
  frequency: RepostFrequency;
  /** Custom gap: every `customEvery` `customUnit`. */
  customEvery?: number | null;
  customUnit?: CustomUnit | null;
  /** Custom chosen dates; when present they replace the gap. */
  runDates?: string[] | null;
};

export const FREQUENCY_LABEL: Record<RepostFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Bi-weekly (every two weeks)",
  monthly: "Monthly",
  bimonthly: "Bi-monthly (every two months)",
  quarterly: "Quarterly (every three months)",
  yearly: "Yearly",
  custom: "Custom",
};

export const MAX_RUN_DATES = 60;
const DAY_MS = 24 * 60 * 60_000;
// Calendar steps keep the Nairobi date and clock time (no daylight saving).
const NAIROBI_OFFSET_MS = 3 * 60 * 60_000;

type Step = { days: number } | { months: number };

/** Chosen dates, valid, unique and earliest first. */
export function sortedRunDates(cadence: RepostCadence): number[] {
  if (cadence.frequency !== "custom") return [];
  const times = (cadence.runDates ?? [])
    .map((d) => Date.parse(d))
    .filter((t) => Number.isFinite(t));
  return [...new Set(times)].sort((a, b) => a - b);
}

function cadenceStep(cadence: RepostCadence): Step | null {
  switch (cadence.frequency) {
    case "daily":
      return { days: 1 };
    case "weekly":
      return { days: 7 };
    case "biweekly":
      return { days: 14 };
    case "monthly":
      return { months: 1 };
    case "bimonthly":
      return { months: 2 };
    case "quarterly":
      return { months: 3 };
    case "yearly":
      return { months: 12 };
    case "custom": {
      const n = Math.floor(Number(cadence.customEvery ?? 0));
      if (!(n >= 1) || !cadence.customUnit) return null;
      if (cadence.customUnit === "days") return { days: n };
      if (cadence.customUnit === "weeks") return { days: n * 7 };
      if (cadence.customUnit === "months") return { months: n };
      return { months: n * 12 };
    }
  }
}

/** What is wrong with a cadence, in the editor's words; null when it is usable. */
export function cadenceProblem(cadence: RepostCadence): string | null {
  if (cadence.frequency !== "custom") return null;
  if ((cadence.runDates ?? []).length) {
    const dates = sortedRunDates(cadence);
    if (!dates.length) return "Choose at least one valid date.";
    if (dates.length > MAX_RUN_DATES) return `Choose no more than ${MAX_RUN_DATES} dates.`;
    return null;
  }
  return cadenceStep(cadence)
    ? null
    : "Say how often the post should go out again, or choose the dates.";
}

/** The k-th time a post is due, counted from its first date. The day of the
 *  month is taken from the first date each time, so 31 January gives
 *  28 February and then 31 March. */
function occurrence(anchorMs: number, step: Step, k: number): number {
  if ("days" in step) return anchorMs + k * step.days * DAY_MS;
  const local = new Date(anchorMs + NAIROBI_OFFSET_MS);
  const total = local.getUTCMonth() + k * step.months;
  const year = local.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return (
    Date.UTC(
      year,
      month,
      Math.min(local.getUTCDate(), lastDay),
      local.getUTCHours(),
      local.getUTCMinutes(),
      local.getUTCSeconds(),
      local.getUTCMilliseconds(),
    ) - NAIROBI_OFFSET_MS
  );
}

/** The first time the post is due strictly after `afterMs`; null when no
 *  further date exists. `anchorIso` is the first repost date. */
export function nextRunAfter(
  cadence: RepostCadence,
  anchorIso: string,
  afterMs: number,
): string | null {
  const dates = sortedRunDates(cadence);
  if (dates.length) {
    const next = dates.find((t) => t > afterMs);
    return next === undefined ? null : new Date(next).toISOString();
  }
  const step = cadenceStep(cadence);
  const anchor = Date.parse(anchorIso);
  if (!step || !Number.isFinite(anchor)) return null;
  if (afterMs < anchor) return new Date(anchor).toISOString();
  let k: number;
  if ("days" in step) {
    k = Math.floor((afterMs - anchor) / (step.days * DAY_MS)) + 1;
  } else {
    // Start one step short of an estimate, then walk forward.
    k = Math.max(0, Math.floor((afterMs - anchor) / (31 * DAY_MS * step.months)) - 1);
    while (occurrence(anchor, step, k) <= afterMs) k++;
  }
  return new Date(occurrence(anchor, step, k)).toISOString();
}

/** Short wording for lists: "Every two weeks", "Every 3 days", "On 4 chosen dates". */
export function describeCadence(cadence: RepostCadence): string {
  switch (cadence.frequency) {
    case "daily":
      return "Daily";
    case "weekly":
      return "Weekly";
    case "biweekly":
      return "Every two weeks";
    case "monthly":
      return "Monthly";
    case "bimonthly":
      return "Every two months";
    case "quarterly":
      return "Every three months";
    case "yearly":
      return "Yearly";
    case "custom": {
      const dates = sortedRunDates(cadence);
      if (dates.length)
        return dates.length === 1 ? "On 1 chosen date" : `On ${dates.length} chosen dates`;
      const n = Math.floor(Number(cadence.customEvery ?? 0));
      const unit = cadence.customUnit ?? "days";
      return n === 1 ? `Every ${unit.slice(0, -1)}` : `Every ${n} ${unit}`;
    }
  }
}

/** A live repeat schedule as a queue card shows it. */
export type RepeatSummary = {
  id: string;
  cadence: string;
  nextRunAt: string | null;
  paused: boolean;
};

/** Turns a stored schedule row into the summary a queue card shows. */
export function repeatSummaryOf(row: Record<string, unknown>): RepeatSummary {
  const next = row["next_run_at"];
  return {
    id: String(row["id"]),
    cadence: describeCadence({
      frequency: (row["frequency"] ?? "daily") as RepostFrequency,
      customEvery: (row["custom_every"] as number | null) ?? null,
      customUnit: (row["custom_unit"] as CustomUnit | null) ?? null,
      runDates: (row["run_dates"] as string[] | null) ?? null,
    }),
    nextRunAt: typeof next === "string" && next ? next : null,
    paused: row["status"] === "paused",
  };
}
