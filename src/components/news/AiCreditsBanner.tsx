import { AlertTriangle } from "lucide-react";
import { useAiAvailability } from "@/hooks/use-ai-availability";
import { formatNairobiTime } from "@/lib/newsroom/time";

/**
 * Shown only when AI help is paused. The newsroom itself stays open: this is a
 * notice, never a block.
 */
export function AiCreditsBanner() {
  const status = useAiAvailability();
  if (status.available) return null;

  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div>
        <p className="font-medium">{status.reason} The newsroom is running by hand.</p>
        <p className="text-muted-foreground">
          Writing, editing, uploading and editing images, picture posts, link posts, social review,
          scheduling and publishing all still work as normal. Only the buttons that ask the AI for
          help are paused
          {status.resumesAt
            ? `; they are tried again after ${formatNairobiTime(status.resumesAt)}`
            : ""}
          .
        </p>
      </div>
    </div>
  );
}
