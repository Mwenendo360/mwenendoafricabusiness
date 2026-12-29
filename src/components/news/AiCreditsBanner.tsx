import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAiAvailability } from "@/hooks/use-ai-availability";
import { recheckAiStatus } from "@/lib/newsroom/ai-status.functions";
import { formatNairobiTime } from "@/lib/newsroom/time";

/**
 * Shown only when AI help is paused. The newsroom itself stays open: this is a
 * notice, never a block.
 */
export function AiCreditsBanner() {
  const status = useAiAvailability();
  const queryClient = useQueryClient();
  const recheck = useServerFn(recheckAiStatus);

  const recheckMut = useMutation({
    mutationFn: () => recheck({}),
    onSuccess: (next) => {
      queryClient.setQueryData(["ai-status"], next);
      if (next.available) {
        toast.success("Gemini AI is back online and ready.");
      } else {
        toast.error(next.reason || "AI is still unavailable.");
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not recheck AI."),
  });

  if (status.available) return null;

  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div>
          <p className="font-medium">{status.reason} The newsroom is running by hand.</p>
          <p className="text-muted-foreground">
            Writing, editing, uploading and editing images, picture posts, link posts, social
            review, scheduling and publishing all still work as normal. Only the buttons that ask
            the AI for help are paused
            {status.resumesAt
              ? `; they are tried again after ${formatNairobiTime(status.resumesAt)}`
              : ""}
            .
          </p>
        </div>
      </div>
      <button
        type="button"
        disabled={recheckMut.isPending}
        onClick={() => recheckMut.mutate()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-600/30 bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
      >
        {recheckMut.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="h-3.5 w-3.5" />
        )}
        Recheck AI
      </button>
    </div>
  );
}
