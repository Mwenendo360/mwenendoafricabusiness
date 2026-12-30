import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  RefreshCw,
  Server,
} from "lucide-react";
import { formatNairobiDateTime, formatNairobiTime } from "@/lib/newsroom/time";

export type StageHealthItem = {
  stage: string;
  status: "ok" | "skipped" | "error";
  duration_ms: number;
  error?: string | null;
  at: string;
};

export type AutomationHealthData = {
  enabled: boolean;
  emergency_stop: boolean;
  interval_minutes: number;
  running: boolean;
  running_since?: string | null;
  last_run: {
    started_at?: string | null;
    finished_at?: string | null;
    status?: string | null;
    kind?: string | null;
    leads?: number;
    items_fetched?: number;
    processed?: number;
    published?: number;
    failures?: number;
  } | null;
  next_cycle_at: string | null;
  last_error: string | null;
  stage: string;
  stage_health?: StageHealthItem[];
  starter_tier?: boolean;
  buffer_configured?: boolean;
  did_configured?: boolean;
  queue_count?: number;
  in_flight?: number;
};

const STAGE_LABELS: Record<string, string> = {
  feeds: "Feed ingestion",
  radar_triage: "Radar & triage",
  data_desk: "Data desk",
  channels: "Story channels",
  writing_publishing: "Writing & publish",
  image_fill: "Visual fill (Gallery / Gemini)",
  clearance: "Quality clearance",
  social_delivery: "Buffer social delivery",
};

const ORDERED_STAGES = [
  "feeds",
  "radar_triage",
  "data_desk",
  "channels",
  "writing_publishing",
  "image_fill",
  "clearance",
  "social_delivery",
] as const;

