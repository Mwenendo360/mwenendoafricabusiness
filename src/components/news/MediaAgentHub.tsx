import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  Copy,
  FileText,
  Hand,
  Image as ImageIcon,
  ListChecks,
  PenLine,
  Radio,
  RotateCw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import {
  commissionIntelligence,
  getFeedHealth,
  refreshFeedNow,
  savePublishingSettings,
  transferIntelligenceToManualDesk,
} from "@/lib/newsroom/commandcentre.functions";
import { createDataCardFromIntelligence } from "@/lib/newsroom/data-card.functions";
import { sendToIntake } from "@/lib/newsroom/intake-handoff";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import type { NewsroomSectionId } from "@/lib/newsroom/roles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const CANONICAL_MCP_ENDPOINT = "https://mwenendoafrica.business/mcp";
const DISCOVERY_METADATA_URL =
  "https://mwenendoafrica.business/.well-known/oauth-protected-resource/mcp";

const MODEL_GUIDE = [
  {
    name: "Gemini",
    status: "Primary connected service",
    setup:
      "Add the MCP endpoint with OAuth sign-in. Gemini authenticates via the newsroom Google account and files directly into the shared brief and writing queues.",
  },
  {
    name: "ChatGPT",
    status: "OAuth 2.1 + DCR ready",
    setup:
      "Settings -> Apps & Connectors -> Developer Mode -> Create connector using the endpoint URL and OAuth. Leave Client ID and Secret blank for automatic registration.",
  },
  {
    name: "Claude",
    status: "OAuth 2.1 + DCR ready",
    setup:
      "Settings -> Connectors -> Add custom connector -> paste the endpoint URL and complete the newsroom Google sign-in prompt.",
  },
  {
    name: "Grok",
    status: "OAuth 2.1 + DCR ready",
    setup: "Add a remote MCP server pointing to the endpoint URL and select OAuth when prompted.",
  },
  {
    name: "Any MCP-compatible model",
    status: "Auto-scales",
    setup:
      "Any future assistant supporting Streamable HTTP and OAuth 2.1 joins the registry automatically after its first authenticated exchange—no code changes required.",
  },
] as const;

