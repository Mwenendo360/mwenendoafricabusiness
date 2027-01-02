// Social Publishing Queue — one place to see and control everything that is
// scheduled, queued, awaiting approval, live, failed or cancelled, plus the
// global defaults that automation follows when nobody intervenes.

import { useMemo, useState } from "react";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Facebook,
  Linkedin,
  Loader2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Repeat2,
  Send,
  Settings2,
  Trash2,
  Twitter,
} from "lucide-react";
import { clearQueueVideo, publishQueueVideo } from "@/lib/newsroom/video-posts.functions";
import { checkPicturePost } from "@/lib/newsroom/picture-checklist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  listSocialQueue,
  queuePostAction,
  setQueueControlMode,
  type SocialQueueRow,
} from "@/lib/newsroom/social-control.functions";
import { deleteAutoPostItem, sendAutoPostItemNow } from "@/lib/newsroom/commandcentre.functions";
import { AUTOPOST_PLATFORMS, DEFAULT_AUTOPOST, type AutoPostConfig } from "@/lib/newsroom/config";
import { downloadImage } from "@/lib/newsroom/download-image";
import { FacebookPostEditor } from "./FacebookPostEditor";
import { DataCardEditor } from "./DataCardEditor";
import { ReelVideoPreview } from "./ReelVideoPreview";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RepostScheduleForm, type RepostTarget } from "./RepostScheduleForm";
import { listRepostSchedules, updateRepostSchedule } from "@/lib/newsroom/reposts.functions";
import {
  describeCadence,
  type CustomUnit,
  type RepostFrequency,
} from "@/lib/newsroom/repost-cadence";

/** A row that has already gone out: it can only be sent again, never moved. */
const hasGoneOut = (r: SocialQueueRow) =>
  r.status === "published" || r.status === "sent" || Boolean(r.published_at);

const STATUS_FILTERS = ["all", "pending", "scheduled", "sent", "published", "failed", "cancelled"];

const PLATFORM_ICON: Record<string, React.ElementType> = {
  facebook: Facebook,
  twitter: Twitter,
  linkedin: Linkedin,
};

/** Each network gets its own queue tab; everything lands in "All networks". */
const PLATFORM_TABS: { id: string; label: string; icon: React.ElementType }[] = [
  { id: "facebook", label: "Facebook posts", icon: Facebook },
  { id: "twitter", label: "X posts", icon: Twitter },
  { id: "linkedin", label: "LinkedIn posts", icon: Linkedin },
  { id: "all", label: "All networks", icon: Send },
];

function statusTone(row: SocialQueueRow) {
  if (row.paused) return "bg-amber-500/10 text-amber-600 dark:text-amber-400";
  if (row.approval_state === "pending") return "bg-sky-500/10 text-sky-600 dark:text-sky-400";
  switch (row.status) {
    case "published":
      return "bg-emerald-500/10 text-emerald-500";
    case "failed":
      return "bg-destructive/10 text-destructive";
    case "cancelled":
      return "bg-muted text-muted-foreground line-through";
    case "scheduled":
    case "sent":
      return "bg-primary/10 text-primary";
    default:
      return "bg-muted text-muted-foreground";
  }
}

/**
 * Facebook, X and LinkedIn are equal destinations. A story counts as
 * distributed only when all three hold their own confirmed live post.
 */
const REQUIRED_NETWORKS: { id: string; label: string }[] = [
  { id: "facebook", label: "Facebook" },
  { id: "twitter", label: "X" },
  { id: "linkedin", label: "LinkedIn" },
];

function distributionSummary(rows: SocialQueueRow[]) {
  const byPlatform = new Map(rows.map((r) => [r.platform, r]));
  const selected = REQUIRED_NETWORKS.filter((network) => byPlatform.has(network.id));
  const outstanding = selected.filter((n) => {
    const row = byPlatform.get(n.id);
    return !row || (row.status !== "published" && row.status !== "sent");
  });
  return {
    live: selected.length - outstanding.length,
    total: selected.length,
    outstanding,
  };
}

