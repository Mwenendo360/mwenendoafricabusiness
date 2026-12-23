import type { ComponentProps } from "react";

/** A saved cover is preferred; legacy reels seek past their old title fade before playback. */
export function ReelVideoPreview({ poster, ...props }: Omit<ComponentProps<"video">, "autoPlay">) {
  return (
    <video
      {...props}
      poster={poster}
      controls
      playsInline
      preload={poster ? "metadata" : "auto"}
      onLoadedData={(event) => {
        const player = event.currentTarget;
        if (
          !poster &&
          player.paused &&
          Number.isFinite(player.duration) &&
          player.duration > 1.3 &&
          player.currentTime === 0
        ) {
          player.currentTime = 1.3;
        }
        props.onLoadedData?.(event);
      }}
    />
  );
}
