// AI featured-image generator for Mwenendo articles — including articles that
// are already published. Nothing is replaced until the editor confirms.
// Uploading and choosing from the gallery live in the one picture picker
// (InsertImageDialog); here the editor generates a picture, builds a photo
// collage or restores an earlier picture.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  Sparkles,
  RefreshCw,
  Check,
  History,
  Undo2,
  LayoutGrid,
  Wand2,
  ImagePlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  generatePostImage,
  applyPostImage,
  listPostImageHistory,
} from "@/lib/news-posts.functions";
import { captionPostImage } from "@/lib/news-post-media.functions";
import { InsertImageDialog } from "@/components/media/InsertImageDialog";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { CollageEditor } from "@/components/news/CollageEditor";
import { PreviewImage } from "@/components/news/PreviewImage";
import { infographicHasMeaningfulData, type Infographic } from "@/lib/newsroom/infographics";

export interface ArticleImageGeneratorProps {
  postId: string;
  headline: string;
  currentImageUrl?: string | null;
  infographics?: Infographic[] | null;
  /** Called once the picture is on the article, with the kind of picture it is. */
  onApplied: (url: string, type: "ai" | "photo" | "collage") => void;
  /** Custom label for the AI generate button (e.g. video covers). */
  generateLabel?: string;
}

