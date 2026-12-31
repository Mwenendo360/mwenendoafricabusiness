import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Globe, Layers, Loader2, Plus, Sparkles, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { fetchTrendingHeadlines } from "@/lib/news-writing.functions";
import { publishTopStoryDirect } from "@/lib/newsroom/coverage.functions";
import { topicsForCategory } from "@/lib/news-topics";

type Category =
  | "general"
  | "politics"
  | "business"
  | "technology"
  | "science"
  | "health"
  | "sports"
  | "entertainment"
  | "world"
  | "climate";

export type Freshness = "h1" | "h3" | "h6" | "h12" | "h24" | "h48" | "week" | "month" | "custom";

const FRESHNESS_OPTIONS: { value: Freshness; label: string }[] = [
  { value: "h1", label: "Last 1 hour" },
  { value: "h3", label: "Last 3 hours" },
  { value: "h6", label: "Last 6 hours" },
  { value: "h12", label: "Last 12 hours" },
  { value: "h24", label: "Last 24 hours" },
  { value: "h48", label: "Last 48 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 30 days" },
  { value: "custom", label: "Custom range…" },
];

export type TrendingRelatedSource = {
  url: string;
  source: string;
  domain: string;
  title: string;
  publishedAt?: string | null;
  snippet?: string;
  lane?: string;
};

export type TrendingHeadline = {
  headline: string;
  url: string;
  snippet: string;
  source: string;
  domain: string;
  publishedAt: string | null;
  region: string;
  category: string;
  topic: string | null;
  related_sources: TrendingRelatedSource[];
  /** Independent outlets carrying this story in the sweep. */
  source_count?: number;
  /** Composite ranking score (recency, credibility, spread, significance). */
  score?: number;
  lane?: string;
};

/** Per-lane and per-sweep monitoring returned by the discovery engine. */
type LaneReport = {
  lane: string;
  status: "ok" | "empty" | "error" | "skipped";
  queried: number;
  succeeded: number;
  failed: number;
  items: number;
  reason?: string;
};

type Diagnostics = {
  sourcesQueried: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  sourcesSkipped: number;
  storiesRetrieved: number;
  storiesAfterDedupe: number;
  filteredUnready?: number;
  windowHours: number;
  broadened: number;
  lanes: LaneReport[];
  reason: string;
  cache: "none" | "written" | "served";
  tookMs: number;
};

const regionPresets = [
  "Global",
  "United States",
  "United Kingdom",
  "European Union",
  "Africa",
  "Kenya",
  "Nigeria",
  "South Africa",
  "India",
  "Middle East",
  "Asia-Pacific",
  "Latin America",
  "Australia",
  "Canada",
];

const categoryOptions: { value: Category; label: string }[] = [
  { value: "business", label: "Business" },
  { value: "general", label: "Top business stories" },
  { value: "technology", label: "Technology" },
  { value: "world", label: "Global economy" },
];

const CUSTOM_TOPIC = "__custom__";

function formatDate(iso: string | null) {
  if (!iso) return "Date unknown";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "Date unknown";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed"),
  );
}

type Props = {
  compact?: boolean;
  defaultRegion?: string;
  defaultCategory?: Category;
  defaultTopic?: string;
  onUse?: (h: TrendingHeadline) => void;
  useLabel?: string;
};

const TRENDING_CACHE_KEY = ["trending-headlines-latest"] as const;

