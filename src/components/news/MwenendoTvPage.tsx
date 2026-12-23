import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Pin, PinOff, Play } from "lucide-react";
import { toast } from "sonner";
import { TV_ASPECT, type TvItem } from "@/lib/tv";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { onAirQuery } from "@/components/news/TvPlayer";
import { TvUpNext } from "@/components/news/TvUpNext";
import { setTvPin } from "@/lib/tv.functions";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";

function dateText(v: TvItem): string {
  const d = v.publishedAt ? new Date(v.publishedAt) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Africa/Nairobi",
      })
    : "";
}

function lengthText(seconds?: number | null): string {
  if (!seconds) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min${s ? ` ${s} s` : ""}` : `${s} s`;
}

// A tall phone video is held narrower when featured so it never fills the screen.
const FRAME_WIDTH: Record<TvItem["shape"], string> = {
  reel: "mx-auto max-w-[34rem]",
  tall: "mx-auto max-w-[22rem]",
  wide: "max-w-none",
};

function VideoFrame({
  item,
  active,
  onPlay,
  lead,
}: {
  item: TvItem;
  active: boolean;
  onPlay: () => void;
  lead?: boolean;
}) {
  const landscape = item.section === "chart" || item.section === "podcast";
  const shape = landscape ? "wide" : item.shape;
  const video = item.videoUrl ? displayNewsMediaUrl(item.videoUrl) : null;
  const poster = item.thumbnail ? displayNewsMediaUrl(item.thumbnail) : null;
  const [failed, setFailed] = useState(false);
  return (
    <div
      className={`relative w-full overflow-hidden rounded-xl bg-background/10 ring-1 ring-background/10 ${lead ? FRAME_WIDTH[shape] : ""}`}
      style={{ aspectRatio: TV_ASPECT[shape] }}
    >
      {failed || !video ? (
        <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-background/80">
          This video could not be played.
        </p>
      ) : active ? (
        <video
          src={video}
          {...(poster ? { poster } : {})}
          controls
          autoPlay
          playsInline
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full bg-foreground object-contain"
        />
      ) : (
        <button
          type="button"
          onClick={onPlay}
          aria-label={`Play ${item.title}`}
          className="group absolute inset-0 size-full cursor-pointer"
        >
          {poster ? (
            <img
              src={poster}
              alt=""
              {...(lead ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
              decoding="async"
              className={`absolute inset-0 size-full ${landscape ? "object-contain" : "object-cover"}`}
            />
          ) : (
            <video
              src={`${video}#t=1.3`}
              muted
              playsInline
              preload="metadata"
              aria-hidden
              className={`absolute inset-0 size-full ${landscape ? "object-contain" : "object-cover"}`}
            />
          )}
          <span className="absolute inset-0 bg-foreground/10 transition-colors group-hover:bg-foreground/0" />
          <span
            className={`absolute left-1/2 top-1/2 grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-brand text-brand-foreground shadow-[0_10px_30px_rgba(0,0,0,0.5)] transition-transform group-hover:scale-110 ${lead ? "size-20" : "size-14"}`}
          >
            <Play
              className={lead ? "size-8 translate-x-0.5" : "size-6 translate-x-0.5"}
              fill="currentColor"
              aria-hidden
            />
          </span>
        </button>
      )}
    </div>
  );
}

function VideoMeta({ item }: { item: TvItem }) {
  const bits = [dateText(item), lengthText(item.seconds)].filter(Boolean);
  if (bits.length === 0) return null;
  return (
    <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-background/55">
      {bits.join(" · ")}
    </p>
  );
}

function StoryLink({ item }: { item: TvItem }) {
  if (!item.storySlug) return null;
  return (
    <Link
      to="/news/$slug"
      params={{ slug: item.storySlug }}
      className="group/link inline-flex items-center gap-1.5 text-sm font-semibold text-background/90 hover:text-background"
    >
      <span className="underline decoration-brand decoration-2 underline-offset-[6px]">
        Read the story
      </span>
      <ArrowRight
        className="size-4 text-brand transition-transform group-hover/link:translate-x-0.5"
        aria-hidden
      />
    </Link>
  );
}

const SECTION_LABEL =
  "flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-background/60 before:h-px before:w-8 before:bg-brand";

