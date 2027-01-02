// Animated Market Data card: charts waiting for clearance, cleared and
// published, with the chart studio and the repeat schedule for a published
// chart. A chart is started here by an editor and nothing goes out until an
// editor clears it and presses Publish now; a repeat schedule is the editor's
// own instruction to send a published chart again.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  BarChart3,
  CopyPlus,
  Download,
  ListOrdered,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { displayNewsMediaUrl, newsMediaDownloadUrl } from "@/lib/newsroom/media-url";
import {
  deleteMarketChart,
  listMarketDesk,
  loadMarketChart,
  publishMarketChart,
  setMarketChartAirTime,
} from "@/lib/newsroom/market-race.functions";
import { updateRepostSchedule } from "@/lib/newsroom/reposts.functions";
import type { MarketDeskChart, MarketStage } from "@/lib/newsroom/market-social";
import { podcastOutstanding, type PodcastDelivery } from "@/lib/newsroom/podcast-social";
import { MARKET_TOPICS } from "@/lib/newsroom/market-topics";
import { MARKET_IDEAS } from "@/lib/newsroom/market-ideas";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import { AirTimeControl } from "./AirTimeControl";
import { MarketRaceEditor } from "./MarketRaceStudio";
import { MarketListicle, listicleAddress } from "./MarketListicle";
import { ReelVideoPreview } from "./ReelVideoPreview";
import { RepostScheduleForm } from "./RepostScheduleForm";

const TABS: Array<{ id: MarketStage; label: string; empty: string }> = [
  {
    id: "draft",
    label: "Waiting clearance",
    empty: "No charts are waiting for clearance. Start one with New chart.",
  },
  {
    id: "cleared",
    label: "Cleared, awaiting publication",
    empty: "Nothing is cleared and waiting.",
  },
  { id: "published", label: "Published", empty: "No published charts yet." },
];
const PAGE_STATE: Record<PodcastDelivery["state"], string> = {
  live: "sent",
  cleared: "cleared",
  failed: "not sent",
  held: "needs clearing",
};
const when = (iso: string) => formatNairobiDateTime(iso);

type Studio = { chart: MarketDeskChart; asNew: boolean } | "new";

/** Reopens a saved chart in the studio once its figures have been read. */
function SavedChart({
  chart,
  asNew,
  onChanged,
  onStageChange,
}: {
  chart: MarketDeskChart;
  asNew: boolean;
  onChanged: () => void;
  onStageChange: (stage: MarketStage) => void;
}) {
  const load = useServerFn(loadMarketChart);
  const query = useQuery({
    queryKey: ["market-chart", chart.id],
    queryFn: () => load({ data: { id: chart.id } }),
    staleTime: 0,
    gcTime: 0,
  });
  if (query.isError)
    return (
      <p role="alert" className="py-8 text-center text-sm text-destructive">
        {query.error instanceof Error ? query.error.message : "The chart could not be opened."}
      </p>
    );
  if (!query.data)
    return <p className="py-8 text-center text-sm text-muted-foreground">Opening the chart</p>;
  return (
    <MarketRaceEditor
      onChanged={onChanged}
      onStageChange={onStageChange}
      initial={{
        id: asNew ? null : chart.id,
        project: query.data.project,
        stage: !asNew && chart.stage === "cleared" ? "cleared" : "draft",
        airAt: asNew ? null : chart.airAt,
        ideaId: query.data.ideaId,
      }}
    />
  );
}

