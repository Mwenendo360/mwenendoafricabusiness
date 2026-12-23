// Full manual control over a two-panel article preview: which picture, which
// side, and every word and figure in the data panel. Nothing is auto-filled
// from the article, so no row can repeat another row's sentence.
import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  LayoutGrid,
  Plus,
  Trash2,
  ArrowLeftRight,
  Check,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { designArticleCollage } from "@/lib/newsroom/collage-design.functions";
import { displayNewsMediaUrl, isComposedPreviewUrl } from "@/lib/newsroom/media-url";
import { checkDataPanelFit, type PanelFitField } from "@/lib/newsroom/collage-fit";
import { compactInfographicDisplay, type Infographic } from "@/lib/newsroom/infographics";

export type CollageRow = {
  label: string;
  display: string;
  value: string;
  sourceLabel: string;
  sourceUrl: string;
};

type Props = {
  /** Story or post id the collage belongs to. */
  id: string;
  /** Pictures the editor can pick from (uploads, gallery, current cover). */
  pool: string[];
  defaultTitle?: string;
  defaultSummary?: string;
  defaultKicker?: string;
  defaultInfographic?: Infographic | null;
  /** Called with the finished collage URL once the editor is happy. */
  onComposed: (url: string) => void;
  /** Label for the confirm button, e.g. "Use as cover". */
  applyLabel?: string;
};

