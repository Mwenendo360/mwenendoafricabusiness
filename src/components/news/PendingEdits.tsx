import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Check, FilePenLine, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  approveHeldRevision,
  listApprovals,
  rejectHeldRevision,
} from "@/lib/newsroom/approvals.functions";
import { can, type NewsroomRole } from "@/lib/newsroom/roles";

/** Edits to live articles that wait for an editor. People who cannot approve get an empty list and no request. */
export function usePendingEdits(role: NewsroomRole) {
  const list = useServerFn(listApprovals);
  const q = useQuery({
    queryKey: ["newsroom-approvals"],
    queryFn: () => list(),
    enabled: can(role, "approve"),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  return q.data?.revisions ?? [];
}
type PendingEdit = ReturnType<typeof usePendingEdits>[number];

function ReviewDialog({
  edits,
  open,
  onOpenChange,
}: {
  edits: PendingEdit[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const approve = useServerFn(approveHeldRevision);
  const reject = useServerFn(rejectHeldRevision);
  const act = useMutation({
    mutationFn: (v: { id: string; accept: boolean }) =>
      (v.accept ? approve : reject)({ data: { id: v.id } }),
    onSuccess: (_d, v) => {
      toast.success(v.accept ? "Edit approved and live" : "Edit rejected");
      for (const key of ["newsroom-approvals", "newsroom-board", "newsroom-articles"])
        void qc.invalidateQueries({ queryKey: [key] });
      if (edits.length <= 1) onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "The edit could not be saved"),
  });
  const busy = (id: string) => act.isPending && act.variables?.id === id;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edits to live articles</DialogTitle>
          <DialogDescription>
            Each edit stays off the site until an editor approves it. Rejecting keeps the live
            article as it is.
          </DialogDescription>
        </DialogHeader>
        {edits.length === 0 && <p className="text-sm text-muted-foreground">Nothing waiting.</p>}
        <ul className="space-y-4">
          {edits.map((r) => (
            <li key={r.id} className="rounded-lg border border-border bg-card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Proposed version {r.version_number}
              </p>
              <div className="mt-2 grid gap-4 md:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-muted-foreground">Live now</p>
                  <h3 className="text-sm font-semibold leading-snug">{r.live?.title}</h3>
                  <p className="mt-1 line-clamp-6 whitespace-pre-line text-xs">{r.live?.excerpt}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-primary">Proposed</p>
                  <h3 className="text-sm font-semibold leading-snug">{r.title}</h3>
                  <p className="mt-1 line-clamp-6 whitespace-pre-line text-xs">{r.summary}</p>
                </div>
              </div>
              {r.live?.body !== r.content && (
                <p className="mt-2 text-xs text-muted-foreground">The article body also changes.</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={busy(r.id)}
                  onClick={() => act.mutate({ id: r.id, accept: true })}
                >
                  <Check className="h-4 w-4" /> Approve edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy(r.id)}
                  onClick={() => act.mutate({ id: r.id, accept: false })}
                >
                  <X className="h-4 w-4" /> Reject edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** A line above the board and the articles list, shown only while edits to live articles wait for an editor. */
export function PendingEditsNotice({ role }: { role: NewsroomRole }) {
  const edits = usePendingEdits(role);
  const [open, setOpen] = useState(false);
  if (edits.length === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <FilePenLine className="h-3.5 w-3.5 text-primary" />
        {edits.length === 1
          ? "1 edit to a live article is waiting for an editor."
          : `${edits.length} edits to live articles are waiting for an editor.`}
      </span>
      <Button size="sm" onClick={() => setOpen(true)}>
        Review edits
      </Button>
      <ReviewDialog edits={edits} open={open} onOpenChange={setOpen} />
    </div>
  );
}

/** Marks one article that has an edit waiting; pressing it opens that edit for review. */
export function PendingEditBadge({ role, postId }: { role: NewsroomRole; postId: string }) {
  const edits = usePendingEdits(role).filter((e) => e.post_id === postId);
  const [open, setOpen] = useState(false);
  if (edits.length === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90"
      >
        <FilePenLine className="h-3 w-3" /> Edit waiting
      </button>
      <ReviewDialog edits={edits} open={open} onOpenChange={setOpen} />
    </>
  );
}