const CAPABILITY_MAP = [
  {
    stage: "1. Discovery & research",
    destination: "Editorial -> Discover -> News brief",
    tools:
      "intelligence_brief, submit_intelligence, suggest_leads, suggest_opinion_topics, search_articles, get_article, list_categories",
  },
  {
    stage: "2. Standards & verification",
    destination: "Editorial Guide & House Style",
    tools: "get_editorial_guide, check_house_style",
  },
  {
    stage: "3. Triage & commissioning",
    destination: "Editorial -> In progress -> Active & blocked leads",
    tools: "list_triage_queue, triage_lead, submit_lead",
  },
  {
    stage: "4. Writing & corrections",
    destination: "Editorial -> In progress -> Board / Articles",
    tools: "list_writing_tasks, submit_article, revise_article",
  },
  {
    stage: "5. Visuals & social clearance",
    destination: "Picture gallery & Distribution -> Queue",
    tools:
      "list_visual_tasks, claim_visual_task, submit_visual_asset, search_image_library, upload_image, generate_image, generate_image_external, list_clearance_queue, review_picture_post, review_data_card",
  },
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

type Props = {
  view: string;
  canManageSettings: boolean;
  writerMode: "agent" | "internal";
  operatingMode: string;
  onChangeWriterMode?: (mode: "agent" | "internal") => void;
  savingWriterMode?: boolean;
  onNavigate: (section: NewsroomSectionId, view?: string, tab?: string) => void;
};

const shortWhen = (iso: string | null | undefined) => (iso ? formatNairobiDateTime(iso) : "Never");

function taskAge(iso: string) {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "0m";
  const minutes = Math.max(0, Math.floor((Date.now() - parsed) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function statusText(status: string): { label: string; className: string } {
  if (status === "healthy" || status === "delivered") {
    return {
      label: status === "healthy" ? "Active" : "Delivered",
      className: "text-emerald-700 dark:text-emerald-400",
    };
  }
  if (status === "stale" || status === "late") {
    return {
      label: status === "late" ? "Overdue" : "Stale",
      className: "text-amber-700 dark:text-amber-400",
    };
  }
  if (status === "failing" || status === "failed") {
    return { label: "Failing", className: "text-destructive" };
  }
  if (status === "no_new") {
    return { label: "No new items", className: "text-muted-foreground" };
  }
  return { label: "Idle", className: "text-muted-foreground" };
}

function QueueBlock({
  icon,
  title,
  count,
  empty,
  items,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  count: number;
  empty: string;
  items: AgentTaskItem[];
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-muted-foreground">{icon}</span>
          <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            · {Number.isFinite(Number(count)) ? count : 0}
          </span>
        </div>
        <button
          type="button"
          onClick={onAction}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {actionLabel} <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-5 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => {
            const overdue = !!item.deadline_at && Date.parse(item.deadline_at) < Date.now();
            return (
              <li key={item.id} className="px-4 py-3">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                  {item.title}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                  {item.asset_type ? <span>{item.asset_type.replaceAll("-", " ")}</span> : null}
                  {item.asset_type ? <span aria-hidden="true">·</span> : null}
                  <span>{item.status.replaceAll("_", " ")}</span>
                  {item.priority != null ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Priority {item.priority}</span>
                    </>
                  ) : null}
                  <span aria-hidden="true">·</span>
                  <span>{taskAge(item.created_at)} ago</span>
                  {overdue ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-destructive">Overdue</span>
                    </>
                  ) : null}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {Number.isFinite(Number(count)) && count > items.length ? (
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground tabular-nums">
          {count - items.length} more waiting in this queue
        </p>
      ) : null}
    </div>
  );
}

/**
 * Mwenendo Media Agent Hub: unified workspace linking external AI models
 * connected over MCP (Gemini, ChatGPT, Claude, Grok and future models) directly
 * into Mwenendo's established Editorial, Review, Visual and Distribution workflow.
 */
export function MediaAgentHub({
  view,
  canManageSettings,
  writerMode,
  operatingMode,
  onChangeWriterMode,
  savingWriterMode,
  onNavigate,
}: Props) {
  const load = useServerFn(getFeedHealth);
  const save = useServerFn(savePublishingSettings);
  const refresh = useServerFn(refreshFeedNow);
  const handover = useServerFn(transferIntelligenceToManualDesk);
  const commission = useServerFn(commissionIntelligence);
  const createCard = useServerFn(createDataCardFromIntelligence);
  const qc = useQueryClient();

  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [createdCards, setCreatedCards] = useState<Set<string>>(new Set());
  const [gap, setGap] = useState("5");

  const q = useQuery({
    queryKey: ["feed-health"],
    queryFn: () => load({}),
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  useEffect(() => {
    if (q.data) setGap(String(q.data.publishing.publication_gap_minutes));
  }, [q.data]);

  const refreshM = useMutation({
    mutationFn: () => refresh({}),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      void qc.invalidateQueries({ queryKey: ["brief-board"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
      toast.success(
        r.ingested > 0
          ? `Feed refreshed: ${r.ingested} new development${r.ingested === 1 ? "" : "s"} filed`
          : "Feed checked: no new developments yet",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  type Patch = {
    publication_gap_minutes?: number;
    auto_publish?: boolean;
    queue_paused?: boolean;
    breaking_override?: boolean;
    max_per_hour?: number;
    ingest_enabled?: boolean;
  };

  const updateRhythm = useMutation({
    mutationFn: (v: Patch) => save({ data: v }),
    onSuccess: () => {
      toast.success("Publishing rhythm updated");
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      void qc.invalidateQueries({ queryKey: ["publication-queue"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cardMutation = useMutation({
    mutationFn: (id: string) => createCard({ data: { id } }),
    onSuccess: (result, id) => {
      setCreatedCards((prev) => new Set(prev).add(id));
      void qc.invalidateQueries({ queryKey: ["data-cards"] });
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      toast.success(result.existing ? "Data Card already exists" : "Data Card created");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const sendToWriter = useMutation({
    mutationFn: (id: string) => commission({ data: { id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
      toast.success("Commissioned into the Writing queue");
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
        agent_brief: true,
        ...(r.source_name ? { meta: { source_name: r.source_name } } : {}),
      });
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      toast.success("Loaded into Editorial -> Write from sources");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const copyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(CANONICAL_MCP_ENDPOINT);
      setCopiedEndpoint(true);
      toast.success("MCP endpoint copied");
      setTimeout(() => setCopiedEndpoint(false), 2000);
    } catch {
      toast.error("Could not copy automatically. Select the URL manually.");
    }
  };

  const d = q.data;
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
  const externalModelChannels = uniqueChannels.filter(
    (c) => c.channel.startsWith("mcp:") || c.channel === "webhook",
  );
  const overallStatus = d ? statusText(d.health.status) : statusText("never");
  const hasFigure = (h: NonNullable<typeof d>["highlights"][number]) =>
    !!h.data_card_evidence ||
    (!!h.source_url &&
      /\d/.test([h.headline, h.summary, h.what_happened].filter(Boolean).join(" ")));

  const headerBar = (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
      <div className="min-w-0 max-w-2xl">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="text-lg font-bold tracking-tight text-foreground">Mwenendo Media Agent</h2>
          {d ? (
            <span className={`text-xs font-medium ${overallStatus.className}`}>
              · {overallStatus.label}
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          External AI intelligence, research and content service integrated directly into
          Mwenendo&apos;s discovery, commissioning, writing, editorial review and publishing
          workflow.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-9 gap-1.5 whitespace-nowrap text-xs"
          onClick={() => refreshM.mutate()}
          disabled={refreshM.isPending}
        >
          <RotateCw
            className={`h-3.5 w-3.5 ${refreshM.isPending ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {refreshM.isPending ? "Checking..." : "Refresh feed"}
        </Button>
        <Button
          size="sm"
          className="h-9 gap-1.5 whitespace-nowrap text-xs"
          onClick={() => onNavigate("Editorial", "discover", "brief")}
        >
          Open News brief <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </header>
  );

  if (q.isLoading && view !== "connect") {
    return (
      <section className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-soft">
        {headerBar}
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-muted/60" />
          ))}
        </div>
        <div className="h-44 animate-pulse rounded-xl bg-muted/50" />
      </section>
    );
  }

  if (q.isError && view !== "connect") {
    return (
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
        {headerBar}
        <p className="text-sm text-destructive">
          {q.error instanceof Error
            ? q.error.message
            : "Could not load external AI exchange status."}
        </p>
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          Retry
        </Button>
      </section>
    );
  }

  return (
    <section className="space-y-6 rounded-2xl border border-border bg-card p-5 shadow-soft">
      {headerBar}

      {view === "overview" && d ? (
        <div className="space-y-6">
          {/* Summary metrics */}
          <dl className="grid grid-cols-2 gap-4 border-b border-border pb-6 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Connected AI models</dt>
              <dd className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {externalModelChannels.length}
              </dd>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {externalModelChannels.length > 0
                  ? externalModelChannels.map((c) => c.label ?? c.channel).join(", ")
                  : "Ready for Gemini, ChatGPT, Claude or Grok"}
              </p>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Open shared tasks</dt>
              <dd className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {d.agentTasks.total}
              </dd>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {d.agentTasks.triage.count} triage · {d.agentTasks.writing.count} writing ·{" "}
                {d.agentTasks.visuals.count} visual
              </p>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Last delivery (EAT)</dt>
              <dd className="mt-1 text-sm font-semibold text-foreground tabular-nums">
                {shortWhen(d.health.lastSuccessAt)}
              </dd>
              <p className="mt-0.5 text-xs text-muted-foreground">{d.health.agent.message}</p>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Published today</dt>
              <dd className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {d.pace.published_today}{" "}
                <span className="text-sm font-normal text-muted-foreground">/ {d.pace.target}</span>
              </dd>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {d.pace.behind > 0
                  ? `${d.pace.behind} behind pace · ${d.pace.per_hour_needed}/hr needed`
                  : `Ahead of ${d.pace.expected_by_now} expected by now`}
              </p>
            </div>
          </dl>

          {/* End-to-end newsroom pipeline flow */}
          <div>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Shared Newsroom Workflow</h3>
              <p className="text-xs text-muted-foreground">
                Every external model feeds into the same editorial stages and quality gates
              </p>
            </div>
            <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-5">
              {[
                {
                  step: "01. External AI",
                  metric: `${externalModelChannels.length} channel${externalModelChannels.length === 1 ? "" : "s"}`,
                  hint: "MCP discovery & research",
                  onClick: () => onNavigate("Agent", "connect"),
                },
                {
                  step: "02. Discover & brief",
                  metric: `${d.highlights.length} recent`,
                  hint: "Open News brief",
                  onClick: () => onNavigate("Editorial", "discover", "brief"),
                },
                {
                  step: "03. Triage",
                  metric: `${d.agentTasks.triage.count} waiting`,
                  hint: "Active & blocked leads",
                  onClick: () => onNavigate("Editorial", "progress", "leads"),
                },
                {
                  step: "04. Write & review",
                  metric: `${d.agentTasks.writing.count} active`,
                  hint: "Workflow board",
                  onClick: () => onNavigate("Editorial", "progress", "board"),
                },
                {
                  step: "05. Visuals & publish",
                  metric: `${d.agentTasks.visuals.count} visual`,
                  hint: "Distribution queues",
                  onClick: () => onNavigate("Distribution", "queue"),
                },
              ].map((stage) => (
                <button
                  key={stage.step}
                  type="button"
                  onClick={stage.onClick}
                  className="flex flex-col items-start justify-between bg-surface p-3.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="text-xs font-medium text-muted-foreground">{stage.step}</span>
                  <span className="mt-2 text-sm font-semibold text-foreground tabular-nums">
                    {stage.metric}
                  </span>
                  <span className="mt-1 inline-flex items-center gap-1 text-xs text-primary">
                    {stage.hint} <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Connected AI models & delivery channels table */}
          <div>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                Connected models &amp; delivery channels
              </h3>
              <button
                type="button"
                onClick={() => onNavigate("Agent", "connect")}
                className="text-xs font-medium text-primary hover:underline"
              >
                Connect another model
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[600px] border-collapse text-left text-[13px]">
                <thead className="border-b border-border bg-surface text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Model / Channel</th>
                    <th className="px-4 py-2.5 font-medium">Role</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Last batch</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total filed</th>
                    <th className="px-4 py-2.5 text-right font-medium">Last activity (EAT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card">
                  {uniqueChannels.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-6 text-center text-xs text-muted-foreground"
                      >
                        No external model or scheduled retrieval has reported yet. Once Gemini or
                        another MCP client submits intelligence, it appears here automatically.
                      </td>
                    </tr>
                  ) : (
                    uniqueChannels.map((c) => {
                      const st = statusText(c.last_status);
                      const isExternal = c.channel.startsWith("mcp:") || c.channel === "webhook";
                      return (
                        <tr key={c.channel} className="hover:bg-muted/30">
                          <td className="px-4 py-3 font-medium text-foreground">
                            {c.label ?? c.channel}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {isExternal ? "External AI (MCP)" : "Scheduled fallback"}
                          </td>
                          <td className={`px-4 py-3 font-medium ${st.className}`}>
                            {c.last_status === "failed" && c.last_error
                              ? `Failing (${c.last_error})`
                              : st.label}
                          </td>
                          <td className="px-4 py-3 text-right text-foreground tabular-nums">
                            {c.last_items}
                          </td>
                          <td className="px-4 py-3 text-right text-foreground tabular-nums">
                            {c.total_items}
                          </td>
                          <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                            {shortWhen(c.last_attempt_at)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Workflow coordination & publishing rhythm */}
          <div className="grid gap-6 border-t border-border pt-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Writing handoff mode</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Current newsroom mode is{" "}
                <strong className="text-foreground">{operatingMode}</strong>. Verified stories
                follow the same sourcing, house-style, duplicate and publication checks regardless
                of whether they are drafted by an external MCP model or the in-app engine.
              </p>
              {canManageSettings && onChangeWriterMode ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingWriterMode}
                    onClick={() => onChangeWriterMode("agent")}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      writerMode === "agent"
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-surface text-foreground hover:bg-muted"
                    }`}
                  >
                    Connected AI models (MCP)
                  </button>
                  <button
                    type="button"
                    disabled={savingWriterMode}
                    onClick={() => onChangeWriterMode("internal")}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      writerMode === "internal"
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-surface text-foreground hover:bg-muted"
                    }`}
                  >
                    In-app AI writer
                  </button>
                </div>
              ) : (
                <p className="text-xs text-foreground">
                  Active writer:{" "}
                  <strong>
                    {writerMode === "agent"
                      ? "Connected external AI models (MCP)"
                      : "In-app AI writer"}
                  </strong>
                </p>
              )}
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Publishing rhythm</h3>
              {canManageSettings ? (
                <div className="space-y-3">
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Label htmlFor="agent-gap" className="text-xs text-muted-foreground">
                        Minutes between published articles
                      </Label>
                      <Input
                        id="agent-gap"
                        type="number"
                        min={0}
                        max={240}
                        value={gap}
                        onChange={(e) => setGap(e.target.value)}
                        className="mt-1 h-9 tabular-nums"
                      />
                    </div>
                    <Button
                      size="sm"
                      className="h-9 px-4"
                      disabled={updateRhythm.isPending}
                      onClick={() => {
                        const minutes = Number(gap);
                        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
                          toast.error("Choose between 0 and 240 minutes.");
                          return;
                        }
                        updateRhythm.mutate({ publication_gap_minutes: Math.round(minutes) });
                      }}
                    >
                      Save
                    </Button>
                  </div>
                  <div className="divide-y divide-border rounded-xl border border-border">
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <Label htmlFor="agent-breaking" className="text-xs font-medium">
                        Breaking news publishes immediately
                      </Label>
                      <Switch
                        id="agent-breaking"
                        checked={d.publishing.breaking_override}
                        onCheckedChange={(v) => updateRhythm.mutate({ breaking_override: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <Label htmlFor="agent-autopub" className="text-xs font-medium">
                        Release queued stories automatically
                      </Label>
                      <Switch
                        id="agent-autopub"
                        checked={d.publishing.auto_publish}
                        onCheckedChange={(v) => updateRhythm.mutate({ auto_publish: v })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <Label htmlFor="agent-ingest" className="text-xs font-medium">
                        Accept incoming external intelligence
                      </Label>
                      <Switch
                        id="agent-ingest"
                        checked={d.feed.ingest_enabled}
                        onCheckedChange={(v) => updateRhythm.mutate({ ingest_enabled: v })}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground tabular-nums">
                  {d.publishing.publication_gap_minutes} min gap between stories · Breaking override{" "}
                  {d.publishing.breaking_override ? "on" : "off"} · Auto-release{" "}
                  {d.publishing.auto_publish ? "on" : "off"} · External intake{" "}
                  {d.feed.ingest_enabled ? "open" : "paused"}. Administrators can adjust these
                  settings.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {view === "queues" && d ? (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="flex items-center gap-2">
                  <Radio className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-foreground">Intelligence filing</h3>
                  <span className="text-xs text-muted-foreground tabular-nums">· 1</span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("Editorial", "discover", "brief")}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline"
                >
                  Open brief <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="px-4 py-4">
                <p className="text-[13px] font-medium text-foreground">
                  {d.agentTasks.intelligence.next_action}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{d.health.agent.message}</p>
              </div>
            </div>

            <QueueBlock
              icon={<ListChecks className="h-4 w-4" aria-hidden="true" />}
              title="Editorial triage"
              count={d.agentTasks.triage.count}
              items={d.agentTasks.triage.items}
              empty="No leads are waiting for an editorial decision."
              actionLabel="Open leads"
              onAction={() => onNavigate("Editorial", "progress", "leads")}
            />
            <QueueBlock
              icon={<FileText className="h-4 w-4" aria-hidden="true" />}
              title="Article writing"
              count={d.agentTasks.writing.count}
              items={d.agentTasks.writing.items}
              empty="No verified stories are waiting to be written."
              actionLabel="Open board"
              onAction={() => onNavigate("Editorial", "progress", "board")}
            />
            <QueueBlock
              icon={<ImageIcon className="h-4 w-4" aria-hidden="true" />}
              title="Visual production"
              count={d.agentTasks.visuals.count}
              items={d.agentTasks.visuals.items}
              empty="No visual tasks are waiting."
              actionLabel="Open gallery"
              onAction={() => onNavigate("Gallery")}
            />
          </div>

          <div className="border-t border-border pt-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Recent filed intelligence</h3>
              <p className="text-xs text-muted-foreground">
                Hand off directly into Write from sources, the Writing queue or a Data Focus card
              </p>
            </div>
            {d.highlights.length === 0 ? (
              <p className="rounded-xl border border-border bg-surface px-4 py-6 text-xs text-muted-foreground">
                No fresh unprocessed filings are sitting in the exchange window. Check Editorial
                -&gt; Discover -&gt; News brief for the full board.
              </p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                {d.highlights.map((h) => {
                  const created = createdCards.has(h.id) || !!h.has_data_card;
                  return (
                    <li
                      key={h.id}
                      className="flex flex-col gap-2.5 bg-card px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium leading-snug text-foreground">
                          {h.headline}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                          <span>{h.supplier}</span>
                          <span aria-hidden="true">·</span>
                          <span>{h.shelf ?? "unshelved"}</span>
                          <span aria-hidden="true">·</span>
                          <span>{shortWhen(h.created_at)}</span>
                          <span aria-hidden="true">·</span>
                          <span>Score {h.publishability_score}/100</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {h.coverage_status === "covered"
                              ? "Already covered"
                              : h.coverage_status === "followup"
                                ? "Follow-up"
                                : "New"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-foreground">
                            {h.status === "commissioned" ? "Writing" : h.status}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 whitespace-nowrap text-xs"
                          disabled={takeover.isPending}
                          onClick={() => takeover.mutate(h)}
                        >
                          {h.status === "manual" ? (
                            <>
                              <PenLine className="h-3.5 w-3.5" aria-hidden="true" /> Open in editor
                            </>
                          ) : (
                            <>
                              <Hand className="h-3.5 w-3.5" aria-hidden="true" /> Write by hand
                            </>
                          )}
                        </Button>
                        {h.status !== "commissioned" && h.status !== "manual" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1 whitespace-nowrap text-xs"
                            disabled={sendToWriter.isPending}
                            onClick={() => sendToWriter.mutate(h.id)}
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" /> Send to writer
                          </Button>
                        ) : null}
                        {hasFigure(h) ? (
                          <Button
                            size="sm"
                            variant={created ? "secondary" : "outline"}
                            className="h-8 gap-1 whitespace-nowrap text-xs"
                            disabled={created || cardMutation.isPending}
                            onClick={() => cardMutation.mutate(h.id)}
                          >
                            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                            {created ? "Card created" : "Data Focus card"}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {view === "connect" ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-surface p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Canonical MCP Server Endpoint
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm text-foreground">
                {CANONICAL_MCP_ENDPOINT}
              </code>
              <Button
                size="sm"
                className="h-9 gap-1.5 whitespace-nowrap px-4"
                onClick={() => void copyEndpoint()}
              >
                {copiedEndpoint ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy URL
                  </>
                )}
              </Button>
            </div>
            <p className="mt-2.5 text-xs text-muted-foreground">
              OAuth 2.1 with PKCE (S256) and Dynamic Client Registration are auto-discovered at{" "}
              <span className="font-mono text-foreground">{DISCOVERY_METADATA_URL}</span>. No client
              ID, client secret or API key is required—only an authorized Mwenendo Newsroom Google
              account.
            </p>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              External AI model connections
            </h3>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[600px] border-collapse text-left text-[13px]">
                <thead className="border-b border-border bg-surface text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Model</th>
                    <th className="px-4 py-2.5 font-medium">Compatibility</th>
                    <th className="px-4 py-2.5 font-medium">Connection steps</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card">
                  {MODEL_GUIDE.map((m) => (
                    <tr key={m.name}>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">
                        {m.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {m.status}
                      </td>
                      <td className="px-4 py-3 text-xs leading-relaxed text-muted-foreground">
                        {m.setup}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Shared workflow capabilities (25 registered MCP tools)
            </h3>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[600px] border-collapse text-left text-[13px]">
                <thead className="border-b border-border bg-surface text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Workflow stage</th>
                    <th className="px-4 py-2.5 font-medium">Newsroom destination</th>
                    <th className="px-4 py-2.5 font-medium">MCP tools</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card">
                  {CAPABILITY_MAP.map((row) => (
                    <tr key={row.stage}>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">
                        {row.stage}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {row.destination}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                        {row.tools}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
