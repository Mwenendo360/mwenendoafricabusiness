import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clapperboard, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { generateVideoScript } from "@/lib/video-script.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * Turns the article into a presenter-ready video script (always with a Mwenendo
 * News intro and sign off) that can be copied into the Video Studio.
 */
export function VideoScriptDialog({
  title,
  body,
  category,
  size = "sm",
  variant = "outline",
}: {
  title: string;
  body: string;
  category?: string | null;
  size?: "sm" | "default";
  variant?: "outline" | "secondary";
}) {
  const [open, setOpen] = useState(false);
  const [script, setScript] = useState("");
  const run = useServerFn(generateVideoScript);

  // Runtime scales with the article so the script covers the whole story.
  const seconds = Math.max(
    90,
    Math.min(900, Math.round((body.split(/\s+/).filter(Boolean).length / 150) * 60)),
  );

  const mut = useMutation({
    mutationFn: () => run({ data: { title, body, category: category ?? undefined, seconds } }),

    onSuccess: (r) => {
      setScript(r.script);
      toast.success(r.source === "ai" ? "Video script ready" : "House-style script ready");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v && !script && !mut.isPending) mut.mutate();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant={variant} size={size}>
          <Clapperboard className="mr-1.5 h-4 w-4" /> Generate video script
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Video script</DialogTitle>
          <DialogDescription>
            Built from this article, with an Mwenendo intro and sign off. Copy it into the Video
            Studio to repurpose the story as a video.
          </DialogDescription>
        </DialogHeader>
        {mut.isPending && !script ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Writing the script...
          </div>
        ) : (
          <Textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={16}
            className="font-mono text-xs"
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(script);
              toast.success("Script copied");
            }}
            disabled={!script}
          >
            <Copy className="mr-1.5 h-4 w-4" /> Copy script
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
          >
            {mut.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            Regenerate
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
