import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadToFirebaseStorage } from "@/lib/firebase/storage";
import { createTvUploadUrl, saveTvUpload } from "@/lib/tv-uploads.functions";
import type { TvShape } from "@/lib/tv";

function readDims(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      resolve({ width: v.videoWidth, height: v.videoHeight });
      URL.revokeObjectURL(v.src);
    };
    v.onerror = () => resolve({ width: 0, height: 0 });
    v.src = URL.createObjectURL(file);
  });
}

function shapeOf(w: number, h: number): TvShape {
  if (!w || !h) return "wide";
  const r = w / h;
  return r > 1.2 ? "wide" : r < 0.7 ? "tall" : "reel";
}

/** Manual video upload: the video joins the On air list in the same card format. */
export function TvUploadForm() {
  const qc = useQueryClient();
  const prepare = useServerFn(createTvUploadUrl);
  const save = useServerFn(saveTvUpload);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!file) return toast.error("Choose a video first.");
    if (title.trim().length < 3) return toast.error("Add a title.");
    setBusy(true);
    try {
      const dims = await readDims(file);
      const { path } = await prepare({
        data: { fileName: file.name, contentType: file.type },
      });
      await uploadToFirebaseStorage(path, file, file.type);
      await save({
        data: {
          path,
          title,
          shape: shapeOf(dims.width, dims.height),
          fileName: file.name,
          size: file.size,
          ...dims,
        },
      });
      toast.success("Video uploaded and on air.");
      setFile(null);
      setTitle("");
      qc.invalidateQueries({ queryKey: ["tv", "on-air"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-soft">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-bold uppercase tracking-wide">
        <Upload className="h-4 w-4 text-primary" /> Upload a video
      </h3>
      <p className="mb-4 text-sm text-muted-foreground">
        MP4, WebM or MOV. It appears in On air now in the same format as desk videos.
      </p>
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
        <Input
          placeholder="Video title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Input
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Button onClick={submit} disabled={busy}>
          {busy ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </div>
  );
}
