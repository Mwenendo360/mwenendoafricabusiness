import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, AlertTriangle, Info, PiggyBank, TrendingDown } from "lucide-react";
import { getNewsroomAiUsageReport } from "@/lib/newsroom/commandcentre.functions";

const TASK_LABELS: Record<string, string> = {
  emit_article: "Article writing",
  emit_factcheck: "Fact-checking",
  emit_triage: "Discovery triage",
  emit_category: "Category filing",
  emit_safe_angle: "Safe angle pivot",
  emit_monitor: "Post-publish monitor",
  emit_internal_links: "Internal linking",
  emit_intake_triage: "Intake triage",
  emit_angle_suggestions: "Angle suggestions",
  emit_evergreen_ideas: "Evergreen ideas",
  emit_news_roundup: "Daily roundup",
  emit_visual_plan: "Infographic planning",
  score_realtime_signals: "Signal scoring",
  triage_social_posts: "Social triage",
  recommend_followups: "Follow-up recommendations",
  social_package: "Social packages",
};

const label = (task: string) => TASK_LABELS[task] ?? task.replace(/_/g, " ");
const money = (v: number) => `$${v.toFixed(v < 1 ? 3 : 2)}`;

function Stat({ title, value, hint }: { title: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border/60 bg-surface p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/**
 * Admin AI usage monitor: calls, tokens, estimated cost, cost per article,
 * cost by feature, savings from caching and rule-first shortcuts, plus
 * automatic optimisation recommendations.
 */
export function AiUsageMonitor() {
  const [days, setDays] = useState(7);
  const reportFn = useServerFn(getNewsroomAiUsageReport);
  const report = useQuery({
    queryKey: ["newsroom-ai-usage", days],
    queryFn: () => reportFn({ data: { days } }),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const d = report.data;
  const maxUsd = Math.max(0.0001, ...(d?.byFeature ?? []).map((f) => f.usd));

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">AI usage monitor</h3>
        </div>
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="select-base text-xs"
          aria-label="Reporting window"
        >
          <option value={1}>Today</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
        </select>
      </div>

      {report.isLoading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Loading usage…</p>
      ) : !d ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No usage recorded yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat
              title="AI calls"
              value={d.totals.calls.toLocaleString()}
              hint={`${d.totals.tokens.toLocaleString()} tokens`}
            />
            <Stat
              title="Estimated cost"
              value={money(d.totals.usd)}
              hint={`over ${d.days} day${d.days === 1 ? "" : "s"}`}
            />
            <Stat
              title="Cost per article"
              value={d.articles > 0 ? money(d.cost_per_article) : "—"}
              hint={`${d.articles} article${d.articles === 1 ? "" : "s"} produced`}
            />
            <Stat
              title="Avoided calls"
              value={d.savings.calls.toLocaleString()}
              hint={`${Math.round(d.savings.avoid_rate * 100)}% handled free`}
            />
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-border/60 bg-surface p-3">
            <PiggyBank className="h-4 w-4 shrink-0 text-primary" />
            <p className="text-xs text-muted-foreground">
              Cache and rule-first shortcuts saved an estimated{" "}
              <span className="font-semibold text-foreground tabular-nums">
                {money(d.savings.usd)}
              </span>{" "}
              in this window.
            </p>
          </div>

          <div className="mt-4">
            <p className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">
              Cost by feature
            </p>
            {d.byFeature.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing recorded yet.</p>
            ) : (
              <ul className="space-y-2">
                {d.byFeature.map((f) => (
                  <li key={f.feature}>
                    <div className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="truncate font-medium">{label(f.feature)}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {f.calls} calls · {money(f.usd)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${Math.round((f.usd / maxUsd) * 100)}%` }}
                      />
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {f.tier} tier · {f.avg_tokens.toLocaleString()} tokens per call ·{" "}
                      {f.cache_hits} cached · {f.skipped} skipped
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {d.byDay.length > 1 ? (
            <div className="mt-4">
              <p className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                Daily spend
              </p>
              <div className="flex items-end gap-1">
                {d.byDay.map((day) => {
                  const peak = Math.max(0.0001, ...d.byDay.map((x) => x.usd));
                  return (
                    <div
                      key={day.day}
                      className="flex-1"
                      title={`${day.day}: ${money(day.usd)} · ${day.calls} calls`}
                    >
                      <div
                        className="w-full rounded-t bg-primary/70"
                        style={{ height: `${Math.max(3, Math.round((day.usd / peak) * 48))}px` }}
                      />
                      <p className="mt-1 truncate text-center text-[10px] text-muted-foreground">
                        {day.day.slice(5)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="mt-4">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
              <TrendingDown className="h-3.5 w-3.5" /> Optimisation recommendations
            </p>
            <ul className="space-y-2">
              {d.recommendations.map((r, i) => (
                <li
                  key={i}
                  className="flex gap-2 rounded-lg border border-border/60 bg-surface p-2.5"
                >
                  {r.level === "info" ? (
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <AlertTriangle
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${r.level === "high" ? "text-destructive" : "text-amber-500"}`}
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium">{r.title}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                      {r.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
