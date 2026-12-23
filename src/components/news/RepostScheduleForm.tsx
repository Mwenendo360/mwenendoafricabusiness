// The form an editor fills in to send a published post out again: which
// pages, when first, and how often after that.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarClock, Plus, X } from "lucide-react";
import { createRepostSchedule, type RepostArticleRow } from "@/lib/newsroom/reposts.functions";
import {
  CUSTOM_UNITS,
  FREQUENCY_LABEL,
  MAX_RUN_DATES,
  REPOST_FREQUENCIES,
  cadenceProblem,
  type CustomUnit,
  type RepostFrequency,
} from "@/lib/newsroom/repost-cadence";

type Kind = "picture" | "video";
const PLATFORMS = [
  { value: "facebook", label: "Facebook" },
  { value: "twitter", label: "X" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "youtube", label: "YouTube" },
] as const;

const FIELD =
  "mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs font-normal normal-case tracking-normal text-foreground";
const LABEL = "block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

function toLocalInput(date: Date) {
  const off = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - off).toISOString().slice(0, 16);
}

/** `chartId` names an animated market chart and `episodeId` a podcast episode to repeat; neither has an article, so `postId` is empty. */
export type RepostTarget = {
  postId: string;
  chartId?: string;
  episodeId?: string;
  headline: string;
  kind: Kind;
  platforms: string[];
};

