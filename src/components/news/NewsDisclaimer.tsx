import { Info } from "lucide-react";

/**
 * Standard Mwenendo disclaimer.
 * Rendered as a compact, non-dismissible trust bar so it is visible on every
 * news surface without dominating the page.
 *
 * The AI-image disclaimer only appears when the article's hero image is known
 * to be AI-generated. Real photographs and collages built from uploaded photos
 * do not carry it.
 */
export function NewsDisclaimer({
  className = "",
  imageType = "ai",
}: {
  className?: string;
  /** `ai` shows the disclaimer; `photo`/`collage` hides it. */
  imageType?: "ai" | "photo" | "collage" | string | null;
}) {
  if (imageType && imageType !== "ai") return null;
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground ${className}`}
      role="note"
      aria-label="Mwenendo disclaimer"
    >
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
      <span>AI images used for illustration purposes. All news and stories are factual.</span>
    </div>
  );
}
