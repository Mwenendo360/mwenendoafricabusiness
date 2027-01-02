import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ImageIcon } from "lucide-react";
import { getVisualCostReport } from "@/lib/newsroom/commandcentre.functions";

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

/** Picture costs: what was generated, what was reused, and what that saved. */
export function VisualCostPanel() {
  const fn = useServerFn(getVisualCostReport);
  const q = useQuery({
    queryKey: ["newsroom-visual-cost"],
    queryFn: () => fn({ data: { days: 7 } }),
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const d = q.data;
  const net = d ? d.savedUsd - d.spentUsd : 0;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <ImageIcon className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Picture costs (7 days)</h3>
      </div>

      {q.isLoading ? (
        <p className="py-4 text-center text-xs text-muted-foreground">Loading…</p>
      ) : !d ? (
        <p className="py-4 text-center text-xs text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat
              title="Pictures made"
              value={d.generated.toLocaleString()}
              hint={`${money(d.spentUsd)} spent`}
            />
            <Stat
              title="Pictures reused"
              value={d.reused.toLocaleString()}
              hint="no credits used"
            />
            <Stat
              title="From the assistant"
              value={d.agentAssets.toLocaleString()}
              hint={`${d.agentFailures} handed back`}
            />
            <Stat
              title="Duplicates prevented"
              value={d.duplicatesPrevented.toLocaleString()}
              hint={`${d.tasksCreated} tasks queued`}
            />
          </div>

          <div className="mt-3 rounded-lg border border-border/60 bg-surface p-3 text-xs">
            <p className="text-muted-foreground">
              Credits saved{" "}
              <span className="font-semibold text-foreground tabular-nums">
                {money(d.savedUsd)}
              </span>{" "}
              versus credits spent{" "}
              <span className="font-semibold text-foreground tabular-nums">
                {money(d.spentUsd)}
              </span>
              .
            </p>
            <p className={`mt-1 font-medium ${net >= 0 ? "text-foreground" : "text-destructive"}`}>
              {net >= 0 ? `Net saving of ${money(net)}` : `Overspending by ${money(-net)}`}
            </p>
          </div>

          <p className="mt-3 text-[11px] text-muted-foreground">
            Waiting: {d.taskCounts["pending"] ?? 0} · in hand: {d.taskCounts["processing"] ?? 0} ·
            done: {d.taskCounts["completed"] ?? 0} · failed: {d.taskCounts["failed"] ?? 0}
          </p>
        </>
      )}
    </div>
  );
}
