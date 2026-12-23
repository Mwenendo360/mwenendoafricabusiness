import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { draftDataCardLead, listDataCards, saveDataCard } from "@/lib/newsroom/data-card.functions";
import { DATA_CARD_GENERIC_UNIT, DATA_CARD_NOT_REPORTED } from "@/lib/newsroom/data-card";
import { setQueueEditHold } from "@/lib/newsroom/social-control.functions";

export function DataCardEditor({
  cardId,
  open,
  onOpenChange,
  onSaved,
}: {
  cardId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const list = useServerFn(listDataCards);
  const save = useServerFn(saveDataCard);
  const draftLead = useServerFn(draftDataCardLead);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["data-cards"], queryFn: () => list({}), enabled: open });
  const card = query.data?.cards.find((item) => item.id === cardId);
  const [form, setForm] = useState<Record<string, string>>({});
  const savedRef = useRef(false);
  useEffect(() => {
    if (card)
      setForm({
        headline: card.headline,
        primary_value: card.primary_value,
        primary_unit: card.primary_unit ?? DATA_CARD_GENERIC_UNIT,
        period_label: card.period_label,
        comparison_value: card.comparison_value ?? DATA_CARD_NOT_REPORTED,
        comparison_label: card.comparison_label ?? DATA_CARD_NOT_REPORTED,
        explanation: card.explanation,
        geography: card.geography ?? "Africa",
        source_name: card.source_name,
        source_url: card.source_url,
        source_event_at: card.source_event_at,
        layout: card.layout,
        social_lead: card.social_lead ?? "",
      });
    if (card && !card.social_lead)
      void draftLead({ data: { id: card.id } })
        .then((r) => setForm((f) => (f.social_lead ? f : { ...f, social_lead: r.lead })))
        .catch(() => {});
  }, [card]);
  const leadMut = useMutation({
    mutationFn: () => draftLead({ data: { id: card!.id, write: true } }),
    onSuccess: (r) => {
      field("social_lead", r.lead);
      toast.success("Explainer written from the verified facts");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not write the explainer"),
  });
  const mutation = useMutation({
    mutationFn: () => {
      if (!card) throw new Error("Data Card not found.");
      return save({
        data: {
          id: card.id,
          headline: form.headline ?? "",
          primary_value: form.primary_value ?? "",
          primary_unit: form.primary_unit || null,
          period_label: form.period_label ?? "",
          comparison_value: form.comparison_value || null,
          comparison_label: form.comparison_label || null,
          explanation: form.explanation ?? "",
          geography: form.geography ?? "",
          source_name: form.source_name ?? "",
          source_url: form.source_url ?? "",
          source_event_at: form.source_event_at ?? "",
          layout: (form.layout || "figure-first") as
            "figure-first" | "comparison" | "trend" | "photo",
          social_lead: form.social_lead?.trim() || null,
        },
      });
    },
    onSuccess: () => {
      savedRef.current = true;
      toast.success("Data Focus card and explainer saved");
      qc.invalidateQueries({ queryKey: ["data-cards"] });
      onSaved();
      onOpenChange(false);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save Data Card"),
  });
  const field = (key: string, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  // Editing hold: queued posts for this card cannot go live while it is open.
  // After a save the server keeps the hold until the corrected image is attached.
  const holdFn = useServerFn(setQueueEditHold);
  useEffect(() => {
    if (!open || !cardId) return;
    savedRef.current = false;
    const hold = () => void holdFn({ data: { data_card_id: cardId, hold: true } }).catch(() => {});
    hold();
    const timer = setInterval(hold, 5 * 60_000);
    return () => {
      clearInterval(timer);
      if (!savedRef.current)
        void holdFn({ data: { data_card_id: cardId, hold: false } }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cardId, holdFn]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Data Focus card</DialogTitle>
        </DialogHeader>
        {card ? (
          <div className="grid gap-4 md:grid-cols-[240px_1fr]">
            <img
              src={card.image_url ?? ""}
              alt="Data Card preview"
              className="w-full rounded-md border border-border bg-muted object-contain"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label>Headline</Label>
                <Input
                  value={form.headline ?? ""}
                  onChange={(e) => field("headline", e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Label>Dominant figure</Label>
                <Input
                  value={form.primary_value ?? ""}
                  onChange={(e) => field("primary_value", e.target.value)}
                  placeholder="e.g. KSh 200B"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Must be a number from the source material.
                </p>
              </div>
              <div>
                <Label>Comparison figure</Label>
                <Input
                  value={form.comparison_value ?? ""}
                  onChange={(e) => field("comparison_value", e.target.value)}
                />
              </div>
              <div>
                <Label>Comparison period</Label>
                <Input
                  value={form.comparison_label ?? ""}
                  onChange={(e) => field("comparison_label", e.target.value)}
                />
              </div>
              <div>
                <Label>Unit</Label>
                <Input
                  value={form.primary_unit ?? ""}
                  onChange={(e) => field("primary_unit", e.target.value)}
                />
              </div>
              <div>
                <Label>Period</Label>
                <Input
                  value={form.period_label ?? ""}
                  onChange={(e) => field("period_label", e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Label>Geography</Label>
                <Input
                  value={form.geography ?? ""}
                  onChange={(e) => field("geography", e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Label>Plain explanation</Label>
                <Textarea
                  rows={3}
                  maxLength={160}
                  value={form.explanation ?? ""}
                  onChange={(e) => field("explanation", e.target.value)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  One short sentence, 160 characters maximum.
                </p>
              </div>
              <div>
                <Label>Source</Label>
                <Input
                  value={form.source_name ?? ""}
                  onChange={(e) => field("source_name", e.target.value)}
                />
              </div>
              <div>
                <Label>Event time</Label>
                <Input
                  type="datetime-local"
                  value={(form.source_event_at ?? "").slice(0, 16)}
                  onChange={(e) => field("source_event_at", new Date(e.target.value).toISOString())}
                />
              </div>
              <div className="sm:col-span-2">
                <Label>Exact source URL</Label>
                <Input
                  value={form.source_url ?? ""}
                  onChange={(e) => field("source_url", e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>Social lead (three-paragraph explainer)</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => leadMut.mutate()}
                    disabled={leadMut.isPending}
                  >
                    {leadMut.isPending ? "Writing…" : "Rewrite explainer"}
                  </Button>
                </div>
                <Textarea
                  rows={9}
                  value={form.social_lead ?? ""}
                  onChange={(e) => field("social_lead", e.target.value)}
                  placeholder="Three short paragraphs: what happened, what it means for ordinary people, where things stand now."
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  "Rewrite explainer" writes an engaging plain-language version (a small AI cost,
                  only when you press it). Any number not in the source material is rejected.
                </p>
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
                  Save and regenerate
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Loading Data Card…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
