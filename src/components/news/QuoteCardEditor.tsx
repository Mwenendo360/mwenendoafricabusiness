import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CAPTION_MAX_CHARS,
  QUOTE_MAX_WORDS,
  QUOTE_MIN_WORDS,
  draftQuoteCaption,
  quoteCardIssues,
  quoteWordCount,
} from "@/lib/newsroom/quote-card";
import {
  saveQuoteCard,
  saveQuoteCardImage,
  uploadQuoteSpeakerImage,
  type QuoteCardRow,
} from "@/lib/newsroom/quote-card.functions";
import { drawQuoteCard } from "./quoteCardCanvas";

type Form = {
  quote: string;
  speaker_name: string;
  organisation: string;
  speaker_image_url: string;
  source_name: string;
  source_url: string;
  reference_date: string;
  verified: boolean;
  social_lead: string;
};
const EMPTY: Form = {
  quote: "",
  speaker_name: "",
  organisation: "",
  speaker_image_url: "",
  source_name: "",
  source_url: "",
  reference_date: "",
  verified: false,
  social_lead: "",
};

export function QuoteCardEditor({
  card,
  open,
  onOpenChange,
  onSaved,
}: {
  card: QuoteCardRow | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const save = useServerFn(saveQuoteCard);
  const saveImage = useServerFn(saveQuoteCardImage);
  const upload = useServerFn(uploadQuoteSpeakerImage);
  const [form, setForm] = useState<Form>(EMPTY);
  const [preview, setPreview] = useState<string>("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    setForm(
      card
        ? {
            quote: card.quote,
            speaker_name: card.speaker_name,
            organisation: card.organisation,
            speaker_image_url: card.speaker_image_url ?? "",
            source_name: card.source_name ?? "",
            source_url: card.source_url ?? "",
            reference_date: card.reference_date ?? "",
            verified: card.verified,
            social_lead: card.social_lead ?? "",
          }
        : EMPTY,
    );
  }, [card, open]);
  // Live preview of the artwork.
  useEffect(() => {
    if (!open || !form.quote.trim()) {
      setPreview("");
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void drawQuoteCard({
        ...form,
        speaker_name: form.speaker_name || "Speaker name",
        organisation: form.organisation || "Organisation",
      })
        .then((c) => setPreview(c.toDataURL("image/jpeg", 0.8)))
        .catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer.current);
  }, [form, open]);

  const set = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const words = quoteWordCount(form.quote);
  const issues = quoteCardIssues({ ...form, source_url: form.source_url || null });

  const uploadM = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 8 * 1024 * 1024) throw new Error("Picture must be under 8 MB.");
      const dataUrl = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      return upload({ data: { data_url: dataUrl } });
    },
    onSuccess: (r) => setForm((f) => ({ ...f, speaker_image_url: r.url })),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Upload failed"),
  });

  const saveM = useMutation({
    mutationFn: async () => {
      const { id } = await save({
        data: {
          id: card?.id,
          quote: form.quote.trim(),
          speaker_name: form.speaker_name.trim(),
          organisation: form.organisation.trim(),
          speaker_image_url: form.speaker_image_url || null,
          source_name: form.source_name.trim(),
          source_url: form.source_url.trim() || null,
          reference_date: form.reference_date || null,
          verified: form.verified,
          social_lead: form.social_lead.trim(),
        },
      });
      const canvas = await drawQuoteCard(form);
      await saveImage({ data: { id, png_base64: canvas.toDataURL("image/png") } });
    },
    onSuccess: () => {
      toast.success("Quote card saved.");
      onSaved();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save the quote card"),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{card ? "Edit quote card" : "New quote card"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[260px_1fr]">
          <div>
            {preview ? (
              <img
                src={preview}
                alt="Quote card preview"
                className="w-full rounded-md border border-border"
              />
            ) : (
              <div className="flex aspect-[1200/1416] items-center justify-center rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                Type the quote to see the card.
              </div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>Quote (exact verified wording)</Label>
              <Textarea
                rows={3}
                value={form.quote}
                onChange={(e) => set("quote", e.target.value)}
                placeholder="Type or paste the quote exactly as it appears in the source."
              />
              <p
                className={`mt-1 text-xs ${words >= QUOTE_MIN_WORDS && words <= QUOTE_MAX_WORDS ? "text-muted-foreground" : "text-destructive"}`}
              >
                {words} words. Must be {QUOTE_MIN_WORDS} to {QUOTE_MAX_WORDS}. Never rewrite or
                shorten a quote to fit: pick another.
              </p>
            </div>
            <div>
              <Label>Speaker full name</Label>
              <Input
                value={form.speaker_name}
                onChange={(e) => set("speaker_name", e.target.value)}
              />
            </div>
            <div>
              <Label>Company or organisation</Label>
              <Input
                value={form.organisation}
                onChange={(e) => set("organisation", e.target.value)}
                placeholder="e.g. Founder, Safaricom"
              />
            </div>
            <div>
              <Label>Source (optional)</Label>
              <Input
                value={form.source_name}
                onChange={(e) => set("source_name", e.target.value)}
                placeholder="e.g. Interview with Business Daily"
              />
            </div>
            <div>
              <Label>Date said or published (optional)</Label>
              <Input
                type="date"
                value={form.reference_date}
                onChange={(e) => setForm((f) => ({ ...f, reference_date: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <Label>Source link</Label>
              <Input
                value={form.source_url}
                onChange={(e) => set("source_url", e.target.value)}
                placeholder="https://"
              />
            </div>
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between">
                <Label>Social caption / lead (X, Facebook, LinkedIn)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px]"
                  disabled={!form.speaker_name.trim() || !form.organisation.trim()}
                  onClick={() => set("social_lead", draftQuoteCaption(form))}
                >
                  Draft a caption
                </Button>
              </div>
              <Textarea
                rows={3}
                value={form.social_lead}
                onChange={(e) => set("social_lead", e.target.value)}
                placeholder="Give readers context: who said it, why it matters. Do not repeat the quote."
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {form.social_lead.trim().length}/{CAPTION_MAX_CHARS} characters. Posted with the
                card; must differ from the quote.
              </p>
            </div>
            <div className="sm:col-span-2">
              <Label>Speaker picture (optional)</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="max-w-xs"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadM.mutate(f);
                  }}
                />
                {uploadM.isPending ? (
                  <span className="text-xs text-muted-foreground">Uploading…</span>
                ) : null}
                {form.speaker_image_url ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setForm((f) => ({ ...f, speaker_image_url: "" }))}
                  >
                    Remove picture
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                With a picture the speaker sits beside the quote, faded into the background. Without
                one, the quote fills the card.
              </p>
            </div>
            {issues.length ? (
              <div className="sm:col-span-2 rounded-lg border border-border bg-surface p-3">
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="sm:col-span-2 flex justify-end">
              <Button
                onClick={() => saveM.mutate()}
                disabled={saveM.isPending || issues.length > 0 || uploadM.isPending}
              >
                {saveM.isPending ? "Saving…" : "Save card"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