export function MarketChartQueue() {
  const list = useServerFn(listMarketDesk);
  const publish = useServerFn(publishMarketChart);
  const remove = useServerFn(deleteMarketChart);
  const setAir = useServerFn(setMarketChartAirTime);
  const setRepeat = useServerFn(updateRepostSchedule);
  const qc = useQueryClient();
  const [section, setSection] = useState<MarketStage>("draft");
  const [studio, setStudio] = useState<Studio | null>(null);
  const [repeating, setRepeating] = useState<MarketDeskChart | null>(null);
  const [writing, setWriting] = useState<MarketDeskChart | null>(null);
  const query = useQuery({
    queryKey: ["market-desk"],
    queryFn: () => list(),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["market-desk"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-repost-schedules"] });
  };
  const onErr = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Something went wrong");
  const publishM = useMutation({
    mutationFn: (id: string) => publish({ data: { id } }),
    onSuccess: (r) => {
      refresh();
      setSection("published");
      const missed = podcastOutstanding(r.pages);
      if (missed.length)
        toast.warning(
          `Not sent to ${missed.map((p) => p.label).join(", ")}: ${missed[0]?.error ?? "the page did not accept it"}`,
        );
      else toast.success(`Chart sent to ${r.pages.map((p) => p.label).join(", ")}.`);
    },
    onError: onErr,
  });
  const airM = useMutation({
    mutationFn: (v: { id: string; airAt: string | null }) =>
      setAir({ data: { id: v.id, air_at: v.airAt } }),
    onSuccess: (r) => {
      toast.success(
        r.airAt ? "Air time set. It now shows on the Mwenendo TV ticker." : "Air time removed.",
      );
      refresh();
      void qc.invalidateQueries({ queryKey: ["tv", "up-next"] });
    },
    onError: onErr,
  });
  const removeM = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: () => {
      toast.success("Chart removed.");
      refresh();
    },
    onError: onErr,
  });
  const stopM = useMutation({
    mutationFn: (id: string) => setRepeat({ data: { id, status: "cancelled" } }),
    onSuccess: () => {
      toast.success("Repeat schedule stopped.");
      refresh();
    },
    onError: onErr,
  });

  const charts = useMemo(() => query.data?.charts ?? [], [query.data]);
  const counts = useMemo(() => {
    const c: Record<MarketStage, number> = { draft: 0, cleared: 0, published: 0 };
    for (const chart of charts) c[chart.stage]++;
    return c;
  }, [charts]);
  const opened = useRef(false);
  useEffect(() => {
    if (!query.data || opened.current) return;
    opened.current = true;
    const first = (["cleared", "draft", "published"] as const).find((id) => counts[id] > 0);
    if (first) setSection(first);
  }, [query.data, counts]);
  const shown = charts.filter((c) => c.stage === section);

  return (
    <section
      className="rounded-2xl border border-border bg-card p-4 shadow-soft"
      aria-label="Animated Market Data"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide">Animated Market Data</h3>
          <p className="text-[11px] text-muted-foreground">
            Ranking videos with sound, from {MARKET_TOPICS.length} ready topics,{" "}
            {MARKET_IDEAS.length} listed ideas or your own figures. An editor clears a chart, then
            Publish now sends it to the social pages and YouTube. Each chart can also become a
            listicle article written from its figures, which its posts then link to. A published
            chart can be set to go out again on a schedule.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setStudio("new")}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> New chart
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="Refresh the chart list"
            onClick={() => query.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div
        className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border p-1"
        role="tablist"
        aria-label="Chart stages"
      >
        {TABS.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${active ? "bg-primary text-primary-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"}`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${active ? "bg-primary-foreground/20" : "bg-muted"}`}
              >
                {counts[tab.id]}
              </span>
            </button>
          );
        })}
      </div>
      {query.isError ? (
        <p className="py-8 text-center text-xs text-destructive">
          The charts could not be loaded. Press refresh to try again.
        </p>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          {query.isLoading ? "Loading charts" : TABS.find((t) => t.id === section)?.empty}
        </p>
      ) : (
        <div className="max-h-[640px] space-y-2 overflow-y-auto">
          {shown.map((c) => {
            const unsent = podcastOutstanding(c.social);
            return (
              <article
                key={c.id}
                aria-label={c.title}
                className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                {c.videoUrl ? (
                  <ReelVideoPreview
                    src={displayNewsMediaUrl(c.videoUrl)}
                    {...(c.posterUrl ? { poster: displayNewsMediaUrl(c.posterUrl) } : {})}
                    className={`${c.wide ? "w-56" : "w-28"} rounded-md border border-border bg-black`}
                  />
                ) : (
                  <div
                    className={`${c.wide ? "aspect-video w-56" : "aspect-square w-28"} flex items-center justify-center rounded-md border border-dashed border-border text-muted-foreground`}
                  >
                    <BarChart3 className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold leading-snug">{c.title}</p>
                  {c.stage === "draft" && (
                    <p className="text-[11px] text-muted-foreground">
                      {c.social.length > 0
                        ? "Its clearance lapsed or a page needs clearing. Open it to clear it again."
                        : `${c.updatedAt ? `Saved ${when(c.updatedAt)}. ` : ""}Open it to check the chart and clear it: clearing makes the video.`}
                    </p>
                  )}
                  {c.stage === "published" && c.publishedAt && (
                    <p className="text-[11px] text-muted-foreground">
                      Published {when(c.publishedAt)}
                    </p>
                  )}
                  {c.stage !== "draft" && c.social.length > 0 && (
                    <ul className="flex flex-wrap gap-1 pt-0.5" aria-label="Social pages">
                      {c.social.map((p) => {
                        const tone =
                          p.state === "live"
                            ? "bg-emerald-500/10 text-emerald-600"
                            : p.state === "cleared"
                              ? "bg-muted text-foreground"
                              : "bg-destructive/10 text-destructive";
                        const words = `${p.label}: ${PAGE_STATE[p.state]}`;
                        return (
                          <li
                            key={p.platform}
                            title={p.error ?? undefined}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}`}
                          >
                            {p.state === "live" && p.permalink ? (
                              <a
                                href={p.permalink}
                                target="_blank"
                                rel="noreferrer"
                                className="underline"
                              >
                                {words}
                              </a>
                            ) : (
                              words
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {c.stage !== "draft" && c.saved && (
                    <p className="text-[11px] text-muted-foreground">
                      {c.article?.live ? (
                        <>
                          Listicle live:{" "}
                          <a
                            href={listicleAddress(c.article.slug)}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-foreground underline"
                          >
                            {c.article.title}
                          </a>
                          . The chart's posts link to it.
                        </>
                      ) : c.article ? (
                        "Listicle saved as a draft. Publish it and the chart's posts will link to it."
                      ) : c.stage === "cleared" ? (
                        "No listicle yet. Publish one before Publish now and the chart's posts will link to it."
                      ) : (
                        "No listicle yet: this chart's posts link to the front page."
                      )}
                    </p>
                  )}
                  {c.stage === "cleared" && (
                    <div
                      className="mt-1.5 space-y-2 rounded-lg border border-border bg-muted/30 p-2.5"
                      role="group"
                      aria-label={`Clear and publish ${c.title}`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-8 items-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                          Cleared to publish
                        </span>
                        <Button
                          size="sm"
                          className="bg-brand text-brand-foreground hover:bg-brand/90"
                          disabled={publishM.isPending}
                          onClick={() => publishM.mutate(c.id)}
                        >
                          {publishM.isPending && publishM.variables === c.id ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="mr-1.5 h-3.5 w-3.5" />
                          )}{" "}
                          Publish now
                        </Button>
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        Publish now sends the chart to Facebook, X, LinkedIn and YouTube.
                      </p>
                      <AirTimeControl
                        name={c.title}
                        airAt={c.airAt}
                        busy={airM.isPending}
                        onSet={(airAt) => airM.mutate({ id: c.id, airAt })}
                      />
                    </div>
                  )}
                  {c.stage === "published" && c.repeat && (
                    <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-foreground">
                      <Repeat2 className="h-3.5 w-3.5 text-brand" aria-hidden /> Goes out again:{" "}
                      {c.repeat.cadence.toLowerCase()}
                      {c.repeat.paused
                        ? " (paused)"
                        : c.repeat.nextRunAt
                          ? `, next ${when(c.repeat.nextRunAt)}`
                          : ""}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        disabled={stopM.isPending}
                        onClick={() => {
                          const id = c.repeat?.id;
                          if (id) stopM.mutate(id);
                        }}
                      >
                        Stop
                      </Button>
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-start gap-1.5 sm:flex-col sm:items-stretch">
                  {c.stage !== "published" && c.saved && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setStudio({ chart: c, asNew: false })}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" /> Open
                    </Button>
                  )}
                  {c.stage === "published" &&
                    unsent.length > 0 &&
                    unsent.every((p) => p.state !== "held") && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={publishM.isPending}
                        onClick={() => publishM.mutate(c.id)}
                      >
                        <Send className="mr-1.5 h-3.5 w-3.5" /> Send to{" "}
                        {unsent.map((p) => p.label).join(", ")}
                      </Button>
                    )}
                  {c.stage !== "draft" && c.saved && (
                    <Button size="sm" variant="outline" onClick={() => setWriting(c)}>
                      <ListOrdered className="mr-1.5 h-3.5 w-3.5" />{" "}
                      {c.article?.live
                        ? "Listicle"
                        : c.article
                          ? "Open listicle"
                          : "Write listicle"}
                    </Button>
                  )}
                  {c.stage === "published" && (
                    <Button size="sm" variant="outline" onClick={() => setRepeating(c)}>
                      <Repeat2 className="mr-1.5 h-3.5 w-3.5" />{" "}
                      {c.repeat ? "Change schedule" : "Schedule"}
                    </Button>
                  )}
                  {c.stage === "published" && c.saved && (
                    <Button
                      size="sm"
                      variant="outline"
                      title="Starts a new chart from this one, for fresh figures"
                      onClick={() => setStudio({ chart: c, asNew: true })}
                    >
                      <CopyPlus className="mr-1.5 h-3.5 w-3.5" /> New version
                    </Button>
                  )}
                  {c.videoUrl && (
                    <a
                      href={newsMediaDownloadUrl(c.videoUrl, `mwenendo-chart-${c.title}`)}
                      download
                      className="inline-flex h-8 items-center justify-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" /> Download
                    </a>
                  )}
                  {c.stage !== "published" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={removeM.isPending}
                      onClick={() => {
                        if (window.confirm("Remove this chart for good?")) removeM.mutate(c.id);
                      }}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <Dialog
        open={studio !== null}
        onOpenChange={(open) => {
          if (!open) {
            setStudio(null);
            refresh();
          }
        }}
      >
        <DialogContent className="max-h-[94dvh] max-w-[1180px] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Animated Market Data</DialogTitle>
            <DialogDescription>
              Pick a topic, check the chart, then clear and publish it.
            </DialogDescription>
          </DialogHeader>
          {studio === "new" ? (
            <MarketRaceEditor
              onChanged={refresh}
              onStageChange={(next) => {
                opened.current = true;
                setSection(next);
              }}
            />
          ) : studio ? (
            <SavedChart
              key={`${studio.chart.id}-${studio.asNew}`}
              chart={studio.chart}
              asNew={studio.asNew}
              onChanged={refresh}
              onStageChange={(next) => {
                opened.current = true;
                setSection(next);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={writing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setWriting(null);
            refresh();
          }
        }}
      >
        <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Listicle from this chart</DialogTitle>
            <DialogDescription>
              {writing?.title}. Written from the chart's own figures. Check it, edit it, then save
              it as a draft or publish it.
            </DialogDescription>
          </DialogHeader>
          {writing && (
            <MarketListicle
              key={writing.id}
              chartId={writing.id}
              onDone={() => {
                setWriting(null);
                refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={repeating !== null}
        onOpenChange={(open) => {
          if (!open) setRepeating(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Schedule this chart</DialogTitle>
            <DialogDescription>
              {repeating?.title}. The published video goes out again by itself on the pages and
              dates you choose.
            </DialogDescription>
          </DialogHeader>
          {repeating && (
            <RepostScheduleForm
              key={repeating.id}
              target={{
                postId: "",
                chartId: repeating.id,
                headline: repeating.title,
                kind: "video",
                platforms: repeating.social
                  .filter((p) => p.state === "live")
                  .map((p) => p.platform),
              }}
              defaultFrequency="monthly"
              onDone={() => {
                setRepeating(null);
                refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