function parseValue(row: CollageRow): number {
  if (row.value.trim()) {
    const typed = Number(row.value.replace(/[, ]/g, ""));
    if (Number.isFinite(typed)) return typed;
  }
  const m = row.display.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

export function CollageEditor({
  id,
  pool,
  defaultTitle = "",
  defaultSummary = "",
  defaultKicker = "",
  defaultInfographic,
  onComposed,
  applyLabel = "Use this collage",
}: Props) {
  const designFn = useServerFn(designArticleCollage);

  // A finished collage already has a headline panel burnt into it, so it can
  // never be the photograph for a new one.
  const pictures = pool.filter((url) => !isComposedPreviewUrl(url));
  const [image, setImage] = useState<string>(pictures[0] ?? "");
  // A picture the editor has just added leads the pool: select it straight away.
  const newest = pictures[0] ?? "";
  useEffect(() => {
    if (newest) setImage(newest);
  }, [newest]);
  const [side, setSide] = useState<"left" | "right">("left");
  const [kicker, setKicker] = useState(defaultKicker);
  const [title, setTitle] = useState(defaultInfographic?.title ?? "");
  const [source, setSource] = useState(defaultInfographic?.sources[0]?.label ?? "");
  const [photoCredit, setPhotoCredit] = useState("");
  const [rows, setRows] = useState<CollageRow[]>(() => {
    const saved = defaultInfographic?.items.slice(0, 2).map((item) => ({
      label: item.label,
      display: item.display,
      value: String(item.value),
      sourceLabel: item.source?.label ?? defaultInfographic?.sources[0]?.label ?? "",
      sourceUrl: item.source?.url ?? defaultInfographic?.sources[0]?.url ?? "",
    }));
    return saved && saved.length >= 1
      ? saved
      : [{ label: "", display: "", value: "", sourceLabel: "", sourceUrl: "" }];
  });
  const [preview, setPreview] = useState<string | null>(null);

  const setRow = (index: number, patch: Partial<CollageRow>) =>
    setRows((r) => r.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  // Live check against the exact panel geometry, so nothing is ever built with
  // text that would be cut short or spill outside the infographic frame.
  const fit = useMemo(
    () =>
      checkDataPanelFit({
        title,
        rows: rows.map((r) => ({ display: r.display, label: r.label, source: r.sourceLabel })),
        source,
        topic: kicker,
      }),
    [title, rows, source, kicker],
  );
  const issueFor = (field: PanelFitField) => fit.issues.find((i) => i.field === field)?.message;
  const Warn = ({ field }: { field: PanelFitField }) => {
    const message = issueFor(field);
    if (!message) return null;
    return (
      <span className="mt-0.5 flex items-start gap-1 text-[10px] text-destructive">
        <AlertTriangle className="mt-[1px] h-3 w-3 shrink-0" /> {message}
      </span>
    );
  };

  const buildM = useMutation({
    mutationFn: () =>
      designFn({
        data: {
          id,
          image_url: image,
          image_side: side,
          panel: "data",
          kicker,
          title,
          summary: "",
          source_label: source,
          photo_credit: photoCredit,
          article_headline: defaultTitle,
          article_standfirst: defaultSummary,
          items: rows
            .filter((r) => r.label.trim() && r.display.trim())
            .map((r) => ({
              label: r.label.trim(),
              display: r.display.trim(),
              value: parseValue(r),
              source_label: r.sourceLabel.trim() || source.trim(),
              source_url: r.sourceUrl.trim(),
            })),
        },
      }),
    onSuccess: (r) => {
      setPreview(r.url);
      toast.success("Collage built. Review it below.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not build the collage"),
  });

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-2">
      <div className="flex items-center gap-1.5">
        <LayoutGrid className="h-3.5 w-3.5 text-primary" />
        <span className="text-xs font-medium">Photo collage: a picture beside its key figures</span>
      </div>

      {pictures.length > 0 ? (
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {pictures.map((url) => (
            <button
              key={url}
              type="button"
              onClick={() => setImage(url)}
              aria-pressed={image === url}
              aria-label="Use this picture in the collage"
              className={`overflow-hidden rounded-md border ${image === url ? "border-primary ring-2 ring-primary/40" : "border-border"}`}
            >
              <img
                src={displayNewsMediaUrl(url)}
                alt="Picture option"
                className="aspect-square w-full object-cover"
              />
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[10px] text-muted-foreground">
          No photograph chosen yet. Finished previews cannot be reused here, so add a picture from
          the gallery or your device, or paste a picture link below.
        </p>
      )}

      <input
        value={image}
        onChange={(e) => setImage(e.target.value)}
        placeholder="Or paste a picture link"
        className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
      />

      <label className="block space-y-1 text-[10px] text-muted-foreground">
        <span>Photo credit (shown at the bottom of the picture)</span>
        <input
          value={photoCredit}
          onChange={(e) => setPhotoCredit(e.target.value)}
          maxLength={120}
          placeholder="e.g. Reuters, or leave blank for Mwenendo images"
          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
        />
      </label>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSide((s) => (s === "left" ? "right" : "left"))}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] hover:bg-card"
        >
          <ArrowLeftRight className="h-3 w-3" /> Picture on the {side}
        </button>
        <span className="rounded-md border border-primary px-2 py-1 text-[11px] text-foreground">
          Verified data panel
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] font-medium">
          <span>Kicker</span>
          <input
            value={kicker}
            onChange={(e) => setKicker(e.target.value)}
            maxLength={60}
            placeholder="e.g. INFLATION"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
          <Warn field="topic" />
        </label>
        <label className="space-y-1 text-[11px] font-medium">
          <span>Fresh infographic title</span>
          <textarea
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={110}
            rows={2}
            placeholder="A fresh angle, not the article headline"
            className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
          <Warn field="title" />
        </label>
      </div>

      <div className="space-y-1.5">
        <p className="text-[10px] text-muted-foreground">
          Add one or two verified numbers. Use a short label of six words or fewer and attach its
          source. The first number leads. Shorten large figures to B, M or T.
        </p>
        {rows.map((row, index) => (
          <div key={index} className="rounded-md border border-border/70 bg-background/40 p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold">Number {index + 1}</span>
              {rows.length > 1 && (
                <button
                  type="button"
                  title={`Remove number ${index + 1}`}
                  onClick={() => setRows((r) => r.filter((_, i) => i !== index))}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-[1fr_7rem] gap-1.5">
              <label className="block space-y-1 text-[10px] text-muted-foreground">
                <span>Short data label</span>
                <textarea
                  value={row.label}
                  onChange={(e) => setRow(index, { label: e.target.value })}
                  maxLength={64}
                  rows={2}
                  placeholder="e.g. SME credit supported"
                  className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                />
                <Warn field={`caption-${index}`} />
              </label>
              <label className="space-y-1 text-[10px] text-muted-foreground">
                <span>The number</span>
                <input
                  value={row.display}
                  onChange={(e) => setRow(index, { display: e.target.value, value: "" })}
                  maxLength={40}
                  placeholder="e.g. 4.8%"
                  className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                />
                {row.display.trim() &&
                  compactInfographicDisplay(row.display.trim()) !== row.display.trim() && (
                    <span className="block text-[10px] text-muted-foreground">
                      Prints as {compactInfographicDisplay(row.display.trim())}
                    </span>
                  )}
                <Warn field={`figure-${index}`} />
              </label>
            </div>
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              <label className="space-y-1 text-[10px] text-muted-foreground">
                <span>Source name</span>
                <input
                  value={row.sourceLabel}
                  onChange={(e) => setRow(index, { sourceLabel: e.target.value })}
                  maxLength={80}
                  placeholder="e.g. Central Bank of Kenya"
                  className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                />
                <Warn field={`source-${index}`} />
              </label>
              <label className="space-y-1 text-[10px] text-muted-foreground">
                <span>Original source link</span>
                <input
                  value={row.sourceUrl}
                  onChange={(e) => setRow(index, { sourceUrl: e.target.value })}
                  maxLength={4096}
                  placeholder="https://…"
                  className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                />
              </label>
            </div>
          </div>
        ))}
        {rows.length < 2 && (
          <button
            type="button"
            onClick={() =>
              setRows((r) => [
                ...r,
                { label: "", display: "", value: "", sourceLabel: "", sourceUrl: "" },
              ])
            }
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] hover:bg-card"
          >
            <Plus className="h-3 w-3" /> Add a second number
          </button>
        )}
        <label className="block space-y-1 text-[10px] text-muted-foreground">
          <span>Source</span>
          <input
            value={source}
            onChange={(e) => setSource(e.target.value)}
            maxLength={120}
            placeholder="e.g. Central Bank of Kenya"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
          />
          <Warn field="source" />
        </label>
      </div>

      {fit.ok ? (
        <p className="flex items-center gap-1 text-[10px] text-primary">
          <CheckCircle2 className="h-3 w-3" /> Every line fits inside the infographic frame.
        </p>
      ) : (
        <p className="flex items-center gap-1 text-[10px] text-destructive">
          <AlertTriangle className="h-3 w-3" /> Fix the flagged lines above: as written, some text
          would be cut off.
        </p>
      )}

      <button
        type="button"
        onClick={() => buildM.mutate()}
        disabled={buildM.isPending || !image.trim() || !fit.ok}
        className="w-full inline-flex items-center justify-center gap-1 rounded-md bg-primary px-2 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
      >
        {buildM.isPending ? (
          <>
            <Loader2 className="h-3 w-3 animate-spin" /> Building…
          </>
        ) : (
          <>
            <LayoutGrid className="h-3 w-3" /> Build collage
          </>
        )}
      </button>

      {preview && (
        <div className="space-y-1.5">
          <img
            src={displayNewsMediaUrl(preview)}
            alt="Collage preview"
            className="w-full rounded-md border border-primary/40"
          />
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => onComposed(preview)}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground"
            >
              <Check className="h-3 w-3" /> {applyLabel}
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-card"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