export function ArticleImageGenerator({
  postId,
  headline,
  currentImageUrl,
  infographics,
  onApplied,
  generateLabel,
}: ArticleImageGeneratorProps) {
  const qc = useQueryClient();
  const generate = useServerFn(generatePostImage);
  const apply = useServerFn(applyPostImage);
  const history = useServerFn(listPostImageHistory);
  const caption = useServerFn(captionPostImage);

  const [candidate, setCandidate] = useState<{
    url: string;
    alt: string;
    subject?: string;
    credit?: string;
    type?: "ai" | "photo" | "collage";
  } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  // Pictures the editor has picked for the collage, newest first.
  const [photos, setPhotos] = useState<string[]>([]);
  const [showCollage, setShowCollage] = useState(false);

  const historyQ = useQuery({
    queryKey: ["post-image-history", postId],
    queryFn: () => history({ data: { id: postId } }),
    enabled: showHistory,
  });

  const genMut = useMutation({
    mutationFn: () => generate({ data: { id: postId } }),
    onSuccess: (res) =>
      setCandidate({ url: res.url, alt: res.alt, credit: "Mwenendo AI", type: "ai" }),
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Image generation failed"),
  });

  const captionMut = useMutation({
    mutationFn: (url: string) => caption({ data: { id: postId, image_url: url, headline } }),
    onSuccess: (r) => {
      setCandidate((c) => (c ? { ...c, alt: r.caption } : c));
      toast.success("Caption written");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Caption failed"),
  });

  const applyMut = useMutation({
    mutationFn: (args: {
      url: string;
      alt: string;
      subject?: string;
      credit?: string;
      type?: "ai" | "photo" | "collage";
    }) =>
      apply({
        data: {
          id: postId,
          image_url: args.url,
          alt_text: args.alt,
          image_subject: args.subject ?? null,
          image_credit: (args.type ?? "ai") === "ai" ? "Mwenendo AI" : (args.credit ?? null),
          image_type: args.type ?? "ai",
        },
      }),
    onSuccess: (res) => {
      const url = res.post.cover_image_url ?? "";
      onApplied(
        url,
        ((res.post as { image_type?: string | null }).image_type as
          "ai" | "photo" | "collage" | null) ?? "ai",
      );
      setCandidate(null);
      toast.success("Featured image updated across the article");
      qc.invalidateQueries({ queryKey: ["post-image-history", postId] });
      qc.invalidateQueries({ queryKey: ["my-news-posts"] });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Could not update the image"),
  });

  const busy = genMut.isPending || applyMut.isPending;
  const previewGraphic =
    infographics?.find((graphic) => infographicHasMeaningfulData(graphic)) ?? null;

  return (
    <div className="rounded-lg border border-border bg-surface/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => genMut.mutate()}
        >
          {genMut.isPending ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
          )}
          {candidate ? "Regenerate" : (generateLabel ?? "Generate new AI image")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-expanded={!!previewGraphic || showCollage}
          onClick={() => setShowCollage((v) => !v)}
          disabled={!!previewGraphic}
        >
          <LayoutGrid className="mr-1.5 h-3.5 w-3.5" /> Build a photo collage
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setShowHistory((v) => !v)}>
          <History className="mr-1.5 h-3.5 w-3.5" /> Image history
        </Button>
        <span className="text-xs text-muted-foreground">
          Generates a realistic documentary-style image for this story, credited as Photo:
          Mwenendo AI. Nothing replaces the current image until you confirm.
        </span>
      </div>

      {(previewGraphic || showCollage) && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <InsertImageDialog
              onInsert={({ url }) => setPhotos((p) => [url, ...p.filter((x) => x !== url)])}
              trigger={
                <Button type="button" size="sm" variant="outline">
                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" /> Add a picture for the collage
                </Button>
              }
            />
            <span className="text-xs text-muted-foreground">
              Take it from the gallery, your device or a link, then pick it below.
            </span>
          </div>
          <CollageEditor
            id={postId}
            pool={[
              ...photos,
              ...(currentImageUrl && !photos.includes(currentImageUrl) ? [currentImageUrl] : []),
            ]}
            defaultTitle={headline}
            defaultInfographic={previewGraphic}
            onComposed={(url) => setCandidate({ url, alt: headline, type: "collage" })}
            applyLabel="Review as new image"
          />
        </div>
      )}

      {candidate && (
        <div className="mt-3 space-y-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <figure className="space-y-1">
              <figcaption className="text-xs text-muted-foreground">Current image</figcaption>
              {currentImageUrl ? (
                <PreviewImage
                  url={currentImageUrl}
                  alt="Current featured"
                  className="h-auto max-h-[32rem] min-h-[8rem] w-full rounded-md border border-border object-contain"
                />
              ) : (
                <div className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  No image yet
                </div>
              )}
            </figure>
            <figure className="space-y-1">
              <figcaption className="text-xs text-primary">New candidate</figcaption>
              <PreviewImage
                url={candidate.url}
                alt={`Candidate image for ${headline}`}
                className="h-auto max-h-[32rem] min-h-[8rem] w-full rounded-md border border-primary/40 object-contain"
              />
            </figure>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Caption / alt text</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={captionMut.isPending}
                onClick={() => captionMut.mutate(candidate.url)}
              >
                {captionMut.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                )}
                Write caption with AI
              </Button>
            </div>
            <Textarea
              rows={2}
              value={candidate.alt}
              maxLength={300}
              onChange={(e) => setCandidate((c) => (c ? { ...c, alt: e.target.value } : c))}
              placeholder="Describe what is visible in the picture"
            />
          </div>

          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => applyMut.mutate(candidate)}
            >
              {applyMut.isPending ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="mr-1.5 h-3.5 w-3.5" />
              )}
              Use this image
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => genMut.mutate()}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Try another
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setCandidate(null)}
            >
              Discard
            </Button>
          </div>
        </div>
      )}

      {showHistory && (
        <div className="mt-3 space-y-2">
          {historyQ.isLoading && <p className="text-xs text-muted-foreground">Loading history…</p>}
          {!historyQ.isLoading && (historyQ.data?.history.length ?? 0) === 0 && (
            <p className="text-xs text-muted-foreground">No previous images recorded yet.</p>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(historyQ.data?.history ?? []).map((h) => (
              <div key={h.id} className="space-y-1">
                {h.image_url && (
                  <img
                    src={h.image_url}
                    alt={h.alt_text ?? "Previous featured image"}
                    className="w-full rounded-md border border-border object-cover"
                  />
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full text-xs"
                  disabled={busy || !h.image_url}
                  onClick={() =>
                    h.image_url &&
                    applyMut.mutate({
                      url: h.image_url,
                      alt: h.alt_text ?? headline,
                      type: (h as { image_type?: "ai" | "photo" | "collage" }).image_type ?? "ai",
                    })
                  }
                >
                  <Undo2 className="mr-1 h-3 w-3" /> Restore
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
