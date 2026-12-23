import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { airClock, airTimeIssue } from "@/lib/tv-air";

/** Lets an editor give a cleared podcast episode or chart a planned air time for the Mwenendo TV ticker, or take it off. */
export function AirTimeControl({
  name,
  airAt,
  busy,
  onSet,
}: {
  name: string;
  airAt: string | null;
  busy: boolean;
  onSet: (iso: string | null) => void;
}) {
  const [value, setValue] = useState("");
  const submit = () => {
    const at = new Date(value);
    const iso = Number.isNaN(at.getTime()) ? "" : at.toISOString();
    const issue = airTimeIssue(iso, Date.now());
    if (issue) {
      toast.error(issue);
      return;
    }
    onSet(iso);
    setValue("");
  };
  return (
    <div role="group" aria-label={`Air time for ${name}`} className="space-y-1.5 pt-1">
      {airAt && (
        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
          <CalendarClock className="h-3.5 w-3.5 text-brand" aria-hidden /> On the Mwenendo TV
          ticker: airs {airClock(airAt)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="datetime-local"
          aria-label="Air time"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-8 rounded-md border border-border bg-background px-2 text-xs"
        />
        <Button size="sm" variant="outline" disabled={busy || !value} onClick={submit}>
          {airAt ? "Change air time" : "Set air time"}
        </Button>
        {airAt && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onSet(null)}>
            Remove air time
          </Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Optional. The time shows on the Mwenendo TV ticker with a countdown. Nothing goes out by
        itself: you still press Publish now.
      </p>
    </div>
  );
}
