import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Send,
  ArrowRight,
  BarChart3,
  Clock,
  FileText,
  Hand,
  Image,
  ListChecks,
  PenLine,
  Radio,
  RotateCw,
  Timer,
} from "lucide-react";
import { toast } from "sonner";
import {
  getFeedHealth,
  refreshFeedNow,
  savePublishingSettings,
  transferIntelligenceToManualDesk,
  commissionIntelligence,
} from "@/lib/newsroom/commandcentre.functions";
import { sendToIntake } from "@/lib/newsroom/intake-handoff";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { createDataCardFromIntelligence } from "@/lib/newsroom/data-card.functions";

import { formatNairobiDateTime } from "@/lib/newsroom/time";

const shortWhen = (iso: string | null) => (iso ? formatNairobiDateTime(iso) : "never");

/** Status colour treatment drawn from the brand palette: green healthy, red failing. */
const TONE: Record<string, { dot: string; text: string; label: string }> = {
  healthy: { dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400", label: "Live" },
  stale: { dot: "bg-amber-500", text: "text-amber-600 dark:text-amber-400", label: "Stale" },
  failing: { dot: "bg-destructive", text: "text-destructive", label: "Failing" },
  never: { dot: "bg-muted-foreground", text: "text-muted-foreground", label: "Idle" },
};

const STATUS_STYLE: Record<string, string> = {
  commissioned: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  triaged: "border-primary/30 bg-primary/10 text-primary",
  new: "border-border bg-muted text-muted-foreground",
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 truncate text-sm font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

// Quick-nav for the scrolling panel body: jump straight to a section.
const NAV_SECTIONS = [
  { id: "feed-overview", label: "Overview" },
  { id: "feed-tasks", label: "Agent tasks" },
  { id: "feed-delivery", label: "Delivery" },
  { id: "feed-rhythm", label: "Rhythm" },
] as const;

type AgentTaskItem = {
  id: string;
  title: string;
  status: string;
  priority: number | null;
  created_at: string;
  deadline_at?: string | null;
  asset_type?: string;
};

function taskAge(iso: string) {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "0m";
  const minutes = Math.max(0, Math.floor((Date.now() - parsed) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function AgentQueue({
  icon,
  label,
  count,
  empty,
  items,
}: {
  icon: React.ReactNode;
  label: string;
  count: number;
  empty: string;
  items: AgentTaskItem[];
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-primary">{icon}</span>
          <h5 className="text-xs font-bold">{label}</h5>
        </div>
        <span className="min-w-6 rounded-full bg-muted px-2 py-0.5 text-center text-[10px] font-bold tabular-nums">
          {Number.isFinite(Number(count)) ? count : 0}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="max-h-56 divide-y divide-border overflow-y-auto">
          {items.map((item) => {
            const overdue = !!item.deadline_at && Date.parse(item.deadline_at) < Date.now();
            return (
              <li key={item.id} className="px-3 py-2.5">
                <p className="line-clamp-2 text-[11px] font-semibold leading-snug">{item.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] font-semibold uppercase text-muted-foreground">
                  {item.asset_type ? <span>{item.asset_type.replaceAll("-", " ")}</span> : null}
                  <span>{item.status.replaceAll("_", " ")}</span>
                  {item.priority != null ? <span>P{item.priority}</span> : null}
                  <span>{taskAge(item.created_at)} old</span>
                  {overdue ? <span className="text-destructive">Overdue</span> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {Number.isFinite(Number(count)) && count > items.length ? (
        <p className="border-t border-border px-3 py-2 text-[10px] font-medium text-muted-foreground">
          +{count - items.length} more in this queue
        </p>
      ) : null}
    </div>
  );
}

/**
 * Upstream intelligence: is Mwenendo Media still feeding the desk, what has it
 * filed, and on what rhythm do finished stories reach the website.
 */
export function FeedStatusPanel({ part = "status" }: { part?: "status" | "history" }) {
  const load = useServerFn(getFeedHealth);
  const save = useServerFn(savePublishingSettings);
  const refresh = useServerFn(refreshFeedNow);
  const qc = useQueryClient();

  // Reactivating the feed by hand: poll the sources now and pull whatever is
  // new straight onto the board.
  const refreshM = useMutation({
    mutationFn: () => refresh({}),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["feed-health"] });
      qc.invalidateQueries({ queryKey: ["brief-board"] });
      qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
      toast.success(
        r.ingested > 0
          ? `Feed refreshed: ${r.ingested} new development${r.ingested === 1 ? "" : "s"} filed`
          : "Feed checked: nothing new has been published yet",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const q = useQuery({
    queryKey: ["feed-health"],
    queryFn: () => load({}),
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const [gap, setGap] = useState("5");
  useEffect(() => {
    if (q.data) setGap(String(q.data.publishing.publication_gap_minutes));
  }, [q.data]);

  type Patch = {
    publication_gap_minutes?: number;
    auto_publish?: boolean;
    queue_paused?: boolean;
    breaking_override?: boolean;
    max_per_hour?: number;
    ingest_enabled?: boolean;
  };

  const update = useMutation({
    mutationFn: (v: Patch) => save({ data: v }),
    onSuccess: () => {
      toast.success("Settings saved");
      qc.invalidateQueries({ queryKey: ["feed-health"] });
      qc.invalidateQueries({ queryKey: ["publication-queue"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Taking an item over by hand: automation lets go of it and the facts and
  // links land in the intake form so a writer starts straight away.
  const handover = useServerFn(transferIntelligenceToManualDesk);
  const createCard = useServerFn(createDataCardFromIntelligence);
  const [createdCards, setCreatedCards] = useState<Set<string>>(new Set());
  const cardMutation = useMutation({
    mutationFn: (id: string) => createCard({ data: { id } }),
    onSuccess: (result, id) => {
      setCreatedCards((prev) => new Set(prev).add(id));
      qc.invalidateQueries({ queryKey: ["data-cards"] });
      qc.invalidateQueries({ queryKey: ["feed-health"] });
      toast.success(result.existing ? "Data Card already exists" : "Data Card created");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const commission = useServerFn(commissionIntelligence);
  const sendToWriter = useMutation({
    mutationFn: (id: string) => commission({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["feed-health"] });
      toast.success("Sent to the writer. It is now in the Write queue.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const takeover = useMutation({
    mutationFn: (h: { id: string; source_name: string | null }) =>
      handover({ data: { id: h.id } }).then((r) => ({
        ...r,
        source_name: r.source_name ?? h.source_name,
      })),
    onSuccess: (r) => {
      sendToIntake({
        origin: "agent_brief",
        replace: true,
        notes: r.notes ?? "",
        urls: r.urls ?? [],
        // The brief's facts and links are already verified: the desk writes
        // from them instead of restarting research and verification.
        agent_brief: true,
        ...(r.source_name ? { meta: { source_name: r.source_name } } : {}),
      });
      qc.invalidateQueries({ queryKey: ["feed-health"] });
      toast.success("Loaded into Write from sources");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const d = q.data;
  const tone = d ? (TONE[d.health.status] ?? TONE["never"]) : TONE["never"];
  const uniqueChannels = d
    ? Array.from(
        d.health.channels
          .reduce((map, c) => {
            const key = String(c.channel ?? "").trim();
            if (key && !map.has(key)) map.set(key, { ...c, channel: key });
            return map;
          }, new Map<string, (typeof d.health.channels)[number]>())
          .values(),
      )
    : [];
  // Clearing the panel is a tidy-up only: the records stay exactly as they are,
  // the rows simply stop cluttering the desk view.
  const CLEARED_KEY = "mwenendo.feed-highlights.cleared";
  const [cleared, setCleared] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CLEARED_KEY);
      if (raw) setCleared(JSON.parse(raw) as string[]);
    } catch {
      /* nothing stored yet */
    }
  }, []);
  const clearAllHighlights = (ids: string[]) => {
    const next = Array.from(new Set([...cleared, ...ids])).slice(-500);
    setCleared(next);
    try {
      localStorage.setItem(CLEARED_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
    toast.success("Panel cleared");
  };
  const visibleHighlights = (d?.highlights ?? []).filter((h) => !cleared.includes(h.id));

  // Any filed item that states a figure can become a Data Focus card.
  const hasFigure = (h: (typeof visibleHighlights)[number]) =>
    !!h.data_card_evidence ||
    (!!h.source_url &&
      /\d/.test([h.headline, h.summary, h.what_happened].filter(Boolean).join(" ")));

  // Everything filed recently, whatever became of it. Shown beside the News brief.
  const highlightsBlock = d ? (
    <div id="feed-highlights" className="scroll-mt-14">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          Filing history
        </h4>
        {visibleHighlights.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[10px]"
            onClick={() => clearAllHighlights(d.highlights.map((h) => h.id))}
          >
            Clear all
          </Button>
        )}
      </div>
      {visibleHighlights.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {d.highlights.length === 0
            ? "Nothing has been filed on the board yet."
            : "The panel is clear. New filings appear here."}
        </p>
      ) : (
        <ul className="mt-2 max-h-[28rem] space-y-2 overflow-y-auto overscroll-contain pr-1">
          {visibleHighlights.map((h) => (
            <li key={h.id} className="rounded-lg border border-border bg-surface px-3 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold leading-snug">{h.headline}</p>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] ${STATUS_STYLE[h.status] ?? STATUS_STYLE["new"]}`}
                >
                  {h.status === "commissioned" ? "Writing" : h.status}
                </span>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {h.supplier} · {h.shelf ?? "unshelved"} · {shortWhen(h.created_at)}
                {h.source_name ? ` · ${h.source_name}` : ""}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[9px] font-bold ${h.publishability_score >= 70 ? "border-primary/40 text-primary" : "border-border text-muted-foreground"}`}
                >
                  Score {h.publishability_score}/100
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] ${h.coverage_status === "covered" ? "border-destructive/40 text-destructive" : h.coverage_status === "followup" ? "border-border bg-muted text-foreground" : "border-primary/40 bg-primary/10 text-primary"}`}
                >
                  {h.coverage_status === "covered"
                    ? "Already covered"
                    : h.coverage_status === "followup"
                      ? "Follow-up"
                      : "New"}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {h.status === "manual" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 h-6 px-2 text-[10px]"
                    disabled={takeover.isPending}
                    onClick={() => takeover.mutate(h)}
                  >
                    <PenLine className="mr-1 h-3 w-3" />
                    Being written by hand · open in editor
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 h-6 px-2 text-[10px]"
                    disabled={takeover.isPending}
                    onClick={() => takeover.mutate(h)}
                  >
                    <Hand className="mr-1 h-3 w-3" />
                    {h.status === "dismissed" ? "Reclaim to write by hand" : "Write it by hand"}
                  </Button>
                )}
                {h.status !== "commissioned" && h.status !== "manual" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 h-6 px-2 text-[10px]"
                    disabled={sendToWriter.isPending}
                    onClick={() => sendToWriter.mutate(h.id)}
                  >
                    <Send className="mr-1 h-3 w-3" />
                    Send to Writer
                  </Button>
                ) : null}
              </div>
              {h.status === "dismissed" && (h.dismissed_reason || h.recommendation) ? (
                <div className="mt-2 rounded-md border border-border bg-muted/40 px-2 py-1.5">
                  {h.dismissed_reason ? (
                    <p className="text-[10px] leading-snug">
                      <span className="font-semibold">Why: </span>
                      {h.dismissed_reason.replace(/^Closed:\s*/i, "")}
                    </p>
                  ) : null}
                  {h.recommendation ? (
                    <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                      <span className="font-semibold">Next: </span>
                      {h.recommendation}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {hasFigure(h)
                ? (() => {
                    const created = createdCards.has(h.id) || !!h.has_data_card;
                    return (
                      <Button
                        size="sm"
                        variant={created ? "secondary" : "default"}
                        className="mt-2 h-6 px-2 text-[10px]"
                        disabled={created || cardMutation.isPending}
                        onClick={() => cardMutation.mutate(h.id)}
                      >
                        <BarChart3 className="mr-1 h-3 w-3" />{" "}
                        {created ? "Created" : "Create Data Focus card"}
                      </Button>
                    );
                  })()
                : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null;

  if (part === "history") {
    return q.isLoading || !d ? (
      <p className="py-4 text-xs text-muted-foreground">Loading the filing history…</p>
    ) : (
      highlightsBlock
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
            <Radio className="h-4 w-4 text-primary" />
          </span>
          <div>
            <h3 className="text-sm font-bold uppercase tracking-[0.1em]">Mwenendo Media feed</h3>
            <p className="text-[11px] text-muted-foreground">
              Upstream intelligence into the Writing Desk
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => refreshM.mutate()}
            disabled={refreshM.isPending}
          >
            <RotateCw className={`h-3.5 w-3.5 ${refreshM.isPending ? "animate-spin" : ""}`} />
            {refreshM.isPending ? "Refreshing…" : "Refresh feed"}
          </Button>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] ${tone.text}`}
          >
            <span
              className={`h-2 w-2 rounded-full ${tone.dot} ${d?.health.status === "healthy" ? "animate-pulse" : ""}`}
            />
            {tone.label}
          </span>
        </div>
      </header>

      {q.isLoading || !d ? (
        <p className="px-4 py-10 text-center text-xs text-muted-foreground">Checking the feed…</p>
      ) : (
        <div className="relative max-h-[70vh] space-y-5 overflow-y-auto p-4">
          <nav className="sticky top-0 z-10 -mx-4 mb-4 flex gap-1.5 overflow-x-auto border-b border-border bg-card/95 px-4 py-2 backdrop-blur">
            {NAV_SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() =>
                  document
                    .getElementById(s.id)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
                className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                {s.label}
              </button>
            ))}
          </nav>
          <div id="feed-overview" className="scroll-mt-14">
            <p className="text-sm font-medium leading-snug">{d.health.message}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <Stat label="Last delivery" value={shortWhen(d.health.lastSuccessAt)} />
              <Stat
                label="Agent filing"
                value={d.health.agent.status === "healthy" ? "On schedule" : "Action needed"}
                hint={`Last filing ${shortWhen(d.health.agent.lastFiledAt)}`}
              />
              <Stat
                label="Agent tasks"
                value={String(d.agentTasks.total)}
                hint="across all assigned queues"
              />
            </div>
            {d.pace ? (
              <div className="mt-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[11px] font-semibold">
                    {d.pace.published_today} of {d.pace.target} articles published today
                  </p>
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wide ${
                      d.pace.status === "on_track"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : d.pace.status === "slipping"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-destructive"
                    }`}
                  >
                    {d.pace.status === "on_track"
                      ? "On pace"
                      : d.pace.status === "slipping"
                        ? "Slipping"
                        : "Behind"}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${Math.max(0, Math.min(100, Math.round(((Number(d.pace.published_today) || 0) / Math.max(1, Number(d.pace.target) || 1)) * 100)))}%`,
                    }}
                  />
                </div>
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  {d.pace.behind > 0
                    ? `${d.pace.behind} behind where the day should be. About ${d.pace.per_hour_needed} an hour needed to catch up.`
                    : `Ahead of the ${d.pace.expected_by_now} expected by now.`}
                </p>
              </div>
            ) : null}
          </div>

          <div id="feed-tasks" className="scroll-mt-14">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  Agent tasks
                </h4>
                <p className="mt-1 text-xs text-muted-foreground">
                  Everything currently assigned to Mwenendo Media, ordered by priority.
                </p>
              </div>
              <span className="text-xs font-bold tabular-nums">{d.agentTasks.total} open</span>
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Radio className="h-3.5 w-3.5 text-primary" />
                    <h5 className="text-xs font-bold">Intelligence filing</h5>
                  </div>
                  <span className="min-w-6 rounded-full bg-muted px-2 py-0.5 text-center text-[10px] font-bold">
                    1
                  </span>
                </div>
                <div className="px-3 py-2.5">
                  <p className="text-[11px] font-semibold">
                    {d.agentTasks.intelligence.next_action}
                  </p>
                  <p
                    className={`mt-1 text-[10px] ${d.agentTasks.intelligence.status === "healthy" ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}
                  >
                    {d.health.agent.message}
                  </p>
                </div>
              </div>
              <AgentQueue
                icon={<ListChecks className="h-3.5 w-3.5" />}
                label="Editorial triage"
                count={d.agentTasks.triage.count}
                items={d.agentTasks.triage.items}
                empty="No leads are waiting for an editorial decision."
              />
              <AgentQueue
                icon={<FileText className="h-3.5 w-3.5" />}
                label="Article writing"
                count={d.agentTasks.writing.count}
                items={d.agentTasks.writing.items}
                empty="No verified stories are waiting to be written."
              />
              <AgentQueue
                icon={<Image className="h-3.5 w-3.5" />}
                label="Visual production"
                count={d.agentTasks.visuals.count}
                items={d.agentTasks.visuals.items}
                empty="No visual work is waiting."
              />
            </div>
          </div>

          {/* The workflow promise: nothing sits on a shortlist waiting for a human. */}
          <div className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5">
            <PenLine className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p className="text-xs leading-relaxed">
              <span className="font-semibold">Verified items go straight to writing.</span>{" "}
              Preparation and verification happen before the writing queue{" "}
              <ArrowRight className="inline h-3 w-3" /> the agent can draft immediately from the
              attached facts and source links.
            </p>
          </div>

          <div id="feed-delivery" className="scroll-mt-14">
            <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Delivery channels
            </h4>
            <ul className="mt-2 max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {uniqueChannels.length === 0 ? (
                <li className="px-3 py-2.5 text-xs text-muted-foreground">
                  No channel has delivered yet. The assistants file items with the intelligence
                  tool; scheduled retrieval runs on every cycle as a fallback.
                </li>
              ) : (
                uniqueChannels.map((c) => (
                  <li
                    key={c.channel}
                    className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {c.label ?? c.channel}
                    </span>
                    <span className="shrink-0 text-right text-muted-foreground">
                      <span
                        className={
                          c.last_status === "delivered"
                            ? "font-semibold text-emerald-600 dark:text-emerald-400"
                            : c.last_status === "no_new"
                              ? "font-semibold text-muted-foreground"
                              : "font-semibold text-destructive"
                        }
                      >
                        {c.last_status === "delivered"
                          ? `${c.last_items} item(s)`
                          : c.last_status === "no_new"
                            ? "nothing new to add"
                            : `failed: ${c.last_error ?? "unknown"}`}
                      </span>
                      <br />
                      {shortWhen(c.last_attempt_at)}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="rounded-lg border border-border bg-surface p-3 text-xs">
            <p className="font-semibold">Autonomous Gemini &amp; Newsroom Loop</p>
            <p className="mt-1 text-muted-foreground">
              When Autonomous mode is enabled, the native engine scans feeds, scores leads, drafts
              verified articles with Gemini, attaches gallery or generated visuals, clears Picture
              Posts and schedules social delivery via Buffer automatically in 12-hour EAT cycles.
            </p>
          </div>

          <div
            id="feed-rhythm"
            className="scroll-mt-14 rounded-lg border border-border bg-surface p-3"
          >
            <div className="flex items-center gap-2">
              <Timer className="h-4 w-4 text-primary" />
              <h4 className="text-[10px] font-bold uppercase tracking-[0.12em]">
                Publishing rhythm
              </h4>
            </div>
            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <Clock className="mt-0.5 h-3 w-3 shrink-0" />
              Articles are released one at a time with this gap between them. Bulk publishing is
              never allowed; only breaking news may skip the queue.
            </p>

            <div className="mt-3 space-y-3">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Label htmlFor="gap" className="text-xs">
                    Minutes between published articles
                  </Label>
                  <Input
                    id="gap"
                    type="number"
                    min={0}
                    max={240}
                    value={gap}
                    onChange={(e) => setGap(e.target.value)}
                    className="mt-1 h-8"
                  />
                </div>
                <Button
                  size="sm"
                  disabled={update.isPending}
                  onClick={() => {
                    const minutes = Number(gap);
                    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
                      toast.error("Choose between 0 and 240 minutes.");
                      return;
                    }
                    update.mutate({ publication_gap_minutes: Math.round(minutes) });
                  }}
                >
                  Save
                </Button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="breaking" className="text-xs">
                  Breaking news publishes immediately
                </Label>
                <Switch
                  id="breaking"
                  checked={d.publishing.breaking_override}
                  onCheckedChange={(v) => update.mutate({ breaking_override: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="autopub" className="text-xs">
                  Release queued stories automatically
                </Label>
                <Switch
                  id="autopub"
                  checked={d.publishing.auto_publish}
                  onCheckedChange={(v) => update.mutate({ auto_publish: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="ingest" className="text-xs">
                  Accept incoming intelligence
                </Label>
                <Switch
                  id="ingest"
                  checked={d.feed.ingest_enabled}
                  onCheckedChange={(v) => update.mutate({ ingest_enabled: v })}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
