import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Loader2,
  PenSquare,
  Plus,
  Trash2,
  Undo2,
  Zap,
} from "lucide-react";
import {
  clearBoardDrafts,
  getBoard,
  moveBoardCard,
  recallBoardArticle,
  removeBoardDraft,
} from "@/lib/newsroom/board.functions";
import { writeLeadWithAiNow } from "@/lib/newsroom/commandcentre.functions";
import { STATUS_STEP_LABEL } from "@/lib/newsroom/config";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  BOARD_COLUMNS,
  ROLE_LABEL,
  can,
  type BoardColumn,
  type NewsroomRole,
} from "@/lib/newsroom/roles";
import type { BoardCard } from "@/lib/newsroom/board.server";
import { NEWS_CATEGORIES } from "@/lib/news-categories";
import { PendingEditBadge, PendingEditsNotice } from "@/components/news/PendingEdits";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

const categoryLabel = (slug: string | null) =>
  NEWS_CATEGORIES.find((c) => c.slug === slug)?.label ?? null;
const when = (iso: string | null) => (iso ? formatNairobiDateTime(iso) : "");

type Move = { to: "draft" | "in_work" | "ready"; label: string; back?: boolean };

/** The moves a person may make from a column. Publishing and scheduling happen inside the article editor. */
function movesFor(column: BoardColumn, role: NewsroomRole): Move[] {
  if (column === "draft") return [{ to: "in_work", label: "Start work" }];
  if (column === "in_work")
    return [
      { to: "draft", label: "Back to draft", back: true },
      { to: "ready", label: "Send to editors" },
    ];
  if (column === "ready" && can(role, "approve"))
    return [{ to: "in_work", label: "Send back", back: true }];
  return [];
}

