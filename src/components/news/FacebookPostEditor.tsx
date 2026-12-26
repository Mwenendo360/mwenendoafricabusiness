// Facebook Picture Post Editor — full manual control over the card and the
// caption before anything reaches Publer. The preview is drawn with exactly
// the same code that produces the published PNG, so it is a true WYSIWYG.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Bot,
  Facebook,
  Film,
  Images,
  Loader2,
  RotateCcw,
  Save,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CARD_ASPECTS,
  DEFAULT_CARD_SPEC,
  cardSize,
  drawCard,
  mergeCardSpec,
  type CardAspect,
  type CardSpec,
  CARD_TEMPLATE_VERSION,
} from "@/lib/newsroom/card-canvas";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { MWENENDO_LOGO_URL } from "@/components/brand/MwenendoLogo";
import { InsertImageDialog } from "@/components/media/InsertImageDialog";
import {
  picturePostCaption,
  normaliseSocialCopy,
  hasCompleteSocialLead,
} from "@/lib/newsroom/social-lead";
import { checkPicturePost } from "@/lib/newsroom/picture-checklist";
import { MotionReelPanel, type ReelClipTools } from "./MotionReelPanel";
import { MAX_CLIP_BYTES } from "@/lib/newsroom/card-motion";
import {
  regenerateQueuePhoto,
  resetQueuePostToAi,
  rewriteQueueCaption,
  rewriteQueueCardHeadline,
  suggestQueueCardHeadlines,
  saveQueueCardImage,
  saveQueuePost,
  setQueueControlMode,
  setQueueEditHold,
  type SocialQueueRow,
} from "@/lib/newsroom/social-control.functions";

const CONTROL_LABEL: Record<string, string> = {
  auto: "AUTO — automation publishes, you can edit anytime",
  hybrid: "HYBRID — AI drafts, you approve before it goes out",
  manual: "MANUAL — nothing goes out without you",
};

function initialSpec(row: SocialQueueRow): CardSpec {
  const stored = row.card_spec ? mergeCardSpec(row.card_spec) : null;
  if (stored) {
    // card_spec.photoUrl is the source photograph; image_url is the finished
    // card. Keep them separate so the editor can always draw the photograph
    // and strap together. Legacy rows without a source photograph may still
    // show their finished card unchanged.
    const hasSeparateSource = Boolean(stored.photoUrl && stored.photoUrl !== row.image_url);
    const isComposed = !hasSeparateSource && stored.composed === true && Boolean(row.image_url);
    const photoUrl = hasSeparateSource
      ? stored.photoUrl
      : (row.image_url ?? stored.photoUrl ?? null);
    const headline = stored.headline.trim() || (row.image_text || row.headline || "").trim();
    return {
      ...stored,
      photoUrl,
      headline,
      composed: isComposed,
    };
  }
  // Automated rows store the already-composed card (headline burned in) in
  // image_url, so it is shown as-is. Uploading or regenerating a plain
  // photograph switches the template back on.
  return {
    ...DEFAULT_CARD_SPEC,
    photoUrl: row.image_url,
    headline: (row.image_text || row.headline || "").trim(),
    category: "AFRICA BUSINESS",
    composed: Boolean(row.image_url),
  };
}

