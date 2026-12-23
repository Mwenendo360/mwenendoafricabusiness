// Resilient preview image for newsroom editors. Large generated previews can
// be slow, and the proxy occasionally needs a second attempt for a freshly
// written file, so show a loading state and fall back to the canonical URL
// before declaring the picture unavailable.
import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

export function PreviewImage({
  url,
  alt,
  className,
}: {
  url: string;
  alt: string;
  className?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    setAttempt(0);
    setState("loading");
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [url]);

  // Newly written files can take a moment to become readable. Keep retries on
  // the current origin and cache-bust them instead of immediately exhausting
  // attempts against the canonical production host.
  const localUrl = displayNewsMediaUrl(url);
  const src =
    attempt === 0
      ? localUrl
      : `${localUrl}${localUrl.includes("?") ? "&" : "?"}preview_retry=${attempt}`;

  const retry = () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    setState("loading");
    setAttempt((current) => current + 1);
  };

  return (
    <div className="relative">
      <img
        key={src}
        src={src}
        alt={alt}
        className={className}
        onLoad={() => setState("ready")}
        onError={() => {
          if (attempt < 4) {
            setState("loading");
            if (retryTimer.current) clearTimeout(retryTimer.current);
            retryTimer.current = setTimeout(
              () => {
                setAttempt((current) => current + 1);
              },
              500 * (attempt + 1),
            );
          } else {
            setState("failed");
          }
        }}
      />
      {state === "loading" && (
        <span className="absolute inset-0 flex items-center justify-center rounded-md bg-muted/60 text-xs text-muted-foreground">
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Loading preview…
        </span>
      )}
      {state === "failed" && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-background p-4 text-center text-xs text-muted-foreground">
          This preview could not be loaded.
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Try again
          </Button>
        </span>
      )}
    </div>
  );
}
