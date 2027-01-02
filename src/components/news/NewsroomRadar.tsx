import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ExternalLink,
  Loader2,
  RefreshCw,
  Radar as RadarIcon,
  Search,
  ShieldCheck,
  Sliders,
  X,
  Zap,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CategoryCoverageMonitor } from "@/components/news/CategoryCoverageMonitor";
import { categoryLabel } from "@/lib/news-categories";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import {
  dismissEvent,
  getEventDetail,
  getNewsroomRadar,
  runRadarSweep,
  saveRadarConfig,
  seedRadarRegistry,
  setFeedEnabled,
} from "@/lib/newsroom/radar.functions";
import {
  hasRecommendedSources,
  RECOMMENDED_CREDIBLE_SOURCES,
  sendToIntake,
} from "@/lib/newsroom/intake-handoff";

const BANDS = [
  { id: "breaking", label: "Breaking", dot: "bg-destructive" },
  { id: "developing", label: "Developing", dot: "bg-orange-500" },
  { id: "emerging", label: "Emerging", dot: "bg-yellow-500" },
  { id: "confirmed", label: "Confirmed", dot: "bg-green-600" },
  { id: "evergreen", label: "Evergreen", dot: "bg-blue-600" },
] as const;

// Format and urgency decide the bucket first; a section gap only ever sorts a
// story that already stands on its own merit.
const QUEUE_GROUPS: Array<{ id: string; label: string; match: (e: any) => boolean }> = [
  { id: "breaking", label: "🔥 Breaking opportunities", match: (e) => e.band === "breaking" },
  { id: "developing", label: "🚨 Developing stories", match: (e) => e.band === "developing" },
  {
    id: "opinion",
    label: "💡 Opinion opportunities",
    match: (e) => ["opinion", "commentary", "editorial"].includes(e.recommended_format),
  },
  {
    id: "analysis",
    label: "🔎 Analysis opportunities",
    match: (e) => ["analysis", "investigative"].includes(e.recommended_format),
  },
  {
    id: "explainer",
    label: "📚 Explainer opportunities",
    match: (e) => e.recommended_format === "explainer",
  },
  { id: "evergreen", label: "🌍 Evergreen opportunities", match: (e) => e.band === "evergreen" },
  { id: "gaps", label: "📈 Category gaps", match: (e) => (e.category_demand ?? 0) >= 0.45 },
  { id: "major", label: "⭐ Major story ideas", match: () => true },
];

const HEALTH_DOT: Record<string, string> = {
  green: "bg-green-600",
  yellow: "bg-yellow-500",
  orange: "bg-orange-500",
  red: "bg-destructive",
};

function finiteOr(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "unknown";
  const mins = Math.round((Date.now() - parsed) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function WeightRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-44 shrink-0 text-xs capitalize text-muted-foreground">
        {label.replace(/_/g, " ")}
      </span>
      <Slider
        className="flex-1"
        min={0}
        max={40}
        step={1}
        value={[finiteOr(value, 0)]}
        onValueChange={(v) => onChange(v[0])}
      />
      <span className="w-8 text-right text-xs font-semibold tabular-nums">
        {finiteOr(value, 0)}
      </span>
    </div>
  );
}

