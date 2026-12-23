import { Radio } from "lucide-react";
import { TV_ASPECT, embedSrc, type TvShape } from "@/lib/tv";
import { listOnAir } from "@/lib/tv.functions";

export const onAirQuery = {
  queryKey: ["tv", "on-air"],
  queryFn: () => listOnAir(),
  staleTime: 60_000,
};

export function TvPlayer({
  path,
  shape,
  title,
  className = "",
}: {
  path: string;
  shape: TvShape;
  title: string;
  className?: string;
}) {
  const narrow = shape !== "wide";
  return (
    <figure className={`my-7 ${narrow ? "mx-auto max-w-[420px]" : ""} ${className}`}>
      <div className="overflow-hidden rounded-xl border border-border bg-foreground shadow-soft">
        <iframe
          src={embedSrc(path)}
          title={title}
          loading="lazy"
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          style={{ width: "100%", aspectRatio: TV_ASPECT[shape], border: 0, display: "block" }}
        />
      </div>
      <figcaption className="mt-2 flex items-center gap-1.5 font-sans text-xs text-muted-foreground">
        <Radio className="h-3.5 w-3.5 text-brand" /> Mwenendo TV · {title}
      </figcaption>
    </figure>
  );
}