/** The newsroom workflow board: every article in Draft, In work, Ready, Scheduled or Published. */
export function EditorialBoard({
  role,
  onNewArticle,
}: {
  role: NewsroomRole;
  onNewArticle?: () => void;
}) {
  const qc = useQueryClient();
  const boardFn = useServerFn(getBoard);
  const moveFn = useServerFn(moveBoardCard);
  const writeLeadFn = useServerFn(writeLeadWithAiNow);
  const staff = can(role, "editAnyArticle");
  const [onlyMine, setOnlyMine] = useState(false);

  const q = useQuery({
    queryKey: ["newsroom-board", onlyMine],
    queryFn: () => boardFn({ data: { onlyMine } }),
    refetchInterval: 60_000,
    staleTime: 45_000,
  });
  const syncAll = () => {
    void qc.invalidateQueries({ queryKey: ["newsroom-board"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-articles"] });
  };
  const move = useMutation({
    mutationFn: (v: { id: string; to: Move["to"] }) => moveFn({ data: v }),
    onSuccess: () => syncAll(),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not move the article"),
  });
  const publishLead = useMutation({
    mutationFn: (leadId: string) => writeLeadFn({ data: { id: leadId } }),
    onSuccess: (res) => {
      if (res.outcome === "published") {
        toast.success("Article written, verified and published live!");
      } else {
        toast.info(res.reason ?? `Pipeline status: ${res.outcome.replace(/_/g, " ")}`);
      }
      syncAll();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not publish pipeline lead"),
  });

  const removeFn = useServerFn(removeBoardDraft);
  const clearDraftsFn = useServerFn(clearBoardDrafts);
  const recallFn = useServerFn(recallBoardArticle);
  // The article or stage an editor is about to remove, clear or recall; nothing happens until they confirm.
  const [ask, setAsk] = useState<
    | { kind: "remove" | "recall"; card: BoardCard }
    | { kind: "clear_drafts"; total: number }
    | null
  >(null);
  const act = useMutation({
    mutationFn: (v: { kind: "remove" | "recall"; id: string } | { kind: "clear_drafts" }) => {
      if (v.kind === "clear_drafts") return clearDraftsFn({ data: { onlyMine } });
      return v.kind === "remove"
        ? removeFn({ data: { id: v.id } })
        : recallFn({ data: { id: v.id } });
    },
    onSuccess: (res, v) => {
      setAsk(null);
      if (v.kind === "clear_drafts") {
        const count =
          res && typeof res === "object" && "cleared" in res && typeof res.cleared === "number"
            ? res.cleared
            : 0;
        toast.success(
          count > 0
            ? `Cleared ${count} item${count === 1 ? "" : "s"} from Draft`
            : "Draft stage is already empty",
        );
      } else {
        toast.success(
          v.kind === "remove"
            ? "Draft removed"
            : "Article recalled from the site and returned to Draft",
        );
      }
      syncAll();
    },
    onError: (e, v) =>
      toast.error(
        e instanceof Error
          ? e.message
          : v.kind === "clear_drafts"
            ? "Could not clear the Draft backlog"
            : v.kind === "remove"
              ? "Could not remove the draft"
              : "Could not recall the article",
      ),
  });

  return (
    <section aria-label="Workflow board" className="space-y-3">
      <PendingEditsNotice role={role} />
      <div className="flex flex-wrap items-center gap-2">
        {onNewArticle ? (
          <button
            type="button"
            onClick={onNewArticle}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" /> New article
          </button>
        ) : (
          <Link
            to="/newsroom"
            search={{ section: "Editorial", view: "write", tab: "blank" }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" /> New article
          </Link>
        )}
        {staff && (
          <button
            type="button"
            aria-pressed={onlyMine}
            onClick={() => setOnlyMine((v) => !v)}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold ${onlyMine ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:bg-muted"}`}
          >
            Only my articles
          </button>
        )}
        {staff && (q.data?.activeLeadCount ?? 0) > 0 && (
          <Link
            to="/newsroom"
            search={{ section: "Editorial", view: "progress", tab: "leads" }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
          >
            {q.data?.activeLeadCount} active pipeline{" "}
            {q.data?.activeLeadCount === 1 ? "lead" : "leads"} synced
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
        <Link
          to="/newsroom"
          search={{ section: "Editorial", view: "articles" }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          Manage live articles
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <span className="ml-auto text-xs text-muted-foreground">
          {staff ? "Showing drafts, pipeline leads & articles." : "Showing your articles."} You are
          signed in as {ROLE_LABEL[role]}.
        </span>
      </div>

      {q.isLoading ? (
        <div className="grid min-h-40 place-items-center">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
        </div>
      ) : q.isError || !q.data ? (
        <p role="alert" className="rounded-lg border border-border bg-card p-4 text-sm">
          {q.error instanceof Error ? q.error.message : "The board could not be loaded."}
        </p>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="grid min-w-[1100px] grid-cols-5 gap-3">
            {BOARD_COLUMNS.map((col) => {
              const data = q.data.columns[col.id];
              return (
                <div
                  key={col.id}
                  role="group"
                  aria-label={`${col.label} column`}
                  className="rounded-2xl border border-border bg-card p-3 shadow-soft"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wide">{col.label}</h2>
                    <div className="flex items-center gap-1.5">
                      {col.id === "draft" && data.total > 0 && (
                        <button
                          type="button"
                          disabled={act.isPending}
                          onClick={() => setAsk({ kind: "clear_drafts", total: data.total })}
                          className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground hover:border-destructive/50 hover:text-destructive disabled:opacity-50"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                          Clear all
                        </button>
                      )}
                      <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold tabular-nums text-primary-foreground">
                        {data.total}
                      </span>
                    </div>
                  </div>
                  <p className="mb-2 mt-0.5 text-[10px] leading-snug text-muted-foreground">
                    {col.blurb}
                  </p>
                  <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
                    {data.cards.length === 0 && (
                      <li className="rounded-lg border border-dashed border-border p-3 text-center text-[11px] text-muted-foreground">
                        Nothing here
                      </li>
                    )}
                    {data.cards.map((card) => (
                      <BoardCardItem
                        key={card.kind === "lead" ? `lead:${card.id}` : card.id}
                        card={card}
                        column={col.id}
                        role={role}
                        busy={move.isPending && move.variables?.id === card.id}
                        publishing={publishLead.isPending && publishLead.variables === card.id}
                        onMove={(to) => move.mutate({ id: card.id, to })}
                        onAsk={(kind) => setAsk({ kind, card })}
                        onPublishLead={() => publishLead.mutate(card.id)}
                      />
                    ))}
                    {data.total > data.cards.length && (
                      <li className="px-1 text-[10px] text-muted-foreground">
                        Showing the newest {data.cards.length} of {data.total}.
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <AlertDialog
        open={!!ask}
        onOpenChange={(open) => {
          if (!open && !act.isPending) setAsk(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {ask?.kind === "clear_drafts"
                ? "Clear all Draft items?"
                : ask?.kind === "remove"
                  ? "Remove this draft?"
                  : "Recall this article?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ask?.kind === "clear_drafts"
                ? staff && !onlyMine
                  ? `All ${ask.total} item${ask.total === 1 ? "" : "s"} in the Draft stage will be cleared: draft articles will be deleted and unstarted pipeline leads will be archived. Items in In work, Ready, Scheduled and Published will not be affected.`
                  : `All ${ask.total} of your draft article${ask.total === 1 ? "" : "s"} in the Draft stage will be removed. This cannot be undone.`
                : ask?.kind === "remove"
                  ? `“${ask.card.title || "Untitled article"}” will be deleted for good. This cannot be undone.`
                  : `“${ask?.card.title || "Untitled article"}” will come off the site straight away and return to In work, where it can be corrected and published again.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (!ask) return;
                if (ask.kind === "clear_drafts") {
                  act.mutate({ kind: "clear_drafts" });
                } else {
                  act.mutate({ kind: ask.kind, id: ask.card.id });
                }
              }}
            >
              {act.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {ask?.kind === "clear_drafts"
                ? "Clear all drafts"
                : ask?.kind === "remove"
                  ? "Remove draft"
                  : "Recall article"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function BoardCardItem({
  card,
  column,
  role,
  busy,
  publishing,
  onMove,
  onAsk,
  onPublishLead,
}: {
  card: BoardCard;
  column: BoardColumn;
  role: NewsroomRole;
  busy: boolean;
  publishing: boolean;
  onMove: (to: Move["to"]) => void;
  onAsk: (kind: "remove" | "recall") => void;
  onPublishLead: () => void;
}) {
  const staff = can(role, "editAnyArticle");
  const isLead = card.kind === "lead";
  const needsAttention =
    isLead &&
    (Boolean(card.needs_review) || card.lead_status === "needs_review" || card.lead_status === "failed");
  // A writer may open their own article until an editor has cleared it.
  const canOpen =
    !isLead && (staff || (card.mine && column !== "published" && column !== "scheduled"));
  const label = categoryLabel(card.category);
  const stepLabel = isLead
    ? (STATUS_STEP_LABEL[card.lead_status ?? ""] ?? card.lead_status ?? "Pipeline lead")
    : null;
  const accentClass = isLead
    ? needsAttention
      ? "border-l-amber-500"
      : "border-l-sky-500"
    : "border-l-primary";

  return (
    <li className={`rounded-lg border border-border border-l-4 ${accentClass} bg-surface p-2.5`}>
      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span className="truncate">{label ?? "No pillar yet"}</span>
        {isLead ? (
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${
              needsAttention
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
            }`}
          >
            {needsAttention ? "Lead · Attention" : "Pipeline lead"}
          </span>
        ) : (
          card.mine && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-semibold text-foreground">
              Mine
            </span>
          )
        )}
      </div>
      {canOpen ? (
        <Link
          to="/news/edit/$id"
          params={{ id: card.id }}
          className="mt-1 block text-xs font-medium leading-snug hover:underline"
        >
          {card.title || "Untitled article"}
        </Link>
      ) : (
        <p className="mt-1 text-xs font-medium leading-snug">{card.title || "Untitled article"}</p>
      )}
      <p className="mt-1 text-[10px] text-muted-foreground">
        {isLead && stepLabel ? <span className="font-semibold text-foreground/80">{stepLabel} · </span> : null}
        {card.author_name ? `${card.author_name} · ` : ""}
        {when(
          column === "published" || column === "scheduled" ? card.published_at : card.updated_at,
        )}
      </p>
      {isLead && card.last_error && (
        <p className="mt-1 line-clamp-2 text-[10px] text-amber-700 dark:text-amber-300">
          {card.last_error}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {isLead ? (
          <>
            {staff && (
              <button
                type="button"
                disabled={publishing}
                onClick={onPublishLead}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {publishing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Zap className="h-3 w-3" />
                )}
                Finish &amp; publish now
              </button>
            )}
            <Link
              to="/newsroom"
              search={{ section: "Editorial", view: "progress", tab: "leads" }}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:bg-muted"
            >
              View in Leads
              <ArrowRight className="h-3 w-3" />
            </Link>
          </>
        ) : (
          <>
            {movesFor(column, role).map((m) => (
              <button
                key={m.to}
                type="button"
                disabled={busy}
                onClick={() => onMove(m.to)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold disabled:opacity-50 ${m.back ? "border-border text-muted-foreground hover:bg-muted" : "border-primary/40 text-primary hover:bg-primary/10"}`}
              >
                {m.back && <ArrowLeft className="h-3 w-3" />}
                {m.label}
                {!m.back && <ArrowRight className="h-3 w-3" />}
              </button>
            ))}
            {column === "draft" && (staff || card.mine) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAsk("remove")}
                aria-label={`Remove ${card.title || "untitled article"}`}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:border-destructive/50 hover:text-destructive disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" /> Remove
              </button>
            )}
            {column === "published" && staff && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAsk("recall")}
                aria-label={`Recall ${card.title || "untitled article"}`}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50"
              >
                <Undo2 className="h-3 w-3" /> Recall
              </button>
            )}
            {column === "published" && <PendingEditBadge role={role} postId={card.id} />}
            {column === "ready" && staff && (
              <Link
                to="/news/edit/$id"
                params={{ id: card.id }}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90"
              >
                <PenSquare className="h-3 w-3" /> Review and publish
              </Link>
            )}
            {column === "ready" && !staff && (
              <span className="text-[10px] text-muted-foreground">With the editors</span>
            )}
            {column === "published" && card.slug && (
              <Link
                to="/news/$slug"
                params={{ slug: card.slug }}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:bg-muted"
              >
                <ExternalLink className="h-3 w-3" /> View on site
              </Link>
            )}
          </>
        )}
      </div>
    </li>
  );
}
