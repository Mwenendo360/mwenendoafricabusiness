import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarClock,
  Send,
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  approveQuoteCard,
  deleteQuoteCard,
  listQuoteCards,
  postQuoteCardNow,
  queueQuoteCard,
  rejectQuoteCard,
  rescheduleQuoteCard,
  setQuoteCardMode,
  type QuoteCardRow,
  type QuoteMode,
} from "@/lib/newsroom/quote-card.functions";
import { downloadImage } from "@/lib/newsroom/download-image";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import { QuoteCardEditor } from "./QuoteCardEditor";

type Bucket = "waiting" | "cleared" | "published";
const bucketOf = (s: string): Bucket =>
  s === "published"
    ? "published"
    : ["approved", "scheduled", "pending_review"].includes(s)
      ? "cleared"
      : "waiting";
const TABS: Array<{ id: Bucket; label: string; empty: string }> = [
  {
    id: "waiting",
    label: "Waiting clearance",
    empty: "No quotes waiting. Add one with New quote.",
  },
  {
    id: "cleared",
    label: "Cleared, awaiting publication",
    empty: "Nothing is cleared and waiting.",
  },
  { id: "published", label: "Published", empty: "No published quote cards yet." },
];

export function QuoteCardQueue() {
  const list = useServerFn(listQuoteCards);
  const queue = useServerFn(queueQuoteCard);
  const reject = useServerFn(rejectQuoteCard);
  const del = useServerFn(deleteQuoteCard);
  const setMode = useServerFn(setQuoteCardMode);
  const approve = useServerFn(approveQuoteCard);
  const postNow = useServerFn(postQuoteCardNow);
  const reschedule = useServerFn(rescheduleQuoteCard);
  const qc = useQueryClient();
  const [editing, setEditing] = useState<QuoteCardRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [section, setSection] = useState<Bucket>("waiting");
  const [repostAt, setRepostAt] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["quote-cards"],
    queryFn: () => list(),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["quote-cards"] });
    void qc.invalidateQueries({ queryKey: ["social-queue"] });
  };
  const onErr = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Something went wrong");
  const postM = useMutation({
    mutationFn: (id: string) => queue({ data: { id } }),
    onSuccess: () => {
      toast.success(
        "Quote card cleared in Auto. It posts automatically, one quote per network every 30 minutes.",
      );
      refresh();
    },
    onError: onErr,
  });
  const rejectM = useMutation({
    mutationFn: (v: { id: string; why: string }) => reject({ data: { id: v.id, reason: v.why } }),
    onSuccess: refresh,
    onError: onErr,
  });
  const delM = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: () => {
      toast.success("Quote card deleted");
      refresh();
    },
    onError: onErr,
  });
  const modeM = useMutation({
    mutationFn: (v: { id: string; mode: QuoteMode }) => setMode({ data: v }),
    onSuccess: refresh,
    onError: onErr,
  });
  const approveM = useMutation({
    mutationFn: (id: string) => approve({ data: { id } }),
    onSuccess: () => {
      toast.success("Approved. It posts automatically at the next free slot.");
      refresh();
    },
    onError: onErr,
  });
  const nowM = useMutation({
    mutationFn: (id: string) => postNow({ data: { id } }),
    onSuccess: () => {
      toast.success("Sent to the networks.");
      refresh();
    },
    onError: onErr,
  });
  const rescheduleM = useMutation({
    mutationFn: (v: { id: string; when: string }) => reschedule({ data: v }),
    onSuccess: (r) => {
      toast.success(`Repost scheduled for ${formatNairobiDateTime(r.when)}.`);
      refresh();
    },
    onError: onErr,
  });
  const all = query.data?.cards ?? [];
  const counts = useMemo(() => {
    const c = { waiting: 0, cleared: 0, published: 0 };
    for (const x of all) c[bucketOf(x.status)]++;
    return c;
  }, [all]);
  const cards = all.filter((c) => bucketOf(c.status) === section);

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide">Quote Cards Queue</h3>
          <p className="text-[11px] text-muted-foreground">
            Externally verified quotes. Cleared cards start in Auto and post when no quote went out
            in the last 30 minutes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> New quote
          </Button>
          <Button size="sm" variant="outline" aria-label="Refresh" onClick={() => query.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border p-1">
        {TABS.map((t) => {
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${active ? "bg-primary text-primary-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"}`}
            >
              {t.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${active ? "bg-primary-foreground/20" : "bg-muted"}`}
              >
                {counts[t.id]}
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
        <div className="menu-scroller max-h-[640px] space-y-2 overflow-y-auto pr-1">
          {cards.map((card) => (
            <article
              key={card.id}
              className="grid gap-3 rounded-lg border border-border bg-surface p-3 sm:grid-cols-[96px_1fr_auto]"
            >
              {card.image_url ? (
                <img
                  src={card.image_url}
                  alt={`Quote card: ${card.speaker_name}`}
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
                  {card.verified ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-primary">
                      <ShieldCheck className="h-3 w-3" /> Verified
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-destructive">Not verified</span>
                  )}
                </div>
                <p className="mt-1 text-sm font-semibold">“{card.quote}”</p>
                <p className="text-[11px] text-muted-foreground">
                  {card.speaker_name}, {card.organisation}
                </p>
                {card.source_name ? (
                  card.source_url ? (
                    <a
                      href={card.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 block truncate text-[11px] text-primary underline"
                    >
                      Source: {card.source_name}
                    </a>
                  ) : (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Source: {card.source_name}
                    </p>
                  )
                ) : null}
                {card.social_lead ? (
                  <p className="mt-1 whitespace-pre-line rounded border border-border p-2 text-[11px]">
                    <span className="font-semibold">Caption: </span>
                    {card.social_lead}
                  </p>
                ) : null}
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
                      void downloadImage(card.image_url!, `mwenendo-quote-${card.speaker_name}`)
                    }
                  >
                    <Download className="mr-1 h-3 w-3" /> Download
                  </Button>
                ) : null}
                {bucketOf(card.status) === "waiting" ? (
                  <Button
                    size="sm"
                    disabled={postM.isPending}
                    onClick={() => postM.mutate(card.id)}
                  >
                    <CheckCircle2 className="mr-1 h-3 w-3" /> Clear post
                  </Button>
                ) : null}
                {bucketOf(card.status) === "cleared" ? (
                  <>
                    <div
                      role="group"
                      aria-label="Posting mode"
                      className="flex rounded-md border border-border p-0.5"
                    >
                      {(["auto", "hybrid", "manual"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          disabled={modeM.isPending}
                          onClick={() => modeM.mutate({ id: card.id, mode: m })}
                          className={`flex-1 rounded px-2 py-1 text-[10px] font-semibold capitalize ${card.mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <p className="max-w-36 text-[10px] text-muted-foreground">
                      {card.mode === "auto"
                        ? "Posts automatically."
                        : card.mode === "hybrid"
                          ? card.approved
                            ? "Approved, posts automatically."
                            : "Posts automatically once approved."
                          : "Posts only when you press Post now."}
                    </p>
                    {card.mode === "hybrid" && !card.approved ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={approveM.isPending}
                        onClick={() => approveM.mutate(card.id)}
                      >
                        <CheckCircle2 className="mr-1 h-3 w-3" /> Approve
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={nowM.isPending}
                      onClick={() => nowM.mutate(card.id)}
                    >
                      <Send className="mr-1 h-3 w-3" /> Post now
                    </Button>
                  </>
                ) : null}
                {card.status === "published" ? (
                  <>
                    <Input
                      aria-label="Repost date and time"
                      type="datetime-local"
                      className="h-7 w-36 text-[10px]"
                      value={repostAt[card.id] ?? ""}
                      onChange={(e) => setRepostAt((v) => ({ ...v, [card.id]: e.target.value }))}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rescheduleM.isPending || !(repostAt[card.id] ?? "")}
                      onClick={() => rescheduleM.mutate({ id: card.id, when: repostAt[card.id] })}
                    >
                      <CalendarClock className="mr-1 h-3 w-3" /> Reschedule
                    </Button>
                  </>
                ) : null}
                {card.status !== "published" ? (
                  <>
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
                      onClick={() => rejectM.mutate({ id: card.id, why: reason[card.id] ?? "" })}
                    >
                      <XCircle className="mr-1 h-3 w-3" /> Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[11px] text-muted-foreground"
                      onClick={() => {
                        if (
                          window.confirm(
                            "Delete this quote card for good? It will never be published.",
                          )
                        )
                          delM.mutate(card.id);
                      }}
                    >
                      <Trash2 className="mr-1 h-3 w-3" /> Delete
                    </Button>
                  </>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
      <QuoteCardEditor
        card={editing}
        open={creating || Boolean(editing)}
        onOpenChange={(v) => {
          if (!v) {
            setEditing(null);
            setCreating(false);
          }
        }}
        onSaved={refresh}
      />
    </section>
  );
}