export function FacebookPostEditor({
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
  // Show the Facebook copy as the master version. X rows carry their own
  // shorter variant, so opening on rows[0] used to display the wrong caption.
  const row =
    rows.find((r) => String(r.platform).toLowerCase() === "facebook") ??
    rows.find((r) => !["twitter", "x"].includes(String(r.platform).toLowerCase())) ??
    rows[0]!;

  const platforms = rows.map((r) => r.platform);
  // Videos and Picture Posts are separate posts with separate tools: the
  // video maker only opens for a post from the Videos queue.
  const isVideo = row.post_kind === "video";
  const [spec, setSpec] = useState<CardSpec>(() => initialSpec(row));
  const [caption, setCaption] = useState(row.text ?? "");
  const captionIncomplete = !isVideo && !hasCompleteSocialLead(caption);
  const [linkUrl, setLinkUrl] = useState(row.link_url ?? "");
  const [linkInComment, setLinkInComment] = useState(row.link_in_comment !== false);
  const [mode, setMode] = useState<string>(row.control_mode ?? "auto");
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  /** The video's shots, for the Video clip tab. */
  const [clipTools, setClipTools] = useState<ReelClipTools | null>(null);
  const clipFileRef = useRef<HTMLInputElement | null>(null);
  const clipShotRef = useRef(0);
  /** Which picture the loaded image belongs to, and a new picture waiting to be saved once it has loaded. */
  const [imgFor, setImgFor] = useState<string | null>(null);
  const unsavedPhoto = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const saveFn = useServerFn(saveQueuePost);
  const imageFn = useServerFn(saveQueueCardImage);
  const photoFn = useServerFn(regenerateQueuePhoto);
  const modeFn = useServerFn(setQueueControlMode);
  const resetFn = useServerFn(resetQueuePostToAi);
  const rewriteFn = useServerFn(rewriteQueueCardHeadline);
  const suggestFn = useServerFn(suggestQueueCardHeadlines);
  const captionFn = useServerFn(rewriteQueueCaption);

  // The official Mwenendo logo is non-negotiable on every card. Load it with
  // retries and keep a loader handy so saving can wait for it rather than ever
  // exporting an unbranded card.
  const loadLogo = useCallback(
    () =>
      new Promise<HTMLImageElement | null>((resolve) => {
        let attempts = 0;
        const tryLoad = () => {
          const mark = new Image();
          mark.onload = () => {
            setLogo(mark);
            resolve(mark);
          };
          mark.onerror = () => {
            attempts += 1;
            if (attempts < 3) setTimeout(tryLoad, 400 * attempts);
            else resolve(null);
          };
          mark.src = attempts ? `${MWENENDO_LOGO_URL}?r=${attempts}` : MWENENDO_LOGO_URL;
        };
        tryLoad();
      }),
    [],
  );

  useEffect(() => {
    void loadLogo();
  }, [loadLogo]);

  // Editing hold: while this editor is open the post cannot go live, so it can
  // never publish with half-made corrections. Renewed every 5 minutes.
  const holdFn = useServerFn(setQueueEditHold);
  const rowIds = rows.map((r) => r.id).join(",");
  useEffect(() => {
    if (!open || !rowIds) return;
    const ids = rowIds.split(",");
    const hold = () => void holdFn({ data: { ids, hold: true } }).catch(() => {});
    hold();
    const timer = setInterval(hold, 5 * 60_000);
    return () => {
      clearInterval(timer);
      void holdFn({ data: { ids, hold: false } }).catch(() => {});
    };
  }, [open, rowIds, holdFn]);

  useEffect(() => {
    if (!open) return;
    setSpec(initialSpec(row));
    setCaption(row.text ?? "");
    setLinkUrl(row.link_url ?? "");
    setLinkInComment(row.link_in_comment !== false);
    setMode(row.control_mode ?? "auto");
    setOptions([]);
    setAutoOffered(false);
    setAutoEmpty(false);
    autoSuggestedFor.current = null;
  }, [open, row]);

  // Load the photograph for the preview. Storage links are cross-origin: a
  // direct <img> load taints the canvas and makes the export fail, so the
  // bytes are fetched through the same-origin relay and turned into a local
  // blob first. Only if that fails do we fall back to a plain image load,
  // which still shows a preview even though the export may be blocked.
  useEffect(() => {
    // Stored cards carry the canonical mwenendoafrica.business address. On the preview
    // domain that host is not ours, so it is rewritten to the same-origin
    // image path before anything is fetched.
    const url = spec.photoUrl ? displayNewsMediaUrl(spec.photoUrl) : null;
    if (!url) {
      setImg(null);
      setPhotoError(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;

    const load = (src: string, cors: boolean) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        if (cors) image.crossOrigin = "anonymous";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("load failed"));
        image.src = src;
      });

    const run = async () => {
      if (url.startsWith("data:") || url.startsWith("blob:")) {
        try {
          const image = await load(url, false);
          if (!cancelled) {
            setImg(image);
            setPhotoError(null);
          }
        } catch {
          if (!cancelled) {
            setImg(null);
            setPhotoError("The picture could not be loaded. Regenerate it or upload your own.");
          }
        }
        return;
      }
      const sameOrigin = url.startsWith("/");
      const relay = sameOrigin ? url : `/api/public/img-proxy?url=${encodeURIComponent(url)}`;
      // 1. Fetch the bytes same-origin and draw from a blob: never tainted.
      for (const href of [relay, url]) {
        try {
          const res = await fetch(href, { mode: href === url ? "cors" : "same-origin" });
          if (!res.ok) continue;
          const blob = await res.blob();
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          const image = await load(objectUrl, false);
          if (cancelled) return;
          setImg(image);
          setImgFor(spec.photoUrl);
          setPhotoError(null);
          return;
        } catch {
          if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
        }
      }
      // 2. Last resort: plain loads so the preview is never a dark screen.
      for (const attempt of [
        { src: relay, cors: true },
        { src: url, cors: true },
        { src: url, cors: false },
      ]) {
        try {
          const image = await load(attempt.src, attempt.cors);
          if (cancelled) return;
          setImg(image);
          setImgFor(spec.photoUrl);
          setPhotoError(null);
          return;
        } catch {
          /* try the next route */
        }
      }
      if (!cancelled) {
        setImg(null);
        setPhotoError("The picture could not be loaded. Regenerate it or upload your own.");
      }
    };

    void run();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [spec.photoUrl]);

  const { w, h } = useMemo(() => cardSize(spec.aspect), [spec.aspect]);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Never show a card without its headline: when the finished card image is
    // missing or failed to load, draw the branded template instead.
    drawCard(ctx, spec.composed && !img ? { ...spec, composed: false } : spec, img, logo);
  }, [spec, img, logo, w, h]);

  useEffect(() => {
    paint();
  }, [paint]);

  const patch = (p: Partial<CardSpec>) => setSpec((s) => ({ ...s, ...p }));

  const uploadPhoto = async (file: File) => {
    const reader = new FileReader();
    const dataUrl: string = await new Promise((res, rej) => {
      reader.onload = () => res(String(reader.result));
      reader.onerror = () => rej(new Error("Could not read the file"));
      reader.readAsDataURL(file);
    });
    // Store the photograph in media storage and keep only its link on the post,
    // so the queue never has to carry megabytes of image data in every row.
    try {
      const saved = await imageFn({ data: { id: row.id, data_base64: dataUrl } });
      unsavedPhoto.current = saved.url;
      patch({ photoUrl: saved.url, composed: false });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the photograph");
    }
  };

  const regenM = useMutation({
    mutationFn: async () => {
      // The editor rejected the current picture: generate a brand new one
      // (this spends AI credit) and apply it to every network's card.
      return photoFn({ data: { id: row.id, force: true } });
    },
    onSuccess: (r) => {
      // Out of credit or blocked: keep the current picture untouched.
      if (!r.url) {
        toast.warning(r.message);
        return;
      }
      unsavedPhoto.current = r.url;
      patch({ photoUrl: r.url, composed: false });
      toast.success("New photograph generated. Saving it to the post.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Generation failed"),
  });

  const rewriteM = useMutation({
    mutationFn: () => rewriteFn({ data: { id: row.id, draft: spec.headline } }),
    onSuccess: (r) => {
      patch({ headline: r.text, headlineLines: [] });
      toast.success(
        r.ok
          ? r.source === "draft"
            ? "The headline already matches house style"
            : "Headline rewritten to house style"
          : `Best available version. Still check: ${r.issues.join(", ")}`,
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Rewrite failed"),
  });

  // A fresh social lead for the same story, offered on demand. Nothing is
  // saved until the editor saves the post.
  const [previousCaption, setPreviousCaption] = useState<string | null>(null);
  const captionM = useMutation({
    mutationFn: () => captionFn({ data: { id: row.id } }),
    onSuccess: (r) => {
      if (!r.text?.trim()) {
        toast.info("No new lead came back, the current one is kept");
        return;
      }
      setPreviousCaption(caption);
      setCaption(r.text);
      toast.success("Social lead rewritten");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not rewrite the lead"),
  });

  // Suggestions are offered, never imposed: the current line is kept until the
  // editor picks an alternative, and free-form guidance steers the options.
  const [guidance, setGuidance] = useState("");
  const [options, setOptions] = useState<Array<{ text: string; ok: boolean; issues: string[] }>>(
    [],
  );
  const [previousHeadline, setPreviousHeadline] = useState<string | null>(null);
  /** True while the list on screen was offered because the headline failed a check. */
  const [autoOffered, setAutoOffered] = useState(false);
  const autoSuggestedFor = useRef<string | null>(null);
  /** The unasked request came back with no headline that passes the checks. */
  const [autoEmpty, setAutoEmpty] = useState(false);

  // The same house checks the queue runs, on the headline alone, as it is typed.
  const headlineProblems = useMemo(
    () =>
      isVideo
        ? []
        : checkPicturePost({ imageText: spec.headline, text: "Placeholder caption." })
            .checks.filter((c) => c.key !== "image" && !c.pass)
            .map((c) => c.reason ?? c.label),
    [isVideo, spec.headline],
  );
  const headlineFails = headlineProblems.length > 0;

  const suggestM = useMutation({
    mutationFn: (auto?: boolean) =>
      suggestFn({
        data: { id: row.id, draft: spec.headline, guidance: guidance.trim() || undefined },
      }).then((r) => ({ options: r.options ?? [], auto: auto === true })),
    onSuccess: (r) => {
      // Offered unasked: only headlines that pass every check, when there are any.
      const passing = r.options.filter((o) => o.ok);
      setOptions(r.auto && passing.length > 0 ? passing : r.options);
      setAutoOffered(r.auto);
      setAutoEmpty(r.auto && r.options.length === 0);
      if (r.options.length === 0 && !r.auto)
        toast.message("No new alternatives this time. Try a hint below.");
    },
    onError: (e, auto) => {
      if (auto === true) setAutoEmpty(true);
      else toast.error(e instanceof Error ? e.message : "Could not fetch alternatives");
    },
  });

  // A headline that fails a check gets better alternatives without being
  // asked: once per wording, after the editor has stopped typing.
  const suggestNow = suggestM.mutate;
  useEffect(() => {
    if (!open || !headlineFails) return;
    const wording = spec.headline.trim();
    if (autoSuggestedFor.current === wording) return;
    const timer = setTimeout(() => {
      autoSuggestedFor.current = wording;
      setAutoEmpty(false);
      suggestNow(true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [open, headlineFails, spec.headline, suggestNow]);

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
      if (captionIncomplete)
        throw new Error("Write the social lead in complete sentences before saving.");
      if (row.post_kind === "video") {
        const results = await Promise.all(
          rows.map((r) =>
            saveFn({
              data: {
                id: r.id,
                text: caption,
                link_url: linkUrl || null,
                card_spec: spec as unknown as Record<string, unknown>,
                applyLive: false,
              },
            }),
          ),
        );
        return { appliedLive: results.some((r) => r.appliedLive), imageKept: true };
      }
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("Preview not ready");
      // Branding gate: the official logo must be drawable before any export.
      let mark = logo;
      if (!mark) mark = await loadLogo();
      if (!mark) {
        throw new Error(
          "The Mwenendo logo could not be loaded, so the card cannot be saved. Check your connection and try again.",
        );
      }
      // Repaint with the logo guaranteed present before exporting.
      const { w: cw, h: ch } = cardSize(spec.aspect);
      canvas.width = cw;
      canvas.height = ch;
      const cctx = canvas.getContext("2d");
      if (cctx) drawCard(cctx, spec, img, mark);
      // Never export a card whose photo failed to load: the canvas would be a
      // solid dark fill and saving would overwrite the post with a black image.
      // When the post already has a published image, keep it and save the
      // other edits instead of locking the whole editor.
      if (spec.photoUrl && !img && !row.image_url) {
        throw new Error(
          "The picture could not be loaded. Regenerate it or upload your own before saving.",
        );
      }
      let imageUrl: string | null = row.image_url;
      let imageKept = false;
      try {
        const dataUrl = canvas.toDataURL("image/png");
        const up = await imageFn({ data: { id: row.id, data_base64: dataUrl } });
        imageUrl = up.url;
      } catch (e) {
        if (e instanceof Error && e.message.includes("could not be loaded")) throw e;
        // A picture pulled straight from another site cannot always be turned
        // into a file. That must never lock the editor: keep the existing
        // image and save everything else, so text, design and link edits are
        // never blocked.
        if (row.image_url) {
          imageKept = true;
        } else {
          const blocked =
            (e instanceof DOMException && e.name === "SecurityError") ||
            (e instanceof Error && /tainted|insecure|SecurityError/i.test(e.message));
          throw new Error(
            blocked
              ? "This picture is locked by the site it came from, so the card cannot be saved. Upload the photo from your device, or generate a new one, and try again."
              : e instanceof Error && e.message
                ? e.message
                : "Could not export the card. Re-upload the photo and try again.",
          );
        }
      }
      // The same card, caption and link go to every network; only the
      // link-in-comment rule stays platform specific.
      const results = await Promise.all(
        rows.map((r) =>
          saveFn({
            data: {
              id: r.id,
              text: caption,
              link_url: linkUrl || null,
              link_in_comment: /^(twitter|x)$/i.test(r.platform ?? "")
                ? false
                : /^(facebook|linkedin)$/i.test(r.platform ?? "")
                  ? true // house rule: Facebook/LinkedIn never post without the link comment
                  : linkInComment,
              image_url: imageUrl,
              image_text: spec.headline.slice(0, 240) || null,
              // image_url now holds the exported finished card, while
              // photoUrl continues to point at the clean source photograph.
              card_spec: {
                ...spec,
                composed: true,
                templateVersion: CARD_TEMPLATE_VERSION,
              } as unknown as Record<string, unknown>,
              applyLive,
            },
          }),
        ),
      );
      return { appliedLive: results.some((r) => r.appliedLive), imageKept };
    },
    onSuccess: (r) => {
      if (r.imageKept) {
        toast.success(
          r.appliedLive
            ? "Edits saved and pushed live. The existing picture was kept because it could not be re-exported here."
            : "Edits saved. The existing picture was kept because it could not be re-exported here.",
        );
      } else {
        toast.success(r.appliedLive ? "Saved and pushed to the live post" : "Post saved");
      }
      onSaved();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  // A new picture is saved to the post as soon as it has loaded, so it is
  // still there after the editor closes and stays until another replaces it.
  useEffect(() => {
    if (!unsavedPhoto.current || !img || imgFor !== unsavedPhoto.current || saveM.isPending) return;
    unsavedPhoto.current = null;
    saveM.mutate(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, imgFor, saveM.isPending]);

  const isLive = rows.some((r) => r.permalink);
  const previewW = 340;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            {isVideo ? <Film className="h-4 w-4" /> : <Facebook className="h-4 w-4" />}{" "}
            {isVideo ? "Video Editor" : "Picture Post Editor"}
            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] uppercase tracking-wide">
              {platforms.join(" · ")}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-5 lg:grid-cols-[auto_1fr]">
          {/* Live preview */}
          <div className="space-y-3">
            {/* The still card belongs to Picture Posts: a video shows its slides instead. */}
            <div className={isVideo ? "hidden" : "space-y-3"}>
              <div
                className="overflow-hidden rounded-xl border border-border bg-black shadow-soft"
                style={{ width: previewW }}
              >
                <canvas
                  ref={canvasRef}
                  style={{ width: previewW, height: (previewW * h) / w, display: "block" }}
                />
              </div>
              {photoError ? (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
                  {photoError}
                </p>
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                This preview is the published image, pixel for pixel ({w}×{h}).
              </p>
            </div>
            {isVideo ? (
              <MotionReelPanel
                spec={spec}
                photo={img}
                logo={logo}
                previewW={previewW}
                rowIds={rows.map((r) => r.id)}
                rowId={row.id}
                onSlides={(reelSlides) => patch({ reelSlides })}
                onSpec={(part) => patch(part)}
                onPhotos={(reelPhotos) => patch({ reelPhotos })}
                onClips={(reelClips) => patch({ reelClips })}
                onClipTools={setClipTools}
              />
            ) : null}
            <div className="rounded-xl border border-border bg-surface p-3 text-[12px]">
              <p className="mb-1 font-semibold">Caption preview</p>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {caption || "No caption yet."}
                {linkUrl && !linkInComment ? `\n${linkUrl}` : ""}
                {linkUrl && linkInComment ? "\nFull story in comments." : ""}
              </p>
              {linkUrl && linkInComment ? (
                <div className="mt-2 rounded-lg border border-dashed border-border p-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    First comment
                  </p>
                  <p className="text-[12px] text-muted-foreground">Full story: {linkUrl}</p>
                </div>
              ) : null}
            </div>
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
              <p className="mt-2 text-[11px] text-muted-foreground">
                The mode only changes what automation does. Every element of this post stays
                editable in automatic, hybrid and manual alike.
              </p>
              {(row.locked_fields ?? []).length > 0 && (
                <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
                  Admin controlled: {(row.locked_fields ?? []).join(", ")}. Automation will not
                  overwrite these.
                </p>
              )}
            </div>

            <Tabs defaultValue="text">
              <TabsList className={isVideo ? "grid w-full grid-cols-5" : "grid w-full grid-cols-4"}>
                <TabsTrigger value="text">Text</TabsTrigger>
                <TabsTrigger value="image">Image</TabsTrigger>
                {isVideo ? <TabsTrigger value="clip">Video clip</TabsTrigger> : null}
                <TabsTrigger value="design">Design</TabsTrigger>
                <TabsTrigger value="link">Link</TabsTrigger>
              </TabsList>

              <TabsContent value="text" className="space-y-3 pt-3">
                {isVideo ? null : (
                  <>
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-[11px] uppercase tracking-wide">
                          Headline on the card
                        </Label>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-[11px]"
                            disabled={suggestM.isPending}
                            onClick={() => suggestM.mutate(false)}
                          >
                            {suggestM.isPending ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            Suggest alternatives
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-[11px]"
                            disabled={rewriteM.isPending}
                            onClick={() => rewriteM.mutate()}
                          >
                            {rewriteM.isPending ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            Tidy to style
                          </Button>
                        </div>
                      </div>
                      <Textarea
                        rows={3}
                        value={spec.headline}
                        onChange={(e) => patch({ headline: e.target.value })}
                        placeholder="Headline burned into the picture"
                      />
                      {headlineFails ? (
                        <p
                          role="status"
                          className="mt-1.5 text-[11px] leading-snug text-destructive"
                        >
                          Fails the house checks: {headlineProblems.join("; ")}.{" "}
                          {suggestM.isPending
                            ? "Finding better headlines…"
                            : autoEmpty
                              ? "No headline that passes every check came back this time. Add a hint below and press Suggest alternatives."
                              : options.length > 0
                                ? "Better headlines are suggested below."
                                : "Better headlines will be suggested shortly."}
                        </p>
                      ) : spec.headline.trim() ? (
                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                          Passes the house checks.
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Input
                          className="h-8 flex-1 text-[12px]"
                          value={guidance}
                          onChange={(e) => setGuidance(e.target.value)}
                          placeholder="Optional hint: sharper, lead on the number, name the minister…"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              suggestM.mutate(false);
                            }
                          }}
                        />
                        {previousHeadline !== null && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-[11px]"
                            onClick={() => {
                              patch({ headline: previousHeadline, headlineLines: [] });
                              setPreviousHeadline(null);
                            }}
                          >
                            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Undo
                          </Button>
                        )}
                      </div>
                      {options.length > 0 && autoOffered && (
                        <p className="mt-2 text-[11px] font-medium">
                          Suggested because the headline failed a check
                        </p>
                      )}
                      {options.length > 0 && (
                        <ul className="mt-2 space-y-1.5">
                          {options.map((o) => (
                            <li
                              key={o.text}
                              className="flex items-start justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-2"
                            >
                              <div className="min-w-0">
                                <p className="text-[12px] leading-snug">{o.text}</p>
                                {o.ok ? (
                                  <p className="mt-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                                    Passes the house checklist
                                  </p>
                                ) : (
                                  <p className="mt-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                                    Check:{" "}
                                    {[
                                      ...o.issues,
                                      ...((o as { problems?: string[] }).problems ?? []),
                                    ].join("; ")}
                                  </p>
                                )}
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 shrink-0 px-2 text-[11px]"
                                onClick={() => {
                                  setPreviousHeadline(spec.headline);
                                  patch({ headline: o.text, headlineLines: [] });
                                }}
                              >
                                Use
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px] uppercase tracking-wide">
                      Country on the card
                    </Label>
                    <Input
                      value={spec.country ?? ""}
                      onChange={(e) => patch({ country: e.target.value || null })}
                      placeholder="e.g. Ghana"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] uppercase tracking-wide">Date on the card</Label>
                    <Input
                      value={spec.publishedDate ?? ""}
                      onChange={(e) => patch({ publishedDate: e.target.value || null })}
                      placeholder="e.g. 2 Oct 2026"
                    />
                  </div>
                </div>

                {isVideo ? null : (
                  <>
                    <div>
                      <Label className="text-[11px] uppercase tracking-wide">
                        Manual line breaks (one line per row, blank = auto)
                      </Label>
                      <Textarea
                        rows={3}
                        value={spec.headlineLines.join("\n")}
                        onChange={(e) =>
                          patch({
                            headlineLines: e.target.value.split("\n").filter((l) => l.length > 0),
                          })
                        }
                      />
                    </div>
                    <div>
                      <Label className="text-[11px] uppercase tracking-wide">
                        Explainer under the headline (optional, two lines at most)
                      </Label>
                      <Input
                        value={spec.context ?? ""}
                        onChange={(e) => patch({ context: e.target.value || null })}
                      />
                    </div>
                  </>
                )}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-[11px] uppercase tracking-wide">
                      Social lead / caption
                    </Label>
                    <div className="flex items-center gap-1">
                      {previousCaption !== null && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => {
                            setCaption(previousCaption);
                            setPreviousCaption(null);
                          }}
                        >
                          <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Undo
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        disabled={captionM.isPending}
                        onClick={() => captionM.mutate()}
                      >
                        {captionM.isPending ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        Regenerate lead
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    aria-label="Social lead / caption"
                    rows={5}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    onBlur={() => setCaption(normaliseSocialCopy(caption))}
                  />
                  {captionIncomplete && (
                    <p role="alert" className="mt-1 text-xs text-destructive">
                      Write the social lead in complete sentences before saving. Keep facts and
                      attribution in the lead.
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    House spelling and punctuation are tidied automatically; the lead and photo
                    credit follow the Picture Post format on save.
                  </p>
                </div>
              </TabsContent>

              <TabsContent value="image" className="space-y-3 pt-3">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                    <Upload className="mr-1.5 h-3.5 w-3.5" /> Upload / replace
                  </Button>
                  <InsertImageDialog
                    trigger={
                      <Button size="sm" variant="outline">
                        <Images className="mr-1.5 h-3.5 w-3.5" /> From gallery
                      </Button>
                    }
                    onInsert={(picture) => {
                      unsavedPhoto.current = picture.url;
                      patch({
                        photoUrl: picture.url,
                        composed: false,
                        photo: { offsetX: 0, offsetY: 0, zoom: 1 },
                        imageType: picture.type ?? "photo",
                        photoCredit: picture.credit ?? null,
                        photoCaption: picture.caption ?? null,
                        photoAlt: picture.alt,
                      });
                      setCaption((text) =>
                        picturePostCaption(row.platform, text, {
                          photoCredit: picture.credit ?? null,
                          imageType: picture.type ?? "photo",
                        }),
                      );
                      toast.success("Gallery picture selected. Saving it to the post.");
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={regenM.isPending}
                    onClick={() => regenM.mutate()}
                  >
                    {regenM.isPending ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Generate new picture (uses AI credit)
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadPhoto(f);
                      e.target.value = "";
                    }}
                  />
                </div>
                <LabeledSlider
                  label={`Zoom ${spec.photo.zoom.toFixed(2)}×`}
                  min={0.5}
                  max={3}
                  step={0.01}
                  value={spec.photo.zoom}
                  onChange={(v) => patch({ photo: { ...spec.photo, zoom: v } })}
                />
                <LabeledSlider
                  label={`Horizontal position ${spec.photo.offsetX}px`}
                  min={-600}
                  max={600}
                  step={2}
                  value={spec.photo.offsetX}
                  onChange={(v) => patch({ photo: { ...spec.photo, offsetX: v } })}
                />
                <LabeledSlider
                  label={`Vertical position ${spec.photo.offsetY}px`}
                  min={-600}
                  max={600}
                  step={2}
                  value={spec.photo.offsetY}
                  onChange={(v) => patch({ photo: { ...spec.photo, offsetY: v } })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => patch({ photo: { offsetX: 0, offsetY: 0, zoom: 1 } })}
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reset framing
                </Button>
              </TabsContent>

              {isVideo ? (
                <TabsContent value="clip" className="space-y-3 pt-3">
                  <p className="text-[12px] text-muted-foreground">
                    Upload your own footage for any shot. A clip takes the place of that shot's
                    picture, plays without its own sound under the template, and repeats if it is
                    shorter than its scene.
                  </p>
                  <div className="space-y-2">
                    {(clipTools?.shots ?? []).map((hasClip, shot) => (
                      <div
                        key={shot}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border p-2"
                      >
                        <p className="min-w-0 truncate text-[12px]">
                          <span className="font-semibold">Shot {shot + 1}</span>
                          <span className="text-muted-foreground">
                            {hasClip
                              ? ": video clip in place"
                              : shot === 0
                                ? ": main picture"
                                : ": picture or empty"}
                          </span>
                        </p>
                        <div className="flex shrink-0 gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={clipTools?.busy}
                            aria-label={`Upload video clip for shot ${shot + 1}`}
                            onClick={() => {
                              clipShotRef.current = shot;
                              clipFileRef.current?.click();
                            }}
                          >
                            {clipTools?.busy ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Upload className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            {hasClip ? "Replace clip" : "Upload clip"}
                          </Button>
                          {hasClip ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={clipTools?.busy}
                              aria-label={`Remove video clip from shot ${shot + 1}`}
                              onClick={() => clipTools?.remove(shot)}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <input
                    ref={clipFileRef}
                    type="file"
                    className="hidden"
                    aria-label="Upload video clip"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) clipTools?.upload(clipShotRef.current, f);
                      e.target.value = "";
                    }}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Clips up to {Math.round(MAX_CLIP_BYTES / 1024 / 1024)} MB must be playable in
                    your browser; there is no minimum resolution.
                  </p>
                </TabsContent>
              ) : null}

              <TabsContent value="design" className="space-y-3 pt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label className="text-[11px] uppercase tracking-wide">Category label</Label>
                    <Input
                      value={spec.category}
                      onChange={(e) => patch({ category: e.target.value.toUpperCase() })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] uppercase tracking-wide">Dimensions</Label>
                    <Select
                      value={spec.aspect}
                      onValueChange={(v) => patch({ aspect: v as CardAspect })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CARD_ASPECTS.map((a) => (
                          <SelectItem key={a.value} value={a.value}>
                            {a.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-border p-2">
                  <Label className="text-xs">Breaking treatment</Label>
                  <Switch checked={spec.breaking} onCheckedChange={(v) => patch({ breaking: v })} />
                </div>
                {/* Headline size is a fixed house invariant (64px); no slider. */}
                <LabeledSlider
                  label={`Side margin ${spec.margin}px`}
                  min={24}
                  max={140}
                  step={2}
                  value={spec.margin}
                  onChange={(v) => patch({ margin: v })}
                />
                <div className="flex items-center justify-between rounded-lg border border-border p-2">
                  <Label className="text-xs">Centre the headline</Label>
                  <Switch
                    checked={spec.headlineAlign === "center"}
                    onCheckedChange={(v) => patch({ headlineAlign: v ? "center" : "left" })}
                  />
                </div>
                <div className="rounded-lg border border-border p-2">
                  <Label className="text-xs">Mwenendo red foot ribbon</Label>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Always carries Mwenendo | mwenendoafrica.business.
                  </p>
                </div>
                <LabeledSlider
                  label={`Ribbon height ${spec.ribbon.height}px`}
                  min={64}
                  max={180}
                  step={2}
                  value={spec.ribbon.height}
                  onChange={(v) => patch({ ribbon: { ...spec.ribbon, height: v } })}
                />
                <div className="flex items-center gap-3">
                  <Label className="text-xs">Accent stripe</Label>
                  <input
                    type="color"
                    value={spec.accentColor}
                    onChange={(e) => patch({ accentColor: e.target.value })}
                    className="h-8 w-14 rounded border border-border bg-transparent"
                  />
                </div>
              </TabsContent>

              <TabsContent value="link" className="space-y-3 pt-3">
                <div>
                  <Label className="text-[11px] uppercase tracking-wide">
                    Article URL (leave empty to remove)
                  </Label>
                  <Input
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://"
                  />
                </div>
                {/^(twitter|x)$/i.test(row.platform ?? "") ? (
                  <div className="rounded-lg border border-border p-2.5">
                    <p className="text-[12px] font-medium">Article link in the post</p>
                    <p className="text-[11px] text-muted-foreground">
                      X has no first comment, so the article link is published at the end of the
                      post itself. Facebook and LinkedIn posts carry it as the first comment
                      instead.
                    </p>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-2.5">
                    <div>
                      <p className="text-[12px] font-medium">Post link as first comment</p>
                      <p className="text-[11px] text-muted-foreground">
                        The caption stays clean and ends with "Full story in comments." The article
                        link is published as the first comment/reply instead.
                      </p>
                    </div>
                    <Switch
                      checked={
                        /^(facebook|linkedin)$/i.test(row.platform ?? "") ? true : linkInComment
                      }
                      disabled={/^(facebook|linkedin)$/i.test(row.platform ?? "")}
                      onCheckedChange={setLinkInComment}
                    />
                  </div>
                )}
                {linkUrl && linkInComment ? (
                  <div className="rounded-lg border border-dashed border-border p-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      First comment preview
                    </p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      Full story: {linkUrl}
                    </p>
                  </div>
                ) : null}
                <p className="text-[11px] text-muted-foreground">
                  When off, the link is appended to the caption on delivery. First comments are
                  supported on Facebook, X, Threads and LinkedIn; on other networks the link stays
                  in the caption.
                </p>
              </TabsContent>
            </Tabs>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button
                size="sm"
                disabled={saveM.isPending || captionIncomplete}
                onClick={() => saveM.mutate(false)}
              >
                {saveM.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                {isVideo ? "Save video post" : "Save post"}
              </Button>
              {isLive && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saveM.isPending || captionIncomplete}
                  onClick={() => saveM.mutate(true)}
                >
                  <Wand2 className="mr-1.5 h-3.5 w-3.5" /> Save and update live post
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={resetM.isPending || !row.ai_snapshot}
                onClick={() => resetM.mutate()}
              >
                <Bot className="mr-1.5 h-3.5 w-3.5" /> Reset to AI version
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function LabeledSlider({
  label,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <Label className="text-[11px] uppercase tracking-wide">{label}</Label>
      <Slider
        className="mt-2"
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(v) => onChange(v[0] ?? value)}
      />
    </div>
  );
}
