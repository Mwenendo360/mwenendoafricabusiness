import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Pause, Play, Repeat2, Send, Trash2 } from "lucide-react";
import {
  deleteRepostSchedule,
  listRepostSchedules,
  runRepostScheduleNow,
  updateRepostSchedule,
  type RepostScheduleRow,
} from "@/lib/newsroom/reposts.functions";
import {
  describeCadence,
  type CustomUnit,
  type RepostFrequency,
} from "@/lib/newsroom/repost-cadence";
import { RepostScheduleForm } from "./RepostScheduleForm";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

const PAGE_LABEL: Record<string, string> = {
  facebook: "Facebook",
  twitter: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};
const pages = (list: string[]) => list.map((p) => PAGE_LABEL[p] ?? p).join(", ");

function cadenceText(s: RepostScheduleRow) {
  return describeCadence({
    frequency: (s.frequency ?? "daily") as RepostFrequency,
    customEvery: s.custom_every,
    customUnit: s.custom_unit as CustomUnit | null,
    runDates: s.run_dates,
  });
}

function when(iso: string | null | undefined) {
  if (!iso) return "not set";
  return formatNairobiDateTime(iso);
}

/**
 * Distribution scheduling: editors decide when a published picture post or
 * video is repeated, on which pages, how often and for how long. First
 * publication is unaffected: this panel only controls follow-up reposts.
 */
export function RepostScheduler() {
  const qc = useQueryClient();
  const listFn = useServerFn(listRepostSchedules);
  const updateFn = useServerFn(updateRepostSchedule);
  const deleteFn = useServerFn(deleteRepostSchedule);
  const runFn = useServerFn(runRepostScheduleNow);

  const q = useQuery({
    queryKey: ["newsroom-repost-schedules"],
    queryFn: () => listFn(),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["newsroom-repost-schedules"] });

  const statusM = useMutation({
    mutationFn: (v: { id: string; status: "active" | "paused" | "cancelled" }) =>
      updateFn({ data: { id: v.id, status: v.status } }),
    onSuccess: () => invalidate(),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Update failed"),
  });

  const delM = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Schedule removed");
      invalidate();
    },
  });

  const runM = useMutation({
    mutationFn: (id: string) => runFn({ data: { id } }),
    onSuccess: (res) => {
      if (res.ok)
        toast.success(res.queued === 1 ? "Sent to 1 page" : `Sent to ${res.queued} pages`);
      else toast.error(res.errors[0] ?? "Nothing to repost yet");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Repost failed"),
  });

  const schedules = q.data?.schedules ?? [];
  const runs = q.data?.runs ?? [];
  const articles = q.data?.articles ?? [];

  // Upcoming calendar: next run of every active schedule, soonest first.
  const upcoming = useMemo(
    () =>
      schedules
        .filter((s) => s.status === "active" && s.next_run_at)
        .sort((a, b) => Date.parse(a.next_run_at!) - Date.parse(b.next_run_at!))
        .slice(0, 8),
    [schedules],
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center gap-2">
          <Repeat2 className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Repeat a published post</h3>
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          Send a picture post or video that has already gone out again: daily, weekly, bi-weekly,
          monthly, bi-monthly, yearly, or on timing you set yourself. The post goes out exactly as
          it was first published.
        </p>
        <RepostScheduleForm articles={articles} />
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-2 text-sm font-semibold">Upcoming reposts</h3>
        {upcoming.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">Nothing scheduled.</p>
        ) : (
          <ul className="space-y-1.5">
            {upcoming.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 text-[11px]">
                <span className="truncate text-foreground">{s.headline}</span>
                <span className="shrink-0 text-muted-foreground">
                  {when(s.next_run_at)} · {pages(s.platforms)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-2 text-sm font-semibold">Schedules</h3>
        <div className="divide-y divide-border">
          {schedules.map((s) => {
            const done = s.max_runs ? `${s.runs_count}/${s.max_runs}` : String(s.runs_count);
            return (
              <div key={s.id} className="space-y-1.5 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{s.headline}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {s.post_kind === "video" ? "Video" : "Picture post"} · {pages(s.platforms)} ·{" "}
                      {cadenceText(s)} · {done} sent
                      {s.next_run_at ? ` · next ${when(s.next_run_at)}` : ""}
                      {s.ends_at ? ` · ends ${when(s.ends_at)}` : ""}
                    </p>
                    {s.last_error && (
                      <p className="mt-0.5 text-[10px] text-destructive">{s.last_error}</p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold capitalize">
                    {s.status}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => runM.mutate(s.id)}
                    disabled={runM.isPending}
                    className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    <Send className="h-3 w-3" /> Send now
                  </button>
                  {s.status === "completed" || s.status === "cancelled" ? null : s.status ===
                    "active" ? (
                    <button
                      onClick={() => statusM.mutate({ id: s.id, status: "paused" })}
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted"
                    >
                      <Pause className="h-3 w-3" /> Pause
                    </button>
                  ) : (
                    <button
                      onClick={() => statusM.mutate({ id: s.id, status: "active" })}
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted"
                    >
                      <Play className="h-3 w-3" /> Resume
                    </button>
                  )}
                  <button
                    onClick={() => delM.mutate(s.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
          {schedules.length === 0 && (
            <p className="py-6 text-center text-[11px] text-muted-foreground">
              No repeat schedules yet.
            </p>
          )}
        </div>
      </div>

      {runs.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <h3 className="mb-2 text-sm font-semibold">Repost history</h3>
          <ul className="space-y-1.5">
            {runs.slice(0, 20).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 text-[11px]">
                <span className="truncate">
                  #{r.repost_seq} · {PAGE_LABEL[r.platform] ?? r.platform} · {r.headline}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {r.status} · {when(r.published_at ?? r.created_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
