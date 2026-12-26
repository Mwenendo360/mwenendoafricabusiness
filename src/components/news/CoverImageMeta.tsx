import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updatePostImageMeta } from "@/lib/image-gallery.functions";

type ImgType = "ai" | "photo" | "collage";

/** Alt text for every cover; caption and source credit for real photographs. */
export function CoverImageMeta(props: {
  postId: string | null;
  alt: string;
  setAlt: (v: string) => void;
  caption: string;
  setCaption: (v: string) => void;
  credit: string;
  setCredit: (v: string) => void;
  type: ImgType;
  setType: (v: ImgType) => void;
}) {
  const save = useServerFn(updatePostImageMeta);
  const qc = useQueryClient();
  const real = props.type !== "ai";
  const m = useMutation({
    mutationFn: () =>
      save({
        data: {
          id: props.postId!,
          cover_alt: props.alt,
          image_caption: props.caption,
          image_credit: props.type === "ai" ? "Mwenendo AI" : props.credit,
          image_type: props.type,
        },
      }),
    onSuccess: () => {
      // The article page keeps its own copy: refresh it so the caption shows.
      qc.invalidateQueries({ queryKey: ["news-post"] });
      toast.success("Image details saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const missing = !props.alt.trim() || (real && (!props.caption.trim() || !props.credit.trim()));

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap gap-1">
        {(
          [
            ["ai", "AI-generated"],
            ["photo", "Real / uploaded photo"],
            ["collage", "Photo collage"],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            onClick={() => props.setType(v)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ${props.type === v ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted"}`}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="space-y-1">
        <Label htmlFor="cover-alt">Alternative text (required)</Label>
        <Input
          id="cover-alt"
          value={props.alt}
          maxLength={300}
          onChange={(e) => props.setAlt(e.target.value)}
          placeholder="Describe what the picture shows, for Google and screen readers"
        />
      </div>
      {real && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="cover-caption">Caption (shown under the image)</Label>
            <Input
              id="cover-caption"
              value={props.caption}
              maxLength={400}
              onChange={(e) => props.setCaption(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cover-credit">Source credit</Label>
            <Input
              id="cover-credit"
              value={props.credit}
              maxLength={160}
              onChange={(e) => props.setCredit(e.target.value)}
              placeholder="e.g. Reuters"
            />
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {real
          ? "Real photos show their caption and credit under the image, and the article carries no AI disclaimer."
          : "AI images need alt text only and are always credited as Photo: Mwenendo AI."}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!props.postId || missing || m.isPending}
        onClick={() => m.mutate()}
      >
        {m.isPending ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <Save className="mr-1.5 h-4 w-4" />
        )}
        {props.postId ? "Save image details" : "Save the article first"}
      </Button>
    </div>
  );
}
