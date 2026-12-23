import { BarChart3 } from "lucide-react";
import type { ChartVideo } from "@/lib/newsroom/chart-video";

/** The animated chart a listicle was written from, played inside the story. Nothing loads until the reader presses play. */
export function ChartVideoPlayer({ video }: { video: ChartVideo }) {
  return (
    <figure className="not-prose my-8 w-full" data-testid="chart-video">
      <div className="overflow-hidden rounded-xl border border-border bg-foreground shadow-soft">
        <video
          src={video.url}
          {...(video.poster ? { poster: video.poster } : {})}
          controls
          playsInline
          preload="none"
          aria-label={`Animated chart: ${video.title}`}
          className="block w-full object-contain"
          style={{ aspectRatio: "16 / 9" }}
        />
      </div>
      <figcaption className="mt-2 flex items-center gap-1.5 font-sans text-xs text-muted-foreground">
        <BarChart3 className="h-3.5 w-3.5 shrink-0 text-brand" /> Watch the ranking change year by
        year · {video.title}
      </figcaption>
    </figure>
  );
}
