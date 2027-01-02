import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  Antenna,
  Flame,
  PauseCircle,
  PenLine,
  Radar,
  RefreshCw,
  Rss,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  commissionCluster,
  getSourceMonitor,
  saveNewsroomSettings,
} from "@/lib/newsroom/commandcentre.functions";
import { runRadarSweep } from "@/lib/newsroom/radar.functions";
import { formatNairobiDateTime, formatNairobiTime } from "@/lib/newsroom/time";

function Stat({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: "default" | "good" | "warn" | "bad";
}) {
  const tones = {
    default: "border-border bg-card",
    good: "border-emerald-500/40 bg-emerald-500/5",
    warn: "border-amber-500/40 bg-amber-500/5",
    bad: "border-destructive/40 bg-destructive/5",
  } as const;
  const displayValue = typeof value === "number" && !Number.isFinite(value) ? 0 : value;
  return (
    <div className={`rounded-xl border p-3 shadow-soft ${tones[tone]}`}>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums">{displayValue}</p>
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function StatusDot({ status }: { status: string }) {
  const tone =
    status === "ok" || status === "lead"
      ? "bg-emerald-500"
      : status === "error"
        ? "bg-destructive"
        : status === "empty"
          ? "bg-amber-500"
          : "bg-muted-foreground";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${tone}`} />;
}

const time = (v?: string | null) => (v ? formatNairobiTime(v) : "—");

const stamp = (v?: string | null) => (v ? formatNairobiDateTime(v) : "unknown");

const ageLabel = (v?: string | null) => {
  if (!v) return "age unknown";
  const parsed = new Date(v).getTime();
  if (!Number.isFinite(parsed)) return "age unknown";
  const mins = Math.max(0, Math.round((Date.now() - parsed) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
};

const SKIP_LABELS: Record<string, string> = {
  human_directed_news: "Autonomy is set to Evergreen only, so the engine never scans news sources.",
  followups_only:
    "Autonomy is set to Follow-ups only, so the engine works the archive instead of scanning sources.",
  healing: "The engine is in self-healing mode and paused new intake for this cycle.",
  budget: "Discovery was skipped because the AI budget for this cycle was exhausted.",
};

export function SourceMonitorPanel() {
  const qc = useQueryClient();
  const fn = useServerFn(getSourceMonitor);
  const saveFn = useServerFn(saveNewsroomSettings);
  const sweepFn = useServerFn(runRadarSweep);
  const q = useQuery({
    queryKey: ["newsroom-source-monitor"],
    queryFn: () => fn(),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ["newsroom-source-monitor"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-radar"] });
  };

  const enableDiscovery = useMutation({
    mutationFn: async () => {
      await saveFn({
        data: {
          enabled: true,
          emergency_stop: false,
          config: { autonomous_mode: "full_news", operating_mode: "autonomous" },
        },
      });
      await sweepFn({ data: { force: true } }).catch(() => null);
    },
    onSuccess: () => {
      toast.success("Source discovery turned on");
      invalidateAll();
    },
    onError: (e: any) => toast.error(e?.message ?? "Failed to turn on source discovery"),
  });

  const sweepNow = useMutation({
    mutationFn: () => sweepFn({ data: { force: true } }),
    onSuccess: (res: any) => {
      const scanned = res?.stats?.feeds_fetched ?? 0;
      const items = res?.stats?.items_seen ?? 0;
      toast.success(`Source scan complete (${scanned} channels, ${items} items checked)`);
      invalidateAll();
    },
    onError: (e: any) => toast.error(e?.message ?? "Source scan failed"),
  });

  const commissionFn = useServerFn(commissionCluster);
  const [commissioning, setCommissioning] = useState<Record<string, boolean>>({});
  const [commissioned, setCommissioned] = useState<Record<string, string>>({});
  const [sourceQuery, setSourceQuery] = useState("");
  const [officialOnly, setOfficialOnly] = useState(false);

  // Fire-and-forget per cluster so several stories can be commissioned at once.
  const commission = (clusterKey: string) => {
    if (commissioning[clusterKey]) return;
    setCommissioning((p) => ({ ...p, [clusterKey]: true }));
    commissionFn({ data: { cluster_key: clusterKey } })
      .then((res: any) => {
        setCommissioned((prev) => ({
          ...prev,
          [clusterKey]: res?.already ? "Already commissioned" : "Sent to desk",
        }));
        toast.success(
          res?.already
            ? "This story is already on the desk."
            : "Commissioned. The desk is writing and verifying it now.",
        );
        q.refetch();
      })
      .catch((e: any) => toast.error(e?.message ?? "Could not commission this story"))
      .finally(() => setCommissioning((p) => ({ ...p, [clusterKey]: false })));
  };

  const d = q.data as any;
  const allSources = useMemo<any[]>(() => {
    if (!d) return [];
    return Array.isArray(d.allSources)
      ? d.allSources
      : Array.isArray(d.recentlyScanned)
        ? d.recentlyScanned
        : [];
  }, [d]);

  const filteredSources = useMemo(() => {
    const query = sourceQuery.trim().toLowerCase();
    return allSources.filter((s: any) => {
      if (officialOnly && !s.official) return false;
      if (!query) return true;
      const regions = Array.isArray(s.regions) ? s.regions.join(" ") : "";
      const topics = Array.isArray(s.topics) ? s.topics.join(" ") : "";
      return `${s.name ?? ""} ${s.domain ?? ""} ${s.category ?? ""} ${regions} ${topics}`
        .toLowerCase()
        .includes(query);
    });
  }, [allSources, officialOnly, sourceQuery]);

  if (!d) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
        <RefreshCw className="h-4 w-4 animate-spin" /> Loading source monitor…
      </div>
    );
  }

  const t = d.totals;
  const engine = d.engine ?? {};
  const enabledCount = Number(d.pool?.sources_enabled);
  const neverScannedCount = Number(d.pool?.never_scanned);
  const coverage =
    Number.isFinite(enabledCount) && enabledCount > 0 && Number.isFinite(neverScannedCount)
      ? Math.max(0, Math.min(100, Math.round(((enabledCount - neverScannedCount) / enabledCount) * 100)))
      : 0;

  const skipReason = engine.emergency_stop
    ? "The newsroom engine is emergency-stopped."
    : !engine.enabled
      ? "The newsroom engine is switched off."
      : engine.discovery_active
        ? null
        : (SKIP_LABELS[engine.last_skip_reason as string] ??
          `Discovery is idle in "${engine.mode ?? "unknown"}" mode.`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide">
          <Radar className="h-4 w-4" /> Source monitor
          <span className="text-[11px] font-medium normal-case text-muted-foreground">
            last 24 hours · {t.cycles} discovery cycles · last tick {time(engine.last_run_at)}
          </span>
        </h3>
        <div className="flex items-center gap-2">
          <button
            onClick={() => sweepNow.mutate()}
            disabled={sweepNow.isPending}
            className="inline-flex items-center gap-1 rounded-lg bg-foreground px-2.5 py-1.5 text-[11px] font-semibold text-background hover:opacity-90 disabled:opacity-60"
          >
            <Radar className={`h-3 w-3 ${sweepNow.isPending ? "animate-spin" : ""}`} />{" "}
            {sweepNow.isPending ? "Scanning…" : "Scan sources now"}
          </button>
          <button
            onClick={() => q.refetch()}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted"
          >
            <RefreshCw className={`h-3 w-3 ${q.isFetching ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {skipReason && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4">
          <p className="flex items-start gap-2 text-xs">
            <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <span className="font-bold">Source scanning is paused, not broken.</span> {skipReason}{" "}
              Counters below stay at zero until discovery runs again.
            </span>
          </p>
          <button
            onClick={() => enableDiscovery.mutate()}
            disabled={enableDiscovery.isPending}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold hover:bg-amber-500/20 disabled:opacity-60"
          >
            {enableDiscovery.isPending ? "Starting…" : "Turn source discovery on"}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat
          label="Approved sources"
          value={d.pool.sources_enabled}
          hint={`${d.pool.sources_total} in pool`}
        />
        <Stat
          label="Rotation coverage"
          value={`${coverage}%`}
          hint={`${d.pool.never_scanned} never scanned`}
          tone={coverage > 80 ? "good" : "warn"}
        />
        <Stat
          label="Scans (24h)"
          value={t.scanned}
          hint={`${t.ok} with items · ${t.empty} empty`}
        />
        <Stat
          label="Failing sources"
          value={d.pool.failing}
          tone={d.pool.failing ? "bad" : "good"}
        />
        <Stat label="Headlines seen" value={t.items} hint={`${t.clusters} story clusters`} />
        <Stat label="Leads today" value={d.leadsToday} tone={d.leadsToday > 0 ? "good" : "warn"} />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Shortlisted" value={t.shortlisted} />
        <Stat label="Rejected at intake" value={t.rejected} />
        <Stat
          label="Duplicates merged"
          value={t.duplicates}
          hint={`${t.enriched} leads enriched`}
        />
        <Stat label="Skipped scans" value={t.skipped} hint="cooldown / out of budget" />
        <Stat
          label="Social accounts"
          value={d.pool.social_enabled}
          hint={`${d.pool.social_never_checked} not yet checked`}
        />
        <Stat
          label="Stale sources"
          value={d.pool.stale}
          hint="not scanned in 6h"
          tone={d.pool.stale ? "warn" : "good"}
        />
      </div>

      {d.emerging?.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
            <Flame className="h-3.5 w-3.5 text-amber-500" /> Emerging stories (momentum)
            <span className="text-[10px] font-medium normal-case text-muted-foreground">
              live board · cleared automatically after 24 hours
            </span>
          </p>
          <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {d.emerging.map((c: any) => {
              const pending = !!commissioning[c.cluster_key];
              const done = commissioned[c.cluster_key] ?? (c.lead_id ? "Commissioned" : null);
              return (
                <div
                  key={c.cluster_key}
                  className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{c.title}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {c.mentions} reports · {c.cycles} cycles · {(c.domains ?? []).length} outlets
                      · {c.topic ?? "general"} · {c.status}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      First seen {stamp(c.first_seen_at)} · Last seen {stamp(c.last_seen_at)} (
                      {ageLabel(c.last_seen_at)})
                    </p>
                  </div>
                  {done ? (
                    <span className="shrink-0 text-[10px] font-semibold text-emerald-600">
                      {done}
                    </span>
                  ) : (
                    <button
                      onClick={() => commission(c.cluster_key)}
                      disabled={pending}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-60"
                    >
                      <PenLine className="h-3 w-3" /> {pending ? "Commissioning…" : "Commission"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
            <Rss className="h-3.5 w-3.5" /> All approved sources ({allSources.length})
            {filteredSources.length !== allSources.length && (
              <span className="text-[10px] font-medium normal-case text-muted-foreground">
                showing {filteredSources.length}
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                value={sourceQuery}
                onChange={(e) => setSourceQuery(e.target.value)}
                placeholder="Search sources, domains, countries..."
                className="w-56 rounded-lg border border-border bg-surface py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-foreground"
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={officialOnly}
                onChange={(e) => setOfficialOnly(e.target.checked)}
                className="h-3.5 w-3.5"
              />
              Official only
            </label>
          </div>
        </div>
        <div className="mt-3 max-h-96 space-y-1.5 overflow-y-auto pr-1">
          {filteredSources.map((s: any) => {
            const regions = Array.isArray(s.regions) ? s.regions.join(", ") : "";
            return (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <StatusDot status={s.enabled === false ? "empty" : (s.status ?? "pending")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold">{s.name}</span>
                      {s.official && (
                        <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-2.5 w-2.5" /> Official
                        </span>
                      )}
                      {s.enabled === false && (
                        <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          Paused
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {s.domain} · tier {s.tier ?? 2}
                      {s.category ? ` · ${s.category}` : ""}
                      {regions ? ` · ${regions}` : ""}
                      {" · "}
                      {s.at ? `scanned ${time(s.at)}` : "queued for discovery"}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                  {s.items ?? 0} items · {s.leads ?? 0} leads
                </span>
              </div>
            );
          })}
          {!filteredSources.length && (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {allSources.length === 0
                ? "No sources synced yet. Install or sync the newsroom registry to populate sources."
                : "No sources match your current filter."}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
            <Rss className="h-3.5 w-3.5" /> Recently scanned sources
          </p>
          <div className="mt-2 max-h-80 space-y-1 overflow-y-auto pr-1">
            {d.recentlyScanned.map((s: any) => (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5"
              >
                <StatusDot status={s.status} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">{s.name}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {s.domain} · tier {s.tier} · {time(s.at)}
                  </p>
                </div>
                <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                  {s.items} items · {s.leads} leads
                </span>
              </div>
            ))}
            {!d.recentlyScanned.length && (
              <p className="text-xs text-muted-foreground">No scans recorded yet.</p>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              <Activity className="h-3.5 w-3.5" /> Top contributing outlets (24h)
            </p>
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1">
              {d.topContributors.map((c: any) => (
                <div
                  key={c.domain}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-1.5 text-xs"
                >
                  <span className="truncate">{c.domain}</span>
                  <span className="tabular-nums text-muted-foreground">{c.leads} leads</span>
                </div>
              ))}
              {!d.topContributors.length && (
                <p className="text-xs text-muted-foreground">No leads attributed yet today.</p>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              <Users className="h-3.5 w-3.5" /> Social monitoring
            </p>
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1">
              {d.socialActivity.map((a: any) => (
                <div
                  key={a.id}
                  className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5"
                >
                  <StatusDot status={a.status} />
                  <span className="min-w-0 flex-1 truncate text-xs">
                    @{a.handle} <span className="text-muted-foreground">· {a.type}</span>
                  </span>
                  <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                    {a.items} posts · {time(a.at)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {d.failing?.length > 0 && (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-destructive">
            <AlertTriangle className="h-3.5 w-3.5" /> Sources failing to scan
          </p>
          <div className="mt-2 max-h-48 space-y-1 overflow-y-auto pr-1">
            {d.failing.map((s: any) => (
              <p key={s.id} className="truncate text-[11px]">
                <Antenna className="mr-1 inline h-3 w-3" />
                <span className="font-semibold">{s.name}</span> — {s.error ?? "scan failed"}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
