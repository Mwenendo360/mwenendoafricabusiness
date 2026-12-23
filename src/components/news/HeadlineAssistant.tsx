import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { auditHeadline, suggestHeadlines } from "@/lib/newsroom/headline.functions";

type Item = { angle: string; headline: string; issues: string[] };

export function HeadlineAssistant({
  headline,
  excerpt,
  body,
  contentType = "",
  onApply,
}: {
  headline: string;
  excerpt: string;
  body: string;
  contentType?: string;
  onApply: (h: string) => void;
}) {
  const auditFn = useServerFn(auditHeadline);
  const suggestFn = useServerFn(suggestHeadlines);
  const [open, setOpen] = useState(false);
  const [issues, setIssues] = useState<string[] | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [reason, setReason] = useState("");

  async function runAudit(h = headline) {
    setAuditing(true);
    try {
      setIssues((await auditFn({ data: { headline: h, contentType } })).issues);
    } catch {
      setIssues(null);
    } finally {
      setAuditing(false);
    }
  }

  async function generate() {
    setLoading(true);
    try {
      const r = await suggestFn({ data: { headline, excerpt, body, instruction, contentType } });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setItems(r.items);
      setReason(r.reason);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not generate headlines.");
    } finally {
      setLoading(false);
    }
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
          void runAudit();
        }}
      >
        <Sparkles className="mr-1.5 h-4 w-4" /> AI headline assistant
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">AI headline assistant</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs font-medium">
          <ShieldCheck className="h-4 w-4" /> House style check (free)
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => runAudit()}
            disabled={auditing}
          >
            {auditing ? <Loader2 className="h-3 w-3 animate-spin" /> : "Re-check"}
          </Button>
        </div>
        {issues === null ? null : issues.length === 0 ? (
          <p className="text-xs text-primary">The headline passes the house checks.</p>
        ) : (
          <ul className="list-disc pl-5 text-xs text-destructive">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          maxLength={300}
          placeholder="Optional steer, e.g. lead with the 14.34% rate"
          className="min-w-[220px] flex-1"
        />
        <Button type="button" size="sm" onClick={generate} disabled={loading}>
          {loading ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-4 w-4" />
          )}
          {items.length ? "Regenerate" : "Rewrite and suggest"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Uses a small amount of AI credit. Nothing changes until you apply a headline.
      </p>

      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((it, idx) => (
            <li key={idx} className="flex items-start gap-3 rounded-md border border-border p-3">
              <div className="flex-1 space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {it.angle}
                </span>
                <p className="font-headline text-base font-semibold leading-snug">{it.headline}</p>
                {it.issues.length > 0 && (
                  <p className="text-xs text-destructive">Check: {it.issues.join("; ")}</p>
                )}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  onApply(it.headline);
                  void runAudit(it.headline);
                  toast.success("Headline applied. Save to keep it.");
                }}
              >
                <Check className="mr-1 h-4 w-4" /> Apply
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
