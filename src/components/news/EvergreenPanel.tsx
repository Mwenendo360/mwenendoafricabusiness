import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Clock,
  ExternalLink,
  Eye,
  Leaf,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  getEvergreenDashboard,
  runEvergreenNow,
  updateEvergreenOpportunity,
  type EvergreenOpportunityView,
} from "@/lib/newsroom/evergreen.functions";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

const STAGE_TONE: Record<string, string> = {
  detected: "bg-primary/10 text-primary",
  scored: "bg-primary/10 text-primary",
  commissioned: "bg-sky-500/10 text-sky-500",
  researching: "bg-sky-500/10 text-sky-500",
  writing: "bg-amber-500/10 text-amber-500",
  awaiting_approval: "bg-amber-500/10 text-amber-500",
  published: "bg-emerald-500/10 text-emerald-500",
  rejected: "bg-destructive/10 text-destructive",
};

const FRESHNESS_TONE: Record<string, string> = {
  current: "text-emerald-500",
  review_recommended: "text-amber-500",
  outdated: "text-destructive",
};

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  const safeValue = typeof value === "number" && !Number.isFinite(value) ? 0 : value;
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone ?? ""}`}>{safeValue}</p>
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const safeScore = Number.isFinite(Number(score)) ? Math.round(Number(score)) : 0;
  const tone =
    safeScore >= 85
      ? "text-emerald-500"
      : safeScore >= 70
        ? "text-amber-500"
        : "text-muted-foreground";
  return (
    <div className="flex shrink-0 flex-col items-center">
      <span className={`text-xl font-bold tabular-nums ${tone}`}>{safeScore}</span>
      <span className="text-[9px] uppercase tracking-wide text-muted-foreground">score</span>
    </div>
  );
}

function OpportunityCard({
  o,
  onAction,
  busy,
}: {
  o: EvergreenOpportunityView;
  onAction: (
    id: string,
    action: "commission" | "reject" | "delete" | "mark_reviewed" | "mark_outdated",
  ) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const chosen =
    o.angles.find((a) => a.headline === o.headline) ??
    [...o.angles].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  const canCommission = o.stage === "detected" || o.stage === "scored";

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <ScoreRing score={o.opportunity_score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STAGE_TONE[o.stage] ?? "bg-muted text-muted-foreground"}`}
            >
              {o.stage.replace(/_/g, " ")}
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {o.format_slug}
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {o.topic} · {o.region}
            </span>
            <span
              className={`text-[10px] font-semibold uppercase tracking-wide ${FRESHNESS_TONE[o.freshness] ?? ""}`}
            >
              {o.freshness.replace(/_/g, " ")}
            </span>
            {o.quality_score != null && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                quality {o.quality_score}
              </span>
            )}
          </div>

          <h4 className="mt-1.5 text-sm font-semibold leading-snug">
            {o.headline ?? chosen?.headline ?? o.source_title}
          </h4>
          {chosen?.rationale && (
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{chosen.rationale}</p>
          )}

          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" /> {formatNairobiDateTime(o.created_at)}
            </span>
            <span>· shelf life {o.shelf_life.replace(/_/g, " ")}</span>
            <span>
              · {o.source_count} source{o.source_count === 1 ? "" : "s"}
            </span>
            {o.source_url && (
              <a
                href={o.source_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                {o.source_domain ?? "news peg"} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </p>

          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              onClick={() => setOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted"
            >
              <Eye className="h-3 w-3" /> {open ? "Hide brief" : "Brief & angles"}
            </button>
            {canCommission && (
              <button
                disabled={busy}
                onClick={() => onAction(o.id, "commission")}
                className="inline-flex items-center gap-1 rounded-lg bg-gradient-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" /> Commission
              </button>
            )}
            {o.stage === "published" && (
              <>
                <button
                  disabled={busy}
                  onClick={() => onAction(o.id, "mark_reviewed")}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted disabled:opacity-50"
                >
                  <Check className="h-3 w-3" /> Mark reviewed
                </button>
                <button
                  disabled={busy}
                  onClick={() => onAction(o.id, "mark_outdated")}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted disabled:opacity-50"
                >
                  Needs update
                </button>
              </>
            )}
            {canCommission && (
              <button
                disabled={busy}
                onClick={() => onAction(o.id, "reject")}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted disabled:opacity-50"
              >
                <X className="h-3 w-3" /> Reject
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => onAction(o.id, "delete")}
              className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 px-2 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>

          {open && (
            <div className="mt-3 space-y-3 rounded-lg border border-border bg-background p-3 text-xs">
              {o.angles.length > 0 && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Angles considered
                  </p>
                  <ul className="mt-1 space-y-1">
                    {o.angles.map((a, i) => (
                      <li
                        key={i}
                        className={a === chosen ? "font-semibold" : "text-muted-foreground"}
                      >
                        {a === chosen ? "\u25b8 " : "\u00b7 "}
                        {a.headline} <span className="font-normal">({a.format})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {o.seo?.primary_keyword && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Search strategy
                  </p>
                  <p className="mt-1">
                    <strong>{o.seo.primary_keyword}</strong>
                    {o.seo.search_intent ? ` · ${o.seo.search_intent} intent` : ""}
                  </p>
                  {o.seo.related_questions?.length ? (
                    <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                      {o.seo.related_questions.slice(0, 5).map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
              {o.visuals.length > 0 && (
                <p>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Visuals:
                  </span>{" "}
                  {o.visuals.join(" · ")}
                </p>
              )}
              {o.internal_links.length > 0 && (
                <p>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Internal links:
                  </span>{" "}
                  {o.internal_links.join(" · ")}
                </p>
              )}
              {o.research_brief && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Research brief
                  </p>
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-muted-foreground">
                    {o.research_brief}
                  </pre>
                </div>
              )}
              {o.reason && <p className="text-muted-foreground">{o.reason}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EvergreenPanel() {
  const qc = useQueryClient();
  const dashFn = useServerFn(getEvergreenDashboard);
  const runFn = useServerFn(runEvergreenNow);
  const actionFn = useServerFn(updateEvergreenOpportunity);
  const [filter, setFilter] = useState<"all" | "pipeline" | "published" | "needs_update">("all");

  const q = useQuery({
    queryKey: ["evergreen-dashboard"],
    queryFn: () => dashFn(),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["evergreen-dashboard"] });

  const runM = useMutation({
    mutationFn: () => runFn({ data: { limit: 1 } }),
    onSuccess: (r) => {
      invalidate();
      if (r.error) return toast.error(r.error);
      if (r.skipped)
        return toast.warning(`Evergreen scan skipped: ${String(r.skipped).replace(/_/g, " ")}`);
      toast.success(
        `Analysed ${r.analysed} stories · ${r.opportunities} opportunit${r.opportunities === 1 ? "y" : "ies"} scored · ${r.commissioned} commissioned`,
        {
          description: r.headlines?.length ? r.headlines.join(" · ") : `Threshold ${r.threshold}`,
          duration: 10000,
        },
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Evergreen scan failed"),
  });

  const actM = useMutation({
    mutationFn: (v: {
      id: string;
      action: "commission" | "reject" | "delete" | "mark_reviewed" | "mark_outdated";
    }) => actionFn({ data: v }),
    onSuccess: (r) => {
      invalidate();
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Action failed"),
  });

  const d = q.data;
  const rows = (d?.opportunities ?? []).filter((o) =>
    filter === "all"
      ? true
      : filter === "published"
        ? o.stage === "published"
        : filter === "needs_update"
          ? o.freshness !== "current"
          : !["published", "rejected"].includes(o.stage),
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="inline-flex items-center gap-2 text-sm font-bold">
              <Leaf className="h-4 w-4 text-emerald-500" /> Evergreen Content Engine
            </h3>
            <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
              Reads the strongest current stories and turns them into durable explanatory
              journalism. Opportunities score {d?.thresholds.opportunity ?? 75}+ to be commissioned,
              and drafts must clear a {d?.thresholds.quality ?? 85}/100 quality review before they
              publish themselves.
            </p>
          </div>
          <button
            onClick={() => runM.mutate()}
            disabled={runM.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50"
          >
            {runM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Scan for opportunities
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Analysed" value={d?.counts.analysed ?? 0} />
          <Stat
            label="High potential"
            value={d?.counts.highPotential ?? 0}
            tone="text-emerald-500"
          />
          <Stat
            label="In production"
            value={
              (d?.counts.commissioned ?? 0) +
              (d?.counts.researching ?? 0) +
              (d?.counts.writing ?? 0)
            }
          />
          <Stat
            label="Awaiting approval"
            value={d?.counts.awaitingApproval ?? 0}
            tone="text-amber-500"
          />
          <Stat label="Published" value={d?.counts.published ?? 0} />
          <Stat
            label="Needs update"
            value={(d?.counts.needsUpdate ?? 0) + (d?.counts.outdated ?? 0)}
            tone="text-amber-500"
          />
        </div>
      </div>

      {d?.performance?.length ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Evergreen performance
          </h4>
          <ul className="mt-2 divide-y divide-border text-xs">
            {d.performance.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <a
                  href={`/news/${p.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 truncate hover:underline"
                >
                  {p.title}
                </a>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {p.views} views · {p.avgSeconds}s avg
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {(["all", "pipeline", "published", "needs_update"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize ${
              filter === f
                ? "bg-gradient-primary text-primary-foreground"
                : "border border-border bg-surface hover:bg-muted"
            }`}
          >
            {f.replace(/_/g, " ")}
          </button>
        ))}
      </div>

      {q.isLoading ? (
        <p className="py-8 text-center text-xs text-muted-foreground">Loading opportunities…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
          No evergreen opportunities here yet. Run a scan to analyse the current top stories.
        </p>
      ) : (
        <div className="space-y-2">
          {rows.map((o) => (
            <OpportunityCard
              key={o.id}
              o={o}
              busy={actM.isPending}
              onAction={(id, action) => actM.mutate({ id, action })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