export function TrendingHeadlinesPicker({
  compact = false,
  defaultRegion = "Global",
  defaultCategory = "general",
  defaultTopic = "",
  onUse,
  useLabel = "Use",
}: Props) {
  const qc = useQueryClient();
  const [region, setRegion] = useState(defaultRegion);
  const [category, setCategory] = useState<Category>(defaultCategory);
  const topicOptions = useMemo(() => topicsForCategory(category), [category]);
  const initialTopic = defaultTopic && topicOptions.includes(defaultTopic) ? defaultTopic : "";
  const [topic, setTopic] = useState(initialTopic);
  const [topicCustom, setTopicCustom] = useState(
    defaultTopic && !topicOptions.includes(defaultTopic) ? defaultTopic : "",
  );
  const [freshness, setFreshness] = useState<Freshness>("h24");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [trending, setTrending] = useState<
    Array<Omit<TrendingHeadline, "region" | "category" | "topic">>
  >(
    () =>
      (qc.getQueryData(TRENDING_CACHE_KEY) as
        Array<Omit<TrendingHeadline, "region" | "category" | "topic">> | undefined) ?? [],
  );
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [servedFromCache, setServedFromCache] = useState(false);

  const effectiveTopic = (topic === CUSTOM_TOPIC ? topicCustom : topic).trim();

  const fetchTrending = useServerFn(fetchTrendingHeadlines);
  const trendingMut = useMutation({
    mutationFn: () => {
      if (freshness === "custom" && (!customFrom || !customTo)) {
        throw new Error("Pick a custom From and To date.");
      }
      return fetchTrending({
        data: {
          region,
          category,
          topic: effectiveTopic || undefined,
          freshness,
          ...(freshness === "custom" ? { customFrom, customTo } : {}),
          count: 10,
        },
      });
    },
    onSuccess: (res: any) => {
      setTrending(res.headlines ?? []);
      setDiag((res.diagnostics as Diagnostics) ?? null);
      setServedFromCache(Boolean(res.cached));
      if (res.headlines?.length) {
        qc.setQueryData(TRENDING_CACHE_KEY, res.headlines);
        if (res.cached) toast.warning("Showing the last successful sweep while sources recover.");
      } else {
        // Never a blanket "nothing available": show what actually happened.
        toast.error(res.reason ?? "Discovery returned no stories.");
      }
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Failed to fetch trending headlines"),
  });

  // One-pass processing: sweep every credible outlet on the same story, verify
  // the sources, write the full Mwenendo article on the original angle, run the
  // mandatory quality checks and publish. No lead or review step.
  const writeAndPublish = useServerFn(publishTopStoryDirect);
  const [clusteringUrl, setClusteringUrl] = useState<string | null>(null);
  const clusterMut = useMutation({
    mutationFn: (h: Omit<TrendingHeadline, "region" | "category" | "topic">) =>
      writeAndPublish({
        data: {
          headline: h.headline,
          url: h.url,
          source: h.source,
          domain: h.domain,
          publishedAt: h.publishedAt,
          snippet: h.snippet,
          region,
          topic: effectiveTopic || category,
          related: (h.related_sources ?? []).map((r) => ({
            url: r.url,
            title: r.title,
            source: r.source,
            domain: r.domain,
          })),
        },
      }),
    onMutate: (h) => setClusteringUrl(h.url),
    onSettled: () => setClusteringUrl(null),
    onSuccess: (res) => {
      if (res.duplicate) {
        if (res.duplicate_kind === "published" || res.slug) {
          toast.info(
            res.slug
              ? `Mwenendo already carries this story (/news/${res.slug}).`
              : "Mwenendo already carries this story.",
          );
        } else if (res.duplicate_kind === "in_progress") {
          toast.info("This story is currently being written in the newsroom.");
        } else {
          toast.info("This story is already queued in the newsroom.");
        }
        return;
      }
      if (res.outcome === "published" || res.slug) {
        toast.success(
          `Published: written from ${res.sources} sources and sent to distribution.${
            res.slug ? ` /news/${res.slug}` : ""
          }`,
        );
        return;
      }
      if (res.outcome === "needs_review") {
        toast.warning(
          `Flagged for review — a critical check did not pass. ${res.reason ?? ""}`.trim(),
        );
        return;
      }
      if (res.status === "rejected" || String(res.outcome).startsWith("rejected")) {
        toast.error(
          res.reason
            ? `Story rejected: ${res.reason}`
            : `Story rejected (${res.status || res.outcome}).`,
        );
        return;
      }
      toast.info(
        `Story processed (${res.status || res.outcome})${res.reason ? `: ${res.reason}` : "."}`,
      );
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Could not process this story"),
  });

  return (
    <Card className={compact ? "shadow-soft" : undefined}>
      <CardHeader className={compact ? "p-4 pb-3" : undefined}>
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary">
            <TrendingUp className={compact ? "h-4 w-4" : "h-6 w-6"} />
          </div>
          <div className="space-y-1 min-w-0">
            <CardTitle className={compact ? "text-base" : "text-2xl"}>
              Top 10 latest headlines
            </CardTitle>
            <p className={compact ? "text-xs text-muted-foreground" : "text-muted-foreground"}>
              Pull the latest stories an AI editor would cover right now for your region, category,
              and topic.
            </p>
          </div>
          <Badge variant="secondary" className="gap-1 shrink-0">
            <Sparkles className="h-3 w-3" /> AI
          </Badge>
        </div>
      </CardHeader>
      <CardContent className={compact ? "p-4 pt-0 space-y-3" : "space-y-4"}>
        <div
          className={`grid gap-3 ${compact ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4"}`}
        >
          <div className="space-y-1.5">
            <Label className="text-xs">Region</Label>
            <Select value={region} onValueChange={setRegion}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {regionPresets.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Category</Label>
            <Select
              value={category}
              onValueChange={(v) => {
                setCategory(v as Category);
                setTopic("");
                setTopicCustom("");
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categoryOptions.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Topic</Label>
            <Select
              value={topic || "__any__"}
              onValueChange={(v) => setTopic(v === "__any__" ? "" : v)}
            >
              <SelectTrigger>
                <SelectValue placeholder="Any topic" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">Any topic</SelectItem>
                {topicOptions.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_TOPIC}>Custom…</SelectItem>
              </SelectContent>
            </Select>
            {topic === CUSTOM_TOPIC && (
              <Input
                value={topicCustom}
                onChange={(e) => setTopicCustom(e.target.value)}
                placeholder="Custom topic"
                className="mt-1.5"
              />
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Freshness</Label>
            <Select value={freshness} onValueChange={(v) => setFreshness(v as Freshness)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FRESHNESS_OPTIONS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {freshness === "custom" && (
              <div className="grid grid-cols-2 gap-2 mt-1.5">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-label="From"
                />
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-label="To"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size={compact ? "sm" : "default"}
            onClick={() => trendingMut.mutate()}
            disabled={trendingMut.isPending}
          >
            {trendingMut.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Fetching…
              </>
            ) : (
              <>
                <Globe className="mr-2 h-4 w-4" />
                Fetch top 10
              </>
            )}
          </Button>
          {trending.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {trending.length} stories · {region} · {category}
              {effectiveTopic ? ` · ${effectiveTopic}` : ""}
              {servedFromCache ? " · cached sweep" : ""}
            </span>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground">
          Enabled sources → parallel fetch → aggregate → deduplicate → cluster → rank. Every enabled
          outlet, approved aggregator and approved social account is queried at once, and failing
          sources back off without holding up the rest.
        </p>

        {/* Discovery monitoring */}
        {diag && (
          <div className="rounded-lg border border-border bg-muted/30 p-2.5 space-y-1.5">
            <p className="text-xs font-medium">{diag.reason}</p>
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              <Badge variant="outline">{diag.sourcesQueried} queried</Badge>
              <Badge variant="outline">{diag.sourcesSucceeded} returning data</Badge>
              <Badge variant={diag.sourcesFailed ? "destructive" : "outline"}>
                {diag.sourcesFailed} failed
              </Badge>
              {diag.sourcesSkipped > 0 && (
                <Badge variant="outline">{diag.sourcesSkipped} backing off</Badge>
              )}
              <Badge variant="outline">{diag.storiesRetrieved} stories retrieved</Badge>
              <Badge variant="outline">{diag.storiesAfterDedupe} credible</Badge>
              {typeof diag.filteredUnready === "number" && diag.filteredUnready > 0 && (
                <Badge variant="outline">{diag.filteredUnready} uncredited/short filtered</Badge>
              )}
              <Badge variant="outline">window {diag.windowHours}h</Badge>
              {diag.broadened > 0 && <Badge variant="secondary">broadened ×{diag.broadened}</Badge>}
              {diag.cache === "served" && <Badge variant="secondary">served from cache</Badge>}
              <Badge variant="outline">{(diag.tookMs / 1000).toFixed(1)}s</Badge>
            </div>
            <div className="space-y-0.5">
              {diag.lanes.map((l, i) => (
                <p key={`${l.lane}-${i}`} className="text-[10px] text-muted-foreground">
                  <span className="font-medium text-foreground">{l.lane}</span>: {l.status} ·{" "}
                  {l.succeeded}/{l.queried} sources · {l.items} stories
                  {l.reason ? ` · ${l.reason}` : ""}
                </p>
              ))}
            </div>
          </div>
        )}

        {trending.length === 0 && !trendingMut.isPending && (
          <p className="text-sm text-muted-foreground">
            {diag?.reason ??
              "No matching headlines yet. Pick a region, category, topic, and freshness, then fetch (credible publisher and attributed aggregator headlines are accepted; 2+ independent credible sources are preferred and ranked first)."}
          </p>
        )}

        {trending.length > 0 && (
          <ol className="space-y-2 max-h-[28rem] overflow-auto pr-1">
            {trending.map((t, i) => (
              <li
                key={`${t.url}-${i}`}
                className="rounded-lg border border-border p-3 transition hover:bg-muted/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold leading-tight text-sm">
                      <span className="mr-2 text-muted-foreground">{i + 1}.</span>
                      <a
                        href={t.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:underline"
                      >
                        {t.headline}
                      </a>
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="text-[10px]">
                        {t.source}
                      </Badge>
                      <span>{formatDate(t.publishedAt)}</span>
                      <span className="truncate">· {t.domain}</span>
                      {typeof t.source_count === "number" && t.source_count > 1 && (
                        <Badge
                          variant="outline"
                          className="border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                        >
                          {t.source_count} credible sources
                        </Badge>
                      )}
                      {typeof t.source_count === "number" && t.source_count === 1 && (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-300"
                        >
                          1 source · 2+ recommended
                        </Badge>
                      )}
                      {(t as { via_aggregator?: boolean }).via_aggregator && (
                        <Badge variant="outline" className="text-[10px]">
                          via aggregator
                        </Badge>
                      )}
                      {typeof t.score === "number" && (
                        <Badge variant="outline" className="text-[10px]">
                          rank {t.score}
                        </Badge>
                      )}
                    </div>

                    {t.snippet && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{t.snippet}</p>
                    )}
                    {t.related_sources && t.related_sources.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          + {t.related_sources.length} corroborating source
                          {t.related_sources.length === 1 ? "" : "s"}:
                        </span>
                        {t.related_sources.map((rs, idx) => (
                          <a
                            key={`${rs.url}-${idx}`}
                            href={rs.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] text-foreground hover:bg-muted"
                            title={`${rs.title}${rs.publishedAt ? ` · ${formatDate(rs.publishedAt)}` : ""}${rs.snippet ? `\n\n${rs.snippet}` : ""}`}
                          >
                            {rs.source}
                            {rs.publishedAt && (
                              <span className="ml-1 text-muted-foreground">
                                {formatDate(rs.publishedAt)}
                              </span>
                            )}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    {onUse && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onUse({ ...t, region, category, topic: effectiveTopic || null })
                        }
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" /> {useLabel}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={clusterMut.isPending}
                      onClick={() => clusterMut.mutate(t)}
                      title="Verify the sources, write the full Mwenendo article on the original angle, run the quality checks and publish. No lead or review step."
                    >
                      {clusteringUrl === t.url ? (
                        <>
                          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> Writing &amp;
                          publishing…
                        </>
                      ) : (
                        <>
                          <Layers className="mr-1 h-3.5 w-3.5" /> Write &amp; publish
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => copy(`${t.headline}\n${t.url}\n\n${t.snippet}`, "Headline")}
                    >
                      <Copy className="mr-1 h-3.5 w-3.5" /> Copy
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
