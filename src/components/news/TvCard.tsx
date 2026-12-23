import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { TV_ASPECT, type TvItem } from "@/lib/tv";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

function dateText(v: TvItem): string {
  if (v.publishedAt) {
    const d = new Date(v.publishedAt);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  return (v.dateLabel || "").trim();
}

export function TvCard({
  item,
  active,
  onPlay,
}: {
  item: TvItem;
  active: boolean;
  onPlay: () => void;
}) {
  const width =
    item.shape === "reel"
      ? "mx-auto w-full max-w-[28rem]"
      : item.shape === "tall"
        ? "mx-auto w-full max-w-[22rem]"
        : "w-full";
  const date = dateText(item);
  const [broken, setBroken] = useState(false);
  const [frameFailed, setFrameFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  // Native streaming: the browser buffers and caches the file itself (no cross-site fetch needed).
  const video = item.videoUrl && !videoFailed ? displayNewsMediaUrl(item.videoUrl) : null;
  const voice = item.voiceUrl ?? null;
  const vRef = useRef<HTMLVideoElement>(null);
  const aRef = useRef<HTMLAudioElement>(null);
  const sync = (play?: boolean) => {
    const v = vRef.current;
    const a = aRef.current;
    if (!v || !a) return;
    if (Math.abs(a.currentTime - v.currentTime) > 0.25) a.currentTime = v.currentTime;
    a.muted = v.muted;
    a.volume = v.volume;
    if (play === true) a.play().catch(() => {});
    if (play === false) a.pause();
  };
  // Start playback as soon as the player mounts after the Play click.
  useEffect(() => {
    if (!active) return;
    const v = vRef.current;
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }, [active, video]);
  const firstFrame = (!item.thumbnail || broken) && !frameFailed ? item.videoUrl : null;
  return (
    <article className="w-full">
      <div
        className={`relative overflow-hidden rounded-xl bg-background/10 ${width}`}
        style={{ aspectRatio: TV_ASPECT[item.shape] }}
      >
        {active ? (
          video ? (
            <>
              <video
                ref={vRef}
                src={video}
                controls
                autoPlay
                playsInline
                preload="auto"
                onPlay={() => sync(true)}
                onPause={() => sync(false)}
                onWaiting={() => aRef.current?.pause()}
                onPlaying={() => sync(true)}
                onSeeked={() => sync()}
                onVolumeChange={() => sync()}
                onEnded={() => aRef.current?.pause()}
                onError={() => setVideoFailed(true)}
                className="absolute inset-0 h-full w-full bg-foreground object-contain"
              />
              {voice && <audio ref={aRef} src={voice} preload="auto" />}
            </>
          ) : (
            <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-background/80">
              This video could not be played.
            </p>
          )
        ) : (
          <>
            {item.thumbnail && !broken ? (
              <>
                <img
                  src={item.thumbnail}
                  alt=""
                  aria-hidden
                  className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl opacity-60"
                />
                <img
                  src={item.thumbnail}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onError={() => setBroken(true)}
                  className="absolute inset-0 h-full w-full object-contain object-top"
                />
              </>
            ) : firstFrame ? (
              <video
                src={`${firstFrame}#t=0.1`}
                muted
                playsInline
                preload="metadata"
                aria-hidden
                onError={() => setFrameFailed(true)}
                className="absolute inset-0 h-full w-full bg-foreground object-cover"
              />
            ) : (
              <div className="absolute inset-0 bg-gradient-to-b from-brand/40 to-foreground" />
            )}
            {date && (
              <p className="pointer-events-none absolute top-3.5 right-3.5 z-10 text-[0.95rem] font-medium tracking-wide text-background [text-shadow:0_1px_8px_rgba(0,0,0,0.85)]">
                {date}
              </p>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 px-3">
              <div className="drop-shadow-[0_10px_22px_rgba(0,0,0,0.5)]">
                <div className="inline-flex max-w-[80%] bg-brand px-3 py-1">
                  <p className="truncate text-[11px] font-bold tracking-[0.16em] text-brand-foreground">
                    {(item.kicker || "On air").toUpperCase()}
                  </p>
                </div>
                <div className="flex items-stretch">
                  <div className="min-w-0 flex-1 bg-background px-3 py-1.5">
                    <p className="text-[15px] font-extrabold uppercase leading-[1.05] tracking-tight text-foreground sm:text-[1.35rem]">
                      {item.title}
                    </p>
                  </div>
                  <div className="w-9 shrink-0 bg-brand [clip-path:polygon(22%_0,100%_0,100%_100%,0_100%)]" />
                </div>
                {item.subtitle && (
                  <div className="bg-foreground/95 px-3 py-1">
                    <p className="truncate text-[11px] font-medium tracking-wide text-background">
                      {item.subtitle}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <div className={`mt-3 flex flex-wrap gap-2 ${width}`}>
        {!active && (
          <button
            type="button"
            onClick={onPlay}
            aria-label={`Play ${item.title}`}
            className="inline-flex h-11 items-center gap-2 rounded-md bg-background px-4 text-sm font-medium text-foreground shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
          >
            <Play className="h-4 w-4" fill="currentColor" /> Play
          </button>
        )}
      </div>
    </article>
  );
}