function EventDetail({ id }: { id: string }) {
  const detailFn = useServerFn(getEventDetail);
  const { data, isLoading } = useQuery({
    queryKey: ["radar-event", id],
    queryFn: () => detailFn({ data: { id } }),
  });
  if (isLoading)
    return <p className="p-3 text-xs text-muted-foreground">Loading source records…</p>;
  const signals = data?.signals ?? [];
  const conflicts = data?.conflicts ?? [];
  return (
    <div className="space-y-3 border-t p-3">
      {conflicts.length > 0 && (
        <div className="rounded border border-destructive/40 bg-destructive/5 p-2">
          <p className="text-xs font-semibold text-destructive">
            Sources disagree — resolve before writing
          </p>
          {conflicts.map((c: any) => (
            <p key={c.id} className="text-xs text-muted-foreground">
              {c.field}: {c.detail}
            </p>
          ))}
        </div>
      )}
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {signals.length} source record{signals.length === 1 ? "" : "s"}
        </p>
        <ul className="space-y-1">
          {signals.map((s: any) => (
            <li key={s.id} className="flex items-start gap-2 text-xs">
              {s.official ? (
                <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-green-600" />
              ) : (
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
              )}
              <span className="flex-1">
                <span className="font-medium">{s.source_name || s.source_domain}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {ago(s.published_at)} · {s.channel}
                </span>
                <br />
                <a
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted-foreground hover:underline"
                >
                  {s.headline}
                </a>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export type RadarPart = "radar" | "coverage" | "channels" | "scoring";

function ChannelsListCard({
  feeds,
  sources,
  onToggleFeed,
}: {
  feeds: any[];
  sources: any[];
  onToggleFeed: (id: string, enabled: boolean) => void;
}) {
  const [channelQuery, setChannelQuery] = useState("");
  const safeFeeds = Array.isArray(feeds) ? feeds : [];
  const safeSources = Array.isArray(sources) ? sources : [];

  const filteredFeeds = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    if (!q) return safeFeeds;
    return safeFeeds.filter((f: any) =>
      `${f.label ?? ""} ${f.url ?? ""} ${f.kind ?? ""}`.toLowerCase().includes(q),
    );
  }, [safeFeeds, channelQuery]);

  return (
    <Card className="divide-y">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Channel health ({filteredFeeds.length} of {safeFeeds.length})
          </p>
          <p className="text-[11px] text-muted-foreground">
            {safeSources.length} approved sources · {safeFeeds.length} monitored feed channels
          </p>
        </div>
        <label className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            value={channelQuery}
            onChange={(e) => setChannelQuery(e.target.value)}
            placeholder="Search channels or URLs..."
            className="h-8 w-56 rounded-md border border-input bg-background pl-8 pr-2.5 text-xs outline-none focus:border-foreground"
          />
        </label>
      </div>
      {filteredFeeds.map((f: any) => {
        const urlStr = String(f.url ?? "");
        return (
          <div key={f.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${HEALTH_DOT[f.health] ?? "bg-muted"}`}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{f.label || urlStr}</p>
              <p className="truncate text-[11px] text-muted-foreground">
                {f.kind ?? "rss"} · every {f.update_frequency_minutes ?? 15}m ·{" "}
                {ago(f.last_fetched_at)} · {finiteOr(f.items_last, 0)} items ·{" "}
                {Math.round(finiteOr(f.duplicate_rate, 0) * 100)}% dupes ·{" "}
                {finiteOr(f.response_ms, 0)}ms
                {f.last_http_status ? ` · HTTP ${f.last_http_status}` : ""}
                {f.consecutive_failures ? ` · ${f.consecutive_failures} failures` : ""}
                {f.last_error ? ` · ${f.last_error}` : ""}
              </p>
            </div>
            <a
              href={urlStr.startsWith("http") ? urlStr : "#"}
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <Switch checked={f.enabled !== false} onCheckedChange={(v) => onToggleFeed(f.id, v)} />
          </div>
        );
      })}
      {!filteredFeeds.length && (
        <p className="p-6 text-center text-xs text-muted-foreground">
          {safeFeeds.length === 0
            ? "No channels found yet. Click Sync official & news sources or Install registry to populate channels."
            : "No channels match your search."}
        </p>
      )}
    </Card>
  );
}

/** One part of the radar at a time: the story list, section coverage, channel health or scoring. */
export function NewsroomRadar({ part = "radar" }: { part?: RadarPart }) {
  const qc = useQueryClient();
  const radarFn = useServerFn(getNewsroomRadar);
  const sweepFn = useServerFn(runRadarSweep);
  const seedFn = useServerFn(seedRadarRegistry);
  const saveFn = useServerFn(saveRadarConfig);
  const detailFn = useServerFn(getEventDetail);
  const dismissFn = useServerFn(dismissEvent);
  const feedFn = useServerFn(setFeedEnabled);

  const view = part;
  const [band, setBand] = useState<string>("all");
  const [multiSourceOnly, setMultiSourceOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [weights, setWeights] = useState<Record<string, number> | null>(null);
  const [thresholds, setThresholds] = useState<Record<string, number> | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["newsroom-radar"],
    queryFn: () => radarFn(),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["newsroom-radar"] });

  const sweep = useMutation({
    mutationFn: () => sweepFn({ data: { force: true } }),
    onSuccess: (s: any) => {
      toast.success(`Sweep done: ${s.signals_new} new signals, ${s.events_new} new stories`);
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });
  const seed = useMutation({
    mutationFn: () => seedFn(),
    onSuccess: (r: any) => {
      toast.success(
        `Registry installed: ${r.sources} sources, ${r.feeds} channels${r.socialAccounts ? `, ${r.socialAccounts} social accounts` : ""}`,
      );
      invalidate();
      void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
    },
    onError: (e: any) => toast.error(e.message),
  });
  const openInWriter = async (e: any) => {
    setSendingId(e.id);
    try {
      const detail = (await detailFn({ data: { id: e.id } })) as {
        signals?: Array<{
          url?: string;
          headline?: string;
          source_name?: string;
          source_domain?: string;
          official?: boolean;
          published_at?: string | null;
          channel?: string;
        }>;
        conflicts?: Array<{ field?: string; detail?: string }>;
      } | null;
      const signals = detail?.signals ?? [];
      const conflicts = detail?.conflicts ?? [];
      const notes = [
        `Radar story: ${e.title}`,
        e.category ? `Pillar: ${categoryLabel(e.category)}` : "",
        `Signal score: ${Math.round(finiteOr(e.score, 0))} · ${signals.length || 1} source record(s)${e.official_source_count > 0 ? ` (${e.official_source_count} official)` : ""}`,
        conflicts.length
          ? `SOURCE CONFLICTS TO RESOLVE BEFORE WRITING:\n${conflicts
              .map((c) => `- ${c.field ?? "Conflict"}: ${c.detail ?? ""}`)
              .join("\n")}`
          : "",
        signals.length
          ? `Cluster headlines & sources:\n${signals
              .map(
                (s) =>
                  `- ${s.official ? "[OFFICIAL] " : ""}${s.source_name || s.source_domain || "Source"}: ${s.headline ?? ""}`,
              )
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      sendToIntake({
        origin: "radar",
        replace: true,
        title: e.title,
        angle: conflicts.length
          ? "Resolve conflicting reports using primary/official sources and explain what is confirmed."
          : undefined,
        notes,
        urls: signals.map((s) => s.url).filter((u): u is string => Boolean(u)),
        sources: signals
          .filter((s) => Boolean(s.url))
          .map((s) => ({
            url: String(s.url),
            name: s.source_name || s.source_domain || undefined,
            domain: s.source_domain || undefined,
            headline: s.headline || undefined,
            official: Boolean(s.official),
            published_at: s.published_at ?? null,
          })),
        format: e.recommended_format ?? undefined,
        category: e.category ?? undefined,
        breaking: e.band === "breaking" || e.recommended_format === "breaking-news",
        verification_status:
          conflicts.length > 0
            ? "conflicting_sources"
            : e.official_source_count > 0
              ? "official_sources"
              : signals.length >= 2
                ? "multi_source"
                : "single_source",
        meta: {
          source_name: signals[0]?.source_name || signals[0]?.source_domain || "Radar",
          captured_at: e.last_signal_at ?? undefined,
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load Radar sources");
    } finally {
      setSendingId(null);
    }
  };
  const dismiss = useMutation({
    mutationFn: (id: string) => dismissFn({ data: { id } }),
    onSuccess: invalidate,
  });
  const save = useMutation({
    mutationFn: () =>
      saveFn({ data: { weights: weights ?? undefined, thresholds: thresholds ?? undefined } }),
    onSuccess: () => {
      toast.success("Scoring updated. The next sweep uses it.");
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const w = weights ?? (data?.weights as any) ?? {};
  const t = thresholds ?? (data?.thresholds as any) ?? {};

  const radarSourceCount = (e: any) =>
    finiteOr(e.source_count ?? e.signal_count ?? (e.official_source_count > 0 ? 1 : 0), 0);
  const multiSourceCount = useMemo(
    () => (data?.events ?? []).filter((e: any) => hasRecommendedSources(radarSourceCount(e))).length,
    [data],
  );
  const events = useMemo(
    () =>
      (data?.events ?? []).filter(
        (e: any) =>
          (band === "all" || e.band === band) &&
          (!multiSourceOnly || hasRecommendedSources(radarSourceCount(e))),
      ),
    [data, band, multiSourceOnly],
  );
  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of data?.events ?? []) map[e.band] = (map[e.band] ?? 0) + 1;
    return map;
  }, [data]);

  // The queue is grouped by what the story IS, not by which section is empty.
  const groups = useMemo(() => {
    const buckets = QUEUE_GROUPS.map((g) => ({ ...g, items: [] as any[] }));
    for (const e of events) {
      const bucket = buckets.find((g) => g.match(e)) ?? buckets[buckets.length - 1];
      bucket.items.push(e);
    }
    for (const b of buckets)
      b.items.sort((a, z) => {
        const aOk = hasRecommendedSources(radarSourceCount(a)) ? 1 : 0;
        const zOk = hasRecommendedSources(radarSourceCount(z)) ? 1 : 0;
        if (aOk !== zOk) return zOk - aOk;
        return (
          finiteOr(z.opportunity_score ?? z.score, 0) - finiteOr(a.opportunity_score ?? a.score, 0)
        );
      });
    return buckets.filter((b) => b.items.length > 0);
  }, [events]);

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Reading the radar…
      </div>
    );
  }

  const health = data?.health as any;

  return (
    <div className="space-y-4">
      {health?.degraded && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          <span className="font-semibold text-destructive">DISCOVERY DEGRADED</span>
          <span className="text-muted-foreground">{health.reason}</span>
        </div>
      )}

      {(view === "radar" || view === "channels") && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto flex items-center gap-2">
            <RadarIcon className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold">
              {view === "radar" ? "Radar" : "Channel health"}
            </h2>
            <span className="text-xs text-muted-foreground">
              {data?.feeds?.length ?? 0} channels · last sweep {ago(health?.last_cycle_at)}
            </span>
          </div>
          {view === "channels" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => seed.mutate()}
              disabled={seed.isPending}
            >
              Install source registry
            </Button>
          )}
          <Button size="sm" onClick={() => sweep.mutate()} disabled={sweep.isPending}>
            {sweep.isPending ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 h-3 w-3" />
            )}
            Sweep now
          </Button>
        </div>
      )}

      {view === "radar" && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={band === "all" ? "secondary" : "ghost"}
              onClick={() => setBand("all")}
            >
              All ({data?.events?.length ?? 0})
            </Button>
            {BANDS.map((b) => (
              <Button
                key={b.id}
                size="sm"
                variant={band === b.id ? "secondary" : "ghost"}
                onClick={() => setBand(b.id)}
              >
                <span className={`mr-1.5 h-2 w-2 rounded-full ${b.dot}`} />
                {b.label} ({counts[b.id] ?? 0})
              </Button>
            ))}
            <Button
              size="sm"
              variant={multiSourceOnly ? "secondary" : "outline"}
              className="ml-auto"
              onClick={() => setMultiSourceOnly((v) => !v)}
            >
              {RECOMMENDED_CREDIBLE_SOURCES}+ credible sources ({multiSourceCount})
            </Button>
          </div>

          {events.length === 0 && (
            <Card className="p-6 text-center text-sm text-muted-foreground">
              {multiSourceOnly
                ? `No clusters with ${RECOMMENDED_CREDIBLE_SOURCES}+ sources yet. Toggle the filter off to view single-source leads.`
                : "Nothing on the radar yet. Run a sweep, or install the source registry under Sources, Channels."}
            </Card>
          )}

          {events.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              Fresh leads only. Clusters with {RECOMMENDED_CREDIBLE_SOURCES}+ credible sources are
              recommended and ranked first; older items clear automatically after 12 hours.
            </p>
          )}

          <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
            {groups.map((group) => (
              <div key={group.id} className="space-y-2">
                <p className="sticky top-0 z-10 bg-background pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.label} ({group.items.length})
                </p>
                {group.items.map((e: any) => {
                  const dot = BANDS.find((b) => b.id === e.band)?.dot ?? "bg-muted";
                  return (
                    <Card key={e.id} className="overflow-hidden">
                      <div className="flex items-center gap-3 px-3 py-2">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
                        <div className="min-w-0 flex-1">
                          <p
                            className="truncate text-sm font-semibold leading-snug"
                            title={e.title}
                          >
                            {e.title}
                          </p>
                          <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                            <span className="font-semibold text-foreground tabular-nums">
                              {Math.round(finiteOr(e.score, 0))}
                            </span>
                            {e.category && <span>· {categoryLabel(e.category)}</span>}
                            {e.recommended_format && (
                              <span>· {e.recommended_format.replace(/-/g, " ")}</span>
                            )}
                            {(() => {
                              const sc = radarSourceCount(e);
                              const ok = hasRecommendedSources(sc);
                              return (
                                <span
                                  className={`font-medium ${
                                    ok
                                      ? "text-emerald-700 dark:text-emerald-300"
                                      : "text-amber-700 dark:text-amber-300"
                                  }`}
                                >
                                  · {ok ? `${sc} sources` : `${sc || 1} source (2+ rec.)`}
                                </span>
                              );
                            })()}
                            {e.official_source_count > 0 && (
                              <span className="inline-flex items-center gap-1 text-green-700">
                                <ShieldCheck className="h-3 w-3" /> official
                              </span>
                            )}
                            <span>· {ago(e.last_signal_at)}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void openInWriter(e)}
                            disabled={e.status === "promoted" || sendingId === e.id}
                          >
                            {sendingId === e.id ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : e.status === "promoted" ? (
                              <Check className="mr-1 h-3 w-3" />
                            ) : (
                              <ArrowUpRight className="mr-1 h-3 w-3" />
                            )}
                            {e.status === "promoted"
                              ? "In pipeline"
                              : sendingId === e.id
                                ? "Loading…"
                                : "Write from source"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setOpen(open === e.id ? null : e.id)}
                          >
                            Sources
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => dismiss.mutate(e.id)}>
                            <X className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                      {open === e.id && <EventDetail id={e.id} />}
                    </Card>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}

      {view === "coverage" && <CategoryCoverageMonitor model={(data as any)?.coverage ?? null} />}

      {view === "channels" && (
        <div className="space-y-4">
          <ChannelsListCard
            feeds={data?.feeds ?? []}
            sources={data?.sources ?? []}
            onToggleFeed={(id, enabled) => feedFn({ data: { id, enabled } }).then(invalidate)}
          />
        </div>
      )}

      {view === "scoring" && (
        <Card className="space-y-5 p-4">
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Sliders className="h-4 w-4" /> What makes a story matter
            </p>
            <div className="space-y-2">
              {Object.entries(w).map(([k, v]) => (
                <WeightRow
                  key={k}
                  label={k}
                  value={finiteOr(v, 0)}
                  onChange={(nv) => setWeights({ ...(w as any), [k]: nv })}
                />
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Zap className="h-4 w-4" /> Thresholds
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(t).map(([k, v]) => (
                <label
                  key={k}
                  className="flex items-center justify-between gap-2 text-xs capitalize text-muted-foreground"
                >
                  {k.replace(/_/g, " ")}
                  <Input
                    type="number"
                    step="0.5"
                    value={finiteOr(v, 0)}
                    className="h-7 w-24"
                    onChange={(ev) =>
                      setThresholds({ ...(t as any), [k]: finiteOr(ev.target.value, 0) })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
              Save scoring
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setWeights((data?.defaults as any)?.weights ?? null);
                setThresholds((data?.defaults as any)?.thresholds ?? null);
              }}
            >
              Reset to defaults
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
