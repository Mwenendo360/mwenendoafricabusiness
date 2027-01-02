import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowUpRight,
  Brain,
  Check,
  Eye,
  Flame,
  Gauge,
  Loader2,
  Radar,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getNewsroomIntelligence,
  runIntelligenceNow,
  dismissSignal,
  dismissFollowUpItem,
} from "@/lib/newsroom/intelligence.functions";
import {
  hasRecommendedSources,
  RECOMMENDED_CREDIBLE_SOURCES,
  sendToIntake,
} from "@/lib/newsroom/intake-handoff";

const RANGES = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "all", label: "All time" },
] as const;
type Range = (typeof RANGES)[number]["value"];

const DATE_FMT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function finiteOr(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** "12m ago" / "3h ago" for developing-story freshness. */
function ageLabel(ms: number) {
  if (!Number.isFinite(ms)) return "recent";
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

function Panel({
  title,
  icon: Icon,
  children,
  action,
}: {
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {Icon ? <Icon className="h-4 w-4 text-primary" /> : null}
          {title}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function KPI({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
      </div>
      <div className="mt-1 text-xl font-bold tabular-nums">
        {typeof value === "number" ? value.toLocaleString() : value}
      </div>
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Audience analytics: readership, engagement, traffic, top stories. */
export function IntelligenceAnalyticsPanel() {
  const [range, setRange] = useState<Range>("7d");
  const loadFn = useServerFn(getNewsroomIntelligence);

  const q = useQuery({
    queryKey: ["newsroom-intelligence", range],
    queryFn: () => loadFn({ data: { range } }),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  if (q.isLoading) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading intelligence…
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
        {(q.error as Error)?.message ?? "Could not load intelligence."}
      </div>
    );
  }

  const analytics = q.data?.analytics ?? ({} as any);
  const totals = analytics.totals ?? {};
  const daily = analytics.daily ?? [];
  const topics = analytics.topics ?? [];
  const referrers = analytics.referrers ?? [];
  const countries = analytics.countries ?? [];
  const topArticles = analytics.topArticles ?? [];
  const trending = analytics.trending ?? [];

  return (
    <div className="space-y-4">
      {/* Range controls */}
      <div className="flex flex-wrap gap-1">
        {RANGES.map((r) => (
          <button
            key={r.value}
            onClick={() => setRange(r.value)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              range === r.value
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* KPIs */}
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <KPI icon={Eye} label="Pageviews" value={totals.pageViews ?? 0} />
        <KPI icon={Users} label="Readers" value={totals.uniqueVisitors ?? 0} />
        <KPI icon={Activity} label="Views / day" value={totals.avgViewsPerDay ?? 0} />
        <KPI
          icon={Gauge}
          label="Bounce rate"
          value={`${totals.bounceRate ?? 0}%`}
          hint="single-page sessions"
        />
        <KPI
          icon={Users}
          label="Returning"
          value={`${totals.returningRate ?? 0}%`}
          hint="seen on 2+ days"
        />
        <KPI icon={Flame} label="Published" value={totals.articlesPublished ?? 0} />
      </div>

      {/* Trend */}
      <Panel title="Readership over time" icon={Activity}>
        {daily.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={daily}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
              <XAxis dataKey="date" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Legend />
              <Area
                type="monotone"
                dataKey="views"
                stroke="hsl(var(--primary))"
                fill="hsl(var(--primary) / 0.2)"
              />
              <Area
                type="monotone"
                dataKey="visitors"
                stroke="hsl(var(--muted-foreground))"
                fill="hsl(var(--muted-foreground) / 0.12)"
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <p className="text-xs text-muted-foreground">
            No tracked article views in this range yet.
          </p>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Engagement by category" icon={Brain}>
          {topics.length ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={topics.slice(0, 8)}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis dataKey="name" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip />
                <Bar dataKey="avgViews" name="Avg views / story" fill="hsl(var(--primary))" />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-xs text-muted-foreground">Not enough data yet.</p>
          )}
        </Panel>

        <Panel title="Traffic sources & regions" icon={ArrowUpRight}>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                Referrers
              </p>
              <ul className="space-y-1">
                {referrers.length ? (
                  referrers.map((r) => (
                    <li key={r.name} className="flex justify-between gap-2">
                      <span className="truncate">{r.name}</span>
                      <span className="tabular-nums text-muted-foreground">{r.value}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-xs text-muted-foreground">—</li>
                )}
              </ul>
            </div>
            <div>
              <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                Regions
              </p>
              <ul className="space-y-1">
                {countries.length ? (
                  countries.map((r) => (
                    <li key={r.name} className="flex justify-between gap-2">
                      <span className="truncate">{r.name}</span>
                      <span className="tabular-nums text-muted-foreground">{r.value}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-xs text-muted-foreground">—</li>
                )}
              </ul>
            </div>
          </div>
        </Panel>
      </div>

      {/* Top + trending articles */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Top-performing articles" icon={Eye}>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {topArticles.length ? (
              topArticles.map((a) => (
                <div key={a.slug} className="rounded-lg border border-border/60 p-2">
                  <p className="line-clamp-2 text-sm font-medium">{a.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {a.topic} · {a.views.toLocaleString()} views · {a.visitors.toLocaleString()}{" "}
                    readers · {a.velocity}/h
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">No tracked views yet.</p>
            )}
          </div>
        </Panel>

        <Panel title="Trending now (velocity)" icon={Flame}>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {trending.length ? (
              trending.map((a) => (
                <div key={a.slug} className="rounded-lg border border-border/60 p-2">
                  <p className="line-clamp-2 text-sm font-medium">{a.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {a.velocity} views/hour · {a.views.toLocaleString()} total
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">Nothing accelerating right now.</p>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

/** Live developing-story signals and follow-up opportunities. */
export function IntelligenceSignalsPanel({
  sections,
}: {
  sections?: Array<"signals" | "followups">;
}) {
  const showSignals = !sections || sections.includes("signals");
  const showFollowups = !sections || sections.includes("followups");
  const qc = useQueryClient();
  const loadFn = useServerFn(getNewsroomIntelligence);
  const runFn = useServerFn(runIntelligenceNow);
  const dismissSignalFn = useServerFn(dismissSignal);
  const dismissFollowFn = useServerFn(dismissFollowUpItem);
  const [busy, setBusy] = useState(false);
  const [multiSourceOnly, setMultiSourceOnly] = useState(false);
  // Which row is mid-action. Kept per id so a click gives instant feedback and
  // the row cannot be fired twice while the server call is still running.
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);

  const q = useQuery({
    queryKey: ["newsroom-intelligence", "7d"],
    queryFn: () => loadFn({ data: { range: "7d" } }),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
    // Never swap the list out from under a click that is already in flight.
    refetchOnWindowFocus: false,
    notifyOnChangeProps: ["data", "error", "isLoading"],
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["newsroom-intelligence"] });

  const act = async (fn: () => Promise<unknown>, ok: string, id?: string) => {
    if (pendingRef.current) return;
    if (id) {
      pendingRef.current = id;
      setPending(id);
    }
    try {
      await fn();
      toast.success(ok);
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      pendingRef.current = null;
      setPending(null);
    }
  };

  if (q.isLoading) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading signals…
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
        {(q.error as Error)?.message ?? "Could not load signals."}
      </div>
    );
  }

  const signals = Array.isArray(q.data?.signals) ? q.data.signals : [];
  const followups = Array.isArray(q.data?.followups) ? q.data.followups : [];
  const openSignals = signals.filter((s) => s.status === "detected" && !s.lead_id);
  const signalSourceCount = (s: (typeof signals)[number]) =>
    finiteOr(
      (s as any).source_count ?? (Array.isArray(s.sources) ? s.sources.length || 1 : 1),
      1,
    );
  const multiSourceSignalCount = openSignals.filter((s) =>
    hasRecommendedSources(signalSourceCount(s)),
  ).length;
  const sortedSignals = [...openSignals]
    .filter((s) => !multiSourceOnly || hasRecommendedSources(signalSourceCount(s)))
    .sort((a, b) => {
      const aOk = hasRecommendedSources(signalSourceCount(a)) ? 1 : 0;
      const bOk = hasRecommendedSources(signalSourceCount(b)) ? 1 : 0;
      if (aOk !== bOk) return bOk - aOk;
      return (
        finiteOr((b as any).confidence ?? b.newsworthiness, 0) -
        finiteOr((a as any).confidence ?? a.newsworthiness, 0)
      );
    });
  const openFollowups = followups.filter((f) => f.status !== "dismissed");

  return (
    <div className="space-y-4">
      {/* Controls */}
      {showSignals && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            variant={multiSourceOnly ? "secondary" : "outline"}
            onClick={() => setMultiSourceOnly((v) => !v)}
          >
            {RECOMMENDED_CREDIBLE_SOURCES}+ credible sources ({multiSourceSignalCount})
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = (await runFn({ data: undefined as never })) as any;
                toast.success(
                  `Scan complete — ${r?.scan?.signals ?? 0} signals, ${r?.scan?.injected ?? 0} leads injected, ${r?.follow?.recommended ?? 0} follow-ups recommended`,
                );
                invalidate();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Scan failed");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
            )}
            Scan now
          </Button>
        </div>
      )}

      {/* Real-time signals */}
      {showSignals && (
        <Panel
          title={`Developing now (${openSignals.length}) · ${DATE_FMT.format(new Date())}`}
          icon={Radar}
          action={
            <span className="text-[11px] text-muted-foreground">
              Last hour only. Signals with {RECOMMENDED_CREDIBLE_SOURCES}+ credible sources are
              recommended and ranked first.
            </span>
          }
        >
          <div className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
            {sortedSignals.length ? (
              sortedSignals.map((s) => {
                const confidence = finiteOr((s as any).confidence ?? s.newsworthiness, 0);
                const sourceCount = finiteOr(
                  (s as any).source_count ?? (Array.isArray(s.sources) ? s.sources.length || 1 : 1),
                  1,
                );
                const momentum = finiteOr(s.momentum, 0);
                const aggregators: string[] = Array.isArray((s as any).aggregators)
                  ? (s as any).aggregators
                  : [];
                const stampMs = [
                  (s as any).published_at,
                  (s as any).last_seen_at,
                  (s as any).detected_at,
                ]
                  .map((v) => (v ? Date.parse(String(v)) : NaN))
                  .filter((n) => Number.isFinite(n)) as number[];
                const stamp = stampMs.length ? Math.max(...stampMs) : null;
                const ready = confidence >= 70 && !s.lead_id && s.status !== "dismissed";
                return (
                  <div
                    key={s.id}
                    className={`rounded-lg border p-3 ${ready ? "border-primary/50 bg-primary/5" : "border-border/60"}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="uppercase">
                        {s.kind}
                      </Badge>
                      <Badge variant={confidence >= 70 ? "default" : "secondary"}>
                        Confidence {confidence}%
                      </Badge>
                      <Badge variant="secondary">Momentum {momentum}</Badge>
                      <Badge
                        variant="outline"
                        className={
                          hasRecommendedSources(sourceCount)
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        }
                      >
                        {hasRecommendedSources(sourceCount)
                          ? `${sourceCount} credible sources`
                          : `${sourceCount} source · 2+ recommended`}
                      </Badge>
                      {s.coverage_gap ? (
                        <Badge className="bg-amber-500/15 text-amber-600">Coverage gap</Badge>
                      ) : null}
                      <span className="ml-auto text-[11px] uppercase text-muted-foreground">
                        {s.status}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium">{s.title}</p>
                    {s.summary ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">{s.summary}</p>
                    ) : null}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                      <span>{s.domain ?? "source"}</span>
                      <span>·</span>
                      <span>
                        {s.topic} · {s.region}
                      </span>
                      {stamp ? (
                        <>
                          <span>·</span>
                          <span className="font-medium text-foreground">
                            {DATE_FMT.format(new Date(stamp))}
                          </span>
                          <span>·</span>
                          <span>{ageLabel(stamp)}</span>
                        </>
                      ) : null}
                      {aggregators.length ? (
                        <>
                          <span>·</span>
                          <span>via {aggregators.join(", ")}</span>
                        </>
                      ) : null}
                    </div>
                    {s.rationale ? (
                      <p className="mt-1 text-xs text-muted-foreground">{s.rationale}</p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {s.url ? (
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-primary underline"
                        >
                          Original source
                        </a>
                      ) : null}
                      {Array.isArray(s.sources) && s.sources.length > 1
                        ? (s.sources as any[]).slice(1, 5).map((src, i) =>
                            src?.url ? (
                              <a
                                key={i}
                                href={src.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] text-muted-foreground underline"
                              >
                                {src.domain ?? src.name ?? "source"}
                              </a>
                            ) : null,
                          )
                        : null}
                      {!s.lead_id && s.status !== "dismissed" ? (
                        <>
                          <Button
                            size="sm"
                            type="button"
                            variant={ready ? "default" : "outline"}
                            className={ready ? "ml-auto" : ""}
                            onClick={() => {
                              const extraSources = Array.isArray(s.sources)
                                ? (s.sources as Array<{
                                    url?: string;
                                    domain?: string;
                                    name?: string;
                                    official?: boolean;
                                  }>)
                                : [];
                              const notes = [
                                s.summary ? `Summary:\n${s.summary}` : "",
                                s.rationale ? `Editorial rationale:\n${s.rationale}` : "",
                                s.topic ? `Topic: ${s.topic}` : "",
                                s.region ? `Region: ${s.region}` : "",
                                aggregators.length ? `Also seen via: ${aggregators.join(", ")}` : "",
                              ]
                                .filter(Boolean)
                                .join("\n\n");
                              sendToIntake({
                                origin: "developing",
                                replace: true,
                                title: s.title || s.headline,
                                angle: s.rationale || undefined,
                                notes: notes || s.title || s.headline || "",
                                urls: [
                                  s.url,
                                  ...extraSources.map((src) => src?.url),
                                ].filter((u): u is string => Boolean(u)),
                                sources: [
                                  ...(s.url
                                    ? [
                                        {
                                          url: s.url,
                                          domain: s.domain ?? undefined,
                                          name: s.domain ?? undefined,
                                          headline: s.title || s.headline,
                                          published_at: stamp
                                            ? new Date(stamp).toISOString()
                                            : null,
                                        },
                                      ]
                                    : []),
                                  ...extraSources
                                    .filter((src) => Boolean(src?.url))
                                    .map((src) => ({
                                      url: String(src.url),
                                      domain: src.domain,
                                      name: src.name || src.domain,
                                      official: src.official,
                                    })),
                                ],
                                category: s.topic ?? undefined,
                                region: s.region ?? undefined,
                                breaking: true,
                                verification_status:
                                  extraSources.length >= 2 ? "multi_source" : "needs_verification",
                                meta: {
                                  source_name: s.domain ?? undefined,
                                  captured_at: stamp ? new Date(stamp).toISOString() : undefined,
                                },
                              });
                            }}
                          >
                            <Check className="mr-1 h-3.5 w-3.5" />
                            Write from source
                          </Button>
                          <Button
                            size="sm"
                            type="button"
                            variant="ghost"
                            disabled={pending === s.id}
                            onClick={() =>
                              act(
                                () => dismissSignalFn({ data: { id: s.id } }),
                                "Signal dismissed",
                                s.id,
                              )
                            }
                          >
                            <X className="mr-1 h-3.5 w-3.5" /> Dismiss
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-muted-foreground">No signals recorded yet — run a scan.</p>
            )}
          </div>
        </Panel>
      )}

      {/* Follow-ups */}
      {showFollowups && (
        <Panel
          title={`Follow-up opportunities (${openFollowups.length})`}
          icon={Brain}
          action={
            <span className="text-[11px] text-muted-foreground">
              High-performing stories that deserve new reporting
            </span>
          }
        >
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {followups.length ? (
              followups.map((f) => (
                <div key={f.id} className="rounded-lg border border-border/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="uppercase">
                      {String(f.followup_type).replace("_", " ")}
                    </Badge>
                    <Badge variant="secondary">Priority {f.priority}</Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {f.views?.toLocaleString?.() ?? f.views} views · {f.velocity}/h · {f.topic}
                    </span>
                    <span className="ml-auto text-[11px] uppercase text-muted-foreground">
                      {f.status}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium">{f.title}</p>
                  {f.angle ? <p className="mt-0.5 text-xs">{f.angle}</p> : null}
                  {f.rationale ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">{f.rationale}</p>
                  ) : null}
                  {Array.isArray(f.questions) && f.questions.length ? (
                    <ul className="mt-1 list-disc pl-4 text-[11px] text-muted-foreground">
                      {f.questions.slice(0, 4).map((qq: string, i: number) => (
                        <li key={i}>{qq}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {f.slug ? (
                      <a
                        href={`/news/${f.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-primary underline"
                      >
                        Original story
                      </a>
                    ) : null}
                    {!f.lead_id && f.status !== "dismissed" ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const originBase =
                              typeof window !== "undefined"
                                ? window.location.origin
                                : "https://mwenendoafrica.business";
                            const origUrl = f.slug ? `${originBase}/news/${f.slug}` : "";
                            const notes = [
                              `Follow-up type: ${String(f.followup_type ?? "follow-up").replace(/_/g, " ")}`,
                              f.rationale ? `Why follow up:\n${f.rationale}` : "",
                              Array.isArray(f.questions) && f.questions.length
                                ? `Reporting questions to answer:\n${f.questions
                                    .map((qq: string) => `- ${qq}`)
                                    .join("\n")}`
                                : "",
                              `Reader traction: ${f.views?.toLocaleString?.() ?? f.views ?? 0} views · ${f.velocity ?? 0}/h`,
                            ]
                              .filter(Boolean)
                              .join("\n\n");
                            sendToIntake({
                              origin: "follow_up",
                              replace: true,
                              title: f.title,
                              angle: f.angle || undefined,
                              notes,
                              urls: origUrl ? [origUrl] : [],
                              sources: origUrl
                                ? [
                                    {
                                      url: origUrl,
                                      name: "Mwenendo (original story)",
                                      headline: f.title,
                                      official: true,
                                    },
                                  ]
                                : [],
                              category: f.topic ?? undefined,
                              verification_status: "follow_up_needs_fresh_sources",
                              meta: {
                                source_name: "Mwenendo follow-up brief",
                              },
                            });
                          }}
                        >
                          <Check className="mr-1 h-3.5 w-3.5" /> Write from source
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            act(() => dismissFollowFn({ data: { id: f.id } }), "Dismissed")
                          }
                        >
                          <X className="mr-1 h-3.5 w-3.5" /> Dismiss
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">
                No follow-up opportunities right now — run a scan to check recent stories for angles
                worth a follow-up.
              </p>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
