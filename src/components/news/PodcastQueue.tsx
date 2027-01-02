// Podcast queue: episodes in production, waiting for clearance and published.
// It sits under the Video queue and has nothing to do with it: an episode is
// started here by an editor, never automatically.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CheckCircle2,
  Download,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  Trash2,
  Undo2,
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
import { reelLengthLabel } from "@/lib/newsroom/card-motion";
import { podcastFormat, podcastShape } from "@/lib/newsroom/podcast-script";
import {
  clearPodcastEpisode,
  deletePodcastEpisode,
  listPodcastDesk,
  publishPodcastEpisode,
  setPodcastAirTime,
  unpublishPodcastEpisode,
  type PodcastEpisode,
} from "@/lib/newsroom/podcast.functions";
import { podcastOutstanding, type PodcastDelivery } from "@/lib/newsroom/podcast-social";
import { updateRepostSchedule } from "@/lib/newsroom/reposts.functions";
import { AirTimeControl } from "./AirTimeControl";
import { RepostScheduleForm } from "./RepostScheduleForm";
import { PodcastStudio } from "./PodcastStudio";
import { ReelVideoPreview } from "./ReelVideoPreview";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

type Bucket = "draft" | "ready" | "cleared" | "published";
/** A finished episode waits for clearance until an editor clears it; cleared, it waits for Publish now. */
const bucketOf = (e: PodcastEpisode): Bucket =>
  e.status === "ready" && e.cleared ? "cleared" : e.status;
const TABS: Array<{ id: Bucket; label: string; empty: string }> = [
  {
    id: "draft",
    label: "In production",
    empty: "No episodes in production. Start one with New episode.",
  },
  {
    id: "ready",
    label: "Waiting clearance",
    empty: "No finished episodes are waiting for clearance.",
  },
  {
    id: "cleared",
    label: "Cleared, awaiting publication",
    empty: "Nothing is cleared and waiting.",
  },
  { id: "published", label: "Published", empty: "No published episodes yet." },
];
const PAGE_STATE: Record<PodcastDelivery["state"], string> = {
  live: "sent",
  cleared: "cleared",
  failed: "not sent",
  held: "needs clearing",
};