export function RepostScheduleForm({
  target,
  articles = [],
  defaultFrequency = "weekly",
  onDone,
}: {
  /** A post already chosen, as on the Published desk. */
  target?: RepostTarget;
  articles?: RepostArticleRow[];
  /** "once" sends the post again a single time, on one date. */
  defaultFrequency?: RepostFrequency | "once";
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const createFn = useServerFn(createRepostSchedule);

  const [postId, setPostId] = useState(target?.postId ?? "");
  const [kind, setKind] = useState<Kind>(target?.kind ?? "picture");
  const [platforms, setPlatforms] = useState<string[]>(
    target?.platforms ?? ["facebook", "twitter", "linkedin"],
  );
  const [startsAt, setStartsAt] = useState(() =>
    toLocalInput(new Date(Date.now() + 24 * 60 * 60_000)),
  );
  const [endsAt, setEndsAt] = useState("");
  const [choice, setChoice] = useState<RepostFrequency | "once">(defaultFrequency);
  // Once is a custom schedule with a single chosen date.
  const once = choice === "once";
  const frequency: RepostFrequency = once ? "custom" : choice;
  const [customMode, setCustomMode] = useState<"gap" | "dates">("gap");
  const [customEvery, setCustomEvery] = useState(3);
  const [customUnit, setCustomUnit] = useState<CustomUnit>("days");
  const [dates, setDates] = useState<string[]>([""]);
  const [maxRuns, setMaxRuns] = useState("3");

  const onDates = once || (frequency === "custom" && customMode === "dates");
  const chosenDates = (once ? [startsAt] : dates)
    .filter(Boolean)
    .map((d) => new Date(d).toISOString());
  const offered = PLATFORMS.filter((p) => kind === "video" || p.value !== "youtube");
  const chosenPlatforms = platforms.filter((p) => offered.some((o) => o.value === p));
  const problem =
    !postId && !target?.chartId && !target?.episodeId
      ? "Choose the article."
      : !chosenPlatforms.length
        ? "Choose at least one page."
        : onDates
          ? chosenDates.length
            ? null
            : once
              ? "Choose when the post goes out again."
              : "Add at least one date."
          : !startsAt
            ? "Choose when the post first goes out again."
            : cadenceProblem({ frequency, customEvery, customUnit });

  const createM = useMutation({
    mutationFn: () => {
      const runs = Number(maxRuns);
      return createFn({
        data: {
          ...(target?.chartId
            ? { chartId: target.chartId }
            : target?.episodeId
              ? { episodeId: target.episodeId }
              : { postId }),
          postKind: kind,
          platforms: chosenPlatforms as never,
          startsAt: new Date(onDates ? chosenDates[0]! : startsAt).toISOString(),
          endsAt: !onDates && endsAt ? new Date(endsAt).toISOString() : null,
          frequency,
          customEvery: frequency === "custom" && !onDates ? customEvery : null,
          customUnit: frequency === "custom" && !onDates ? customUnit : null,
          runDates: onDates ? chosenDates : null,
          maxRuns: !onDates && runs >= 1 ? Math.floor(runs) : null,
        },
      });
    },
    onSuccess: () => {
      toast.success(once ? "Post scheduled to go out again" : "Repeat schedule saved");
      void qc.invalidateQueries({ queryKey: ["newsroom-repost-schedules"] });
      void qc.invalidateQueries({ queryKey: ["market-desk"] });
      void qc.invalidateQueries({ queryKey: ["podcast-desk"] });
      if (!target) setPostId("");
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "The schedule could not be saved"),
  });

  const togglePlatform = (v: string) =>
    setPlatforms((cur) => (cur.includes(v) ? cur.filter((p) => p !== v) : [...cur, v]));

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) createM.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {!target && (
          <>
            <label className={LABEL}>
              Article
              <select value={postId} onChange={(e) => setPostId(e.target.value)} className={FIELD}>
                <option value="">Select a published article</option>
                {articles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title.slice(0, 80)}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Post to repeat
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as Kind)}
                className={FIELD}
              >
                <option value="picture">Picture post</option>
                <option value="video">Video</option>
              </select>
            </label>
          </>
        )}

        <fieldset className="sm:col-span-2">
          <legend className={LABEL}>Pages</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {offered.map((p) => {
              const on = chosenPlatforms.includes(p.value);
              return (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => togglePlatform(p.value)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                    on
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className={LABEL}>
          Repeat
          <select
            value={choice}
            onChange={(e) => setChoice(e.target.value as RepostFrequency | "once")}
            className={FIELD}
          >
            <option value="once">Once</option>
            {REPOST_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {FREQUENCY_LABEL[f]}
              </option>
            ))}
          </select>
        </label>

        {frequency === "custom" && !once && (
          <label className={LABEL}>
            Custom timing
            <select
              value={customMode}
              onChange={(e) => setCustomMode(e.target.value as "gap" | "dates")}
              className={FIELD}
            >
              <option value="gap">After a set gap</option>
              <option value="dates">On dates I choose</option>
            </select>
          </label>
        )}

        {frequency === "custom" && !onDates && (
          <div className={`${LABEL} sm:col-span-2`}>
            Post again every
            <div className="mt-1 flex gap-2">
              <input
                type="number"
                min={1}
                max={365}
                aria-label="Custom gap length"
                value={customEvery}
                onChange={(e) => setCustomEvery(Number(e.target.value))}
                className={`${FIELD} mt-0 w-24`}
              />
              <select
                aria-label="Custom gap unit"
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value as CustomUnit)}
                className={`${FIELD} mt-0 w-40`}
              >
                {CUSTOM_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {once ? (
          <label className={LABEL}>
            Goes out again on
            <input
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              className={FIELD}
            />
          </label>
        ) : onDates ? (
          <div className={`${LABEL} sm:col-span-2`}>
            Dates the post goes out again
            <ul className="mt-1 space-y-1.5">
              {dates.map((d, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <input
                    type="datetime-local"
                    aria-label={`Repeat date ${i + 1}`}
                    value={d}
                    onChange={(e) =>
                      setDates((cur) => cur.map((v, j) => (j === i ? e.target.value : v)))
                    }
                    className={`${FIELD} mt-0 max-w-64`}
                  />
                  {dates.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove date ${i + 1}`}
                      onClick={() => setDates((cur) => cur.filter((_, j) => j !== i))}
                      className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {dates.length < MAX_RUN_DATES && (
              <button
                type="button"
                onClick={() => setDates((cur) => [...cur, ""])}
                className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-semibold normal-case tracking-normal text-foreground hover:bg-muted"
              >
                <Plus className="h-3 w-3" /> Add another date
              </button>
            )}
          </div>
        ) : (
          <>
            <label className={LABEL}>
              First goes out again
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className={FIELD}
              />
            </label>
            <label className={LABEL}>
              Number of repeats
              <input
                type="number"
                min={1}
                max={365}
                placeholder="No limit"
                value={maxRuns}
                onChange={(e) => setMaxRuns(e.target.value)}
                className={FIELD}
              />
            </label>
            <label className={LABEL}>
              Stop after (optional)
              <input
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className={FIELD}
              />
            </label>
          </>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        {once
          ? "Times are in your local time. The post goes out again once, then the schedule closes."
          : "Times are in your local time. Leave the number of repeats empty to keep the post repeating until you pause or remove the schedule."}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={Boolean(problem) || createM.isPending}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          <CalendarClock className="h-3.5 w-3.5" />
          {createM.isPending ? "Saving" : once ? "Save schedule" : "Save repeat schedule"}
        </button>
        {problem && <span className="text-[11px] text-muted-foreground">{problem}</span>}
      </div>
    </form>
  );
}