export function AutomationHealthPanel({
  automation,
  operatingMode,
  isRunningTick,
  onRunTickNow,
  title,
  subtitle,
  toolbar,
  errorMessage,
  icon,
}: {
  automation: AutomationHealthData | null | undefined;
  operatingMode: string;
  isRunningTick?: boolean;
  onRunTickNow?: () => void;
  /** Optional merged header title (defaults to "Autonomous engine health"). */
  title?: string;
  /** Optional fallback status line when automation telemetry has not loaded yet. */
  subtitle?: string;
  /** Optional action controls rendered in the top bar (e.g. mode switcher, daily counts, Run cycle, Emergency stop). */
  toolbar?: React.ReactNode;
  /** Optional automation error line rendered beneath the top bar. */
  errorMessage?: string | null;
  /** Optional icon node for the merged Command Centre card. */
  icon?: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);

  const hasDetails = !!automation;
  const isUnified = Boolean(title || toolbar);
  if (!automation && !isUnified) return null;

  const stagesByKey = new Map((automation?.stage_health ?? []).map((s) => [s.stage, s]));
  const lastFinished =
    automation?.last_run?.finished_at ?? automation?.last_run?.started_at ?? null;
  const failures = automation
    ? (automation.last_run?.failures ??
      (automation.stage_health ?? []).filter((s) => s.status === "error").length)
    : 0;

  const statusTone = automation?.emergency_stop
    ? { dot: "bg-destructive", text: "text-destructive", label: "Stopped" }
    : automation?.running || isRunningTick
      ? {
          dot: "bg-emerald-500 animate-pulse",
          text: "text-emerald-600 dark:text-emerald-400",
          label: "Running",
        }
      : operatingMode === "autonomous" && automation?.enabled
        ? {
            dot: "bg-emerald-500",
            text: "text-emerald-600 dark:text-emerald-400",
            label: "Autonomous",
          }
        : { dot: "bg-amber-500", text: "text-amber-600 dark:text-amber-400", label: "Standby" };

  const heading = title ?? "Autonomous engine health";

  const identityContent = (
    <>
      <span
        className={`grid shrink-0 place-items-center ${
          isUnified
            ? "h-10 w-10 rounded-xl bg-gradient-primary text-primary-foreground"
            : "h-8 w-8 rounded-lg bg-primary/10 text-primary"
        }`}
      >
        {icon ?? <Activity className="h-4 w-4" />}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {isUnified ? (
            <h1 className="truncate text-base font-bold">{heading}</h1>
          ) : (
            <h2 className="text-sm font-bold">{heading}</h2>
          )}
          {automation && (
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusTone.text}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusTone.dot}`} />
              {statusTone.label}
            </span>
          )}
          {failures > 0 && (
            <span className="inline-flex items-center gap-1 rounded border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive tabular-nums">
              <AlertTriangle className="h-2.5 w-2.5" />
              {failures} {failures === 1 ? "failure" : "failures"}
            </span>
          )}
        </div>
        <p className="truncate text-[11px] text-muted-foreground">
          {automation ? (
            expanded ? (
              <>
                All timestamps in 12-hour Nairobi time (EAT) · Cycle interval every{" "}
                <span className="tabular-nums">{automation.interval_minutes}</span> min
                {automation.next_cycle_at
                  ? ` · Next cycle ${formatNairobiTime(automation.next_cycle_at)}`
                  : ""}
              </>
            ) : (
              <>
                Every <span className="tabular-nums">{automation.interval_minutes}</span> min
                {lastFinished ? ` · Last ${formatNairobiTime(lastFinished)}` : ""}
                {automation.next_cycle_at
                  ? ` · Next ${formatNairobiTime(automation.next_cycle_at)}`
                  : ""}
                {typeof automation.last_run?.published === "number"
                  ? ` · ${automation.last_run.published} published`
                  : ""}
              </>
            )
          ) : (
            subtitle
          )}
        </p>
      </div>
    </>
  );

  return (
    <section
      aria-label={isUnified ? "Command Centre and Automation Health" : "Automation Health"}
      className={`rounded-2xl border border-border bg-card shadow-soft transition-all ${
        expanded || isUnified ? "p-4" : "px-4 py-2.5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {hasDetails ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls="automation-health-details"
            className="flex min-w-0 flex-1 basis-56 items-center gap-3 text-left"
          >
            {identityContent}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-3 text-left">
            {identityContent}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {toolbar}
          {automation && onRunTickNow && (
            <button
              type="button"
              onClick={onRunTickNow}
              disabled={isRunningTick}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRunningTick ? "animate-spin" : ""}`} />
              {isRunningTick ? "Running loop…" : "Run full loop now"}
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls="automation-health-details"
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {expanded ? (
                <>
                  Collapse <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Expand <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <p className="mt-2 text-[11px] text-destructive">Last automation error: {errorMessage}</p>
      )}

      {expanded && (
        <div id="automation-health-details" className="mt-3 space-y-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                automation.buffer_configured
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }`}
            >
              <Server className="h-2.5 w-2.5" />
              Buffer {automation.buffer_configured ? "Connected" : "API Key Needed"}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                automation.did_configured
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }`}
            >
              <Server className="h-2.5 w-2.5" />
              D-ID {automation.did_configured ? "Connected" : "API Key Needed"}
            </span>
          </div>

          {/* KPI Strip */}
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Last run (EAT)
              </dt>
              <dd className="mt-0.5 text-sm font-bold tabular-nums">
                {lastFinished ? formatNairobiTime(lastFinished) : "Not run yet"}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Items fetched
              </dt>
              <dd className="mt-0.5 text-sm font-bold tabular-nums">
                {automation.last_run?.items_fetched ?? 0}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Leads created
              </dt>
              <dd className="mt-0.5 text-sm font-bold tabular-nums">
                {automation.last_run?.leads ?? 0}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Published
              </dt>
              <dd className="mt-0.5 text-sm font-bold tabular-nums">
                {automation.last_run?.published ?? 0}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Stage failures
              </dt>
              <dd
                className={`mt-0.5 text-sm font-bold tabular-nums ${
                  failures > 0 ? "text-destructive" : "text-foreground"
                }`}
              >
                {failures}
              </dd>
            </div>
          </dl>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {ORDERED_STAGES.map((stageKey) => {
              const s = stagesByKey.get(stageKey);
              const label = STAGE_LABELS[stageKey] ?? stageKey;
              const isErr = s?.status === "error";
              const isOk = s?.status === "ok";
              return (
                <div
                  key={stageKey}
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    isErr ? "border-destructive/40 bg-destructive/5" : "border-border bg-surface"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold">{label}</span>
                    {isErr ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-destructive">
                        <AlertTriangle className="h-3 w-3" /> Error
                      </span>
                    ) : isOk ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" /> OK
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                        <Clock className="h-3 w-3" /> Waiting
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground tabular-nums">
                    {s
                      ? `${formatNairobiDateTime(s.at)} · ${s.duration_ms}ms`
                      : "Awaiting next autonomous cycle"}
                  </p>
                  {isErr && s?.error && (
                    <p className="mt-1 line-clamp-2 text-[10px] text-destructive" title={s.error}>
                      {s.error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {automation.starter_tier && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-[11px] text-muted-foreground">
              <span>
                Firebase Starter Tier active: keep at least one newsroom tab open for automatic
                tab-leader heartbeat cycles.
              </span>
              <a
                href="https://docs.cloud.google.com/docs/starter-tier"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                Cloud Scheduler &amp; Blaze Tier <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
