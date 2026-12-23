// Published desk: the picture posts or the videos that are already live on
// social media, one entry per post with a link to each network's copy.
import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, ExternalLink, Loader2, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  listPublishedSocial,
  type PublishedSocialRow,
} from "@/lib/newsroom/published-social.functions";
import { downloadImage } from "@/lib/newsroom/download-image";
import { ReelVideoPreview } from "./ReelVideoPreview";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RepostScheduleForm, type RepostTarget } from "./RepostScheduleForm";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

const NETWORK_LABEL: Record<string, string> = {
  facebook: "Facebook",
  twitter: "X",
  linkedin: "LinkedIn",
};
const PAGE = 60;

export function PublishedSocialPosts({ kind }: { kind: "picture" | "video" }) {
  const listFn = useServerFn(listPublishedSocial);
  const query = useInfiniteQuery({
    queryKey: ["published-social", kind],
    queryFn: ({ pageParam }) => listFn({ data: { kind, offset: pageParam, limit: PAGE } }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.more ? pages.reduce((n, p) => n + p.rows.length, 0) : undefined,
  });

  // The same post on three networks is one entry.
  const posts = useMemo(() => {
    const byKey = new Map<string, PublishedSocialRow[]>();
    for (const page of query.data?.pages ?? []) {
      for (const row of page.rows) {
        const group = byKey.get(row.asset_key);
        if (group) group.push(row);
        else byKey.set(row.asset_key, [row]);
      }
    }
    return [...byKey.entries()].map(([key, rows]) => ({ key, rows, lead: rows[0]! }));
  }, [query.data]);

  const [repeat, setRepeat] = useState<RepostTarget | null>(null);
  const video = kind === "video";
  const noun = video ? "videos" : "picture posts";

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <p className="text-xs font-bold uppercase tracking-wide">
        {video ? "Published videos and reels" : "Published picture posts"}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {video
          ? "Every video that has gone live, kept here to replay, download or open on each network."
          : "Every picture post that has gone live, with a link to each network's copy."}
      </p>

      {query.isPending && (
        <p className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading published {noun}
        </p>
      )}
      {query.isError && (
        <p role="alert" className="py-8 text-center text-xs text-destructive">
          Published {noun} could not be loaded. Try again shortly.
        </p>
      )}
      {query.isSuccess && !posts.length && (
        <p className="py-8 text-center text-xs text-muted-foreground">No published {noun} yet.</p>
      )}

      <ul className="mt-3 space-y-2">
        {posts.map(({ key, rows, lead }) => (
          <li
            key={key}
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-border bg-surface p-3"
          >
            {video && lead.video_url ? (
              <ReelVideoPreview
                src={lead.video_url}
                poster={lead.poster_url ?? undefined}
                aria-label={`Video: ${lead.headline ?? "untitled"}`}
                className="h-44 w-36 rounded-md border border-border bg-muted object-contain"
              />
            ) : lead.image_url ? (
              <img
                src={lead.image_url}
                alt=""
                loading="lazy"
                className="h-28 w-24 rounded-md border border-border bg-muted object-cover"
              />
            ) : (
              <div className="flex h-28 w-24 items-center justify-center rounded-md border border-dashed border-border text-[10px] text-muted-foreground">
                no preview
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold">{lead.headline}</p>
              {lead.published_at && (
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Published {formatNairobiDateTime(lead.published_at)}
                </p>
              )}
              <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11px] text-muted-foreground">
                {lead.text}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {rows.map((row) =>
                  row.permalink ? (
                    <a
                      key={row.id}
                      href={row.permalink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center rounded-md border border-border px-2 text-[11px] font-semibold hover:bg-muted"
                    >
                      <ExternalLink className="mr-1 h-3 w-3" /> View on{" "}
                      {NETWORK_LABEL[row.platform] ?? row.platform}
                    </a>
                  ) : (
                    <span
                      key={row.id}
                      className="inline-flex h-7 items-center rounded-md bg-muted px-2 text-[11px] text-muted-foreground"
                    >
                      Sent to {NETWORK_LABEL[row.platform] ?? row.platform}
                    </span>
                  ),
                )}
                {video && lead.video_url ? (
                  <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" asChild>
                    <a href={lead.video_url} download="mwenendo-reel.mp4">
                      <Download className="mr-1 h-3 w-3" /> Download video
                    </a>
                  </Button>
                ) : !video && lead.image_url ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() =>
                      void downloadImage(lead.image_url!, lead.headline || "mwenendo-post")
                    }
                  >
                    <Download className="mr-1 h-3 w-3" /> Download picture
                  </Button>
                ) : null}
                {lead.post_id && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() =>
                      setRepeat({
                        postId: lead.post_id!,
                        headline: lead.headline ?? "",
                        kind,
                        platforms: [...new Set(rows.map((row) => row.platform))],
                      })
                    }
                  >
                    <Repeat2 className="mr-1 h-3 w-3" /> Repeat
                  </Button>
                )}
                {lead.link_url && (
                  <a
                    href={lead.link_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center rounded-md border border-border px-2 text-[11px] hover:bg-muted"
                  >
                    Read article
                  </a>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <Dialog
        open={repeat !== null}
        onOpenChange={(open) => {
          if (!open) setRepeat(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Repeat this {video ? "video" : "picture post"}</DialogTitle>
            <DialogDescription>{repeat?.headline}</DialogDescription>
          </DialogHeader>
          {repeat && (
            <RepostScheduleForm
              key={repeat.postId}
              target={repeat}
              onDone={() => setRepeat(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {query.hasNextPage && (
        <div className="mt-3 text-center">
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading" : `Show older ${noun}`}
          </Button>
        </div>
      )}
    </div>
  );
}