function statusLabel(row: SocialQueueRow) {
  if (row.status === "cancelled") return "cancelled";
  if (row.paused) return "paused";
  if (row.approval_state === "pending") return "awaiting approval";
  return row.status;
}

export function SocialPublishingQueue({
  autopost,
  onPatch,
  postKind = "picture",
}: {
  autopost?: AutoPostConfig;
  onPatch: (patch: Partial<AutoPostConfig>) => void;
  postKind?: "picture" | "link" | "data" | "video";
}) {
  const ap = { ...DEFAULT_AUTOPOST, ...(autopost ?? {}) };
  const qc = useQueryClient();
  const listFn = useServerFn(listSocialQueue);
  const actionFn = useServerFn(queuePostAction);
  const modeFn = useServerFn(setQueueControlMode);
  const sendFn = useServerFn(sendAutoPostItemNow);
  const clearVideoFn = useServerFn(clearQueueVideo);
  const publishVideoFn = useServerFn(publishQueueVideo);
  const deleteFn = useServerFn(deleteAutoPostItem);

  const [status, setStatus] = useState("all");
  const [platform, setPlatform] = useState("all");
  // Editing is per story, not per network: one editor applies the same
  // changes to every platform's copy of the post.
  const [editing, setEditing] = useState<SocialQueueRow[] | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  // Sending a published post again goes through the repeat schedules, the
  // same ones listed under Repeat schedules, so both always agree.
  const [repeat, setRepeat] = useState<RepostTarget | null>(null);
  const schedulesFn = useServerFn(listRepostSchedules);
  const stopRepeatFn = useServerFn(updateRepostSchedule);
  const schedules = useQuery({
    queryKey: ["newsroom-repost-schedules"],
    queryFn: () => schedulesFn(),
    staleTime: 60_000,
  });
  // Three working sections inside the same panel: what is already out, what
  // still needs clearance, and what is cleared and simply waiting its slot.
  const [section, setSection] = useState<"cleared" | "waiting" | "published">("waiting");

  const queue = useQuery({
    queryKey: ["social-queue", postKind, status, platform],
    queryFn: () => listFn({ data: { status, platform, post_kind: postKind, limit: 80 } }),
    refetchInterval: 240_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["social-queue"] });

  const stopRepeatM = useMutation({
    mutationFn: (id: string) => stopRepeatFn({ data: { id, status: "cancelled" } }),
    onSuccess: () => {
      toast.success("Repeat schedule stopped.");
      void qc.invalidateQueries({ queryKey: ["newsroom-repost-schedules"] });
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : "The schedule could not be stopped"),
  });

  const actionM = useMutation({
    mutationFn: (vars: { id: string; action: string; scheduled_at?: string | null }) =>
      actionFn({
        data: {
          id: vars.id,
          action: vars.action as
            | "pause"
            | "resume"
            | "send_to_review"
            | "approve"
            | "return_to_review"
            | "cancel"
            | "reschedule"
            | "duplicate"
            | "repost",
          scheduled_at: vars.scheduled_at ?? null,
        },
      }),
    onSuccess: (res) => {
      invalidate();
      const r = res as { ok?: boolean; error?: string } | undefined;
      if (r && r.ok === false) toast.warning(r.error ?? "This post needs fixing before review");
      else toast.success("Queue updated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Action failed"),
  });

  const videoM = useMutation({
    mutationFn: async (v: { ids: string[]; publish: boolean }) => {
      if (!v.publish) {
        await clearVideoFn({ data: { ids: v.ids } });
        return [];
      }
      const result = await publishVideoFn({ data: { ids: v.ids } });
      return result.rows;
    },
    onSuccess: (outcomes) => {
      invalidate();
      if (!outcomes.length) toast.success("Video cleared manually.");
      else {
        const failed = outcomes.filter(
          (row) => !["published", "sent", "scheduled"].includes(row.status),
        );
        if (failed.length)
          toast.error(
            failed.map((row) => `${row.platform}: ${row.last_error || row.status}`).join("; "),
          );
        else toast.success("Buffer accepted the video posts.");
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Video action failed"),
  });

  const sendM = useMutation({
    mutationFn: (id: string) => sendFn({ data: { id } }),
    onSuccess: () => {
      invalidate();
      toast.success("Queued: goes live at the next open slot, all checks and spacing still apply");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Send failed"),
  });

  const deleteM = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      invalidate();
      toast.success("Removed from the queue");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Delete failed"),
  });

  const modeM = useMutation({
    mutationFn: (v: { id: string; mode: string }) =>
      modeFn({ data: { id: v.id, mode: v.mode as "auto" | "hybrid" | "manual" } }),
    onSuccess: () => {
      invalidate();
      toast.success("Control mode updated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not change mode"),
  });

  // Cleared posts stay on file; they simply stop cluttering the panel.
  const dismissM = useMutation({
    mutationFn: (id: string) =>
      actionFn({ data: { id, action: "dismiss" as const, scheduled_at: null } }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not clear the post"),
  });

  const clearAllM = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await dismissM.mutateAsync(id);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Panel cleared. Records and history stay on file.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not clear the panel"),
  });

  const rows = useMemo(
    () => (queue.data?.rows ?? []).filter((r) => String(r.approval_state) !== "dismissed"),
    [queue.data],
  );

  // One card per story: every network entry for the same article is controlled
  // together, so a single Approve / Publish acts on all connected pages.
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; rows: SocialQueueRow[] }>();
    for (const row of rows) {
      const key =
        row.post_kind === "video"
          ? ((row.card_spec as { videoAssetId?: string } | null)?.videoAssetId ?? row.id)
          : (row.data_card_id ?? row.post_id ?? row.lead_id ?? row.id);
      const existing = map.get(key);
      if (existing) existing.rows.push(row);
      else map.set(key, { key, rows: [row] });
    }
    return [...map.values()];
  }, [rows]);

  // Each story lands in exactly one section. A post counts as published once
  // every live network entry is confirmed; otherwise it is cleared only when
  // the four house checks pass and Social Review has signed it off.
  const classified = useMemo(() => {
    return groups.map((group) => {
      const lead = group.rows[0]!;
      const checkRow = (r: typeof lead) =>
        checkPicturePost({
          imageUrl: r.image_url,
          imageText: (r as { image_text?: string | null }).image_text ?? null,
          headline: r.headline,
          text: r.text,
          photoUrl:
            (r as { card_spec?: { photoUrl?: string | null } | null }).card_spec?.photoUrl ?? null,
          hasPhoto: Boolean(
            (r as { card_spec?: { photoUrl?: string | null } | null }).card_spec?.photoUrl,
          ),
        });
      // Every live network is checked; the story badge shows the weakest one.
      const rowChecks =
        postKind === "picture"
          ? group.rows
              .filter((r) => r.status !== "cancelled")
              .map((r) => ({ platform: r.platform, id: r.id, result: checkRow(r) }))
          : [];
      const checklist =
        postKind === "picture"
          ? (rowChecks.find((c) => !c.result.pass)?.result ??
            rowChecks[0]?.result ??
            checkRow(lead))
          : null;
      const active = group.rows.filter((r) => r.status !== "cancelled");
      const isPublished =
        active.length > 0 && active.every((r) => r.status === "published" || r.status === "sent");
      const awaitingClearance =
        group.rows.some((r) => r.approval_state === "pending") ||
        Boolean(checklist && !checklist.pass);
      const allCancelled = active.length === 0;
      const bucket: "cleared" | "waiting" | "published" | "expired" = allCancelled
        ? "expired"
        : isPublished
          ? "published"
          : awaitingClearance
            ? "waiting"
            : "cleared";
      return { ...group, checklist, rowChecks, bucket };
    });
  }, [groups, postKind]);

  const counts = useMemo(
    () => ({
      cleared: classified.filter((g) => g.bucket === "cleared").length,
      waiting: classified.filter((g) => g.bucket === "waiting").length,
      published: classified.filter((g) => g.bucket === "published").length,
    }),
    [classified],
  );

  const visibleGroups = useMemo(
    () => classified.filter((g) => g.bucket === section),
    [classified, section],
  );

  const SECTION_TABS: { id: "cleared" | "waiting" | "published"; label: string; empty: string }[] =
    [
      {
        id: "waiting",
        label: "Waiting clearance",
        empty: "Nothing is waiting for clearance.",
      },
      {
        id: "cleared",
        label: "Cleared, awaiting publication",
        empty: "Nothing is cleared and waiting. Cleared posts go out at the set pace.",
      },
      { id: "published", label: "Published", empty: "No published posts yet." },
    ];

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide">
            {postKind === "video"
              ? "Videos"
              : postKind === "picture"
                ? "Picture Posts"
                : postKind === "data"
                  ? "Data Cards"
                  : "Historical Link Posts"}{" "}
            queue
          </p>
          <p className="text-[11px] text-muted-foreground">
            {postKind === "video"
              ? "Every published story arrives here on its own, with its slides written from the article. Make the video, then clear and publish it here. Nothing in this queue waits for, or changes, the story's Picture Post."
              : `Prepare and approve every ${postKind === "picture" ? "image-first post" : postKind === "data" ? "verified standalone card" : "archived article-link post"} here. Approval sends it to Social Review, the final gate before anything goes live.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-8 w-[150px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={() => queue.refetch()}>
            <RefreshCw className={`h-3.5 w-3.5 ${queue.isFetching ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={clearAllM.isPending || rows.length === 0}
            title="Clear the panel. Nothing is deleted: records and history stay on file."
            onClick={() => {
              if (
                !window.confirm(
                  "Clear every post from this panel? Records and history stay on file.",
                )
              )
                return;
              clearAllM.mutate(rows.map((r) => r.id));
            }}
          >
            {clearAllM.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            Clear all
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowSettings((v) => !v)}>
            <Settings2 className="mr-1.5 h-3.5 w-3.5" /> Controls
          </Button>
        </div>
      </div>

      {/* Facebook and X keep separate queues: each network has its own card
          format, caption rules and accounts. */}
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl bg-muted/60 p-1">
        {PLATFORM_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = platform === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPlatform(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                active
                  ? "bg-background text-foreground shadow-soft"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {tab.label}
            </button>
          );
        })}
      </div>

      {showSettings && <GlobalControls ap={ap} onPatch={onPatch} />}

      {/* Three sections of the same queue: cleared and waiting its slot,
          still needing clearance, and already out. */}
      <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border p-1">
        {SECTION_TABS.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                active
                  ? "bg-primary text-primary-foreground shadow-soft"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  active ? "bg-primary-foreground/20" : "bg-muted"
                }`}
              >
                {counts[tab.id]}
              </span>
            </button>
          );
        })}
      </div>

      {queue.isLoading ? (
        <div className="flex items-center gap-2 p-6 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading queue…
        </div>
      ) : visibleGroups.length === 0 ? (
        <p className="p-6 text-center text-xs text-muted-foreground">
          {SECTION_TABS.find((t) => t.id === section)?.empty ?? "Nothing in the queue."}
        </p>
      ) : (
        <div className="max-h-[600px] space-y-2 overflow-y-auto pr-1">
          {visibleGroups.map((group) => {
            const lead = group.rows[0]!;
            // Queue approval prepares a post for Social Review; it never ships.
            const pending = group.rows.filter((r) => r.approval_state === "pending");
            const inReview = group.rows.filter((r) => r.approval_state === "in_review");
            const cleared = group.rows.filter((r) => r.approval_state === "approved");
            // Only posts cleared in Social Review (or legacy rows created before
            // the review gate) may be pushed out by hand.
            const sendable = group.rows.filter(
              (r) =>
                !["published", "cancelled", "sending", "sent", "scheduled"].includes(r.status) &&
                !(r as { publer_job_id?: string | null }).publer_job_id &&
                ["approved", "not_required", "in_review"].includes(String(r.approval_state)),
            );
            const paused = group.rows.filter((r) => r.paused);
            // Cleared posts are committed to go live; they can no longer be cancelled.
            const cancellable = group.rows.filter(
              (r) => r.status !== "cancelled" && r.approval_state !== "approved",
            );
            const distribution = distributionSummary(group.rows);
            // Rows still waiting can be moved to a new time. Once everything
            // is out, sending again is a repeat schedule.
            const movable = group.rows.filter((r) => !hasGoneOut(r) && r.status !== "cancelled");
            const repeatable =
              movable.length === 0 &&
              Boolean(lead.post_id) &&
              (postKind === "picture" || postKind === "video");
            const schedule = (schedules.data?.schedules ?? []).find(
              (s) =>
                s.post_id === lead.post_id &&
                (s.post_kind ?? "picture") === postKind &&
                (s.status === "active" || s.status === "paused"),
            );
            // House checklist: image, catchy strap, no truncation, house style.
            const checklist = group.checklist;
            return (
              <div key={group.key} className="rounded-xl border border-border bg-surface p-3">
                <div className="flex flex-wrap items-start gap-3">
                  {postKind === "video" &&
                  (lead.card_spec as { videoUrl?: string } | null)?.videoUrl ? (
                    <ReelVideoPreview
                      src={(lead.card_spec as { videoUrl: string }).videoUrl}
                      poster={(lead.card_spec as { videoPosterUrl?: string }).videoPosterUrl}
                      className="h-32 w-28 rounded-md border border-border bg-muted object-contain"
                    />
                  ) : lead.image_url ? (
                    <img
                      src={lead.image_url}
                      alt=""
                      loading="lazy"
                      className={
                        postKind === "link"
                          ? "h-20 w-36 rounded-md border border-border bg-muted object-contain"
                          : "h-24 w-20 rounded-lg border border-border object-cover"
                      }
                    />
                  ) : (
                    <div className="flex h-24 w-20 items-center justify-center rounded-lg border border-dashed border-border text-[10px] text-muted-foreground">
                      no image
                    </div>
                  )}
                  <div className="min-w-[240px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {group.rows.map((r) => {
                        const Icon = PLATFORM_ICON[r.platform] ?? Send;
                        return (
                          <span
                            key={r.id}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${statusTone(r)}`}
                            title={`${r.platform}: ${statusLabel(r)}`}
                          >
                            <Icon className="h-3 w-3" /> {statusLabel(r)}
                          </span>
                        );
                      })}
                      {platform === "all" && distribution.total > 0 && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            distribution.outstanding.length === 0
                              ? "bg-emerald-500/10 text-emerald-500"
                              : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                          title={
                            distribution.outstanding.length === 0
                              ? `Confirmed live on ${distribution.total} selected network${distribution.total === 1 ? "" : "s"}`
                              : `Not yet live on ${distribution.outstanding.map((n) => n.label).join(", ")}`
                          }
                        >
                          {distribution.outstanding.length === 0
                            ? `Distributed on all ${distribution.total}`
                            : `Live on ${distribution.live}/${distribution.total}`}
                        </span>
                      )}
                      {checklist && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            checklist.pass
                              ? "bg-emerald-500/10 text-emerald-500"
                              : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                          title={checklist.checks
                            .map(
                              (c) =>
                                `${c.pass ? "PASS" : "FAIL"} ${c.label}${c.reason ? `: ${c.reason}` : ""}`,
                            )
                            .join("\n")}
                        >
                          {checklist.passed}/{checklist.total} checks
                        </span>
                      )}
                      {group.rowChecks.length > 1 &&
                        group.rowChecks.map((c) => (
                          <span
                            key={`chk-${c.id}`}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              c.result.pass
                                ? "bg-emerald-500/10 text-emerald-500"
                                : "bg-destructive/10 text-destructive"
                            }`}
                            title={
                              c.result.checks
                                .filter((x) => !x.pass)
                                .map((x) => `${x.label}${x.reason ? `: ${x.reason}` : ""}`)
                                .join("\n") || "All checks pass"
                            }
                          >
                            {c.platform} {c.result.passed}/{c.result.total}
                          </span>
                        ))}
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase">
                        {lead.control_mode ?? "auto"}
                      </span>
                      {lead.scheduled_at && (
                        <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {formatNairobiDateTime(lead.scheduled_at)}
                        </span>
                      )}
                      {schedule && (
                        <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          <CalendarClock className="h-3 w-3" />
                          Goes out again:{" "}
                          {describeCadence({
                            frequency: (schedule.frequency ?? "daily") as RepostFrequency,
                            customEvery: schedule.custom_every,
                            customUnit: schedule.custom_unit as CustomUnit | null,
                            runDates: schedule.run_dates,
                          }).toLowerCase()}
                          {schedule.status === "paused"
                            ? " (paused)"
                            : schedule.next_run_at
                              ? `, next ${formatNairobiDateTime(schedule.next_run_at)}`
                              : ""}
                        </span>
                      )}
                      {schedule && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          disabled={stopRepeatM.isPending}
                          onClick={() => stopRepeatM.mutate(schedule.id)}
                        >
                          Stop
                        </Button>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-semibold">{lead.headline}</p>
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11px] text-muted-foreground">
                      {lead.text}
                    </p>
                    {lead.link_url && (
                      <p className="mt-1 truncate text-[11px] text-primary">{lead.link_url}</p>
                    )}
                    {platform === "all" && distribution.outstanding.length > 0 && (
                      <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                        Not distributed yet: waiting on{" "}
                        {distribution.outstanding.map((n) => n.label).join(", ")}.
                      </p>
                    )}
                    {group.rows
                      .filter((r) => r.last_error)
                      // A stored checklist failure is stale once the live checklist passes.
                      .filter((r) => {
                        const live =
                          group.rowChecks.find((c) => c.id === r.id)?.result ?? checklist;
                        return !(live?.pass && /^(Held:\s*)?Checklist\b/i.test(r.last_error ?? ""));
                      })
                      .map((r) => (
                        <p key={r.id} className="mt-1 text-[11px] text-destructive">
                          {r.platform}: {r.last_error}
                        </p>
                      ))}
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => setEditing(group.rows)}
                      >
                        <Pencil className="mr-1 h-3 w-3" />{" "}
                        {postKind !== "video"
                          ? "Edit all networks"
                          : (lead.card_spec as { videoUrl?: string } | null)?.videoUrl
                            ? "Edit video"
                            : "Make video"}
                      </Button>
                      {postKind === "video" &&
                      (lead.card_spec as { videoUrl?: string } | null)?.videoUrl ? (
                        <Button size="sm" variant="outline" asChild>
                          <a
                            href={(lead.card_spec as { videoUrl: string }).videoUrl}
                            download="mwenendo-reel.mp4"
                          >
                            <Download className="mr-1 h-3 w-3" />
                            Download video
                          </a>
                        </Button>
                      ) : (
                        lead.image_url && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={() =>
                              void downloadImage(lead.image_url!, lead.headline || "mwenendo-post")
                            }
                          >
                            <Download className="mr-1 h-3 w-3" /> Download
                          </Button>
                        )
                      )}
                      {group.rows
                        .filter((r) => r.permalink)
                        .map((r) => (
                          <a
                            key={`live-${r.id}`}
                            href={r.permalink!}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-7 items-center rounded-md border border-border px-2 text-[11px]"
                          >
                            <ExternalLink className="mr-1 h-3 w-3" /> View {r.platform}
                          </a>
                        ))}
                    </div>
                  </div>

                  <div className="flex w-full flex-col gap-2 sm:w-auto">
                    <Select
                      value={lead.control_mode ?? "auto"}
                      onValueChange={(v) =>
                        group.rows.forEach((r) => modeM.mutate({ id: r.id, mode: v }))
                      }
                    >
                      <SelectTrigger className="h-7 w-[120px] text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Auto</SelectItem>
                        <SelectItem value="hybrid">Hybrid</SelectItem>
                        <SelectItem value="manual">Manual</SelectItem>
                      </SelectContent>
                    </Select>
                    <div className="flex flex-wrap gap-1">
                      {pending.length > 0 && (
                        <Button
                          size="sm"
                          className="h-7 px-2 text-[11px]"
                          title="Clears the post once all four checks pass. It then publishes at the set pace."
                          onClick={() =>
                            postKind === "video"
                              ? videoM.mutate({ ids: pending.map((r) => r.id), publish: false })
                              : pending.forEach((r) =>
                                  actionM.mutate({ id: r.id, action: "send_to_review" }),
                                )
                          }
                        >
                          <CheckCircle2 className="mr-1 h-3 w-3" /> Clear post
                        </Button>
                      )}
                      {pending.length === 0 && (cleared.length > 0 || inReview.length > 0) && (
                        <span className="inline-flex h-7 items-center rounded-md bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-600">
                          Cleared to publish
                        </span>
                      )}
                      {sendable.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          disabled={sendM.isPending || videoM.isPending}
                          onClick={() =>
                            postKind === "video"
                              ? videoM.mutate({ ids: sendable.map((r) => r.id), publish: true })
                              : sendable.forEach((r) => sendM.mutate(r.id))
                          }
                        >
                          <Send className="mr-1 h-3 w-3" />
                          {platform === "all"
                            ? " Publish to all"
                            : ` Publish to ${REQUIRED_NETWORKS.find((n) => n.id === platform)?.label ?? platform}`}
                        </Button>
                      )}
                      {paused.length > 0 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            paused.forEach((r) => actionM.mutate({ id: r.id, action: "resume" }))
                          }
                        >
                          <Play className="mr-1 h-3 w-3" /> Resume
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            group.rows.forEach((r) => actionM.mutate({ id: r.id, action: "pause" }))
                          }
                        >
                          <Pause className="mr-1 h-3 w-3" /> Pause
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() =>
                          group.rows.forEach((r) =>
                            actionM.mutate({ id: r.id, action: "duplicate" }),
                          )
                        }
                      >
                        <Copy className="mr-1 h-3 w-3" /> Duplicate
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() =>
                          group.rows.forEach((r) => actionM.mutate({ id: r.id, action: "repost" }))
                        }
                      >
                        <Repeat2 className="mr-1 h-3 w-3" /> Repost
                      </Button>
                      {cancellable.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() =>
                            cancellable.forEach((r) =>
                              actionM.mutate({ id: r.id, action: "cancel" }),
                            )
                          }
                        >
                          <Ban className="mr-1 h-3 w-3" /> Cancel
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px] text-destructive"
                        onClick={() => group.rows.forEach((r) => deleteM.mutate(r.id))}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                    {repeatable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 w-fit px-2 text-[11px]"
                        title="Choose when this post goes out again: once, or on a repeat"
                        onClick={() =>
                          setRepeat({
                            postId: lead.post_id!,
                            headline: lead.headline ?? "",
                            kind: postKind === "video" ? "video" : "picture",
                            platforms: [
                              ...new Set(group.rows.filter(hasGoneOut).map((r) => r.platform)),
                            ],
                          })
                        }
                      >
                        <Repeat2 className="mr-1 h-3 w-3" />{" "}
                        {schedule ? "Change schedule" : "Schedule"}
                      </Button>
                    ) : movable.length > 0 ? (
                      <RescheduleField
                        value={(movable[0] ?? lead).scheduled_at}
                        onSet={(iso) =>
                          movable.forEach((r) =>
                            actionM.mutate({ id: r.id, action: "reschedule", scheduled_at: iso }),
                          )
                        }
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog
        open={repeat !== null}
        onOpenChange={(open) => {
          if (!open) setRepeat(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Schedule this {postKind === "video" ? "video" : "picture post"}
            </DialogTitle>
            <DialogDescription>
              {repeat?.headline}. The published post goes out again by itself on the pages and dates
              you choose.
            </DialogDescription>
          </DialogHeader>
          {repeat && (
            <RepostScheduleForm
              key={repeat.postId}
              target={repeat}
              defaultFrequency="once"
              onDone={() => setRepeat(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {editing &&
        (postKind === "picture" || postKind === "video" ? (
          <FacebookPostEditor
            rows={editing}
            open={!!editing}
            onOpenChange={(v) => !v && setEditing(null)}
            onSaved={invalidate}
          />
        ) : (
          <DataCardEditor
            cardId={editing[0]?.data_card_id ?? null}
            open={!!editing}
            onOpenChange={(v) => !v && setEditing(null)}
            onSaved={invalidate}
          />
        ))}
    </div>
  );
}

/** Renders a UTC instant as the browser's local wall time for datetime-local. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function RescheduleField({
  value,
  onSet,
}: {
  value: string | null;
  onSet: (iso: string | null) => void;
}) {
  const [local, setLocal] = useState(value ? toLocalInput(value) : "");
  return (
    <div className="flex items-center gap-1">
      <Input
        type="datetime-local"
        aria-label="New date and time"
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        className="h-7 w-[190px] text-[11px]"
      />
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-[11px]"
        onClick={() => onSet(local ? new Date(local).toISOString() : null)}
      >
        Set
      </Button>
    </div>
  );
}

function GlobalControls({
  ap,
  onPatch,
}: {
  ap: AutoPostConfig;
  onPatch: (patch: Partial<AutoPostConfig>) => void;
}) {
  return (
    <div className="mb-4 grid gap-3 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2 lg:grid-cols-3">
      <div className="sm:col-span-2 lg:col-span-3">
        <p className="text-[11px] font-bold uppercase tracking-wide">Social publishing controls</p>
        <p className="text-[11px] text-muted-foreground">
          Defaults only. Any individual post can override them.
        </p>
      </div>

      <div>
        <Label className="text-[11px] uppercase tracking-wide">Default publishing mode</Label>
        <Select
          value={ap.control_mode}
          onValueChange={(v) =>
            onPatch({
              control_mode: v as AutoPostConfig["control_mode"],
              ...(v === "auto" ? { require_social_review: false, require_approval: false } : {}),
            })
          }
        >
          <SelectTrigger className="mt-1 h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Auto — publish without me</SelectItem>
            <SelectItem value="hybrid">Hybrid — AI drafts, I can edit</SelectItem>
            <SelectItem value="manual">Manual — nothing ships until I approve</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label className="text-[11px] uppercase tracking-wide">Posting rule</Label>
        <Select
          value={ap.posting_mode}
          onValueChange={(v) => onPatch({ posting_mode: v as AutoPostConfig["posting_mode"] })}
        >
          <SelectTrigger className="mt-1 h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="now">Publish immediately</SelectItem>
            <SelectItem value="schedule">Space posts out</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label className="text-[11px] uppercase tracking-wide">
          Minutes between scheduled posts
        </Label>
        <Input
          type="number"
          className="mt-1 h-8 text-xs"
          value={ap.schedule_offset_minutes}
          onChange={(e) => onPatch({ schedule_offset_minutes: Number(e.target.value) || 0 })}
        />
      </div>

      <div>
        <Label className="text-[11px] uppercase tracking-wide">Maximum reposts per article</Label>
        <Input
          type="number"
          className="mt-1 h-8 text-xs"
          value={ap.max_reposts}
          onChange={(e) => onPatch({ max_reposts: Number(e.target.value) || 0 })}
        />
      </div>

      <div>
        <Label className="text-[11px] uppercase tracking-wide">Minimum hours between reposts</Label>
        <Input
          type="number"
          className="mt-1 h-8 text-xs"
          value={ap.repost_min_hours}
          onChange={(e) => onPatch({ repost_min_hours: Number(e.target.value) || 0 })}
        />
      </div>

      <div className="flex items-center justify-between rounded-lg border border-border p-2">
        <Label className="text-xs">Posts require my approval</Label>
        <Switch
          checked={ap.require_approval}
          onCheckedChange={(v) => onPatch({ require_approval: v })}
        />
      </div>

      <div className="flex items-center justify-between rounded-lg border border-border p-2">
        <Label className="text-xs">Article link as first comment</Label>
        <Switch
          checked={ap.link_in_comment}
          onCheckedChange={(v) => onPatch({ link_in_comment: v })}
        />
      </div>

      <div className="sm:col-span-2 lg:col-span-3">
        <Label className="text-[11px] uppercase tracking-wide">Platforms enabled by default</Label>
        <div className="mt-1 flex flex-wrap gap-2">
          {AUTOPOST_PLATFORMS.map((p) => {
            const on = ap.platforms.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  onPatch({
                    platforms: on
                      ? ap.platforms.filter((x) => x !== p.id)
                      : [...ap.platforms, p.id],
                  })
                }
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold ${
                  on
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground"
                }`}
              >
                {p.label}: {on ? "ON" : "OFF"}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
