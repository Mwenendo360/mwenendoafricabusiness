import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getLeadDetail } from "@/lib/newsroom/commandcentre.functions";
import { formatNairobiTime } from "@/lib/newsroom/time";

type TrailEvent = {
  id: string;
  stage: string;
  level: string;
  message: string;
  created_at: string;
};

/** Full stage-by-stage audit trail for a single newsroom lead. */
export function LeadTrailDialog({
  leadId,
  title,
  onOpenChange,
}: {
  leadId: string | null;
  title?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const detail = useServerFn(getLeadDetail);
  const q = useQuery({
    queryKey: ["newsroom-lead-trail", leadId],
    queryFn: () => detail({ data: { id: leadId as string } }),
    enabled: Boolean(leadId),
    refetchInterval: 45_000,
    refetchIntervalInBackground: false,
    staleTime: 20_000,
  });

  const events = (q.data?.events ?? []) as TrailEvent[];
  const lead = q.data?.lead as
    | {
        status?: string;
        confidence?: number | null;
        last_error?: string | null;
        attempts?: number | null;
      }
    | null
    | undefined;

  return (
    <Dialog open={Boolean(leadId)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{title ?? "Lead audit trail"}</DialogTitle>
          <DialogDescription className="text-xs">
            {lead
              ? `Status ${String(lead.status ?? "—").replace(/_/g, " ")}${
                  lead.confidence != null ? ` · confidence ${lead.confidence}%` : ""
                }${lead.attempts ? ` · ${lead.attempts} attempt(s)` : ""}`
              : "Every stage transition recorded for this story."}
          </DialogDescription>
        </DialogHeader>

        {lead?.last_error && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
            {lead.last_error}
          </p>
        )}

        {q.isLoading ? (
          <div className="grid h-32 place-items-center">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : (
          <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
            {events.map((e) => (
              <div
                key={e.id}
                className={`rounded-lg border p-2 text-[11px] ${
                  e.level === "error"
                    ? "border-destructive/30 bg-destructive/5"
                    : e.level === "warn"
                      ? "border-amber-500/30 bg-amber-500/5"
                      : "border-border bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wide">{e.stage}</span>
                  <span className="text-muted-foreground">{formatNairobiTime(e.created_at)}</span>
                </div>
                <p className="mt-0.5 text-muted-foreground">{e.message}</p>
              </div>
            ))}
            {!events.length && (
              <p className="py-6 text-center text-[11px] text-muted-foreground">
                No stage events recorded yet.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
