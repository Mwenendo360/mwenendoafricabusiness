// Link Post Editor — manual control over an article-link post before (or
// after) it reaches Publer: caption, link, preview picture and control mode.

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ExternalLink, Link2, Loader2, RotateCcw, Save, Send, Upload, Wand2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  regenerateQueuePhoto,
  resetQueuePostToAi,
  saveQueuePost,
  setQueueControlMode,
  type SocialQueueRow,
} from "@/lib/newsroom/social-control.functions";
import { uploadAutoPostImage } from "@/lib/newsroom/commandcentre.functions";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

const CONTROL_LABEL: Record<string, string> = {
  auto: "AUTO — automation publishes, you can edit anytime",
  hybrid: "HYBRID — AI drafts, you approve before it goes out",
  manual: "MANUAL — nothing goes out without you",
};

export function LinkPostEditor({
  rows,
  open,
  onOpenChange,
  onSaved,
}: {
  /** Every platform's copy of the same story. Edits apply to all of them. */
  rows: SocialQueueRow[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const row = rows[0]!;
  const platforms = rows.map((r) => r.platform);
  const [caption, setCaption] = useState(row.text ?? "");
  const [linkUrl, setLinkUrl] = useState(row.link_url ?? "");
  const [imageUrl, setImageUrl] = useState(row.image_url ?? "");
  const [linkInComment, setLinkInComment] = useState(row.link_in_comment !== false);
  const [mode, setMode] = useState<string>(row.control_mode ?? "auto");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const saveFn = useServerFn(saveQueuePost);
  const modeFn = useServerFn(setQueueControlMode);
  const resetFn = useServerFn(resetQueuePostToAi);
  const photoFn = useServerFn(regenerateQueuePhoto);
  const uploadFn = useServerFn(uploadAutoPostImage);

  useEffect(() => {
    if (!open) return;
    setCaption(row.text ?? "");
    setLinkUrl(row.link_url ?? "");
    setImageUrl(row.image_url ?? "");
    setLinkInComment(row.link_in_comment !== false);
    setMode(row.control_mode ?? "auto");
  }, [open, row]);

  const hasCommentPlatform = rows.some((r) => /^(facebook|linkedin)$/i.test(r.platform ?? ""));
  const hasX = rows.some((r) => /^(twitter|x)$/i.test(r.platform ?? ""));
  const isLive = rows.some((r) => r.permalink);

  const uploadM = useMutation({
    mutationFn: async (file: File) => {
      const dataUrl: string = await new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = () => res(String(reader.result));
        reader.onerror = () => rej(new Error("Could not read the file"));
        reader.readAsDataURL(file);
      });
      return uploadFn({
        data: {
          id: row.id,
          content_type: file.type || "image/png",
          data_base64: dataUrl,
          branded: true,
        },
      });
    },
    onSuccess: (r) => {
      setImageUrl(r.url);
      toast.success("Picture uploaded");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Upload failed"),
  });

  const regenM = useMutation({
    mutationFn: async () => {
      // One picture for the story: generate once, apply to every network.
      const first = await photoFn({ data: { id: row.id, branded: true } });
      await Promise.all(rows.slice(1).map((r) => photoFn({ data: { id: r.id, branded: true } })));
      return first;
    },
    onSuccess: (r) => {
      if (!r.url) {
        toast.info(r.message);
        return;
      }
      setImageUrl(r.url);
      toast.success("New picture generated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Generation failed"),
  });

  const resetM = useMutation({
    mutationFn: () => Promise.all(rows.map((r) => resetFn({ data: { id: r.id } }))),
    onSuccess: () => {
      toast.success("Restored the AI version on all networks");
      onSaved();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Nothing to restore"),
  });

  const modeM = useMutation({
    mutationFn: (m: string) =>
      Promise.all(
        rows.map((r) => modeFn({ data: { id: r.id, mode: m as "auto" | "hybrid" | "manual" } })),
      ),
    onSuccess: () => {
      toast.success("Control mode updated on all networks");
      onSaved();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not change mode"),
  });

  const saveM = useMutation({
    mutationFn: async (applyLive: boolean) => {
      // The same caption, link and picture go to every network; only the
      // link-in-comment rule stays platform specific.
      const results = await Promise.all(
        rows.map((r) =>
          saveFn({
            data: {
              id: r.id,
              text: caption,
              link_url: linkUrl || null,
              image_url: imageUrl || null,
              link_in_comment: /^(twitter|x)$/i.test(r.platform ?? "")
                ? false
                : /^(facebook|linkedin)$/i.test(r.platform ?? "")
                  ? true // house rule: Facebook/LinkedIn never post without the link comment
                  : linkInComment,
              applyLive,
            },
          }),
        ),
      );
      return { appliedLive: results.some((r) => r.appliedLive) };
    },
    onSuccess: (r) => {
      toast.success(
        r.appliedLive ? "Saved and pushed to the live posts" : "Post saved on all networks",
      );
      onSaved();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" /> Link Post Editor
            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] uppercase tracking-wide">
              {platforms.join(" · ")}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-5 md:grid-cols-[260px_1fr]">
          {/* Preview picture */}
          <div className="space-y-3">
            <div className="overflow-hidden rounded-xl border border-border bg-muted">
              {imageUrl ? (
                <img
                  src={displayNewsMediaUrl(imageUrl)}
                  alt="Link preview"
                  className="aspect-[16/9] w-full object-cover"
                />
              ) : (
                <div className="flex aspect-[16/9] w-full items-center justify-center text-[11px] text-muted-foreground">
                  No picture yet
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-[11px]"
                disabled={uploadM.isPending}
                onClick={() => fileRef.current?.click()}
              >
                {uploadM.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                )}
                Upload picture
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-[11px]"
                disabled={regenM.isPending}
                onClick={() => regenM.mutate()}
              >
                {regenM.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                )}
                Generate picture
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadM.mutate(f);
                  e.target.value = "";
                }}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              This is the picture shown in the link card on every network.
            </p>
          </div>

          {/* Controls */}
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-surface p-3">
              <Label className="text-[11px] uppercase tracking-wide">Control mode</Label>
              <Select
                value={mode}
                onValueChange={(v) => {
                  setMode(v);
                  modeM.mutate(v);
                }}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CONTROL_LABEL).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-[11px] uppercase tracking-wide">Caption</Label>
              <Textarea
                rows={6}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="The text of the post"
              />
            </div>

            <div>
              <Label className="text-[11px] uppercase tracking-wide">Article link</Label>
              <Input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://mwenendoafrica.business/…"
              />
              {hasX && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  On X the link stays in the post itself.
                </p>
              )}
            </div>

            {hasCommentPlatform && (
              <div className="flex items-center justify-between rounded-xl border border-border bg-surface p-3">
                <div>
                  <p className="text-xs font-semibold">Link in first comment</p>
                  <p className="text-[11px] text-muted-foreground">
                    House rule: Facebook and LinkedIn always carry the full-story link in the first
                    comment.
                  </p>
                </div>
                <Switch checked={linkInComment} onCheckedChange={setLinkInComment} disabled />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button size="sm" disabled={saveM.isPending} onClick={() => saveM.mutate(false)}>
                {saveM.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                Save
              </Button>
              {isLive && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saveM.isPending}
                  onClick={() => saveM.mutate(true)}
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" /> Save and update the live post
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={resetM.isPending}
                onClick={() => resetM.mutate()}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Restore AI version
              </Button>
            </div>
          </div>
        </div>

        {/* Shared post preview */}
        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Shared post preview
          </p>
          <div className="overflow-hidden rounded-md border border-border bg-background">
            {imageUrl ? (
              <img
                src={displayNewsMediaUrl(imageUrl)}
                alt=""
                className="aspect-video w-full bg-muted object-contain"
              />
            ) : null}
            <div className="space-y-2 p-3">
              <p className="whitespace-pre-wrap text-sm leading-relaxed">
                {caption.trim() || <span className="text-muted-foreground">No caption yet.</span>}
              </p>
              {linkUrl ? (
                <a
                  href={linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 break-all text-xs text-primary underline"
                >
                  {linkUrl.replace(/^https?:\/\//, "")}{" "}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : null}
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-[10px] font-semibold uppercase">
                {platforms.join(" · ")}
              </span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
