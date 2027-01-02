import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  Bot,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  PenSquare,
  Radar,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Trash2,
  Undo2,
  X,
  Rss,
  Plus,
  Share2,
  PenLine,
  BookOpenText,
  Coins,
  Search,
} from "lucide-react";
import {
  getNewsroomOverview,
  saveNewsroomSettings,
  updateLeadStatus,
  upsertNewsroomSource,
  deleteNewsroomSource,
  recallPublishedLead,
  postArticleToFacebookNow,
  transferLeadToManualDesk,
  writeLeadWithAiNow,
  clearPrepareStage,
  clearWriteStage,
  syncNewsroomSourcesRegistry,
} from "@/lib/newsroom/commandcentre.functions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import {
  DISCOVERY_INTERVALS,
  FRESHNESS_WINDOWS,
  HIGH_RISK_CATEGORIES,
  LANGUAGE_STYLES,
  NEWSROOM_TOPICS,
  PIPELINE_STAGES,
  STATUS_STEP_LABEL,
  pauseReason,
  LEAD_SLA_OPTIONS,
  tierLabel,
  type NewsroomConfig,
  AUTONOMOUS_MODES,
} from "@/lib/newsroom/config";
import { AiCreditsBanner } from "@/components/news/AiCreditsBanner";
import { LeadTrailDialog } from "@/components/news/LeadTrailDialog";
import { StyleGuideEditor } from "@/components/news/StyleGuideEditor";

import { SocialPublishingQueue } from "@/components/news/SocialPublishingQueue";
import { PublishedSocialPosts } from "@/components/news/PublishedSocialPosts";
import { RepostScheduler } from "@/components/news/RepostScheduler";
import { PodcastQueue } from "./PodcastQueue";
import { DataCardQueue } from "@/components/news/DataCardQueue";
import { MarketChartQueue } from "@/components/news/MarketChartQueue";
import { QuoteCardQueue } from "@/components/news/QuoteCardQueue";
import { SocialStrategyPanel } from "@/components/news/SocialStrategyPanel";

import { IntelligenceAnalyticsPanel } from "@/components/news/IntelligencePanel";

import { NewsroomRadar } from "@/components/news/NewsroomRadar";

import { INTAKE_HANDOFF_EVENT } from "@/lib/newsroom/intake-handoff";
import { createPost } from "@/lib/news-posts.functions";
import { AiCostPanel } from "@/components/news/AiCostPanel";
import { AiUsageMonitor } from "@/components/news/AiUsageMonitor";
import { VisualCostPanel } from "@/components/news/VisualCostPanel";
import { MediaAgentHub } from "@/components/news/MediaAgentHub";
import { OperatingModeBadge } from "@/components/news/OperatingModeBadge";
import { DeskIncoming, SubTabs } from "@/components/news/DeskIncoming";
import { setSourceControls } from "@/lib/newsroom/radar.functions";
import { ExtractionHealthMonitor } from "@/components/news/ExtractionHealthMonitor";

import type { AiCostConfig } from "@/lib/newsroom/ai-cost";
import type { AutoPostConfig } from "@/lib/newsroom/config";
import { StartStoryPanel, MyStoriesPanel } from "@/components/news/StoryDeskPanel";
import { IntakePanel } from "@/components/news/IntakePanel";
import { PostEditorForm } from "@/components/news/PostEditorForm";
import { SourceMonitorPanel } from "@/components/news/SourceMonitorPanel";
import { PostManager } from "@/components/news/PostManager";
import { isWriteVerify, writeVerifySecondsLeft } from "@/lib/newsroom/workflow";
import { EngagementPanel } from "@/components/news/EngagementPanel";
import { ImageGalleryPanel } from "@/components/news/ImageGalleryPanel";
import { TvDeskPanel } from "@/components/news/TvDeskPanel";
import { EditorialBoard } from "@/components/news/EditorialBoard";
import { getMyNewsroomRole } from "@/lib/newsroom/board.functions";
import {
  SECTION_VIEWS,
  VIEW_TABS,
  can,
  sectionFor,
  tabFor,
  tabsFor,
  viewFor,
  viewsFor,
  type NewsroomRole,
  type NewsroomSectionId,
} from "@/lib/newsroom/roles";
import { NewsroomRail } from "@/components/news/NewsroomRail";
import { ArticlesRegistry } from "@/components/news/ArticlesRegistry";
import { TeamRolesPanel } from "@/components/news/TeamRolesPanel";
import {
  AutomationHealthPanel,
  type AutomationHealthData,
} from "@/components/news/AutomationHealthPanel";
import { formatNairobiDateTime } from "@/lib/newsroom/time";

/** The open section lives in the page address, so a link or the back button returns to it. */
function useNewsroomSection(role: NewsroomRole) {
  const search = (useSearch({ strict: false }) ?? {}) as Record<string, string | undefined>;
  const navigate = useNavigate();
  const section = sectionFor(role, search.section ?? "Editorial", search.view);
  const view = viewFor(section, search.section, search.view, role);
  const tab = tabFor(view, search.tab, search.section, search.view, role);
  const open = (id: NewsroomSectionId, v?: string, t?: string) =>
    void navigate({
      to: "/newsroom",
      search: v
        ? t
          ? { section: id, view: v, tab: t }
          : { section: id, view: v }
        : { section: id },
    });
  return [section, open, view, tab] as const;
}