/** Where the episode stands on each social page. */
function SocialPages({ pages }: { pages: PodcastDelivery[] }) {
  if (!pages.length) return null;
  return (
    <ul className="flex flex-wrap gap-1 pt-0.5" aria-label="Social pages">
      {pages.map((p) => {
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
              <a href={p.permalink} target="_blank" rel="noreferrer" className="underline">
                {words}
              </a>
            ) : (
              words
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PodcastQueue() {
  const list = useServerFn(listPodcastDesk);
  const clear = useServerFn(clearPodcastEpisode);
  const publish = useServerFn(publishPodcastEpisode);
  const takeOff = useServerFn(unpublishPodcastEpisode);
  const remove = useServerFn(deletePodcastEpisode);
  const setAir = useServerFn(setPodcastAirTime);
  const setRepeat = useServerFn(updateRepostSchedule);
  const qc = useQueryClient();
  const [section, setSection] = useState<Bucket>("draft");
  const [studio, setStudio] = useState<{ episode: PodcastEpisode | null } | null>(null);
  const [repeating, setRepeating] = useState<PodcastEpisode | null>(null);
  const query = useQuery({
    queryKey: ["podcast-desk"],
    queryFn: () => list(),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["podcast-desk"] });
    void qc.invalidateQueries({ queryKey: ["social-queue"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-repost-schedules"] });
  };
  const onErr = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Something went wrong");
  const clearM = useMutation({
    mutationFn: (id: string) => clear({ data: { id } }),
    onSuccess: () => {
      toast.success("Episode cleared. Press Publish now to send it out.");
      setSection("cleared");
      refresh();
    },
    onError: onErr,
  });
  const publishM = useMutation({
    mutationFn: (id: string) => publish({ data: { id } }),
    onSuccess: (r) => {
      refresh();
      const missed = podcastOutstanding(r.pages);
      if (missed.length)
        toast.warning(
          `Episode is on Mwenendo TV. Not sent to ${missed.map((p) => p.label).join(", ")}: ${missed[0]?.error ?? "the page did not accept it"}`,
        );
      else
        toast.success(
          r.pages.length
            ? `Episode published on Mwenendo TV and sent to ${r.pages.map((p) => p.label).join(", ")}.`
            : "Episode published on Mwenendo TV.",
        );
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
  const takeOffM = useMutation({
    mutationFn: (id: string) => takeOff({ data: { id } }),
    onSuccess: () => {
      toast.success("Episode taken off Mwenendo TV.");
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
  const removeM = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: () => {
      toast.success("Episode removed.");
      refresh();
    },
    onError: onErr,
  });

  const episodes = useMemo(() => query.data?.episodes ?? [], [query.data]);
  const counts = useMemo(() => {
    const c = { draft: 0, ready: 0, cleared: 0, published: 0 };
    for (const e of episodes) c[bucketOf(e)]++;
    return c;
  }, [episodes]);
  const shown = episodes.filter((e) => bucketOf(e) === section);

  // The list opens on the first stage that has something in it, and after the studio closes it follows that episode to the stage it is now in, until the editor picks a stage, so an episode never seems to vanish.
  const opened = useRef(false);
  const follow = useRef<string | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const moved = follow.current ? episodes.find((e) => e.id === follow.current) : undefined;
    if (moved && studio === null) {
      opened.current = true;
      setSection(bucketOf(moved));
      return;
    }
    if (opened.current) return;
    opened.current = true;
    const first = TABS.find((t) => counts[t.id] > 0);
    if (first) setSection(first.id);
  }, [query.data, episodes, counts, studio]);

  return (
    <section
      className="rounded-2xl border border-border bg-card p-4 shadow-soft"
      aria-label="Podcast queue"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide">Podcast queue</h3>
          <p className="text-[11px] text-muted-foreground">
            Conversations between two or more speakers, made from a published story or your own
            topic. An editor clears a finished episode, then Publish now puts it on Mwenendo TV and
            sends it to the social pages and YouTube. A published episode can be set to go out again
            on a schedule.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setStudio({ episode: null })}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> New episode
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="Refresh the podcast queue"
            onClick={() => query.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div
        className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border p-1"
        role="tablist"
        aria-label="Podcast stages"
      >
        {TABS.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                follow.current = null;
                setSection(tab.id);
              }}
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
          The podcast queue could not be loaded. Press refresh to try again.
        </p>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          {query.isLoading ? "Loading episodes" : TABS.find((t) => t.id === section)?.empty}
        </p>
      ) : (
        <div className="max-h-[640px] space-y-2 overflow-y-auto">
          {shown.map((e) => {
            const wide = podcastShape(e.shape).id === "wide";
            const unsentPages = podcastOutstanding(e.social);
            const livePages = e.social.filter((p) => p.state === "live");
            return (
              <article
                key={e.id}
                className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                {e.videoUrl ? (
                  <ReelVideoPreview
                    src={displayNewsMediaUrl(e.videoUrl)}
                    {...(e.posterUrl ? { poster: displayNewsMediaUrl(e.posterUrl) } : {})}
                    className={`${wide ? "w-56" : "w-28"} rounded-md border border-border bg-black`}
                  />
                ) : (
                  <div
                    className={`${wide ? "aspect-video w-56" : "aspect-[9/16] w-28"} flex items-center justify-center rounded-md border border-dashed border-border text-muted-foreground`}
                  >
                    <Mic className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold leading-snug">{e.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {podcastFormat(e.format).label} · {podcastShape(e.shape).label}
                    {e.seconds ? ` · ${reelLengthLabel(e.seconds * 1000)}` : ""}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {e.speakers.length
                      ? e.speakers.map((s) => s.name).join(", ")
                      : "No speakers chosen yet"}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {e.postId ? `Story: ${e.storyTitle ?? "published story"}` : "Own topic"}
                  </p>
                  {e.status === "draft" && (
                    <p className="text-[11px] text-muted-foreground">
                      {e.script.trim()
                        ? "Script written. Open it to make the episode."
                        : "No conversation written yet."}
                    </p>
                  )}
                  {e.status === "published" && e.publishedAt && (
                    <p className="text-[11px] text-muted-foreground">
                      Published {formatNairobiDateTime(e.publishedAt)}
                    </p>
                  )}
                  {e.status === "ready" && !e.cleared && e.social.length > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      Its clearance has lapsed. Clear it again to publish.
                    </p>
                  )}
                  {e.status !== "draft" && <SocialPages pages={e.social} />}
                  {e.status === "ready" && e.cleared && (
                    <AirTimeControl
                      name={e.title}
                      airAt={e.airAt ?? null}
                      busy={airM.isPending}
                      onSet={(airAt) => airM.mutate({ id: e.id, airAt })}
                    />
                  )}
                  {e.repeat && (
                    <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-foreground">
                      <Repeat2 className="h-3.5 w-3.5 text-brand" aria-hidden /> Goes out again:{" "}
                      {e.repeat.cadence.toLowerCase()}
                      {e.repeat.paused
                        ? " (paused)"
                        : e.repeat.nextRunAt
                          ? `, next ${formatNairobiDateTime(e.repeat.nextRunAt)}`
                          : ""}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        disabled={stopM.isPending}
                        onClick={() => {
                          const id = e.repeat?.id;
                          if (id) stopM.mutate(id);
                        }}
                      >
                        Stop
                      </Button>
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-start gap-1.5 sm:flex-col sm:items-stretch">
                  {e.status !== "published" && (
                    <Button size="sm" variant="outline" onClick={() => setStudio({ episode: e })}>
                      <Pencil className="mr-1.5 h-3.5 w-3.5" /> Open
                    </Button>
                  )}
                  {e.status !== "draft" && !e.cleared && (
                    <Button
                      size="sm"
                      disabled={clearM.isPending}
                      title="Clears the episode for Mwenendo TV and the social pages. Nothing goes out until you press Publish now."
                      onClick={() => clearM.mutate(e.id)}
                    >
                      <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Clear
                    </Button>
                  )}
                  {e.status === "ready" && e.cleared && (
                    <span className="inline-flex h-8 items-center justify-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                      Cleared to publish
                    </span>
                  )}
                  {e.status === "ready" && e.cleared && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={publishM.isPending}
                      onClick={() => publishM.mutate(e.id)}
                    >
                      <Send className="mr-1.5 h-3.5 w-3.5" /> Publish now
                    </Button>
                  )}
                  {e.status === "published" && e.cleared && unsentPages.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={publishM.isPending}
                      onClick={() => publishM.mutate(e.id)}
                    >
                      <Send className="mr-1.5 h-3.5 w-3.5" /> Send to{" "}
                      {unsentPages.map((p) => p.label).join(", ")}
                    </Button>
                  )}
                  {e.status === "published" && livePages.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      title="Choose when the episode goes out again on the social pages: once, or on a repeat"
                      onClick={() => setRepeating(e)}
                    >
                      <Repeat2 className="mr-1.5 h-3.5 w-3.5" />{" "}
                      {e.repeat ? "Change schedule" : "Schedule"}
                    </Button>
                  )}
                  {e.status === "published" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={takeOffM.isPending}
                      onClick={() => takeOffM.mutate(e.id)}
                    >
                      <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Take off Mwenendo TV
                    </Button>
                  )}
                  {e.videoUrl && (
                    <a
                      href={newsMediaDownloadUrl(e.videoUrl, `mwenendo-podcast-${e.title}`)}
                      download
                      className="inline-flex h-8 items-center justify-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" /> Download
                    </a>
                  )}
                  {e.status !== "published" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={removeM.isPending}
                      onClick={() => {
                        if (window.confirm("Remove this episode for good?")) removeM.mutate(e.id);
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
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{studio?.episode ? "Podcast episode" : "New podcast episode"}</DialogTitle>
            <DialogDescription>
              Choose the topic and the speakers, write the conversation, then make the episode.
            </DialogDescription>
          </DialogHeader>
          {studio && (
            <PodcastStudio
              key={studio.episode?.id ?? "new"}
              episode={studio.episode}
              characters={query.data?.characters ?? []}
              onClose={() => {
                setStudio(null);
                refresh();
              }}
              onChanged={refresh}
              onEpisode={(id) => {
                follow.current = id;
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
            <DialogTitle>Schedule this episode</DialogTitle>
            <DialogDescription>
              {repeating?.title}. The published episode goes out again by itself on the pages and
              dates you choose.
            </DialogDescription>
          </DialogHeader>
          {repeating && (
            <RepostScheduleForm
              key={repeating.id}
              target={{
                postId: "",
                episodeId: repeating.id,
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
