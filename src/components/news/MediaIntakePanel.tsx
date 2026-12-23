import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  Sparkles,
  Video,
  Share2,
  Upload,
  X,
  Image as ImageIcon,
  AudioLines,
  FileText,
} from "lucide-react";
import {
  analyzeVideoToArticle,
  analyzeSocialPostToArticle,
  analyzeUploadsToArticle,
} from "@/lib/news-writing.functions";

type Kind = "news" | "feature" | "analysis";
type Length = "short" | "standard" | "long";

export type MediaAnalysis = {
  url: string;
  extraUrls: string[];
  headline: string;
  summary: string;
  angle: string;
  keyPoints: string[];
  platform: string;
  /** Primary newsroom input: notes / transcript distilled from the source. */
  notes: string;
  meta: { source_name?: string; platform?: string; captured_at?: string };
};

function buildNotes(parts: {
  headline: string;
  summary: string;
  keyPoints: string[];
  platform: string;
  url: string;
  postText?: string;
  transcript?: string;
  extractedText?: string;
  reporterNotes?: string;
}) {
  const lines = [
    `Working headline: ${parts.headline}`,
    `Source: ${parts.platform} (${parts.url})`,
    `Captured: ${new Date().toISOString()}`,
    "",
    "Summary of what the source says (unverified):",
    parts.summary,
  ];
  if (parts.keyPoints.length) {
    lines.push("", "Key claims to verify:", ...parts.keyPoints.map((k) => `- ${k}`));
  }
  if (parts.postText?.trim()) lines.push("", "Post text (verbatim):", parts.postText.trim());
  if (parts.transcript?.trim())
    lines.push("", "Transcript excerpt:", parts.transcript.trim().slice(0, 4000));
  if (parts.extractedText?.trim())
    lines.push("", "Text read from uploaded material:", parts.extractedText.trim().slice(0, 4000));
  if (parts.reporterNotes?.trim()) lines.push("", "Reporter notes:", parts.reporterNotes.trim());
  return lines.join("\n");
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ACCEPT = "image/*,audio/*,application/pdf";

function fileKindIcon(mime: string) {
  if (mime.startsWith("audio/")) return AudioLines;
  if (mime === "application/pdf") return FileText;
  return ImageIcon;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function isLikelyUrl(s: string) {
  try {
    const u = new URL(s);
    return /^https?:$/.test(u.protocol);
  } catch {
    return false;
  }
}

/**
 * Unified media intake: one tool for video URLs and social post URLs.
 * Analysis results are pushed straight into the news source intake form so a
 * single desk flow runs research → write → fact-check → publish.
 */
export function MediaIntakePanel({ onAnalyzed }: { onAnalyzed: (r: MediaAnalysis) => void }) {
  const videoFn = useServerFn(analyzeVideoToArticle);
  const socialFn = useServerFn(analyzeSocialPostToArticle);

  const uploadFn = useServerFn(analyzeUploadsToArticle);

  const [tab, setTab] = useState<"video" | "social" | "upload">("video");
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<Kind>("news");
  const [length, setLength] = useState<Length>("standard");
  const [embeddedVideoUrl, setEmbeddedVideoUrl] = useState("");
  const [transcript, setTranscript] = useState("");
  const [postText, setPostText] = useState("");
  const [notes, setNotes] = useState("");

  const kindLabel =
    kind === "news" ? "News report" : kind === "feature" ? "Feature story" : "Analytical piece";

  const analyzeM = useMutation({
    mutationFn: async (): Promise<MediaAnalysis> => {
      const target = url.trim();
      if (tab === "upload") {
        const payload = await Promise.all(
          files.map(async (f) => ({
            name: f.name,
            mime: f.type || "application/octet-stream",
            data: await readAsBase64(f),
          })),
        );
        const r = await uploadFn({
          data: {
            files: payload,
            kind,
            length,
            notes: notes.trim() || undefined,
            source_url: isLikelyUrl(target) ? target : undefined,
          },
        });
        const label = `${r.meta.audioCount ? "Audio" : r.meta.docCount ? "Document" : "Screenshot"} upload`;
        return {
          url: isLikelyUrl(target) ? target : "",
          extraUrls: [],
          headline: r.headline,
          summary: r.summary,
          angle: `${kindLabel} based on uploaded material (${files.length} file${files.length === 1 ? "" : "s"}).`,
          keyPoints: r.key_points ?? [],
          platform: label,
          notes: buildNotes({
            headline: r.headline,
            summary: r.summary,
            keyPoints: r.key_points ?? [],
            platform: label,
            url: isLikelyUrl(target) ? target : "uploaded files: " + r.meta.fileNames.join(", "),
            transcript: r.transcript,
            extractedText: r.extracted_text,
            reporterNotes: notes,
          }),
          meta: { source_name: label, platform: "upload", captured_at: new Date().toISOString() },
        };
      }
      if (tab === "video") {
        const r = await videoFn({
          data: {
            video_url: target,
            kind,
            length,
            transcript: transcript.trim() || undefined,
            notes: notes.trim() || undefined,
          },
        });
        let domain = "";
        try {
          domain = new URL(target).hostname.replace(/^www\./, "");
        } catch {
          /* ignore */
        }
        return {
          url: target,
          extraUrls: [],
          headline: r.headline,
          summary: r.summary,
          angle: `${kindLabel} based on video at ${domain || "source"}.`,
          keyPoints: r.key_points ?? [],
          platform: domain || "Video",
          notes: buildNotes({
            headline: r.headline,
            summary: r.summary,
            keyPoints: r.key_points ?? [],
            platform: domain || "Video",
            url: target,
            transcript,
            reporterNotes: notes,
          }),
          meta: {
            source_name: domain || "Video",
            platform: domain || "video",
            captured_at: new Date().toISOString(),
          },
        };
      }
      const r = await socialFn({
        data: {
          post_url: target,
          kind,
          length,
          post_text: postText.trim() || undefined,
          video_url: embeddedVideoUrl.trim() || undefined,
          video_transcript: transcript.trim() || undefined,
          notes: notes.trim() || undefined,
        },
      });
      return {
        url: target,
        extraUrls: embeddedVideoUrl.trim() ? [embeddedVideoUrl.trim()] : [],
        headline: r.headline,
        summary: r.summary,
        angle: `${kindLabel} based on a ${r.meta.platform} post.`,
        keyPoints: r.key_points ?? [],
        platform: r.meta.platform,
        notes: buildNotes({
          headline: r.headline,
          summary: r.summary,
          keyPoints: r.key_points ?? [],
          platform: r.meta.platform,
          url: target,
          postText,
          transcript,
          reporterNotes: notes,
        }),
        meta: {
          source_name: r.meta.platform,
          platform: r.meta.platform,
          captured_at: new Date().toISOString(),
        },
      };
    },
    onSuccess: (r) => {
      onAnalyzed(r);
      toast.success(`Analysed — notes sent to intake, link kept for reference (${r.platform})`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Analysis failed"),
  });

  return (
    <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card p-4 shadow-soft">
      <div className="mb-1 flex items-center gap-2">
        {tab === "video" ? (
          <Video className="h-4 w-4 text-primary" />
        ) : tab === "social" ? (
          <Share2 className="h-4 w-4 text-primary" />
        ) : (
          <Upload className="h-4 w-4 text-primary" />
        )}
        <h2 className="text-sm font-bold">Video, social &amp; file intake</h2>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Paste a video or social post URL, or upload screenshots, photos, audio recordings and PDFs.
        AI reads, transcribes and decodes the material, then sends the key notes into News source
        intake as the primary material, with any link kept below for verification and citation.
      </p>

      <div className="mb-3 inline-flex rounded-lg border border-border bg-surface p-0.5 text-xs">
        {(["video", "social", "upload"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 font-semibold transition ${
              tab === t
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t === "video" ? "Video" : t === "social" ? "Social post" : "Upload files"}
          </button>
        ))}
      </div>

      <input
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder={
          tab === "video"
            ? "https://youtube.com/watch?v=…"
            : tab === "social"
              ? "https://x.com/handle/status/…"
              : "Optional: reference link for the uploaded material"
        }
        className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-primary/40"
      />

      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="block space-y-0.5 text-[10px]">
          <span className="font-medium text-muted-foreground">Article type</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
            className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs"
          >
            <option value="news">News article</option>
            <option value="feature">Feature story</option>
            <option value="analysis">Analytical piece</option>
          </select>
        </label>
        <label className="block space-y-0.5 text-[10px]">
          <span className="font-medium text-muted-foreground">Length</span>
          <select
            value={length}
            onChange={(e) => setLength(e.target.value as Length)}
            className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs"
          >
            <option value="short">Short (~350)</option>
            <option value="standard">Standard (~600)</option>
            <option value="long">Long (~900)</option>
          </select>
        </label>
      </div>

      {tab === "upload" && (
        <div className="mt-2 space-y-2">
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              const ok = picked.filter((f) => {
                if (f.size > MAX_FILE_BYTES) {
                  toast.error(`${f.name} is larger than 20 MB`);
                  return false;
                }
                return true;
              });
              setFiles((prev) => [...prev, ...ok].slice(0, 6));
              if (fileRef.current) fileRef.current.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-surface px-3 py-4 text-xs font-semibold text-muted-foreground hover:border-primary/50 hover:text-foreground"
          >
            <Upload className="h-3.5 w-3.5" />
            Add screenshots, images, audio or PDFs (max 6, 20 MB each)
          </button>
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map((f, i) => {
                const Icon = fileKindIcon(f.type || "");
                return (
                  <li
                    key={`${f.name}-${i}`}
                    className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1.5 text-[11px]"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {Math.round(f.size / 1024)} KB
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${f.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-[10px] text-muted-foreground">
            AI transcribes audio, reads on-screen text in screenshots and describes photos. All
            claims are treated as unverified until confirmed by reporting.
          </p>
        </div>
      )}

      {tab === "social" && (
        <input
          type="url"
          value={embeddedVideoUrl}
          onChange={(e) => setEmbeddedVideoUrl(e.target.value)}
          placeholder="Optional: embedded video URL (YouTube, TikTok, etc.)"
          className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs"
        />
      )}

      <details className="mt-2 text-[11px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Optional: transcript, post text or reporter notes for higher accuracy
        </summary>
        <div className="mt-2 space-y-1.5">
          {tab === "social" && (
            <textarea
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              rows={3}
              placeholder="Paste the post text verbatim (caption, thread, comments)"
              className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs"
            />
          )}
          <textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={4}
            placeholder={
              tab === "video"
                ? "Paste full transcript or captions"
                : "Embedded video transcript (recommended for quotes)"
            }
            className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs"
          />
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Reporter notes / context / verification status"
            className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs"
          />
        </div>
      </details>

      <button
        type="button"
        onClick={() => {
          if (tab === "upload") {
            if (files.length === 0) {
              toast.error("Add at least one file to analyse");
              return;
            }
            if (url.trim() && !isLikelyUrl(url.trim())) {
              toast.error("Reference link is invalid");
              return;
            }
            analyzeM.mutate();
            return;
          }
          if (!isLikelyUrl(url.trim())) {
            toast.error(tab === "video" ? "Enter a valid video URL" : "Enter a valid post URL");
            return;
          }
          if (
            tab === "social" &&
            embeddedVideoUrl.trim() &&
            !isLikelyUrl(embeddedVideoUrl.trim())
          ) {
            toast.error("Embedded video URL is invalid");
            return;
          }
          analyzeM.mutate();
        }}
        disabled={analyzeM.isPending || (tab === "upload" ? files.length === 0 : !url.trim())}
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
      >
        {analyzeM.isPending ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Analysing…
          </>
        ) : (
          <>
            <Sparkles className="h-3.5 w-3.5" /> Analyse &amp; load into intake
          </>
        )}
      </button>
    </div>
  );
}