/** Small still for a row in the latest list; nothing but the cover is fetched. */
function Thumb({ item }: { item: TvItem }) {
  const poster = item.thumbnail ? displayNewsMediaUrl(item.thumbnail) : null;
  const video = item.videoUrl ? displayNewsMediaUrl(item.videoUrl) : null;
  return (
    <span className="relative block aspect-[4/5] w-24 shrink-0 overflow-hidden rounded-lg bg-background/10 ring-1 ring-background/10">
      {poster ? (
        <img
          src={poster}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : video ? (
        <video
          src={`${video}#t=1.3`}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
      <span className="absolute inset-0 bg-foreground/15 transition-colors group-hover:bg-foreground/0" />
      <span className="absolute bottom-1.5 left-1.5 grid size-7 place-items-center rounded-full bg-brand text-brand-foreground shadow-[0_4px_14px_rgba(0,0,0,0.5)] transition-transform group-hover:scale-110">
        <Play className="size-3 translate-x-px" fill="currentColor" aria-hidden />
      </span>
    </span>
  );
}

/** Admin-only control: puts a video in the featured place, or releases it. */
function PinControl({
  item,
  busy,
  onPin,
}: {
  item: TvItem;
  busy: boolean;
  onPin: (id: string | null) => void;
}) {
  const Icon = item.pinned ? PinOff : Pin;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => onPin(item.pinned ? null : item.id)}
      aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title} to the top`}
      className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-background/25 px-3 text-xs font-semibold text-background/80 transition-colors hover:border-background/60 hover:text-background disabled:cursor-default disabled:opacity-50"
    >
      <Icon className="size-3.5" aria-hidden />
      {item.pinned ? "Unpin" : "Pin to top"}
    </button>
  );
}

/** Mwenendo TV: only videos made by the newsroom. One featured video leads: the pinned one, else the newest, with the four newest others listed beside it. */
export function MwenendoTvPage() {
  const { data = [] } = useQuery(onAirQuery);
  const [active, setActive] = useState<string | null>(null);
  // A video chosen from the latest list plays in the main player.
  const [staged, setStaged] = useState<string | null>(null);
  const isAdmin = useIsAdmin();
  const qc = useQueryClient();
  const pinFn = useServerFn(setTvPin);
  const pin = useMutation({
    mutationFn: (id: string | null) => pinFn({ data: { id } }),
    onSuccess: async (_r, id) => {
      await qc.invalidateQueries({ queryKey: onAirQuery.queryKey });
      setStaged(null);
      toast.success(
        id ? "Pinned to the top of Mwenendo TV." : "Unpinned. The newest video leads again.",
      );
    },
    onError: () => toast.error("Could not change the pinned video."),
  });
  const lead = data[0];
  const rest = data.slice(1);
  // Podcasts and data infographics have shelves of their own; nothing appears twice.
  const videos = rest.filter((v) => !v.section);
  const podcasts = rest.filter((v) => v.section === "podcast");
  const charts = rest.filter((v) => v.section === "chart");
  // The four newest videos sit beside the featured one; the others follow below.
  const latest = videos.slice(0, 4);
  const more = videos.slice(4);
  const shelves = [
    { id: "podcast-videos", title: "Podcasts", items: podcasts },
    { id: "chart-videos", title: "Data infographics", items: charts },
    { id: "more-videos", title: "More videos", items: more },
  ].filter((s) => s.items.length > 0);
  const stageRef = useRef<HTMLElement>(null);
  const stage = data.find((v) => v.id === staged) ?? lead;
  const choose = (id: string) => {
    setStaged(id);
    setActive(id);
    const el = stageRef.current;
    if (el && typeof el.scrollIntoView === "function" && el.getBoundingClientRect().top < 0)
      el.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  return (
    <div className="min-h-dvh bg-foreground text-background">
      <header className="border-b border-background/15">
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-5 md:px-8">
          <h1 className="flex min-w-0 items-center gap-3 font-tv text-xl font-semibold tracking-tight md:text-2xl">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-brand text-brand-foreground">
              <Play className="size-4" fill="currentColor" aria-hidden />
            </span>
            <span className="truncate">Mwenendo TV</span>
          </h1>
          <div className="flex shrink-0 items-center gap-3">
            <AdminNewsroomLink />
            <Link to="/news" className="shrink-0 text-sm text-background/70 hover:text-background">
              ← Back to News
            </Link>
          </div>
        </div>
      </header>
      <TvUpNext />

      <main className="mx-auto max-w-6xl px-4 py-10 md:px-8 md:py-14">
        {!lead || !stage ? (
          <div className="py-24 text-center">
            <p className="font-tv text-2xl font-semibold tracking-tight">No videos yet</p>
            <p className="mt-3 text-background/70">
              New videos appear here as soon as they are published.
            </p>
          </div>
        ) : (
          <>
            <div
              className={
                latest.length > 0
                  ? "grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:gap-x-16"
                  : "mx-auto max-w-3xl"
              }
            >
              <section
                ref={stageRef}
                aria-labelledby="featured-videos"
                className={`min-w-0 scroll-mt-6 ${latest.length > 0 ? "lg:order-last" : ""}`}
              >
                <h2 id="featured-videos" className={`mb-6 ${SECTION_LABEL}`}>
                  {stage.id === lead.id ? "Featured" : "Now playing"}
                </h2>
                <VideoFrame
                  key={stage.id}
                  item={stage}
                  lead
                  active={active === stage.id}
                  onPlay={() => setActive(stage.id)}
                />
                <div
                  className={`mt-6 space-y-3 ${FRAME_WIDTH[stage.section ? "wide" : stage.shape]}`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {stage.kicker && (
                      <p className="bg-brand px-2 py-1 text-[10px] font-bold uppercase leading-none tracking-[0.18em] text-brand-foreground">
                        {stage.kicker}
                      </p>
                    )}
                    <VideoMeta item={stage} />
                  </div>
                  {/* The featured video carries its headline on its own banner; a video picked from the list shows it here. */}
                  {stage.id !== lead.id && (
                    <h3 className="text-balance font-tv text-2xl font-semibold leading-[1.18] tracking-[-0.015em] md:text-[2rem]">
                      {stage.title}
                    </h3>
                  )}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                    <StoryLink item={stage} />
                    {isAdmin && <PinControl item={stage} busy={pin.isPending} onPin={pin.mutate} />}
                    {stage.id !== lead.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setStaged(null);
                          setActive(null);
                        }}
                        className="min-h-9 cursor-pointer text-xs font-semibold text-background/60 hover:text-background"
                      >
                        Back to featured
                      </button>
                    )}
                  </div>
                  {isAdmin && stage.pinned && (
                    <p className="text-xs text-background/55">
                      Pinned by an admin. It stays here until it is unpinned or another video is
                      pinned.
                    </p>
                  )}
                </div>
              </section>

              {latest.length > 0 && (
                <section aria-labelledby="latest-videos" className="min-w-0">
                  <h2 id="latest-videos" className={`mb-2 ${SECTION_LABEL}`}>
                    Latest videos
                  </h2>
                  <ol className="divide-y divide-background/12">
                    {latest.map((v, i) => {
                      const on = stage.id === v.id;
                      return (
                        <li
                          key={v.id}
                          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 py-6 first:pt-5 last:pb-0"
                        >
                          <span
                            aria-hidden
                            className={`pt-0.5 font-tv text-2xl font-semibold leading-none tabular-nums ${on ? "text-brand" : "text-background/30"}`}
                          >
                            {String(i + 1).padStart(2, "0")}
                          </span>
                          <div className="min-w-0 space-y-3">
                            <button
                              type="button"
                              onClick={() => choose(v.id)}
                              aria-label={`Play ${v.title}`}
                              aria-pressed={on}
                              className="group grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 text-left"
                            >
                              <Thumb item={v} />
                              <span className="block min-w-0 space-y-2">
                                {on ? (
                                  <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
                                    Now playing
                                  </span>
                                ) : (
                                  <VideoMeta item={v} />
                                )}
                                <span className="line-clamp-4 block text-pretty font-tv text-[0.9375rem] font-medium leading-snug tracking-[-0.01em] text-background/90 group-hover:text-background">
                                  {v.title}
                                </span>
                              </span>
                            </button>
                            {(v.storySlug || isAdmin) && (
                              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                                <StoryLink item={v} />
                                {isAdmin && (
                                  <PinControl item={v} busy={pin.isPending} onPin={pin.mutate} />
                                )}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              )}
            </div>

            {shelves.map((shelf) => (
              <section
                key={shelf.id}
                aria-labelledby={shelf.id}
                className="mt-14 border-t border-background/15 pt-10 md:mt-20"
              >
                <h2 id={shelf.id} className={`mb-6 ${SECTION_LABEL}`}>
                  {shelf.title}
                </h2>
                <ul className="grid items-start gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
                  {shelf.items.map((v) => (
                    <li key={v.id} className="min-w-0">
                      <VideoFrame
                        item={v}
                        active={active === v.id}
                        onPlay={() => setActive(v.id)}
                      />
                      <div className="mt-4 space-y-2.5">
                        <VideoMeta item={v} />
                        <h3 className="text-balance font-tv text-[1.0625rem] font-medium leading-snug tracking-[-0.01em]">
                          {v.title}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                          <StoryLink item={v} />
                          {isAdmin && (
                            <PinControl item={v} busy={pin.isPending} onPin={pin.mutate} />
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  );
}
