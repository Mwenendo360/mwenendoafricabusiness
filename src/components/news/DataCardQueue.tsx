import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Download, Pencil, RefreshCw, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  listDataCards,
  queueDataCard,
  removeDataCards,
  rejectDataCard,
  type DataCardRow,
} from "@/lib/newsroom/data-card.functions";
import { downloadImage } from "@/lib/newsroom/download-image";
import { DataCardEditor } from "./DataCardEditor";

export function DataCardQueue() {
  const list = useServerFn(listDataCards);
  const queue = useServerFn(queueDataCard);
  const reject = useServerFn(rejectDataCard);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<DataCardRow | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const remove = useServerFn(removeDataCards);
  const removeMutation = useMutation({
    mutationFn: (ids: string[]) => remove({ data: { ids } }),
    onSuccess: (r) => {
      toast.success(
        r.removed > 1 ? `${r.removed} cards removed for good.` : "Card removed for good.",
      );
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove Data Card"),
  });
  const hide = (ids: string[]) => {
    if (ids.length) removeMutation.mutate(ids);
  };
  const query = useQuery({
    queryKey: ["data-cards"],
    queryFn: () => list({}),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["data-cards"] });
    void qc.invalidateQueries({ queryKey: ["social-queue"] });
  };
  const queueMutation = useMutation({
    mutationFn: (id: string) =>
      queue({ data: { id, platforms: ["facebook", "twitter", "linkedin", "whatsapp"] } }),
    onSuccess: () => {
      toast.success("Data Card sent to Social Review");
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not queue Data Card"),
  });
  const rejectMutation = useMutation({
    mutationFn: ({ id, why }: { id: string; why: string }) => reject({ data: { id, reason: why } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not reject Data Card"),
  });
  const allCards = useMemo(() => query.data?.cards ?? [], [query.data]);
  const [section, setSection] = useState<"waiting" | "cleared" | "published">("waiting");
  const bucketOf = (s: string) =>
    s === "published"
      ? "published"
      : ["approved", "scheduled", "pending_review"].includes(s)
        ? "cleared"
        : "waiting";
  const counts = useMemo(() => {
    const c = { waiting: 0, cleared: 0, published: 0 };
    for (const card of allCards) c[bucketOf(card.status)]++;
    return c;
  }, [allCards]);
  const cards = useMemo(
    () => allCards.filter((card) => bucketOf(card.status) === section),
    [allCards, section],
  );
  const TABS = [
    {
      id: "waiting" as const,
      label: "Waiting clearance",
      empty: "Nothing is waiting for clearance.",
    },
    {
      id: "cleared" as const,
      label: "Cleared, awaiting publication",
      empty: "Nothing is cleared and waiting.",
    },
    { id: "published" as const, label: "Published", empty: "No published Data Cards yet." },
  ];
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide">Data Card Queue</h3>
          <p className="text-[11px] text-muted-foreground">
            Verified standalone figures, from clearance to publication.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={cards.length === 0}
            title="Remove every card in this tab for good."
            onClick={() => {
              if (
                !window.confirm("Remove every card in this tab for good? They will not come back.")
              )
                return;
              hide(cards.map((c) => c.id));
            }}
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Clear all
          </Button>
          <Button size="sm" variant="outline" onClick={() => query.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border p-1">
        {TABS.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${active ? "bg-primary text-primary-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"}`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${active ? "bg-primary-foreground/20" : "bg-muted"}`}
              >
                {counts[tab.id]}
              </span>
            </button>
          );
        })}
      </div>
      {cards.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          {TABS.find((t) => t.id === section)!.empty}
        </p>
      ) : (
        <div className="max-h-[640px] space-y-2 overflow-y-auto">
          {cards.map((card) => (
            <article
              key={card.id}
              className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:grid-cols-[96px_1fr_auto]"
            >
              {card.image_url ? (
                <img
                  src={card.image_url}
                  alt={`${card.headline} Data Card`}
                  className="aspect-[1200/1416] w-24 rounded-md border border-border object-cover"
                />
              ) : (
                <div className="aspect-[1200/1416] w-24 rounded-md border border-dashed border-border" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-border px-2 py-0.5 text-[9px] font-bold uppercase">
                    {card.status.replace(/_/g, " ")}
                  </span>
                  <span className="text-[10px] text-muted-foreground">v{card.version}</span>
                </div>
                <h4 className="mt-1 text-sm font-semibold">{card.headline}</h4>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {card.primary_value} {card.primary_unit}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {card.period_label} · {card.geography}
                </p>
                <a
                  href={card.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 block truncate text-[11px] text-primary underline"
                >
                  Source: {card.source_name}
                </a>
                {card.status === "rejected" && card.rejection_reason ? (
                  <p className="mt-1 text-[11px] text-destructive">{card.rejection_reason}</p>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(card)}
                  disabled={card.status === "published"}
                >
                  <Pencil className="mr-1 h-3 w-3" /> Edit
                </Button>
                {card.image_url ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void downloadImage(card.image_url!, card.headline || "mwenendo-data-focus")
                    }
                  >
                    <Download className="mr-1 h-3 w-3" /> Download
                  </Button>
                ) : null}
                {!["pending_review", "approved", "scheduled", "published"].includes(card.status) ? (
                  <Button size="sm" onClick={() => queueMutation.mutate(card.id)}>
                    <CheckCircle2 className="mr-1 h-3 w-3" /> Post
                  </Button>
                ) : null}
                <Input
                  aria-label="Rejection reason"
                  placeholder="Reason"
                  className="h-7 w-36 text-[10px]"
                  value={reason[card.id] ?? ""}
                  onChange={(e) => setReason((v) => ({ ...v, [card.id]: e.target.value }))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(reason[card.id] ?? "").trim().length < 3}
                  onClick={() => rejectMutation.mutate({ id: card.id, why: reason[card.id] ?? "" })}
                >
                  <XCircle className="mr-1 h-3 w-3" /> Reject
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-[11px] text-muted-foreground"
                  onClick={() => hide([card.id])}
                >
                  <Trash2 className="mr-1 h-3 w-3" /> Remove
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {editing ? (
        <DataCardEditor
          cardId={editing.id}
          open
          onOpenChange={(value) => !value && setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
    </section>
  );
}
