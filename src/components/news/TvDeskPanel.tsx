import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Play, Radio, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TV_ASPECT, type TvItem } from "@/lib/tv";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { onAirQuery } from "@/components/news/TvPlayer";
import { TvCard } from "@/components/news/TvCard";
import { TvUploadForm } from "@/components/news/TvUploadForm";
import { deleteTvUpload } from "@/lib/tv-uploads.functions";

/** Editor-only view of what is on Mwenendo TV, with manual upload. */
export function TvDeskPanel() {
  const { data = [], isFetching, refetch } = useQuery(onAirQuery);
  const qc = useQueryClient();
  const del = useServerFn(deleteTvUpload);
  const remove = async (id: string) => {
    if (!window.confirm("Remove this uploaded video?")) return;
    try {
      await del({ data: { id } });
      toast.success("Video removed.");
      qc.invalidateQueries({ queryKey: ["tv", "on-air"] });
    } catch {
      toast.error("Could not remove the video.");
    }
  };
  const [watching, setWatching] = useState<TvItem | null>(null);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-soft">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Radio className="h-5 w-5 text-primary" /> Mwenendo TV
            </h2>
            <p className="text-sm text-muted-foreground">
              Story videos made in the Videos queue appear on Mwenendo TV as soon as they are
              published. You can also upload a finished video below.
            </p>
          </div>
          <Button variant="outline" asChild>
            <Link to="/news/tv" target="_blank">
              Open Mwenendo TV <ExternalLink className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      <TvUploadForm />

      <Dialog open={!!watching} onOpenChange={(o) => !o && setWatching(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{watching?.title}</DialogTitle>
          </DialogHeader>
          {watching && <TvCard item={watching} active onPlay={() => {}} />}
        </DialogContent>
      </Dialog>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-soft">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wide">
            On Mwenendo TV ({data.length})
          </h3>
          <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`mr-1 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
        {data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No videos yet. Publish a story video or upload one above and it will appear here and on
            the site.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.map((v) => (
              <li key={v.id} className="flex gap-3 rounded-xl border border-border p-3">
                <div
                  className={`flex-none overflow-hidden rounded-md bg-muted ${v.shape === "wide" ? "w-32" : v.shape === "tall" ? "w-14" : "w-20"}`}
                  style={{ aspectRatio: TV_ASPECT[v.shape] }}
                >
                  {v.thumbnail ? (
                    <img
                      src={displayNewsMediaUrl(v.thumbnail)}
                      alt={v.title}
                      className="h-full w-full object-cover"
                    />
                  ) : v.videoUrl ? (
                    <video
                      src={`${displayNewsMediaUrl(v.videoUrl)}#t=0.1`}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  {v.kicker && (
                    <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                      {v.kicker}
                    </p>
                  )}
                  <p className="line-clamp-2 text-sm font-semibold">{v.title}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="ghost" onClick={() => setWatching(v)}>
                      <Play className="mr-1 h-3.5 w-3.5" /> Watch
                    </Button>
                    {v.id.startsWith("upload-") && (
                      <Button size="sm" variant="ghost" onClick={() => remove(v.id.slice(7))}>
                        <Trash2 className="mr-1 h-3.5 w-3.5" /> Remove
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
