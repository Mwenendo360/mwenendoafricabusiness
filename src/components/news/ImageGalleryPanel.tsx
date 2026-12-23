import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Ban, ImageOff, Loader2, RefreshCw, RotateCcw, Save, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import {
  deleteCmsGalleryImage,
  listCmsGallery,
  suggestGalleryImageMeta,
  updateCmsGalleryImage,
  type GalleryImage,
} from "@/lib/image-gallery.functions";

type Show = "active" | "retired" | "all";

function formatGalleryDate(value: string): string {
  if (!value) return "Unknown date";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Unknown date" : parsed.toLocaleDateString("en-GB");
}

export function ImageGalleryPanel() {
  const [show, setShow] = useState<Show>("active");
  const [tab, setTab] = useState<"asset" | "upload">("asset");
  const [tabTouched, setTabTouched] = useState(false);
  const list = useServerFn(listCmsGallery);
  const q = useQuery({ queryKey: ["cms-gallery", show], queryFn: () => list({ data: { show } }) });
  const all = q.data?.items ?? [];
  const items = all.filter((i) => i.table === tab);
  const count = (t: "asset" | "upload") => all.filter((i) => i.table === t).length;

  useEffect(() => {
    if (tabTouched || q.isLoading || !q.data) return;
    if (count(tab) === 0) {
      const other: "asset" | "upload" = tab === "asset" ? "upload" : "asset";
      if (count(other) > 0) setTab(other);
    }
  }, [q.data, q.isLoading, tab, tabTouched]);

  return (
    <div className="space-y-4">
      <div role="tablist" className="flex gap-1 border-b border-border">
        {(
          [
            ["asset", "AI Images"],
            ["upload", "Uploaded Images"],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTabTouched(true);
              setTab(t);
            }}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}{" "}
            <span className="ml-1 text-xs tabular-nums text-muted-foreground">
              ({q.isLoading ? "…" : count(t)})
            </span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 shadow-soft">
        <p className="mr-auto text-sm text-muted-foreground">
          Retire low-quality pictures so nobody, including the connected agent, reuses them. Every
          image needs alt text; real photos also need a caption and credit.
        </p>
        <div className="flex items-center gap-1 rounded-xl bg-muted/60 p-1">
          {(["active", "retired", "all"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setShow(s)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${show === s ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background hover:text-foreground"}`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      {q.isLoading ? (
        <div className="flex justify-center rounded-2xl border border-border bg-card p-10 shadow-soft">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : q.error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          <p>{(q.error as Error).message || "Could not load the picture gallery."}</p>
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <p className="text-sm font-medium text-foreground">
            No {show === "all" ? "" : `${show} `}
            {tab === "upload" ? "uploaded images" : "AI images"} yet.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {show === "retired"
              ? "Retired pictures you mark “Do not reuse” will appear here."
              : tab === "upload"
                ? "Photos uploaded inside the article editor are saved here automatically."
                : "Generated covers and editorial visuals appear here automatically."}
          </p>
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-y-auto pr-1 [scrollbar-width:thin]">
          <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((it) => (
              <GalleryCard key={`${it.table}-${it.id}`} item={it} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function GalleryCard({ item }: { item: GalleryImage }) {
  const qc = useQueryClient();
  const update = useServerFn(updateCmsGalleryImage);
  const [alt, setAlt] = useState(item.alt_text);
  const [caption, setCaption] = useState(item.caption);
  const [credit, setCredit] = useState(item.credit);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [imgError, setImgError] = useState(false);

  const src = displayNewsMediaUrl(item.url);

  useEffect(() => {
    setAlt(item.alt_text);
    setCaption(item.caption);
    setCredit(item.credit);
  }, [item.id, item.alt_text, item.caption, item.credit]);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const real = item.table === "upload";
  const m = useMutation({
    mutationFn: (patch: { retired?: boolean; save?: boolean }) =>
      update({
        data: {
          id: item.id,
          table: item.table,
          ...(patch.save ? { alt_text: alt, ...(real ? { caption, credit } : {}) } : {}),
          ...(patch.retired !== undefined ? { retired: patch.retired } : {}),
        },
      }),
    onSuccess: (_d, v) => {
      toast.success(
        v.retired === true
          ? "Retired from reuse"
          : v.retired === false
            ? "Back in circulation"
            : "Saved",
      );
      qc.invalidateQueries({ queryKey: ["cms-gallery"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const suggest = useServerFn(suggestGalleryImageMeta);
  const ai = useMutation({
    mutationFn: async () => {
      const r = await suggest({ data: { url: src, real } });
      if (r.alt || (real && r.caption)) {
        await update({
          data: {
            id: item.id,
            table: item.table,
            ...(r.alt ? { alt_text: r.alt } : {}),
            ...(real && r.caption ? { caption: r.caption } : {}),
          },
        });
      }
      return r;
    },
    onSuccess: (r) => {
      if (r.alt) setAlt(r.alt);
      if (real && r.caption) setCaption(r.caption);
      qc.invalidateQueries({ queryKey: ["cms-gallery"] });
      if (r.alt || (real && r.caption)) {
        toast.success("AI text saved with the picture. Edit and Save to change it.");
      } else {
        toast.info("AI returned empty text. Try editing manually.");
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useServerFn(deleteCmsGalleryImage);
  const rm = useMutation({
    mutationFn: () => del({ data: { id: item.id, table: item.table } }),
    onSuccess: () => {
      toast.success("Image permanently deleted");
      qc.invalidateQueries({ queryKey: ["cms-gallery"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const missing = !alt.trim() || (real && (!caption.trim() || !credit.trim()));

  return (
    <div
      className={`flex h-full flex-col overflow-hidden rounded-xl border bg-card shadow-soft ${item.retired ? "border-destructive/40" : "border-border"}`}
    >
      <div className="relative aspect-video overflow-hidden bg-muted">
        {imgError || !src ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-muted-foreground">
            <ImageOff className="h-6 w-6 opacity-60" />
            <span className="text-[11px] font-medium">Image preview unavailable</span>
          </div>
        ) : (
          <img
            src={src}
            alt={item.alt_text || "Gallery image"}
            className={`h-full w-full object-cover ${item.retired ? "opacity-60 grayscale-[35%]" : ""}`}
            loading="lazy"
            onError={() => setImgError(true)}
          />
        )}
        {item.retired && (
          <span className="absolute left-2 top-2 rounded-md bg-destructive px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-destructive-foreground shadow-sm">
            Retired
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="truncate font-semibold">{item.kind}</span>
          <span className="shrink-0 tabular-nums">
            {item.reuse_count ? `Used ${item.reuse_count}× · ` : ""}
            {formatGalleryDate(item.created_at)}
          </span>
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="h-7 w-full text-xs"
          disabled={ai.isPending || imgError}
          onClick={() => ai.mutate()}
        >
          {ai.isPending ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-1 h-3.5 w-3.5" />
          )}
          {real ? "AI: write alt text and caption" : "AI: write alt text"}
        </Button>
        <div className="space-y-1.5">
          <Input
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
            aria-label="Alternative text"
            placeholder="Alternative text (required)"
            maxLength={300}
            className="h-8 text-xs"
          />
          {real && (
            <>
              <Input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                aria-label="Caption"
                placeholder="Caption (required)"
                maxLength={400}
                className="h-8 text-xs"
              />
              <Input
                value={credit}
                onChange={(e) => setCredit(e.target.value)}
                aria-label="Source credit"
                placeholder="Source credit (required)"
                maxLength={160}
                className="h-8 text-xs"
              />
            </>
          )}
        </div>
        {missing && (
          <p className="text-[11px] font-semibold text-destructive">Missing required details</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          <Button
            size="sm"
            variant="outline"
            disabled={m.isPending || missing}
            onClick={() => m.mutate({ save: true })}
          >
            <Save className="mr-1 h-3.5 w-3.5" />
            Save
          </Button>
          {item.retired ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={m.isPending}
              onClick={() => m.mutate({ retired: false })}
            >
              <RotateCcw className="mr-1 h-3.5 w-3.5" />
              Restore
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={m.isPending}
              onClick={() => m.mutate({ retired: true })}
            >
              <Ban className="mr-1 h-3.5 w-3.5" />
              Do not reuse
            </Button>
          )}
          {confirmDelete ? (
            <div className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant="destructive"
                disabled={rm.isPending}
                onClick={() => {
                  rm.mutate();
                  setConfirmDelete(false);
                }}
              >
                {rm.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                Confirm
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={rm.isPending}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-destructive"
              disabled={rm.isPending}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              Delete
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