/** The views inside a section, as a row of tabs; the open one is kept in the page address. */
function ViewTabs({
  section,
  view,
  role,
  onOpen,
  counts,
}: {
  section: keyof typeof SECTION_VIEWS;
  view: string;
  role: NewsroomRole;
  onOpen: (view: string) => void;
  counts?: Record<string, number>;
}) {
  const views = viewsFor(section, role);
  const blurb = views.find((v) => v.id === view)?.blurb;
  return (
    <div className="space-y-2">
      <div
        role="tablist"
        aria-label={
          section === "Editorial"
            ? "Editorial workspace views"
            : section === "Agent"
              ? "Media Agent views"
              : "Distribution views"
        }
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-card p-1.5 shadow-soft"
      >
        {views.map((v, idx) => (
          <div key={v.id} className="flex flex-1 items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => onOpen(v.id)}
              className={`w-full whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
                view === v.id
                  ? "bg-primary text-primary-foreground shadow-soft"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {v.label}
              {counts?.[v.id] ? ` (${counts[v.id]})` : ""}
            </button>
            {section === "Editorial" && idx < views.length - 1 && (
              <span
                aria-hidden="true"
                className="shrink-0 select-none text-[11px] font-semibold text-muted-foreground/60"
              >
                →
              </span>
            )}
          </div>
        ))}
      </div>
      {blurb ? <p className="px-1 text-xs text-muted-foreground">{blurb}</p> : null}
    </div>
  );
}

type Tab = NewsroomSectionId;

const SETTINGS_SECTIONS = [
  {
    id: "operating",
    label: "Operating model",
    description: "Control automation, writing and publishing rules.",
    icon: Bot,
  },
  {
    id: "discovery",
    label: "Discovery",
    description: "Choose coverage, cadence and lead targets.",
    icon: Search,
  },
  {
    id: "standards",
    label: "Editorial safeguards",
    description: "Set verification thresholds and protections.",
    icon: ShieldAlert,
  },
  {
    id: "style",
    label: "Style guide",
    description: "Manage language, corrections and house style.",
    icon: BookOpenText,
  },
  {
    id: "costs",
    label: "AI and picture costs",
    description: "Budgets, AI activity and picture spending in one place.",
    icon: Coins,
  },
  {
    id: "sources",
    label: "Sources",
    description: "Feeds, channels, monitoring, web extraction and scoring.",
    icon: Rss,
  },
  {
    id: "status",
    label: "Desk status",
    description: "Section coverage and topic balance.",
    icon: Activity,
  },
] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

/** Seconds left before an unreviewed lead auto-advances (server-clock based). */

/**
 * Visible Write & Verify countdown. When it hits zero the server
 * either publishes a completed story or archives it — never backwards.
 */
function WriteVerifyCountdown({ deadline }: { deadline: string | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = writeVerifySecondsLeft(deadline, now);
  if (left == null) return null;
  const urgent = left <= 30;
  return (
    <p
      className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
        urgent ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
      }`}
    >
      <Clock className="h-3 w-3" />
      {left > 0 ? `Writing · ${left}s left` : "Window closed · resolving"}
    </p>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === "published"
      ? "bg-emerald-500/10 text-emerald-500"
      : status === "needs_review"
        ? "bg-amber-500/10 text-amber-500"
        : status === "failed" || status === "rejected"
          ? "bg-destructive/10 text-destructive"
          : status === "correction"
            ? "bg-orange-500/10 text-orange-500"
            : "bg-primary/10 text-primary";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tone}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

import { useCardImageWorker } from "./useCardImageWorker";

/**
 * The newsroom door: what a person sees depends on their role. Writers get the
 * workflow board and the article editor; editors and above get the full desk;
 * settings stay with the administrator.
 */
export function UnifiedNewsroom() {
  const roleFn = useServerFn(getMyNewsroomRole);
  const roleQ = useQuery({
    queryKey: ["my-newsroom-role"],
    queryFn: async () => {
      const res = await roleFn();
      if (!res || typeof res !== "object" || !("role" in res)) {
        throw new Error("Could not load newsroom role");
      }
      return res;
    },
    staleTime: 60_000,
  });
  if (roleQ.isLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  const role = roleQ.data?.role ?? null;
  if (!role) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">No newsroom access yet</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your account has no newsroom role. Ask the administrator to make you a Writer, Editor or
          Editor-in-Chief.
        </p>
        <Link to="/news" className="mt-4 inline-block text-sm text-primary underline">
          Back to Mwenendo
        </Link>
      </div>
    );
  }
  if (!can(role, "editAnyArticle")) return <WritingDesk role={role} />;
  return <FullNewsroom role={role} />;
}

/** What a writer sees: the menu and their unified Editorial workspace (Write, In progress, Articles). */
function WritingDesk({ role }: { role: NewsroomRole }) {
  const [section, openSection, view] = useNewsroomSection(role);
  const navigate = useNavigate();
  return (
    <div className="mx-auto w-full max-w-[1500px] gap-5 p-3 sm:p-5 lg:flex lg:items-start">
      <NewsroomRail role={role} active={section} onSelect={openSection} />
      <div className="min-w-0 flex-1 space-y-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
          <h1 className="text-base font-bold">Mwenendo Newsroom · Writing desk</h1>
          <p className="text-xs text-muted-foreground">
            Write your articles, move them along the board and send them to the editors when they
            are ready.
          </p>
        </div>
        <ViewTabs
          section="Editorial"
          view={view}
          role={role}
          onOpen={(v) => openSection("Editorial", v)}
        />
        {view === "write" && (
          <PostEditorForm
            post={null}
            role={role}
            onSaved={(id) => {
              if (id) void navigate({ to: "/news/edit/$id", params: { id } });
              else openSection("Editorial", "progress", "board");
            }}
            onCancel={() => openSection("Editorial", "progress", "board")}
          />
        )}
        {view === "progress" && (
          <EditorialBoard
            role={role}
            onNewArticle={() => openSection("Editorial", "write", "blank")}
          />
        )}
        {view === "articles" && (
          <ArticlesRegistry
            role={role}
            onNewArticle={() => openSection("Editorial", "write", "blank")}
          />
        )}
      </div>
    </div>
  );
}

function FullNewsroom({ role }: { role: NewsroomRole }) {
  const isAdministrator = can(role, "settings");
  const qc = useQueryClient();
  // Finishes any card artwork that is still waiting to be drawn.
  useCardImageWorker(true);
  const overviewFn = useServerFn(getNewsroomOverview);
  const saveFn = useServerFn(saveNewsroomSettings);

  const leadFn = useServerFn(updateLeadStatus);
  const sourceFn = useServerFn(upsertNewsroomSource);
  const delSourceFn = useServerFn(deleteNewsroomSource);
  const sourceControlsFn = useServerFn(setSourceControls);
  const syncSourcesFn = useServerFn(syncNewsroomSourcesRegistry);
  const recallFn = useServerFn(recallPublishedLead);
  const socialPostFn = useServerFn(postArticleToFacebookNow);

  const [tab, setTab, view, deskTab] = useNewsroomSection(role);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("operating");

  useEffect(() => {
    // Material handed over from a desk tool opens Write → From sources right inside the newsroom.
    const toIntake = () => setTab("Editorial", "write", "sources");
    window.addEventListener(INTAKE_HANDOFF_EVENT, toIntake);
    return () => window.removeEventListener(INTAKE_HANDOFF_EVENT, toIntake);
  }, []);
  const [trail, setTrail] = useState<{ id: string; title: string } | null>(null);
  const [liveTab, setLiveTab] = useState<
    "auto" | "manual" | "all" | "pictures" | "videos" | "monitoring"
  >("auto");
  const [queueKind, setQueueKind] = useState<
    "all" | "picture" | "video" | "podcast" | "data" | "charts" | "quotes"
  >("all");
  const [runningTickNow, setRunningTickNow] = useState(false);

  const q = useQuery({
    queryKey: ["newsroom-overview"],
    queryFn: async () => {
      const res = await overviewFn();
      if (!res || typeof res !== "object" || !("settings" in res)) {
        throw new Error("Could not load newsroom overview");
      }
      return res;
    },
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-board"] });
    void qc.invalidateQueries({ queryKey: ["newsroom-articles"] });
  };

  const runFullTick = async (forceRun = false) => {
    setRunningTickNow(true);
    try {
      let token: string | null = null;
      try {
        const { auth } = await import("@/lib/firebase/client");
        await auth.authStateReady();
        if (auth.currentUser) token = await auth.currentUser.getIdToken();
      } catch {
        token = null;
      }
      const res = await fetch(`/api/public/hooks/newsroom-tick${forceRun ? "?force=1" : ""}`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Tick returned ${res.status}`);
      const payload = (await res.json().catch(() => null)) as {
        stages?: Array<{ stage?: string; status?: string; error?: string | null }>;
        summary?: { stage_failures?: number };
      } | null;
      invalidate();
      void qc.invalidateQueries({ queryKey: ["feed-health"] });
      void qc.invalidateQueries({ queryKey: ["publication-queue"] });
      void qc.invalidateQueries({ queryKey: ["social-queue"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-radar"] });
      void qc.invalidateQueries({ queryKey: ["intelligence-board"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-intelligence"] });
      void qc.invalidateQueries({ queryKey: ["brief-board"] });
      if (forceRun) {
        const failedStages = (payload?.stages ?? []).filter((s) => s.status === "error");
        if (failedStages.length > 0) {
          const detail = failedStages
            .map((s) => `${s.stage ?? "stage"}${s.error ? ` (${s.error})` : ""}`)
            .join(", ");
          toast.error(`Autonomous loop finished with errors: ${detail}`);
        } else {
          toast.success("Autonomous newsroom loop completed");
        }
      }
    } catch (e) {
      if (forceRun) {
        toast.error(e instanceof Error ? e.message : "Failed to run autonomous loop");
      }
    } finally {
      setRunningTickNow(false);
    }
  };

  // The engine runs on its own schedule; the header only surfaces its last failure.
  const automationData = (q.data as { automation?: AutomationHealthData } | undefined)?.automation;
  const automationError = automationData?.last_error;

  const saveM = useMutation({
    mutationFn: (v: {
      enabled?: boolean;
      emergency_stop?: boolean;
      config?: Record<string, unknown>;
    }) => saveFn({ data: v }),
    onSuccess: () => {
      invalidate();
      void qc.invalidateQueries({ queryKey: ["social-queue"] });
      void qc.invalidateQueries({ queryKey: ["social-review-queue"] });
      toast.success("Newsroom settings saved");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  const syncSourcesM = useMutation({
    mutationFn: () => syncSourcesFn({}),
    onSuccess: (r) => {
      invalidate();
      void qc.invalidateQueries({ queryKey: ["newsroom-radar"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-source-monitor"] });
      toast.success(
        `Registry synced: ${r.totalSources} sources & ${r.totalSocialAccounts} monitored accounts ready`,
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Source sync failed"),
  });

  const leadM = useMutation({
    mutationFn: (v: {
      id: string;
      action: "approve" | "reject" | "retry" | "publish" | "delete" | "hold";
    }) => leadFn({ data: v }),
    onSuccess: () => {
      invalidate();
      toast.success("Lead updated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Action failed"),
  });
  // Take over the writing by hand: automation lets go of the lead, a draft
  // article is created from its facts and source links, and the Manual Desk
  // editor opens on that draft. No AI is involved at any step.
  const navigate = useNavigate();
  const exportLeadFn = useServerFn(transferLeadToManualDesk);
  const createPostFn = useServerFn(createPost);
  // Deliberate, single-story use of the in-app AI writer. Nothing here runs on
  // its own: the editor clicks it on the one story they want drafted now.
  const writeAiFn = useServerFn(writeLeadWithAiNow);
  const writeAiM = useMutation({
    mutationFn: async (id: string) => writeAiFn({ data: { id } }),
    onSuccess: (r) => {
      if (r.outcome === "published") {
        toast.success(
          r.slug
            ? `Drafted and published story (/news/${r.slug}).`
            : "Drafted and published story.",
        );
      } else if (r.outcome === "held_for_approval") {
        toast.success("Story drafted and held for editorial approval.");
      } else if (r.outcome === "queued") {
        toast.info(
          r.reason
            ? `Story drafted and queued: ${r.reason}`
            : "Story drafted and queued for publication.",
        );
      } else if (r.outcome === "needs_review") {
        toast.warning(
          r.reason ? `Held for review: ${r.reason}` : "Story drafted but held for review.",
        );
      } else if (r.outcome === "requeued") {
        toast.warning(
          r.reason ? `Re-queued: ${r.reason}` : "Story could not finish yet and was re-queued.",
        );
      } else if (r.outcome === "rejected_aggregator_only") {
        toast.warning("Rejected: source links are aggregators only.");
      } else {
        toast.success("The in-app AI writer finished processing this story.");
      }
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Could not write this story."),
    onSettled: () => {
      invalidate();
    },
  });
  const [confirmClearStage, setConfirmClearStage] = useState<"prepare" | "write_verify" | null>(
    null,
  );
  const clearPrepareFn = useServerFn(clearPrepareStage);
  const clearPrepareM = useMutation({
    mutationFn: () => clearPrepareFn({}),
    onSuccess: (r) => {
      setConfirmClearStage(null);
      invalidate();
      toast.success(
        `Discover & Prepare cleared — ${r.cleared} stale ${r.cleared === 1 ? "story" : "stories"} archived.`,
      );
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Could not clear the Discover & Prepare panel."),
  });
  const clearWriteFn = useServerFn(clearWriteStage);
  const clearWriteM = useMutation({
    mutationFn: () => clearWriteFn({}),
    onSuccess: (r) => {
      setConfirmClearStage(null);
      invalidate();
      toast.success(
        `Write panel cleared — ${r.cleared} ${r.cleared === 1 ? "story" : "stories"} shelved.`,
      );
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Could not clear the Write panel."),
  });
  const exportM = useMutation({
    mutationFn: async (id: string) => {
      const r = await exportLeadFn({ data: { id } });
      const title = (r.title || "Untitled story").slice(0, 200);
      const sourcesBlock = (r.urls ?? []).length
        ? `\n\nSources:\n${(r.urls ?? []).map((u) => `- ${u}`).join("\n")}`
        : "";
      const created = await createPostFn({
        data: {
          title,
          excerpt: (r.notes ?? "").split("\n\n")[1]?.slice(0, 500) || null,
          body: `${r.notes ?? ""}${sourcesBlock}`.trim(),
          category: "general" as never,
          tags: [],
          surfaces: ["news" as never],
          author_name: "Mwenendo",
        },
      });
      return created.post?.id as string | undefined;
    },
    onSuccess: (postId) => {
      invalidate();
      if (postId) {
        toast.success("Draft created, opening it in the editor");
        navigate({ to: "/news/edit/$id", params: { id: postId } });
      } else {
        toast.success("Handed over for writing by hand");
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Export failed"),
  });
  const recallM = useMutation({
    mutationFn: (v: { id: string; reason?: string }) => recallFn({ data: v }),
    onSuccess: () => {
      invalidate();
      toast.success("Article recalled from the live site");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Recall failed"),
  });
  // Instant social distribution (Facebook + X) for an already published article.
  // The server skips any network the article is already live on.
  const socialM = useMutation({
    mutationFn: (v: { postId: string }) =>
      socialPostFn({ data: { postId: v.postId, platforms: ["facebook", "twitter"] } }),
    onSuccess: (r) => {
      const res = r as { ok: boolean; message?: string };
      invalidate();
      if (res.ok) toast.success(res.message ?? "Sent to Facebook and X");
      else toast.error(res.message ?? "Could not post");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not post"),
  });

  const data = q.data;
  const settings = data?.settings;
  const cfg = settings?.config;
  const leads = data?.leads ?? [];

  // Browser Tab-Leader Autonomous Heartbeat (Firebase Starter Tier):
  // Ensures at most one open admin tab triggers scheduled 8-stage autonomous cycles.
  const heartbeatEnabled = Boolean(
    settings?.enabled &&
    !settings?.emergency_stop &&
    (cfg?.operating_mode ?? "autonomous") === "autonomous",
  );
  const heartbeatMinutes = Math.max(5, Number(cfg?.discovery_interval_minutes ?? 5));
  useEffect(() => {
    if (!heartbeatEnabled || typeof window === "undefined") return;
    const LEASE_KEY = "mwenendo.newsroom.tick.lease";
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const intervalMs = heartbeatMinutes * 60_000;

    const tryHeartbeat = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      try {
        const raw = localStorage.getItem(LEASE_KEY);
        const current = raw
          ? (JSON.parse(raw) as { tabId?: string; expiresAt?: number; lastTickAt?: number })
          : null;
        if (current?.tabId && current.tabId !== tabId && (current.expiresAt ?? 0) > now) {
          return;
        }
        const elapsed = now - Number(current?.lastTickAt ?? 0);
        if (elapsed < Math.max(55_000, intervalMs - 5_000)) {
          localStorage.setItem(
            LEASE_KEY,
            JSON.stringify({
              tabId,
              expiresAt: now + intervalMs + 30_000,
              lastTickAt: current?.lastTickAt ?? now,
            }),
          );
          return;
        }
        localStorage.setItem(
          LEASE_KEY,
          JSON.stringify({
            tabId,
            expiresAt: now + intervalMs + 30_000,
            lastTickAt: now,
          }),
        );
      } catch {
        // Fallback: still attempt tick if localStorage is restricted.
      }
      await runFullTick(false);
    };

    const warmTimer = window.setTimeout(() => void tryHeartbeat(), 4_000);
    const loopTimer = window.setInterval(() => void tryHeartbeat(), intervalMs);
    return () => {
      window.clearTimeout(warmTimer);
      window.clearInterval(loopTimer);
    };
  }, [heartbeatEnabled, heartbeatMinutes]);

  const byStage = useMemo(() => {
    const map: Record<string, typeof leads> = {};
    for (const st of PIPELINE_STAGES)
      map[st.id] = leads.filter((l) => (st.statuses as readonly string[]).includes(l.status));
    return map;
  }, [leads]);

  // Blocked stories stay inside the pipeline board instead of a separate review queue.
  const blocked = leads.filter((l) => l.needs_review || l.status === "needs_review");
  const activeInProgressCount =
    (byStage.prepare?.length ?? 0) + (byStage.write_verify?.length ?? 0);
  const live = (data?.livePosts ?? []) as Array<{
    post_id: string;
    slug: string | null;
    title: string;
    category: string | null;
    published_at: string | null;
    lead_id: string | null;
    story_id: string | null;
    status: string;
    confidence: number | null;
    topic: string | null;
    origin: string | null;
  }>;
  const manualLive = live.filter((l) => l.origin === "manual");
  const autoLive = live.filter((l) => l.origin !== "manual");
  const visibleLive = liveTab === "manual" ? manualLive : autoLive;
  // Post-publication watch: stories still inside their monitoring window, plus
  // anything flagged for a correction after going live.
  const monitoringLeads = leads.filter((l) =>
    ["publishing", "published", "monitoring", "correction"].includes(l.status),
  );

  if (q.isLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (q.isError || !data || !cfg || !settings) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">Newsroom unavailable</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {q.error instanceof Error
            ? q.error.message
            : "Admin access is required to run the autonomous newsroom."}
        </p>
        <Link to="/news" className="mt-4 inline-block text-sm text-primary underline">
          ← Back to Mwenendo
        </Link>
      </div>
    );
  }

  const patchConfig = (patch: Partial<NewsroomConfig>) =>
    saveM.mutate({ config: patch as Record<string, unknown> });
  const patchAutoPost = (patch: Partial<AutoPostConfig>) =>
    saveM.mutate({
      config: { autopost: { ...(cfg?.autopost ?? {}), ...patch } } as Record<string, unknown>,
    });
  const patchAiCost = (patch: Partial<AiCostConfig>) =>
    saveM.mutate({ config: { ai: { ...(cfg?.ai ?? {}), ...patch } } as Record<string, unknown> });

  return (
    <div className="mx-auto w-full max-w-[1500px] gap-5 p-3 sm:p-5 lg:flex lg:items-start">
      <NewsroomRail
        role={role}
        active={tab}
        onSelect={setTab}
        counts={{ Editorial: blocked.length }}
      />
      <div className="min-w-0 flex-1 space-y-5">
        {/* Shown only when AI help is paused; the desk keeps working by hand. */}
        <AiCreditsBanner />
        {/* Unified Command Centre & Autonomous engine health */}
        <AutomationHealthPanel
          automation={automationData}
          operatingMode={cfg.operating_mode ?? "autonomous"}
          isRunningTick={runningTickNow}
          onRunTickNow={() => void runFullTick(true)}
          title="Command Centre"
          subtitle={
            settings.emergency_stop
              ? "Stopped · nothing runs"
              : settings.enabled
                ? `Running · every ${cfg.discovery_interval_minutes} min`
                : "Paused · manual runs only"
          }
          icon={<Bot className="h-5 w-5" />}
          errorMessage={automationError}
          toolbar={
            <>
              <OperatingModeBadge
                config={cfg}
                compact
                onSelectMode={(mode) =>
                  saveM.mutate({
                    enabled: mode !== "manual",
                    config: { operating_mode: mode },
                  })
                }
                disabled={saveM.isPending}
              />
              <dl
                aria-label="Today in the newsroom"
                className="flex items-center divide-x divide-border rounded-lg border border-border bg-surface text-xs"
              >
                {[
                  {
                    label: "Leads",
                    value: data.leadsToday ?? 0,
                    title: "Leads found today (resets at 00:00 UTC)",
                  },
                  { label: "Blocked", value: blocked.length, title: "Blocked, needs a human" },
                  {
                    label: "Published",
                    value: data.publishedToday ?? 0,
                    title: "Articles published today",
                  },
                ].map((s) => (
                  <div
                    key={s.label}
                    title={s.title}
                    className="flex items-baseline gap-1.5 px-2.5 py-2"
                  >
                    <dd className="font-bold tabular-nums">
                      {typeof s.value === "number" && !Number.isFinite(s.value) ? 0 : s.value}
                    </dd>
                    <dt className="whitespace-nowrap text-[11px] text-muted-foreground">
                      {s.label}
                    </dt>
                  </div>
                ))}
              </dl>
              <Link
                to="/news"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold hover:bg-muted"
                title="Open the public Mwenendo website"
                aria-label="Website"
              >
                <ExternalLink className="h-3.5 w-3.5" />{" "}
                <span className="hidden 2xl:inline">Website</span>
              </Link>
              {isAdministrator && (
                <button
                  onClick={() => saveM.mutate({ emergency_stop: !settings.emergency_stop })}
                  disabled={saveM.isPending}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50 ${
                    settings.emergency_stop
                      ? "bg-destructive text-destructive-foreground"
                      : "border border-destructive/40 text-destructive hover:bg-destructive/10"
                  }`}
                >
                  <ShieldAlert className="h-3.5 w-3.5" />{" "}
                  {settings.emergency_stop ? "Release stop" : "Emergency stop"}
                </button>
              )}
            </>
          }
        />

        {tab === "Editorial" && (
          <div className="space-y-4">
            <ViewTabs
              section="Editorial"
              view={view}
              role={role}
              onOpen={(v) => setTab("Editorial", v)}
              counts={{
                progress: activeInProgressCount || blocked.length || undefined,
                articles: live.length || undefined,
              }}
            />

            {view === "discover" && (
              <DeskIncoming tab={deskTab} onTab={(t) => setTab("Editorial", "discover", t)} />
            )}

            {view === "write" && (
              <div className="space-y-4">
                <SubTabs
                  label="Ways to start an article"
                  tabs={tabsFor("write", role)}
                  active={deskTab}
                  onOpen={(t) => setTab("Editorial", "write", t)}
                />
                {deskTab === "blank" && (
                  <PostEditorForm
                    post={null}
                    role={role}
                    onSaved={(id) => {
                      invalidate();
                      if (id) void navigate({ to: "/news/edit/$id", params: { id } });
                      else setTab("Editorial", "progress", "board");
                    }}
                    onCancel={() => setTab("Editorial", "progress", "board")}
                  />
                )}
                {deskTab === "sources" && (
                  <IntakePanel
                    onDone={() => {
                      invalidate();
                    }}
                  />
                )}
                {deskTab === "format" && (
                  <div className="space-y-8">
                    <StartStoryPanel />
                    <div className="border-t border-border pt-6">
                      <MyStoriesPanel />
                    </div>
                  </div>
                )}
              </div>
            )}

            {view === "progress" && (
              <div className="space-y-4">
                <SubTabs
                  label="In progress views"
                  tabs={tabsFor("progress", role)}
                  active={deskTab}
                  onOpen={(t) => setTab("Editorial", "progress", t)}
                  counts={{
                    leads: blocked.length || activeInProgressCount || undefined,
                  }}
                />
                {deskTab === "board" && (
                  <EditorialBoard
                    role={role}
                    onNewArticle={() => setTab("Editorial", "write", "blank")}
                  />
                )}
              </div>
            )}

            {view === "articles" && (
              <ArticlesRegistry
                role={role}
                onNewArticle={() => setTab("Editorial", "write", "blank")}
              />
            )}
          </div>
        )}

        {tab === "Editorial" && view === "progress" && deskTab === "leads" && (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              {/* Publishing and monitoring live under Distribution, so this view
              shows only the two stages that still need desk work. */}
              {PIPELINE_STAGES.filter((s) => s.id !== "publish").map((stage) => (
                <div
                  key={stage.id}
                  className="rounded-2xl border border-border bg-card p-3 shadow-soft"
                >
                  <div className="mb-1 flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wide">{stage.label}</p>
                    <div className="flex items-center gap-1.5">
                      {(stage.id === "prepare" || stage.id === "write_verify") &&
                        (byStage[stage.id]?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmClearStage(stage.id as "prepare" | "write_verify")
                            }
                            disabled={clearPrepareM.isPending || clearWriteM.isPending}
                            className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2 py-0.5 text-[10px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                            title={
                              stage.id === "prepare"
                                ? "Archive every stale lead waiting in this panel before writing"
                                : "Stop all pending writing tasks and shelve every story in this panel"
                            }
                          >
                            {(
                              stage.id === "prepare"
                                ? clearPrepareM.isPending
                                : clearWriteM.isPending
                            ) ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            Clear
                          </button>
                        )}
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">
                        {byStage[stage.id]?.length ?? 0}
                      </span>
                    </div>
                  </div>
                  <p className="mb-2 text-[10px] leading-snug text-muted-foreground">
                    {stage.blurb}
                  </p>
                  <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
                    {stage.id === "prepare" &&
                      (byStage[stage.id]?.length ?? 0) > 0 &&
                      ((cfg.operating_mode ?? "autonomous") === "manual" ||
                        (cfg.writer_mode ?? "internal") !== "internal") && (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                          <p className="font-semibold">
                            {(cfg.operating_mode ?? "autonomous") === "manual"
                              ? "Auto-reading & writing paused (manual mode)"
                              : "Auto-writing paused (external AI mode)"}
                          </p>
                          <p className="mt-0.5 leading-snug opacity-90">
                            Leads wait here instead of reading source articles, gathering
                            corroboration, drafting to editorial standards and publishing
                            automatically.
                          </p>
                          <button
                            onClick={async () => {
                              try {
                                await saveM.mutateAsync({
                                  enabled: true,
                                  emergency_stop: false,
                                  config: { operating_mode: "autonomous", writer_mode: "internal" },
                                });
                                await runFullTick(true);
                              } catch {
                                /* error toast handled by saveM / runFullTick */
                              }
                            }}
                            disabled={saveM.isPending || runningTickNow}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-card px-2 py-1 text-[10px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                          >
                            <PenSquare className="h-3 w-3" />
                            Enable autonomous read, write &amp; publish
                          </button>
                        </div>
                      )}
                    {stage.id === "write_verify" &&
                      (cfg.writer_mode ?? "internal") !== "internal" &&
                      (byStage[stage.id]?.length ?? 0) > 0 && (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                          <p className="font-semibold">Auto-writing is paused (external AI mode)</p>
                          <p className="mt-0.5 leading-snug opacity-90">
                            Writer is set to connected external AI models (MCP), so verified stories
                            wait here for Media Agent pickup instead of drafting automatically.
                          </p>
                          <button
                            onClick={async () => {
                              try {
                                await saveM.mutateAsync({ config: { writer_mode: "internal" } });
                                await runFullTick(true);
                              } catch {
                                /* error toast handled by saveM / runFullTick */
                              }
                            }}
                            disabled={saveM.isPending || runningTickNow}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-card px-2 py-1 text-[10px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                          >
                            <PenSquare className="h-3 w-3" />
                            Switch to in-app AI writer
                          </button>
                        </div>
                      )}
                    {(byStage[stage.id] ?? []).map((l) => {
                      const paused = pauseReason(l as never);
                      return (
                        <div key={l.id} className="rounded-lg border border-border bg-surface p-2">
                          <button
                            onClick={() => setTrail({ id: l.id, title: l.title })}
                            className="w-full text-left"
                          >
                            <p className="line-clamp-2 text-xs font-medium hover:underline">
                              {l.title}
                            </p>
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                            <StatusPill status={l.status} />
                            <span>{STATUS_STEP_LABEL[l.status] ?? l.status}</span>
                            <span>· {l.topic}</span>
                            {l.confidence != null && Number.isFinite(Number(l.confidence)) && (
                              <span>· {l.confidence}% conf</span>
                            )}
                            <span>· T{l.source_tier}</span>
                          </div>
                          {stage.id === "prepare" && (
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {l.status === "fact_checking"
                                ? `Sources read${l.domain ? ` (${l.domain})` : ""} · verifying facts & preparing editorial draft`
                                : l.status === "researching"
                                  ? `Reading full article${l.domain ? ` from ${l.domain}` : ""} & corroborating sources`
                                  : `Ready to read full article${l.domain ? ` (${l.domain})` : ""}, verify facts, write & publish`}
                            </p>
                          )}
                          {isWriteVerify(l.status) && (
                            <WriteVerifyCountdown
                              deadline={
                                (l as { write_deadline_at?: string | null }).write_deadline_at
                              }
                            />
                          )}

                          {paused && (
                            <p className="mt-1 line-clamp-2 rounded bg-amber-500/10 px-1.5 py-1 text-[10px] text-amber-600 dark:text-amber-400">
                              Paused: {paused}
                            </p>
                          )}
                          {l.last_error && !paused && (
                            <p className="mt-1 line-clamp-2 text-[10px] text-destructive">
                              {l.last_error}
                            </p>
                          )}
                          {![
                            "published",
                            "monitoring",
                            "correction",
                            "rejected",
                            "archived",
                          ].includes(l.status) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <button
                                onClick={() => exportM.mutate(l.id)}
                                disabled={exportM.isPending}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-50"
                                title="Stop automation on this lead and write it yourself in the article editor"
                              >
                                <PenLine className="h-3 w-3" /> Write it myself
                              </button>
                              {["writing", "written", "scored", "needs_review", "failed"].includes(
                                l.status,
                              ) && (
                                <button
                                  onClick={() => writeAiM.mutate(l.id)}
                                  disabled={writeAiM.isPending}
                                  className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
                                  title="Draft this story now with the in-app AI writer. This spends AI credits."
                                >
                                  {writeAiM.isPending && writeAiM.variables === l.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <PenSquare className="h-3 w-3" />
                                  )}
                                  Write now with AI
                                </button>
                              )}
                              {stage.id === "prepare" &&
                                [
                                  "discovered",
                                  "shortlisted",
                                  "researching",
                                  "fact_checking",
                                ].includes(l.status) && (
                                  <button
                                    onClick={() => writeAiM.mutate(l.id)}
                                    disabled={writeAiM.isPending}
                                    className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
                                    title="Read the source article, verify corroboration, write in house style and publish with AI"
                                  >
                                    {writeAiM.isPending && writeAiM.variables === l.id ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <PenSquare className="h-3 w-3" />
                                    )}
                                    Write now with AI
                                  </button>
                                )}
                              <button
                                onClick={() => {
                                  if (confirm("Delete this story from the pipeline?"))
                                    leadM.mutate({ id: l.id, action: "delete" });
                                }}
                                disabled={leadM.isPending}
                                className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                                title="Delete this story from the pipeline"
                              >
                                <Trash2 className="h-3 w-3" /> Delete
                              </button>
                            </div>
                          )}
                          {(l.needs_review || l.status === "needs_review") && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <button
                                onClick={() => leadM.mutate({ id: l.id, action: "publish" })}
                                disabled={leadM.isPending}
                                className="inline-flex items-center gap-1 rounded-md bg-gradient-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground disabled:opacity-50"
                              >
                                <Check className="h-3 w-3" /> Approve
                              </button>
                              <button
                                onClick={() => leadM.mutate({ id: l.id, action: "reject" })}
                                disabled={leadM.isPending}
                                className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                              >
                                <X className="h-3 w-3" /> Reject
                              </button>
                              {l.story_id && (
                                <Link
                                  to="/newsroom/story/$id/produce"
                                  params={{ id: l.story_id }}
                                  className="rounded-md border border-border bg-card px-2 py-1 text-[10px] font-semibold hover:bg-muted"
                                >
                                  Open draft
                                </Link>
                              )}
                            </div>
                          )}
                          {(l.status === "failed" || l.last_error) && (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <button
                                onClick={() => leadM.mutate({ id: l.id, action: "retry" })}
                                disabled={leadM.isPending}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-50"
                              >
                                <RefreshCw className="h-3 w-3" /> Retry
                              </button>
                              <button
                                onClick={() => leadM.mutate({ id: l.id, action: "delete" })}
                                disabled={leadM.isPending}
                                className="inline-flex items-center gap-1 rounded-md border border-destructive/40 px-2 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" /> Discard
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {!(byStage[stage.id] ?? []).length && (
                      <p className="py-4 text-center text-[11px] text-muted-foreground">Empty</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <AlertDialog
              open={confirmClearStage !== null}
              onOpenChange={(open) => {
                if (!open && !clearPrepareM.isPending && !clearWriteM.isPending) {
                  setConfirmClearStage(null);
                }
              }}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {confirmClearStage === "prepare"
                      ? "Clear Discover, Prepare & Verify backlog?"
                      : "Clear the Write panel?"}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {confirmClearStage === "prepare"
                      ? `All ${byStage.prepare?.length ?? 0} stale stories waiting before writing will be archived so you start with a clean backlog.`
                      : `All ${byStage.write_verify?.length ?? 0} stories in Write will be shelved and pending writing tasks stopped.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={clearPrepareM.isPending || clearWriteM.isPending}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    disabled={clearPrepareM.isPending || clearWriteM.isPending}
                    onClick={(e) => {
                      e.preventDefault();
                      if (confirmClearStage === "prepare") clearPrepareM.mutate();
                      else if (confirmClearStage === "write_verify") clearWriteM.mutate();
                    }}
                  >
                    {(clearPrepareM.isPending || clearWriteM.isPending) && (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    )}
                    Clear panel
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}

        {tab === "Agent" && (
          <div className="space-y-4">
            <ViewTabs section="Agent" view={view} role={role} onOpen={(v) => setTab("Agent", v)} />
            <MediaAgentHub
              view={view}
              canManageSettings={isAdministrator}
              writerMode={cfg.writer_mode ?? "internal"}
              operatingMode={cfg.operating_mode ?? "autonomous"}
              onChangeWriterMode={
                isAdministrator ? (mode) => patchConfig({ writer_mode: mode }) : undefined
              }
              savingWriterMode={saveM.isPending}
              onNavigate={(section, v, t) => setTab(section, v, t)}
            />
          </div>
        )}

        {tab === "Distribution" && (
          <ViewTabs
            section="Distribution"
            view={view}
            role={role}
            onOpen={(v) => setTab("Distribution", v)}
          />
        )}

        {tab === "Distribution" && view === "published" && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-soft sm:grid-cols-3 lg:grid-cols-6">
              {[
                { id: "auto" as const, label: "Autonomous", count: autoLive.length },
                { id: "manual" as const, label: "Manual leads", count: manualLive.length },
                { id: "all" as const, label: "All articles", count: null as number | null },
                { id: "pictures" as const, label: "Picture Posts", count: null as number | null },
                { id: "videos" as const, label: "Videos / Reels", count: null as number | null },
                { id: "monitoring" as const, label: "Monitoring", count: monitoringLeads.length },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setLiveTab(t.id)}
                  className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    liveTab === t.id
                      ? "bg-primary text-primary-foreground shadow-soft"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {t.label}
                  {t.count == null ? "" : ` (${t.count})`}
                </button>
              ))}
            </div>

            {liveTab === "all" && <PostManager />}
            {liveTab === "pictures" && <PublishedSocialPosts kind="picture" />}
            {liveTab === "videos" && <PublishedSocialPosts kind="video" />}

            {liveTab === "monitoring" && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                  <p className="text-xs font-bold uppercase tracking-wide">After publication</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Stories still inside their post-publication watch window, and anything flagged
                    for a correction.
                  </p>
                  <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-1">
                    {!monitoringLeads.length && (
                      <p className="py-6 text-center text-[11px] text-muted-foreground">
                        Nothing under watch. Published stories clear this list once their window
                        closes.
                      </p>
                    )}
                    {monitoringLeads.map((l) => (
                      <div key={l.id} className="rounded-lg border border-border bg-surface p-2">
                        <button
                          onClick={() => setTrail({ id: l.id, title: l.title })}
                          className="w-full text-left"
                        >
                          <p className="line-clamp-2 text-xs font-medium hover:underline">
                            {l.title}
                          </p>
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <StatusPill status={l.status} />
                          <span>{STATUS_STEP_LABEL[l.status] ?? l.status}</span>
                          <span>· {l.topic}</span>
                          {l.published_at && <span>· {formatNairobiDateTime(l.published_at)}</span>}
                        </div>
                        {l.last_error && (
                          <p className="mt-1 line-clamp-2 text-[10px] text-destructive">
                            {l.last_error}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {l.slug && (
                            <a
                              href={`/news/${l.slug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[10px] font-semibold hover:bg-muted"
                            >
                              View live <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {l.story_id && (
                            <Link
                              to="/newsroom/story/$id/produce"
                              params={{ id: l.story_id }}
                              className="rounded-md border border-border bg-card px-2 py-1 text-[10px] font-semibold hover:bg-muted"
                            >
                              Edit / correct
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                  <EngagementPanel />
                </div>
              </div>
            )}

            <div
              className={`max-h-[70vh] space-y-2 overflow-y-auto pr-1 ${liveTab === "auto" || liveTab === "manual" ? "" : "hidden"}`}
            >
              {!visibleLive.length && (
                <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-soft">
                  <Activity className="mx-auto h-6 w-6 text-muted-foreground" />
                  <p className="mt-2 text-sm font-medium">Nothing published today</p>
                  <p className="text-xs text-muted-foreground">
                    {liveTab === "manual"
                      ? "Articles built from editor-submitted sources appear here once they go live."
                      : "Today’s autonomously published articles appear here for review, correction or recall. Older articles are hidden automatically."}
                  </p>
                </div>
              )}
              {visibleLive.map((l) => {
                const slug = l.slug;
                return (
                  <div
                    key={l.post_id}
                    className="rounded-2xl border border-border bg-card p-4 shadow-soft"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{l.title}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <StatusPill status={l.status} />
                          <span>{l.topic}</span>
                          {l.confidence != null && Number.isFinite(Number(l.confidence)) && (
                            <span>· confidence {l.confidence}%</span>
                          )}
                          {l.published_at && <span>· {formatNairobiDateTime(l.published_at)}</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {slug && (
                          <a
                            href={`/news/${slug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted"
                          >
                            View live <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          onClick={() => socialM.mutate({ postId: l.post_id })}
                          disabled={socialM.isPending}
                          title="Post this article to Facebook and X now (skips networks it is already live on)"
                          className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/20 disabled:opacity-60"
                        >
                          {socialM.isPending && socialM.variables?.postId === l.post_id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Share2 className="h-3 w-3" />
                          )}
                          Post to FB &amp; X
                        </button>
                        {l.story_id && (
                          <Link
                            to="/newsroom/story/$id/produce"
                            params={{ id: l.story_id }}
                            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted"
                          >
                            Edit / correct
                          </Link>
                        )}

                        {l.lead_id && (
                          <button
                            onClick={() => {
                              const reason = window.prompt(
                                "Reason for recalling this article?",
                                "Editorial review",
                              );
                              if (reason !== null)
                                recallM.mutate({ id: l.lead_id as string, reason });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 px-2.5 py-1.5 text-[11px] font-semibold text-destructive hover:bg-destructive/10"
                          >
                            <Undo2 className="h-3 w-3" /> Recall
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "Analytics" && <IntelligenceAnalyticsPanel />}

        {tab === "Gallery" && <ImageGalleryPanel />}
        {tab === "TV" && <TvDeskPanel />}
        {tab === "Team" && <TeamRolesPanel />}

        {tab === "Settings" &&
          (() => {
            const activeSettingsSection: SettingsSection = SETTINGS_SECTIONS.some(
              (s) => s.id === view,
            )
              ? (view as SettingsSection)
              : settingsSection;
            return (
              <div className="font-newsroom">
                <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start">
                  <nav aria-label="Settings sections" className="lg:sticky lg:top-5">
                    <p className="hidden px-1 pb-2 text-[11px] font-semibold text-muted-foreground lg:block">
                      Changes save as you make them
                    </p>
                    <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1 lg:block lg:space-y-2 lg:overflow-visible lg:pb-0">
                      {SETTINGS_SECTIONS.map((section) => {
                        const Icon = section.icon;
                        const active = activeSettingsSection === section.id;
                        return (
                          <button
                            key={section.id}
                            type="button"
                            onClick={() => {
                              setSettingsSection(section.id);
                              setTab(
                                "Settings",
                                section.id,
                                section.id === "sources"
                                  ? "list"
                                  : section.id === "status"
                                    ? "feed"
                                    : undefined,
                              );
                            }}
                            aria-current={active ? "page" : undefined}
                            className={`flex min-w-max items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition lg:w-full lg:min-w-0 lg:items-start lg:p-3 ${
                              active
                                ? "border-brand bg-brand/5 shadow-soft"
                                : "border-border bg-card hover:border-brand/40 hover:bg-muted/50"
                            }`}
                          >
                            <span
                              className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${active ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground"}`}
                            >
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="min-w-0">
                              <span
                                className={`block text-sm font-semibold ${active ? "text-brand" : "text-foreground"}`}
                              >
                                {section.label}
                              </span>
                              <span className="mt-0.5 hidden text-[11px] leading-snug text-muted-foreground lg:block">
                                {section.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </nav>

                  <section className="min-w-0">
                    <header className="border-b border-border pb-3">
                      <h2 className="font-display text-xl font-bold text-foreground sm:text-2xl">
                        {
                          SETTINGS_SECTIONS.find((section) => section.id === activeSettingsSection)
                            ?.label
                        }
                      </h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {
                          SETTINGS_SECTIONS.find((section) => section.id === activeSettingsSection)
                            ?.description
                        }
                      </p>
                    </header>

                    <div className="pt-4">
                      {activeSettingsSection === "operating" && (
                        <Card title="Operating model" icon={Bot}>
                          <Row label="Master operating mode">
                            <select
                              value={cfg.operating_mode ?? "autonomous"}
                              onChange={(e) => {
                                const nextMode = e.target.value as NewsroomConfig["operating_mode"];
                                saveM.mutate({
                                  enabled: nextMode !== "manual",
                                  config: { operating_mode: nextMode },
                                });
                              }}
                              className="select-base"
                              aria-label="Master operating mode"
                            >
                              <option value="autonomous">
                                Fully Autonomous: discover, write and publish automatically
                              </option>
                              <option value="hybrid">
                                Hybrid: AI drafts and holds for editor approval
                              </option>
                              <option value="manual">
                                Manual: engine paused, human editorial only
                              </option>
                              {cfg.operating_mode === "assisted" && (
                                <option value="assisted">Assisted: hold for editor approval</option>
                              )}
                            </select>
                          </Row>
                          <p className="pb-1 text-[11px] text-muted-foreground">
                            The older switches below and in Social can only make the newsroom
                            stricter. Changing the mode never alters work already queued.
                          </p>
                          <OperatingModeBadge
                            config={cfg}
                            onSelectMode={(mode) =>
                              saveM.mutate({
                                enabled: mode !== "manual",
                                config: { operating_mode: mode },
                              })
                            }
                            disabled={saveM.isPending}
                          />
                          <Row label="Autonomous engine">
                            <select
                              value={cfg.autonomous_mode ?? "full_news"}
                              onChange={(e) =>
                                patchConfig({
                                  autonomous_mode: e.target
                                    .value as NewsroomConfig["autonomous_mode"],
                                })
                              }
                              className="select-base"
                            >
                              {AUTONOMOUS_MODES.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </Row>
                          <Row label="Who writes the articles">
                            <select
                              value={cfg.writer_mode ?? "internal"}
                              onChange={(e) =>
                                patchConfig({
                                  writer_mode: e.target.value as NewsroomConfig["writer_mode"],
                                })
                              }
                              className="select-base"
                            >
                              <option value="agent">
                                Connected external AI models (MCP, no AI credits)
                              </option>
                              <option value="internal">In-app AI writer (spends AI credits)</option>
                            </select>
                          </Row>
                          <p className="pb-1 text-[11px] text-muted-foreground">
                            With connected external AI models (Gemini, ChatGPT, Claude, Grok and
                            other MCP clients) as writer, a verified story waits in Media Agent and
                            Write as an assignment. With the in-app writer, the newsroom drafts it
                            automatically once facts are verified.
                          </p>

                          <Row label="Minimum Publishability Score (%)">
                            <input
                              type="number"
                              min={50}
                              max={100}
                              defaultValue={cfg.publishability_min_score ?? 70}
                              onBlur={(e) =>
                                patchConfig({
                                  publishability_min_score: Math.min(
                                    100,
                                    Math.max(50, Number(e.target.value) || 70),
                                  ),
                                })
                              }
                              className="input-base w-24"
                              aria-label="Minimum Publishability Score"
                            />
                          </Row>
                          <p className="pb-1 text-[11px] text-muted-foreground">
                            Stories at or above this score publish automatically; lower scores wait
                            for an editor. Range 50 to 100, default 70.
                          </p>
                          <Row label="Internal linking to past coverage">
                            <label className="flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={cfg.internal_linking_enabled !== false}
                                onChange={(e) =>
                                  patchConfig({ internal_linking_enabled: e.target.checked })
                                }
                              />
                              Enabled
                            </label>
                          </Row>
                          <Row label="Max internal links per article">
                            <input
                              type="number"
                              min={0}
                              max={6}
                              defaultValue={cfg.internal_links_max ?? 3}
                              onBlur={(e) =>
                                patchConfig({ internal_links_max: Number(e.target.value) })
                              }
                              className="input-base w-24"
                            />
                          </Row>
                          <Row label="Listen to this article (free audio)">
                            <label className="flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={cfg.article_audio_enabled !== false}
                                onChange={(e) =>
                                  patchConfig({ article_audio_enabled: e.target.checked })
                                }
                              />
                              Shown to readers
                            </label>
                          </Row>
                          <Row label="Connected third-party keys">
                            <div className="flex flex-wrap gap-2 text-xs">
                              <span
                                className={`rounded border px-2 py-0.5 font-medium ${
                                  automationData?.buffer_configured
                                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                }`}
                              >
                                BUFFER:{" "}
                                {automationData?.buffer_configured
                                  ? "Connected"
                                  : "Set BUFFER_API_KEY"}
                              </span>
                              <span
                                className={`rounded border px-2 py-0.5 font-medium ${
                                  automationData?.did_configured
                                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                }`}
                              >
                                D-ID:{" "}
                                {automationData?.did_configured ? "Connected" : "Set DID_API_KEY"}
                              </span>
                            </div>
                          </Row>
                        </Card>
                      )}
                      {activeSettingsSection === "costs" && (
                        <div className="space-y-4">
                          <AiCostPanel config={cfg.ai} onPatch={patchAiCost} />
                          <AiUsageMonitor />
                          <VisualCostPanel />
                        </div>
                      )}

                      {activeSettingsSection === "discovery" && (
                        <Card title="Discovery" icon={Radar}>
                          <Row label="Discovery interval">
                            <select
                              value={cfg.discovery_interval_minutes}
                              onChange={(e) =>
                                patchConfig({ discovery_interval_minutes: Number(e.target.value) })
                              }
                              className="select-base"
                            >
                              {DISCOVERY_INTERVALS.map((i) => (
                                <option key={i.value} value={i.value}>
                                  {i.label}
                                </option>
                              ))}
                            </select>
                          </Row>
                          <Row label="Clear each lead within">
                            <select
                              value={cfg.lead_sla_minutes ?? 2}
                              onChange={(e) =>
                                patchConfig({ lead_sla_minutes: Number(e.target.value) })
                              }
                              className="select-base"
                              title="Maximum time a lead may stay in research, writing or verification before it is force-cleared"
                            >
                              {LEAD_SLA_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </Row>
                          <Row label="Freshness window">
                            <select
                              value={cfg.freshness}
                              onChange={(e) =>
                                patchConfig({
                                  freshness: e.target.value as NewsroomConfig["freshness"],
                                })
                              }
                              className="select-base"
                            >
                              {FRESHNESS_WINDOWS.map((f) => (
                                <option key={f.value} value={f.value}>
                                  {f.label}
                                </option>
                              ))}
                            </select>
                          </Row>
                          <Row label="Topics">
                            <div className="flex flex-wrap gap-1.5">
                              {NEWSROOM_TOPICS.map((t) => {
                                const on = cfg.topics.includes(t);
                                return (
                                  <button
                                    key={t}
                                    onClick={() =>
                                      patchConfig({
                                        topics: on
                                          ? cfg.topics.filter((x) => x !== t)
                                          : [...cfg.topics, t],
                                      })
                                    }
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${on ? "bg-primary text-primary-foreground" : "border border-border bg-surface text-muted-foreground"}`}
                                  >
                                    {t}
                                  </button>
                                );
                              })}
                            </div>
                          </Row>
                          <Row label="Regions (comma separated)">
                            <input
                              defaultValue={cfg.regions.join(", ")}
                              onBlur={(e) =>
                                patchConfig({
                                  regions: e.target.value
                                    .split(",")
                                    .map((s) => s.trim().toUpperCase())
                                    .filter(Boolean),
                                })
                              }
                              className="input-base"
                            />
                          </Row>
                          <Row label="Max leads per discovery">
                            <input
                              type="number"
                              min={1}
                              max={50}
                              defaultValue={cfg.max_leads_per_discovery}
                              onBlur={(e) =>
                                patchConfig({ max_leads_per_discovery: Number(e.target.value) })
                              }
                              className="input-base w-24"
                            />
                          </Row>
                          <Row label="Target new leads per cycle">
                            <input
                              type="number"
                              min={1}
                              max={25}
                              defaultValue={cfg.min_leads_per_cycle}
                              onBlur={(e) =>
                                patchConfig({ min_leads_per_cycle: Number(e.target.value) })
                              }
                              className="input-base w-24"
                            />
                          </Row>
                          <Row label="Articles researched & written per cycle">
                            <input
                              type="number"
                              min={1}
                              max={10}
                              defaultValue={cfg.max_leads_per_cycle}
                              onBlur={(e) =>
                                patchConfig({ max_leads_per_cycle: Number(e.target.value) })
                              }
                              className="input-base w-24"
                            />
                          </Row>
                          <Row label="Local (Kenya) news ratio">
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min={0}
                                max={20}
                                defaultValue={cfg.local_quota_num ?? 3}
                                onBlur={(e) =>
                                  patchConfig({ local_quota_num: Number(e.target.value) })
                                }
                                className="input-base w-20"
                              />
                              <span className="text-xs text-muted-foreground">of every</span>
                              <input
                                type="number"
                                min={1}
                                max={20}
                                defaultValue={cfg.local_quota_den ?? 5}
                                onBlur={(e) =>
                                  patchConfig({ local_quota_den: Number(e.target.value) })
                                }
                                className="input-base w-20"
                              />
                              <span className="text-xs text-muted-foreground">
                                published articles
                              </span>
                            </div>
                          </Row>
                          <Row label="Rotate under-covered topics first">
                            <input
                              type="checkbox"
                              checked={cfg.topic_coverage_enabled !== false}
                              onChange={(e) =>
                                patchConfig({ topic_coverage_enabled: e.target.checked })
                              }
                              className="h-4 w-4 accent-[hsl(var(--primary))]"
                            />
                          </Row>
                        </Card>
                      )}

                      {activeSettingsSection === "standards" && (
                        <div className="space-y-4">
                          <Card title="Editorial learning" icon={Clock}>
                            <Row label="Learn from past editorial decisions">
                              <input
                                type="checkbox"
                                checked={cfg.learning_enabled !== false}
                                onChange={(e) =>
                                  patchConfig({ learning_enabled: e.target.checked })
                                }
                                className="h-4 w-4 accent-[hsl(var(--primary))]"
                              />
                            </Row>
                            <p className="pt-1 text-[11px] text-muted-foreground">
                              There is no separate review queue: stories move Discover → Write &amp;
                              Verify → Publish automatically. Only stories that fail verification
                              stop in the News desk, under Leads in progress, where they can be
                              approved or rejected.
                            </p>
                          </Card>

                          <Card title="Confidence thresholds" icon={Activity}>
                            {(
                              [
                                ["auto_publish_min", "Publish automatically at or above"],
                                ["conditional_publish_min", "Conditional publish at or above"],
                                ["human_review_min", "Human review at or above"],
                              ] as const
                            ).map(([k, label]) => (
                              <Row key={k} label={label}>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  defaultValue={cfg[k]}
                                  onBlur={(e) =>
                                    patchConfig({
                                      [k]: Number(e.target.value),
                                    } as Partial<NewsroomConfig>)
                                  }
                                  className="input-base w-24"
                                />
                              </Row>
                            ))}
                            <Row label="Minimum independent sources">
                              <input
                                type="number"
                                min={1}
                                max={5}
                                defaultValue={cfg.require_min_independent_sources}
                                onBlur={(e) =>
                                  patchConfig({
                                    require_min_independent_sources: Number(e.target.value),
                                  })
                                }
                                className="input-base w-24"
                              />
                            </Row>
                          </Card>

                          <Card title="High-risk protection" icon={ShieldAlert}>
                            <div className="grid gap-1.5 sm:grid-cols-2">
                              {HIGH_RISK_CATEGORIES.map((c) => {
                                const on = cfg.high_risk_categories.includes(c.id);
                                return (
                                  <label
                                    key={c.id}
                                    className="flex items-start gap-2 rounded-lg border border-border bg-surface p-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={on}
                                      onChange={() =>
                                        patchConfig({
                                          high_risk_categories: on
                                            ? cfg.high_risk_categories.filter((x) => x !== c.id)
                                            : [...cfg.high_risk_categories, c.id],
                                        })
                                      }
                                      className="mt-0.5"
                                    />
                                    <span>{c.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </Card>
                        </div>
                      )}

                      {activeSettingsSection === "style" && (
                        <div className="space-y-4">
                          <Card title="Editorial style" icon={Settings2}>
                            <Row label="Language">
                              <select
                                value={cfg.language_style}
                                onChange={(e) => patchConfig({ language_style: e.target.value })}
                                className="select-base"
                              >
                                {LANGUAGE_STYLES.map((l) => (
                                  <option key={l.value} value={l.value}>
                                    {l.label}
                                  </option>
                                ))}
                              </select>
                            </Row>
                            <Row label="Allow opinion / analysis">
                              <input
                                type="checkbox"
                                checked={cfg.allow_opinion}
                                onChange={(e) => patchConfig({ allow_opinion: e.target.checked })}
                              />
                            </Row>
                            <Row label="Monitor published stories for (hours)">
                              <input
                                type="number"
                                min={1}
                                max={168}
                                defaultValue={cfg.monitor_hours}
                                onBlur={(e) =>
                                  patchConfig({ monitor_hours: Number(e.target.value) })
                                }
                                className="input-base w-24"
                              />
                            </Row>
                            <Row label="Correction policy">
                              <select
                                value={cfg.correction_policy}
                                onChange={(e) =>
                                  patchConfig({
                                    correction_policy: e.target
                                      .value as NewsroomConfig["correction_policy"],
                                  })
                                }
                                className="select-base"
                              >
                                <option value="auto_update">Auto-update the published story</option>
                                <option value="flag_only">Flag for a human only</option>
                              </select>
                            </Row>
                          </Card>

                          <div className="lg:col-span-2">
                            <StyleGuideEditor
                              initialValue={cfg.writing_style}
                              onSave={(writing_style: string) => patchConfig({ writing_style })}
                            />
                          </div>
                        </div>
                      )}

                      {activeSettingsSection === "sources" && (
                        <div className="space-y-4">
                          <SubTabs
                            label="Source lists"
                            tabs={VIEW_TABS.sources}
                            active={deskTab}
                            onOpen={(t) => setTab("Settings", "sources", t)}
                          />
                          {deskTab === "list" && (
                            <SourcesTab
                              sources={data.sources}
                              onSave={(v) =>
                                sourceFn({ data: v })
                                  .then(() => {
                                    invalidate();
                                    toast.success("Source saved");
                                  })
                                  .catch((e) =>
                                    toast.error(e instanceof Error ? e.message : "Failed"),
                                  )
                              }
                              onDelete={(id) =>
                                delSourceFn({ data: { id } }).then(() => {
                                  invalidate();
                                  toast.success("Source removed");
                                })
                              }
                              onControls={(v) =>
                                sourceControlsFn({ data: v })
                                  .then(() => {
                                    invalidate();
                                    toast.success("Source updated");
                                  })
                                  .catch((e) =>
                                    toast.error(e instanceof Error ? e.message : "Failed"),
                                  )
                              }
                              onSync={() => syncSourcesM.mutate()}
                              syncing={syncSourcesM.isPending}
                              discoveryPaused={
                                !data.settings.enabled ||
                                data.settings.emergency_stop ||
                                (cfg.autonomous_mode ?? "full_news") !== "full_news" ||
                                cfg.operating_mode === "manual"
                              }
                              onEnableDiscovery={() =>
                                saveM.mutate({
                                  enabled: true,
                                  emergency_stop: false,
                                  config: {
                                    autonomous_mode: "full_news",
                                    operating_mode: "autonomous",
                                  },
                                })
                              }
                              enablingDiscovery={saveM.isPending}
                            />
                          )}
                          {deskTab === "channels" && <NewsroomRadar part="channels" />}
                          {deskTab === "monitor" && <SourceMonitorPanel />}
                          {deskTab === "extraction" && <ExtractionHealthMonitor />}
                          {deskTab === "scoring" && <NewsroomRadar part="scoring" />}
                        </div>
                      )}

                      {activeSettingsSection === "status" && (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-xs">
                            <span className="text-muted-foreground">
                              Connected external AI models, shared queues and feed health now live
                              in Media Agent.
                            </span>
                            <button
                              type="button"
                              onClick={() => setTab("Agent", "overview")}
                              className="font-semibold text-primary hover:underline"
                            >
                              Open Media Agent →
                            </button>
                          </div>
                          <NewsroomRadar part="coverage" />
                        </div>
                      )}

                      {/* Activity runs in the background; no UI surface. */}
                    </div>
                  </section>
                </div>
              </div>
            );
          })()}

        {tab === "Distribution" && view === "queue" && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-border bg-card p-1.5 shadow-soft">
              {(
                [
                  { id: "all", label: "All queues" },
                  { id: "picture", label: "Picture Cards" },
                  { id: "video", label: "Video Reels" },
                  { id: "podcast", label: "Podcasts" },
                  { id: "data", label: "Data Focus" },
                  { id: "charts", label: "Market Charts" },
                  { id: "quotes", label: "Quote Cards" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setQueueKind(item.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    queueKind === item.id
                      ? "bg-primary text-primary-foreground shadow-soft"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {(queueKind === "all" || queueKind === "picture") && (
              <SocialPublishingQueue
                autopost={cfg?.autopost}
                onPatch={patchAutoPost}
                postKind="picture"
              />
            )}
            {(queueKind === "all" || queueKind === "video") && (
              <SocialPublishingQueue
                autopost={cfg?.autopost}
                onPatch={patchAutoPost}
                postKind="video"
              />
            )}
            {(queueKind === "all" || queueKind === "podcast") && <PodcastQueue />}
            {(queueKind === "all" || queueKind === "data") && <DataCardQueue />}
            {(queueKind === "all" || queueKind === "charts") && <MarketChartQueue />}
            {(queueKind === "all" || queueKind === "quotes") && <QuoteCardQueue />}
          </div>
        )}
        {tab === "Distribution" && view === "repeats" && <RepostScheduler />}
        {tab === "Distribution" && view === "strategy" && <SocialStrategyPanel />}

        <LeadTrailDialog
          leadId={trail?.id ?? null}
          title={trail?.title}
          onOpenChange={(open) => {
            if (!open) setTrail(null);
          }}
        />
      </div>
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <div className="mb-3 flex items-center gap-2">
        <Icon className="h-4 w-4 text-primary" />
        <p className="text-sm font-semibold">{title}</p>
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

type SourceRow = {
  id: string;
  name: string;
  domain: string;
  url: string | null;
  kind: string;
  tier: number;
  topics: string[];
  regions: string[];
  enabled: boolean;
  last_error: string | null;
  last_fetched_at: string | null;
  priority?: number | null;
  reliability?: number | null;
  official?: boolean | null;
};

function SourcesTab({
  sources,
  onSave,
  onDelete,
  onControls,
  onSync,
  syncing,
  discoveryPaused,
  onEnableDiscovery,
  enablingDiscovery,
}: {
  onControls: (v: { id: string; priority?: number; reliability?: number }) => void;
  sources: SourceRow[];
  onSave: (v: {
    id?: string;
    name: string;
    domain: string;
    url: string | null;
    kind: string;
    tier: number;
    topics: string[];
    regions: string[];
    enabled: boolean;
  }) => void;
  onDelete: (id: string) => void;
  onSync: () => void;
  syncing: boolean;
  discoveryPaused: boolean;
  onEnableDiscovery: () => void;
  enablingDiscovery: boolean;
}) {
  const [form, setForm] = useState({
    name: "",
    domain: "",
    url: "",
    tier: 2,
    topics: "",
    regions: "",
  });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "official" | "active" | "paused">("all");

  const safeSources = Array.isArray(sources) ? sources : [];
  const activeCount = safeSources.filter((s) => s.enabled !== false).length;
  const officialCount = safeSources.filter((s) => Boolean(s.official)).length;
  const pausedCount = safeSources.filter((s) => s.enabled === false).length;

  const filteredSources = useMemo(() => {
    const q = query.trim().toLowerCase();
    return safeSources.filter((s) => {
      if (filter === "official" && !s.official) return false;
      if (filter === "active" && s.enabled === false) return false;
      if (filter === "paused" && s.enabled !== false) return false;
      if (!q) return true;
      const topics = Array.isArray(s.topics) ? s.topics.join(" ") : "";
      const regions = Array.isArray(s.regions) ? s.regions.join(" ") : "";
      return `${s.name ?? ""} ${s.domain ?? ""} ${s.url ?? ""} ${topics} ${regions}`
        .toLowerCase()
        .includes(q);
    });
  }, [safeSources, filter, query]);

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Rss className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Add an approved source</p>
            <span className="text-xs text-muted-foreground">
              ({activeCount} active · {safeSources.length} total)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {discoveryPaused ? (
              <button
                type="button"
                onClick={onEnableDiscovery}
                disabled={enablingDiscovery}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50"
              >
                {enablingDiscovery ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Radar className="h-3.5 w-3.5 text-amber-600" />
                )}
                Turn source discovery on
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <Check className="h-3 w-3" /> Source discovery active
              </span>
            )}
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted/60 disabled:opacity-50"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Sync official &amp; news sources
            </button>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <input
            placeholder="Name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="input-base"
          />
          <input
            placeholder="Domain (e.g. nation.africa)"
            value={form.domain}
            onChange={(e) => setForm({ ...form, domain: e.target.value })}
            className="input-base"
          />
          <input
            placeholder="Feed URL (optional)"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            className="input-base"
          />
          <select
            value={form.tier}
            onChange={(e) => setForm({ ...form, tier: Number(e.target.value) })}
            className="select-base"
          >
            {[1, 2, 3, 4].map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </select>
          <input
            placeholder="Topics (comma separated)"
            value={form.topics}
            onChange={(e) => setForm({ ...form, topics: e.target.value })}
            className="input-base"
          />
          <input
            placeholder="Regions (KE, AF, WORLD)"
            value={form.regions}
            onChange={(e) => setForm({ ...form, regions: e.target.value })}
            className="input-base"
          />
        </div>
        <button
          onClick={() => {
            if (!form.name.trim() || !form.domain.trim())
              return toast.error("Name and domain are required");
            onSave({
              name: form.name.trim(),
              domain: form.domain.trim(),
              url: form.url.trim() || null,
              kind: form.url.trim() ? "rss" : "web",
              tier: form.tier,
              topics: form.topics
                .split(",")
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean),
              regions: form.regions
                .split(",")
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean),
              enabled: true,
            });
            setForm({ name: "", domain: "", url: "", tier: 2, topics: "", regions: "" });
          }}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-gradient-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-soft"
        >
          <Plus className="h-3.5 w-3.5" /> Add source
        </button>
      </div>

      <div className="rounded-2xl border border-border bg-card shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              All approved sources ({filteredSources.length} of {safeSources.length})
            </span>
            {(
              [
                ["all", `All (${safeSources.length})`],
                ["official", `Official (${officialCount})`],
                ["active", `Active (${activeCount})`],
                ["paused", `Paused (${pausedCount})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  filter === k
                    ? "bg-foreground text-background"
                    : "border border-border bg-background text-muted-foreground hover:bg-muted"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search sources, domains, countries..."
              className="input-base h-8 w-56 pl-8 text-xs"
            />
          </label>
        </div>
        {filteredSources.map((s) => {
          const topics = Array.isArray(s.topics) ? s.topics : [];
          const regions = Array.isArray(s.regions) ? s.regions : [];
          const isEnabled = s.enabled !== false;
          const tier = Number(s.tier) || 2;
          return (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3 last:border-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {s.name} <span className="text-xs text-muted-foreground">· {s.domain}</span>
                  {s.official ? (
                    <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold">
                      official
                    </span>
                  ) : null}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {tierLabel(tier)} · {topics.join(", ") || "all topics"} ·{" "}
                  {regions.join(", ") || "all regions"}
                  {s.last_error ? ` · error: ${s.last_error}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {(["priority", "reliability"] as const).map((k) => (
                  <label
                    key={k}
                    className="flex items-center gap-1.5 text-[11px] capitalize text-muted-foreground"
                  >
                    {k}
                    <input
                      type="number"
                      min={1}
                      max={5}
                      defaultValue={s[k] ?? 3}
                      className="input-base h-7 w-14 px-2 py-0 text-xs"
                      onBlur={(e) => {
                        const n = Math.round(Number(e.target.value));
                        if (n >= 1 && n <= 5 && n !== (s[k] ?? 3)) onControls({ id: s.id, [k]: n });
                      }}
                    />
                  </label>
                ))}
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={() =>
                      onSave({
                        id: s.id,
                        name: s.name,
                        domain: s.domain,
                        url: s.url,
                        kind: s.kind || "rss",
                        tier,
                        topics,
                        regions,
                        enabled: !isEnabled,
                      })
                    }
                  />
                  Enabled
                </label>
                <button
                  onClick={() => onDelete(s.id)}
                  className="rounded-lg border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
        {!filteredSources.length && (
          <p className="p-6 text-center text-xs text-muted-foreground">
            {safeSources.length === 0
              ? "No approved sources yet — click Sync official & news sources or add one above."
              : "No sources match your current filter."}
          </p>
        )}
      </div>
    </div>
  );
}
