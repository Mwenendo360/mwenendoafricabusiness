import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Globe, RefreshCw, ShieldCheck } from "lucide-react";
import {
  getExtractionHealth,
  testExtractionProviders,
} from "@/lib/newsroom/commandcentre.functions";

const STATUS_STYLES: Record<string, string> = {
  healthy: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  degraded: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  rate_limited: "bg-orange-500/15 text-orange-600 border-orange-500/30",
  offline: "bg-destructive/15 text-destructive border-destructive/30",
  unconfigured: "bg-muted text-muted-foreground border-border",
};

const STATUS_LABEL: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  rate_limited: "Rate limited",
  offline: "Offline",
  unconfigured: "Not configured",
};

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const parsed = new Date(iso).getTime();
  if (!Number.isFinite(parsed)) return "never";
  const secs = Math.max(0, Math.round((Date.now() - parsed) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  return `${Math.round(secs / 3600)}h ago`;
};

/**
 * Admin view of the web-extraction chain. Newsroom users never choose a
 * provider: this panel only explains which one is carrying traffic and why.
 */
export function ExtractionHealthMonitor() {
  const healthFn = useServerFn(getExtractionHealth);
  const testFn = useServerFn(testExtractionProviders);
  const [testing, setTesting] = useState(false);

  const q = useQuery({
    queryKey: ["newsroom-extraction-health"],
    queryFn: () => healthFn({}),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  const d = q.data;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Web extraction providers</h3>
        </div>
        <button
          type="button"
          disabled={testing}
          onClick={async () => {
            setTesting(true);
            try {
              await testFn({});
              await q.refetch();
            } finally {
              setTesting(false);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`} />
          {testing ? "Testing…" : "Test providers"}
        </button>
      </div>

      <p className="mb-3 text-[11px] text-muted-foreground">
        Jina Reader runs first. If it is rate limited, slow or returns unusable content, traffic
        moves automatically to Crawl4AI, so discovery, roundups, research and publishing keep
        running.
      </p>

      <div className="grid gap-2 sm:grid-cols-2">
        {(d?.providers ?? []).map((p) => (
          <div key={p.id} className="rounded-lg border border-border/60 bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold">{p.label}</p>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[p.status] ?? STATUS_STYLES.unconfigured}`}
              >
                {STATUS_LABEL[p.status] ?? p.status}
              </span>
            </div>
            <p className="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
              {p.role === "primary" ? "Primary" : "Fallback"}
              {d?.current_provider === p.id ? " · in use" : ""}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">{p.detail}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
              <dt className="text-muted-foreground">Requests</dt>
              <dd className="text-right">{p.requests}</dd>
              <dt className="text-muted-foreground">Extracted</dt>
              <dd className="text-right">{p.successes}</dd>
              <dt className="text-muted-foreground">Failed</dt>
              <dd className="text-right">{p.failures}</dd>
              <dt className="text-muted-foreground">Rate limits</dt>
              <dd className="text-right">{p.rate_limits}</dd>
              <dt className="text-muted-foreground">Avg time</dt>
              <dd className="text-right">{p.avg_response_ms}ms</dd>
              <dt className="text-muted-foreground">Last success</dt>
              <dd className="text-right">{ago(p.last_success_at)}</dd>
            </dl>
            {p.last_error ? (
              <p className="mt-1 line-clamp-2 text-[10px] text-destructive">{p.last_error}</p>
            ) : null}
          </div>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
        <Mini title="Extractions" value={String(d?.total_extractions ?? 0)} />
        <Mini title="Cache hits" value={String(d?.cache_hits ?? 0)} />
        <Mini title="Cached URLs" value={String(d?.cached_urls ?? 0)} />
        <Mini title="Failovers" value={String(d?.fallback_count ?? 0)} />
      </div>

      {d?.recent_failovers?.length ? (
        <div className="mt-3">
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" /> Recent failovers
          </p>
          <ul className="space-y-1">
            {d.recent_failovers.map((f, i) => (
              <li key={`${f.at}-${i}`} className="truncate text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">
                  {f.from} → {f.to}
                </span>{" "}
                · {f.reason} · {ago(f.at)} · {f.url}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Mini({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/60 bg-surface p-2">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}
