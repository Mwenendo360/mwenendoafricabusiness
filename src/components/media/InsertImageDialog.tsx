import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Loader2, Upload, Link2, Image as ImageIcon, ImagePlus, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  listImageLibrary,
  uploadInlineImage,
  importExternalImage,
} from "@/lib/inline-images.functions";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

export type InsertedImage = {
  url: string;
  alt: string;
  caption?: string;
  credit?: string;
  /** True for a file the editor has just uploaded. */
  uploaded?: boolean;
  /** What kind of picture it is, when known: an AI image, a real photo or a collage. */
  type?: "ai" | "photo" | "collage";
};

export interface InsertImageDialogProps {
  /** Called with the final URL and its details after the editor confirms. */
  onInsert: (args: InsertedImage) => void;
  /** Custom trigger; defaults to a small "Insert image" button. */
  trigger?: React.ReactNode;
  label?: string;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = fr.result as string;
      resolve(s.includes(",") ? (s.split(",")[1] ?? "") : s);
    };
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];
const MAX_BYTES = 8 * 1024 * 1024;

/** One picker for every picture in the editor: the newsroom gallery, an upload from the device, or a link. */
export function InsertImageDialog({
  onInsert,
  trigger,
  label = "Insert image",
}: InsertImageDialogProps) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [alt, setAlt] = useState("");
  const [caption, setCaption] = useState("");
  const [credit, setCredit] = useState("");
  const captionOk = caption.trim().length >= 10 && credit.trim().length >= 2;
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<{
    id: string;
    url: string;
    type: "ai" | "photo" | "collage";
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const listFn = useServerFn(listImageLibrary);
  const uploadFn = useServerFn(uploadInlineImage);
  const importFn = useServerFn(importExternalImage);

  const library = useQuery({
    queryKey: ["inline-image-library", term],
    queryFn: () => listFn({ data: { q: term } }),
    enabled: open,
  });

  const reset = () => {
    setAlt("");
    setCaption("");
    setCredit("");
    setExternalUrl("");
    setPicked(null);
    setUploadFile(null);
    setFileError("");
  };

  const insert = (
    url: string,
    extra: { fallbackAlt?: string; uploaded?: boolean; type?: "ai" | "photo" | "collage" } = {},
  ) => {
    const cap = caption.trim();
    const cred = credit.trim();
    onInsert({
      url,
      alt: alt.trim() || cap || extra.fallbackAlt || "",
      ...(cap ? { caption: cap } : {}),
      ...(cred ? { credit: cred } : {}),
      ...(extra.uploaded ? { uploaded: true } : {}),
      ...(extra.type ? { type: extra.type } : {}),
    });
    reset();
    setOpen(false);
  };

  const details = () => ({
    ...(alt.trim() ? { alt: alt.trim() } : {}),
    ...(caption.trim() ? { caption: caption.trim() } : {}),
    ...(credit.trim() ? { credit: credit.trim() } : {}),
  });

  const uploadM = useMutation({
    mutationFn: async (file: File) => {
      if (!ACCEPTED.includes(file.type))
        throw new Error(
          "That file is not a picture we can use. Choose a PNG, JPEG, WebP, GIF or SVG.",
        );
      if (file.size > MAX_BYTES)
        throw new Error("That picture is larger than 8MB. Choose a smaller file.");
      const b64 = await fileToBase64(file);
      return uploadFn({
        data: { filename: file.name, content_type: file.type, data_base64: b64, ...details() },
      });
    },
    onSuccess: (r) => {
      toast.success("Uploaded and saved to the gallery");
      qc.invalidateQueries({ queryKey: ["inline-image-library"] });
      insert(r.url, { uploaded: true, type: "photo" });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Upload failed"),
  });

  const importM = useMutation({
    mutationFn: () => importFn({ data: { url: externalUrl.trim(), ...details() } }),
    onSuccess: (r) => {
      toast.success("Saved to the gallery");
      qc.invalidateQueries({ queryKey: ["inline-image-library"] });
      insert(r.url, { fallbackAlt: "Article image" });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Import failed"),
  });

  const items = library.data?.items ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="outline" size="sm">
            <ImagePlus className="mr-1.5 h-4 w-4" /> {label}
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ImageIcon className="h-5 w-5 text-primary" /> Choose a picture
          </DialogTitle>
          <DialogDescription>
            Pick one from the gallery, upload from your device or paste a link. Uploads are saved to
            the gallery with their details.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="library">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="library">
              <ImageIcon className="mr-1.5 h-4 w-4" /> Gallery
            </TabsTrigger>
            <TabsTrigger value="upload">
              <Upload className="mr-1.5 h-4 w-4" /> Upload
            </TabsTrigger>
            <TabsTrigger value="url">
              <Link2 className="mr-1.5 h-4 w-4" /> From a link
            </TabsTrigger>
          </TabsList>

          <TabsContent value="library" className="space-y-3 py-3">
            <div className="flex gap-2">
              <Input
                aria-label="Search the gallery"
                value={search}
                placeholder="Search by person, company, place or headline"
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setTerm(search.trim());
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={() => setTerm(search.trim())}>
                <Search className="mr-1.5 h-4 w-4" /> Search
              </Button>
            </div>
            {library.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading the gallery…
              </div>
            ) : library.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {library.error instanceof Error
                  ? library.error.message
                  : "The gallery could not be loaded."}
              </p>
            ) : items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {term
                  ? `No picture in the gallery matches “${term}”.`
                  : "The gallery is empty. Anything you upload here is saved to it automatically."}
              </p>
            ) : (
              <div
                role="list"
                aria-label="Gallery pictures"
                className="grid max-h-[340px] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-4"
              >
                {items.map((it) => {
                  const on = picked?.id === it.id;
                  return (
                    <button
                      key={it.id}
                      type="button"
                      role="listitem"
                      aria-pressed={on}
                      aria-label={`${it.kind}: ${it.alt || it.caption || "no description"}`}
                      onClick={() => {
                        setPicked({ id: it.id, url: it.url, type: it.type });
                        // The picture's saved details come with it; the editor can still change them below.
                        setAlt(it.alt || it.caption);
                        setCaption(it.caption);
                        setCredit(it.credit);
                      }}
                      className={`group relative overflow-hidden rounded-lg border bg-card text-left ${on ? "border-primary ring-2 ring-primary/40" : "border-border hover:border-primary/50"}`}
                    >
                      <div className="aspect-video w-full overflow-hidden bg-muted">
                        <img
                          src={displayNewsMediaUrl(it.url)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      {on && (
                        <span className="absolute right-1.5 top-1.5 rounded-full bg-primary p-0.5 text-primary-foreground">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                      <p className="px-2 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                        {it.kind}
                      </p>
                      <p className="line-clamp-2 px-2 pb-1.5 text-[11px] text-muted-foreground">
                        {it.alt || it.caption || "No description saved"}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="upload" className="py-3">
            <input
              ref={fileRef}
              type="file"
              aria-label="Picture file"
              accept={ACCEPTED.join(",")}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  const error = !ACCEPTED.includes(f.type)
                    ? "That file is not a picture we can use. Choose a PNG, JPEG, WebP, GIF or SVG."
                    : f.size > MAX_BYTES
                      ? "That picture is larger than 8MB. Choose a smaller file."
                      : "";
                  setFileError(error);
                  if (!error) setUploadFile(f);
                }
                e.currentTarget.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileRef.current?.click()}
              disabled={uploadM.isPending}
              className="h-auto w-full flex-col gap-2 whitespace-normal rounded-lg border-2 border-dashed p-8 text-sm text-muted-foreground"
            >
              {uploadM.isPending ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : (
                <Upload className="h-6 w-6" />
              )}
              <span>
                {uploadM.isPending
                  ? "Uploading…"
                  : "Choose a picture from your device (PNG, JPEG, WebP, GIF or SVG, up to 8MB)"}
              </span>
            </Button>
            {uploadFile && (
              <p role="status" className="mt-2 break-all text-sm">
                Selected: {uploadFile.name}
              </p>
            )}
            {fileError && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {fileError}
              </p>
            )}
            {uploadFile && !captionOk && (
              <p className="mt-2 text-xs text-muted-foreground">
                Add a caption (10 or more characters) and a photo credit below before uploading.
              </p>
            )}
            {uploadFile && (
              <div className="mt-3 flex justify-end">
                <Button
                  type="button"
                  disabled={uploadM.isPending || !captionOk}
                  onClick={() => uploadM.mutate(uploadFile)}
                >
                  {uploadM.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="mr-2 h-4 w-4" />
                  )}
                  Upload and use picture
                </Button>
              </div>
            )}
          </TabsContent>

          <TabsContent value="url" className="space-y-3 py-3">
            <Input
              aria-label="Picture link"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="https://example.com/image.jpg"
            />
            <div className="flex justify-end">
              <Button
                type="button"
                disabled={!/^https?:\/\/\S+$/i.test(externalUrl.trim()) || importM.isPending}
                onClick={() => importM.mutate()}
              >
                {importM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save a copy and use it
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              A copy is saved to the gallery so the picture keeps working if the other site removes
              it.
            </p>
          </TabsContent>
        </Tabs>

        <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="img-alt">Alternative text</Label>
            <Input
              id="img-alt"
              value={alt}
              maxLength={300}
              onChange={(e) => setAlt(e.target.value)}
              placeholder="Describe what the picture shows"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="img-caption">Caption (needed for real photos)</Label>
            <Input
              id="img-caption"
              value={caption}
              maxLength={400}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Who or what, doing what, where"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="img-credit">Photo credit (needed for real photos)</Label>
            <Input
              id="img-credit"
              value={credit}
              maxLength={160}
              onChange={(e) => setCredit(e.target.value)}
              placeholder="e.g. State House Kenya | Facebook"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            disabled={!picked}
            onClick={() =>
              picked && insert(picked.url, { fallbackAlt: "Article image", type: picked.type })
            }
          >
            <Check className="mr-1.5 h-4 w-4" /> Use the selected picture
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
