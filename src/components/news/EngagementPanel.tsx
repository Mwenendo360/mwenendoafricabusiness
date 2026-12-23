import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Loader2,
  Activity,
  Timer,
  MousePointerClick,
  Repeat,
  TrendingUp,
  AlertTriangle,
  Lightbulb,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getEngagementReport } from "@/lib/analytics.functions";

const RANGES = ["7d", "30d", "90d", "all"] as const;

function Stat({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: any;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{label}</span>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Table({ title, rows }: { title: string; rows: any[] }) {
  if (!rows.length) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 text-sm font-semibold">{title}</div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase text-muted-foreground">
            <tr>
              <th className="py-1.5">Name</th>
              <th className="py-1.5 text-right">Sessions</th>
              <th className="py-1.5 text-right">Engaged</th>
              <th className="py-1.5 text-right">Bounce</th>
              <th className="py-1.5 text-right">Avg time</th>
              <th className="py-1.5 text-right">Scroll</th>
              <th className="py-1.5 text-right">Pages/session</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-border/60">
                <td className="py-1.5 truncate max-w-[180px]">{r.name}</td>
                <td className="py-1.5 text-right">{r.sessions}</td>
                <td className="py-1.5 text-right">{r.engagedRate}%</td>
                <td
                  className={`py-1.5 text-right ${r.bounceRate > 70 ? "text-destructive font-medium" : ""}`}
                >
                  {r.bounceRate}%
                </td>
                <td className="py-1.5 text-right">{r.avgEngagedSeconds}s</td>
                <td className="py-1.5 text-right">{r.avgScroll}%</td>
                <td className="py-1.5 text-right">{r.pagesPerSession}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function EngagementPanel() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("30d");
  const fn = useServerFn(getEngagementReport);
  const q = useQuery({
    queryKey: ["engagement-report", range],
    queryFn: () => fn({ data: { range } }),
  });

  const d = q.data as any;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">Reader engagement</h2>
          </div>
          <p className="text-sm text-muted-foreground">
            Engaged sessions, reading time, scroll depth and completion, plus per-article fixes.
          </p>
        </div>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <Button
              key={r}
              size="sm"
              variant={r === range ? "default" : "outline"}
              onClick={() => setRange(r)}
            >
              {r}
            </Button>
          ))}
        </div>
      </div>

      {q.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Crunching reader behaviour…
        </div>
      ) : q.isError ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
          {(q.error as Error).message}
        </div>
      ) : d ? (
        <>
          <div className="rounded-xl border border-border bg-muted/40 p-4 text-sm">
            <p>
              <strong>How the numbers differ.</strong> The old headline figure counted every
              single-page visit as a bounce ({d.totals.legacyBounceRate}% here), even when the
              reader finished the whole story. The true bounce rate below counts a visit only when
              the reader left without engaging at all: <strong>{d.totals.bounceRate}%</strong>.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Telemetry coverage: {d.tracking.coverage}% of {d.tracking.totalViews} views.{" "}
              {d.tracking.note}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              icon={Activity}
              label="Engagement rate"
              value={`${d.totals.engagementRate}%`}
              hint={`${d.totals.engagedSessions} of ${d.totals.sessions} sessions`}
            />
            <Stat
              icon={AlertTriangle}
              label="True bounce rate"
              value={`${d.totals.bounceRate}%`}
              hint={`Legacy metric: ${d.totals.legacyBounceRate}%`}
            />
            <Stat
              icon={Timer}
              label="Avg engaged time"
              value={`${d.totals.avgEngagedSeconds}s`}
              hint="per page view"
            />
            <Stat
              icon={MousePointerClick}
              label="Avg scroll depth"
              value={`${d.totals.avgScroll}%`}
              hint={`${d.totals.completionRate}% finished the article`}
            />
            <Stat
              icon={TrendingUp}
              label="Pages / session"
              value={String(d.totals.pagesPerSession)}
            />
            <Stat
              icon={Repeat}
              label="Returning readers"
              value={`${d.totals.returningVisitorRate}%`}
              hint={`${d.totals.visitors} unique readers`}
            />
          </div>

          {d.playbook.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <Lightbulb className="h-4 w-4 text-primary" /> What to replicate
              </div>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {d.playbook.map((p: string, i: number) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Table title="By traffic source" rows={d.bySource} />
            <Table title="By category" rows={d.byCategory} />
            <Table title="By device" rows={d.byDevice} />
            <Table title="By country" rows={d.byCountry} />
          </div>

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 text-sm font-semibold">
              Top 20 highest-bounce articles, with fixes
            </div>
            {d.worstArticles.length === 0 ? (
              <p className="text-sm text-muted-foreground">Not enough traffic data yet.</p>
            ) : (
              <ul
                aria-label="Articles with engagement recommendations"
                tabIndex={0}
                className="menu-scroller max-h-[32rem] overflow-y-auto overscroll-contain space-y-3 pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {d.worstArticles.map((a: any) => (
                  <li key={a.slug} className="rounded-lg border border-border/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`/news/${a.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-semibold hover:text-primary"
                      >
                        {a.title}
                      </a>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {a.category}
                      </Badge>
                      <Badge variant="destructive" className="text-[10px]">
                        {a.bounceRate}% bounce
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {a.views} views · {a.avgEngagedSeconds}s · {a.avgScroll}% scroll ·{" "}
                        {a.completionRate}% finished · from {a.topSource}
                      </span>
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                      {a.recommendations.map((r: string, i: number) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2 text-sm font-semibold">
              Best-engaging articles (use as templates)
            </div>
            <ul className="space-y-1.5 text-sm">
              {d.bestArticles.map((a: any) => (
                <li
                  key={a.slug}
                  className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5 first:border-0 first:pt-0"
                >
                  <a
                    href={`/news/${a.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate hover:text-primary"
                  >
                    {a.title}
                  </a>
                  <span className="flex-none text-xs text-muted-foreground">
                    {a.engagedRate}% engaged · {a.avgEngagedSeconds}s · {a.avgScroll}% scroll
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
