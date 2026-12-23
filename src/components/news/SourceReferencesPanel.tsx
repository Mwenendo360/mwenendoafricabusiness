import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Link2, Trash2 } from "lucide-react";

export type SourceRef = {
  url: string;
  title?: string;
  source?: string;
  domain?: string;
  snippet?: string;
  kind?: "primary" | "secondary" | "trending" | "related" | "manual" | "idea";
};

export function normalizeSources(raw: unknown): SourceRef[] {
  if (!Array.isArray(raw)) return [];
  const out: SourceRef[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string") {
      const u = item.trim();
      if (!u || seen.has(u)) continue;
      seen.add(u);
      out.push({ url: u, kind: "manual" });
    } else if (
      item &&
      typeof item === "object" &&
      typeof (item as { url?: unknown }).url === "string"
    ) {
      const r = item as SourceRef;
      const u = r.url.trim();
      if (!u || seen.has(u)) continue;
      seen.add(u);
      out.push({ ...r, url: u });
    }
  }
  return out;
}

export function isLikelyUrl(s: string) {
  if (!s) return false;
  try {
    const u = new URL(s);
    return /^https?:$/.test(u.protocol);
  } catch {
    return false;
  }
}

export function SourceReferencesPanel({
  sources,
  onChange,
  compact = false,
}: {
  sources: SourceRef[];
  onChange: (next: SourceRef[]) => void;
  compact?: boolean;
}) {
  const [primaryUrl, setPrimaryUrl] = useState("");
  const [secondaryUrl, setSecondaryUrl] = useState("");

  useEffect(() => {
    setPrimaryUrl(sources.find((s) => s.kind === "primary")?.url ?? "");
    setSecondaryUrl(sources.find((s) => s.kind === "secondary")?.url ?? "");
  }, [sources]);

  function applyManualSource(slot: "primary" | "secondary", url: string) {
    const trimmed = url.trim();
    if (slot === "primary") setPrimaryUrl(trimmed);
    else setSecondaryUrl(trimmed);
    if (!trimmed) {
      onChange(sources.filter((s) => s.kind !== slot));
      return;
    }
    if (!isLikelyUrl(trimmed)) {
      toast.error("Enter a valid http(s) URL");
      return;
    }
    let domain = "";
    try {
      domain = new URL(trimmed).hostname.replace(/^www\./, "");
    } catch {
      /* ignore */
    }
    const without = sources.filter((s) => s.kind !== slot && s.url !== trimmed);
    onChange([...without, { url: trimmed, kind: slot, domain, source: domain }]);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold flex items-center gap-1.5">
          <Link2 className="h-3.5 w-3.5 text-primary" /> Source references
          <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            {sources.length}
          </span>
        </p>
      </div>
      {!compact && (
        <p className="text-[11px] text-muted-foreground">
          Credible URLs the AI MUST prioritize and preserve when drafting, rewriting, humanizing,
          and fact-checking.
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1 text-xs">
          <span className="font-medium">Primary URL</span>
          <input
            type="url"
            value={primaryUrl}
            onChange={(e) => setPrimaryUrl(e.target.value)}
            onBlur={(e) => applyManualSource("primary", e.target.value)}
            placeholder="https://example.com/article"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
        </label>
        <label className="block space-y-1 text-xs">
          <span className="font-medium">Secondary URL</span>
          <input
            type="url"
            value={secondaryUrl}
            onChange={(e) => setSecondaryUrl(e.target.value)}
            onBlur={(e) => applyManualSource("secondary", e.target.value)}
            placeholder="https://other-source.com/article"
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
        </label>
      </div>
      {sources.length > 0 && (
        <ul className="space-y-1.5 text-xs max-h-44 overflow-auto">
          {sources.map((s) => (
            <li
              key={s.url}
              className="flex items-center gap-2 rounded border border-border bg-background px-2 py-1.5"
            >
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
                {s.kind ?? "src"}
              </span>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 truncate text-primary hover:underline"
                title={s.title || s.url}
              >
                {s.source || s.domain || s.url}
              </a>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:text-foreground"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => onChange(sources.filter((x) => x.url !== s.url))}
                title="Remove source"
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
