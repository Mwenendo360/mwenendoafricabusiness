import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Image as ImageIcon,
  Sparkles,
  Upload,
  Link as LinkIcon,
  Trash2,
  Video,
  Loader2,
  Wand2,
  LayoutGrid,
  Images,
  Check,
} from "lucide-react";
import {
  generateStoryCover,
  uploadStoryMedia,
  setStoryCoverFromUrl,
  clearStoryCover,
} from "@/lib/news-stories.functions";
import { generateStoryCoverCaption } from "@/lib/story-cover-caption.functions";
import {
  uploadPostPhoto,
  captionPostImage,
  listNewsGallery,
  deleteNewsGalleryItem,
  updateNewsGalleryMeta,
} from "@/lib/news-post-media.functions";
import { CollageEditor } from "@/components/news/CollageEditor";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

type Props = {
  storyId: string;
  coverImageUrl: string | null;
  coverVideoUrl: string | null;
  coverAlt: string | null;
  coverCredit: string | null;
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^;]+;base64,/, ""));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export function CoverMediaPanel({
  storyId,
  coverImageUrl,
  coverVideoUrl,
  coverAlt,
  coverCredit,
}: Props) {
  const qc = useQueryClient();
  const genFn = useServerFn(generateStoryCover);
  const upFn = useServerFn(uploadStoryMedia);
  const urlFn = useServerFn(setStoryCoverFromUrl);
  const clearFn = useServerFn(clearStoryCover);
  const captionFn = useServerFn(generateStoryCoverCaption);

  const photoFn = useServerFn(uploadPostPhoto);
  const photoCaptionFn = useServerFn(captionPostImage);
  const galleryFn = useServerFn(listNewsGallery);
  const galleryDeleteFn = useServerFn(deleteNewsGalleryItem);
  const galleryMetaFn = useServerFn(updateNewsGalleryMeta);

  const [tab, setTab] = useState<"ai" | "upload" | "url" | "collage" | "gallery">("ai");
  const [photos, setPhotos] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const photoInput = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState("");
  const [extUrl, setExtUrl] = useState("");
  const [extKind, setExtKind] = useState<"image" | "video">("image");
  const [alt, setAlt] = useState(coverAlt ?? "");
  const [credit, setCredit] = useState(coverCredit ?? "");
  const imgInput = useRef<HTMLInputElement>(null);
  const vidInput = useRef<HTMLInputElement>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["news-story", storyId] });

  const genM = useMutation({
    mutationFn: () => genFn({ data: { id: storyId, prompt: prompt || undefined } }),
    onSuccess: () => {
      invalidate();
      toast.success("Cover image generated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const upM = useMutation({
    mutationFn: async (vars: { file: File; kind: "image" | "video" }) => {
      const data_base64 = await fileToBase64(vars.file);
      return upFn({
        data: {
          id: storyId,
          kind: vars.kind,
          content_type: vars.file.type || (vars.kind === "image" ? "image/png" : "video/mp4"),
          data_base64,
          alt: alt || undefined,
          credit: credit || undefined,
        },
      });
    },
    onSuccess: () => {
      invalidate();
      toast.success("Uploaded");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Upload failed"),
  });

  const urlM = useMutation({
    mutationFn: () =>
      urlFn({
        data: {
          id: storyId,
          kind: extKind,
          url: extUrl,
          alt: alt || undefined,
          credit: credit || undefined,
        },
      }),
    onSuccess: () => {
      invalidate();
      toast.success("Cover set");
      setExtUrl("");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const clearM = useMutation({
    mutationFn: () => clearFn({ data: { id: storyId } }),
    onSuccess: () => {
      invalidate();
      toast.success("Cover removed");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const captionM = useMutation({
    mutationFn: () => captionFn({ data: { id: storyId } }),
    onSuccess: (r) => {
      setAlt(r.caption);
      invalidate();
      toast.success("Caption generated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to generate caption"),
  });

  const galleryQ = useQuery({
    queryKey: ["news-media-gallery"],
    queryFn: () => galleryFn({ data: { limit: 60 } }),
    enabled: tab === "gallery",
  });

  const photoM = useMutation({
    mutationFn: async (files: File[]) => {
      const urls: string[] = [];
      for (const f of files) {
        const data_base64 = await fileToBase64(f);
        const r = await photoFn({
          data: {
            id: storyId,
            content_type: f.type || "image/png",
            data_base64,
            subject_name: subject,
            photo_credit: credit,
          },
        });
        urls.push(r.url);
      }
      return urls;
    },
    onSuccess: (urls) => {
      setPhotos((p) => [...urls, ...p]);
      qc.invalidateQueries({ queryKey: ["news-media-gallery"] });
      toast.success(
        urls.length > 1
          ? `${urls.length} photos saved to your gallery`
          : "Photo saved to your gallery",
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Upload failed"),
  });

  const useAsCoverM = useMutation({
    mutationFn: (v: { url: string; alt?: string; credit?: string }) =>
      urlFn({
        data: {
          id: storyId,
          kind: "image",
          url: v.url,
          alt: v.alt || alt || undefined,
          credit: v.credit || credit || undefined,
        },
      }),
    onSuccess: () => {
      invalidate();
      toast.success("Cover set");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const photoCaptionM = useMutation({
    mutationFn: (url: string) => photoCaptionFn({ data: { id: storyId, image_url: url } }),
    onSuccess: (r) => {
      setAlt(r.caption);
      toast.success("Caption written");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Caption failed"),
  });

  const galleryDeleteM = useMutation({
    mutationFn: (id: string) => galleryDeleteFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["news-media-gallery"] });
      toast.success("Removed from gallery");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove image"),
  });

  const galleryMetaM = useMutation({
    mutationFn: (v: { id: string; subject_name: string; photo_credit: string }) =>
      galleryMetaFn({ data: v }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["news-media-gallery"] });
      toast.success("Photo details saved");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save details"),
  });

  const hasCover = !!(coverImageUrl || coverVideoUrl);
  const busy = genM.isPending || upM.isPending || urlM.isPending || photoM.isPending;

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-soft space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold flex items-center gap-1.5">
          <ImageIcon className="h-3.5 w-3.5" /> Cover media
        </h3>
        {!hasCover && <span className="text-[10px] font-medium text-destructive">Required</span>}
      </div>

      {hasCover ? (
        <div className="space-y-2">
          <div className="overflow-hidden rounded-lg border border-border bg-background">
            {coverVideoUrl ? (
              <video
                src={displayNewsMediaUrl(coverVideoUrl)}
                controls
                className="w-full aspect-video object-cover bg-black"
              />
            ) : (
              <img
                src={displayNewsMediaUrl(coverImageUrl!)}
                alt={coverAlt ?? ""}
                className="w-full aspect-video object-contain"
              />
            )}
          </div>
          <div className="grid gap-1.5">
            <div className="flex items-start gap-1">
              <textarea
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
                placeholder="Caption / alt text (describes the photo, SEO-friendly)"
                rows={2}
                className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
              />
              <button
                onClick={() => captionM.mutate()}
                disabled={captionM.isPending || !coverImageUrl}
                title="Generate SEO caption with AI"
                className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-1.5 py-1 text-[10px] font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
              >
                {captionM.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Wand2 className="h-3 w-3" />
                )}
                AI
              </button>
            </div>
            <input
              value={credit}
              onChange={(e) => setCredit(e.target.value)}
              placeholder="Credit / source"
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
            <button
              onClick={() => urlM.mutate()}
              disabled={busy || (!coverImageUrl && !coverVideoUrl)}
              className="text-[11px] text-primary hover:underline disabled:opacity-50"
            >
              {/* Save alt/credit by re-applying current URL */}
              {urlM.isPending ? "Saving…" : null}
            </button>
          </div>
          <button
            onClick={() => clearM.mutate()}
            disabled={clearM.isPending}
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3 w-3" /> Remove
          </button>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          Every article needs a cover image or video. Generate one with AI, upload a file, build a
          collage from real photos, reuse your gallery, or paste a URL.
        </p>
      )}

      <div className="flex flex-wrap gap-1 border-b border-border pt-1">
        {[
          { k: "ai" as const, label: "AI", icon: Sparkles },
          { k: "upload" as const, label: "Upload", icon: Upload },
          { k: "collage" as const, label: "Collage", icon: LayoutGrid },
          { k: "gallery" as const, label: "Gallery", icon: Images },
          { k: "url" as const, label: "URL", icon: LinkIcon },
        ].map((t) => (
          <button
            key={t.k}
            onClick={() => setTab(t.k)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border-b-2 -mb-px ${tab === t.k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            <t.icon className="h-3 w-3" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "ai" && (
        <div className="space-y-2">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={2}
            placeholder="Optional: describe the image. Defaults to the headline."
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">1600 × 900</span>
            <button
              onClick={() => genM.mutate()}
              disabled={busy}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-md bg-primary px-2 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {genM.isPending ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Generating…
                </>
              ) : (
                <>
                  <Sparkles className="h-3 w-3" /> Generate cover
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {tab === "upload" && (
        <div className="space-y-2">
          <input
            ref={imgInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upM.mutate({ file: f, kind: "image" });
              e.target.value = "";
            }}
          />
          <input
            ref={vidInput}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upM.mutate({ file: f, kind: "video" });
              e.target.value = "";
            }}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => imgInput.current?.click()}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-surface px-2 py-1.5 text-xs font-medium hover:bg-card disabled:opacity-50"
            >
              <ImageIcon className="h-3 w-3" /> Image
            </button>
            <button
              onClick={() => vidInput.current?.click()}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-surface px-2 py-1.5 text-xs font-medium hover:bg-card disabled:opacity-50"
            >
              <Video className="h-3 w-3" /> Video
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground">Image ≤ 10MB · Video ≤ 50MB</p>
          {upM.isPending && (
            <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" /> Uploading…
            </p>
          )}
        </div>
      )}

      {tab === "collage" && (
        <div className="space-y-2">
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const f = Array.from(e.target.files ?? []);
              if (f.length) photoM.mutate(f);
              e.target.value = "";
            }}
          />
          <div className="grid gap-1.5">
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={160}
              placeholder="Subject name (who or what is pictured)"
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
            <input
              value={credit}
              onChange={(e) => setCredit(e.target.value)}
              maxLength={160}
              placeholder="Photo credit"
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
          </div>
          <button
            onClick={() => photoInput.current?.click()}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-1 rounded-md border border-border bg-surface px-2 py-1.5 text-xs font-medium hover:bg-card disabled:opacity-50"
          >
            {photoM.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Upload className="h-3 w-3" />
            )}{" "}
            Add real photos
          </button>
          <p className="text-[10px] text-muted-foreground">
            Choose one strong photograph. Add a verified data panel below only when the article
            contains meaningful figures.
          </p>
          {photos.length > 0 && (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                {photos.map((url) => {
                  return (
                    <div key={url} className="space-y-1">
                      <div className="relative block w-full overflow-hidden rounded-md border border-border">
                        <img
                          src={url}
                          alt="Selected photo"
                          className="aspect-square w-full object-cover"
                        />
                      </div>
                      <div className="flex gap-1">
                        <button
                          onClick={() => useAsCoverM.mutate({ url })}
                          disabled={busy}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded border border-border px-1 py-0.5 text-[10px] hover:bg-card disabled:opacity-50"
                        >
                          <Check className="h-2.5 w-2.5" /> Cover
                        </button>
                        <button
                          onClick={() => photoCaptionM.mutate(url)}
                          disabled={photoCaptionM.isPending}
                          className="inline-flex items-center justify-center rounded border border-border px-1 py-0.5 text-[10px] hover:bg-card disabled:opacity-50"
                          title="Write caption with AI"
                        >
                          <Wand2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          <CollageEditor
            id={storyId}
            pool={
              coverImageUrl ? [coverImageUrl, ...photos.filter((p) => p !== coverImageUrl)] : photos
            }
            defaultTitle={alt}
            onComposed={(url) => {
              setPhotos((p) => (p.includes(url) ? p : [url, ...p]));
              useAsCoverM.mutate({ url });
            }}
            applyLabel="Use as cover"
          />
        </div>
      )}

      {tab === "gallery" && (
        <div className="space-y-2">
          {galleryQ.isLoading && (
            <p className="text-[11px] text-muted-foreground">Loading gallery…</p>
          )}
          {!galleryQ.isLoading && (galleryQ.data?.items.length ?? 0) === 0 && (
            <p className="text-[11px] text-muted-foreground">
              Nothing saved yet. Uploads and collages appear here automatically.
            </p>
          )}
          <div className="grid max-h-[320px] grid-cols-3 gap-2 overflow-y-auto pr-1">
            {(galleryQ.data?.items ?? []).map((it) => (
              <div key={it.id} className="space-y-1">
                <img
                  src={it.url}
                  alt={it.caption || "Saved gallery image"}
                  loading="lazy"
                  className="aspect-square w-full rounded-md border border-border object-cover"
                />
                <input
                  defaultValue={it.subject_name}
                  maxLength={160}
                  placeholder="Subject"
                  className="w-full rounded border border-border bg-background px-1 py-0.5 text-[10px]"
                  onBlur={(e) => {
                    if (e.target.value !== it.subject_name)
                      galleryMetaM.mutate({
                        id: it.id,
                        subject_name: e.target.value,
                        photo_credit: it.photo_credit,
                      });
                  }}
                />
                <input
                  defaultValue={it.photo_credit}
                  maxLength={160}
                  placeholder="Credit"
                  className="w-full rounded border border-border bg-background px-1 py-0.5 text-[10px]"
                  onBlur={(e) => {
                    if (e.target.value !== it.photo_credit)
                      galleryMetaM.mutate({
                        id: it.id,
                        subject_name: it.subject_name,
                        photo_credit: e.target.value,
                      });
                  }}
                />
                <div className="flex gap-1">
                  <button
                    onClick={() => {
                      setAlt(it.caption || alt);
                      useAsCoverM.mutate({ url: it.url, alt: it.caption, credit: it.photo_credit });
                    }}
                    disabled={busy}
                    className="flex-1 rounded border border-border px-1 py-0.5 text-[10px] hover:bg-card disabled:opacity-50"
                  >
                    Cover
                  </button>
                  <button
                    onClick={() => {
                      setPhotos((p) => (p.includes(it.url) ? p : [it.url, ...p]));
                      setTab("collage");
                      toast.success("Added to the collage pool");
                    }}
                    className="flex-1 rounded border border-border px-1 py-0.5 text-[10px] hover:bg-card"
                  >
                    Collage
                  </button>
                  <button
                    onClick={() => galleryDeleteM.mutate(it.id)}
                    disabled={galleryDeleteM.isPending}
                    className="rounded border border-border px-1 py-0.5 text-[10px] hover:bg-card disabled:opacity-50"
                    title="Delete"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "url" && (
        <div className="space-y-2">
          <div className="flex gap-1.5">
            <select
              value={extKind}
              onChange={(e) => setExtKind(e.target.value as any)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs"
            >
              <option value="image">Image</option>
              <option value="video">Video</option>
            </select>
            <input
              value={extUrl}
              onChange={(e) => setExtUrl(e.target.value)}
              placeholder="https://…"
              className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
          </div>
          <button
            onClick={() => urlM.mutate()}
            disabled={busy || !extUrl.trim()}
            className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs font-medium hover:bg-card disabled:opacity-50"
          >
            {urlM.isPending ? "Saving…" : "Use this URL"}
          </button>
        </div>
      )}
    </div>
  );
}
