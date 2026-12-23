// Distribution scheduling: editor-controlled reposting of published picture
// posts and videos.
//
// A repost never regenerates the package with AI. It clones the exact row that
// already went live (same text, same rendered picture post or saved video,
// same article link) and queues it again for the chosen platform with the next
// `repost_seq`, so the unique (post_id, platform, repost_seq, post_kind) index
// guarantees a run is never duplicated. When the post is due again is decided
// by the shared repost-cadence module.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import type { NewsroomConfig } from "./config";
import {
  nextRunAfter,
  type CustomUnit,
  type RepostCadence,
  type RepostFrequency,
} from "./repost-cadence";

export type RepostSchedule = {
  id: string;
  post_id: string | null;
  /** Set when the schedule repeats an animated market chart, which has no article. */
  market_chart_id?: string | null;
  /** Set when the schedule repeats a podcast episode, whose posts carry no story id either. */
  podcast_episode_id?: string | null;
  source_queue_id: string | null;
  slug: string | null;
  headline: string;
  platforms: string[];
  post_kind: string | null;
  starts_at: string;
  ends_at: string | null;
  frequency: string | null;
  custom_every: number | null;
  custom_unit: string | null;
  run_dates: string[] | null;
  max_runs: number | null;
  runs_count: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_error: string | null;
  status: string;
  created_at: string;
};

const LIVE_STATUSES = ["published", "sent", "live"];
/** A schedule that could not post is tried again after this long, without using up a run. */
const RETRY_MS = 60 * 60_000;

export function cadenceOf(
  schedule: Pick<RepostSchedule, "frequency" | "custom_every" | "custom_unit" | "run_dates">,
): RepostCadence {
  return {
    frequency: (schedule.frequency ?? "daily") as RepostFrequency,
    customEvery: schedule.custom_every ?? null,
    customUnit: (schedule.custom_unit ?? null) as CustomUnit | null,
    runDates: schedule.run_dates ?? null,
  };
}

const kindOf = (schedule: Pick<RepostSchedule, "post_kind">) =>
  schedule.post_kind === "video" ? "video" : "picture";

/** What a schedule repeats: an article's post, or an animated market chart or podcast episode (tied to its posts by its id in the card). */
type Source = { postId: string } | { chartId: string } | { episodeId: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const scoped = (query: any, source: Source) =>
  "chartId" in source
    ? query.contains("card_spec", { marketChart: true, marketChartId: source.chartId })
    : "episodeId" in source
      ? query.contains("card_spec", { podcast: true, podcastEpisodeId: source.episodeId })
      : query.eq("post_id", source.postId);

/** Latest live queue row for a source/platform pair: the repost template. */
async function templateRow(source: Source, platform: string, kind: string) {
  const { data } = await scoped(firestoreAdmin.from("newsroom_social_queue").select("*"), source)
    .eq("platform", platform)
    .eq("post_kind", kind)
    .in("status", LIVE_STATUSES)
    .order("repost_seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as Record<string, any> | null;
}

async function nextSeq(source: Source, platform: string, kind: string): Promise<number> {
  const { data } = await scoped(
    firestoreAdmin.from("newsroom_social_queue").select("repost_seq"),
    source,
  )
    .eq("platform", platform)
    .eq("post_kind", kind)
    .order("repost_seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  return Number((data as { repost_seq?: number } | null)?.repost_seq ?? 0) + 1;
}

/** Queue one repost run for a schedule. Returns the queue rows it created. */
export async function runRepostOnce(
  schedule: RepostSchedule,
): Promise<{ queued: number; ids: string[]; errors: string[] }> {
  const errors: string[] = [];
  const ids: string[] = [];
  const source: Source | null = schedule.market_chart_id
    ? { chartId: schedule.market_chart_id }
    : schedule.podcast_episode_id
      ? { episodeId: schedule.podcast_episode_id }
      : schedule.post_id
        ? { postId: schedule.post_id }
        : null;
  if (!source) return { queued: 0, ids, errors: ["Schedule has no article"] };
  const kind = kindOf(schedule);

  for (const platform of schedule.platforms) {
    // Never stack two unsent reposts of the same schedule on one platform.
    const { data: inflight } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("id")
      .eq("repost_schedule_id", schedule.id)
      .eq("platform", platform)
      .in("status", ["pending", "sending", "scheduled"])
      .limit(1);
    if ((inflight ?? []).length > 0) {
      errors.push(`${platform}: the previous repost has not gone out yet`);
      continue;
    }

    const tpl = await templateRow(source, platform, kind);
    if (!tpl) {
      errors.push(
        `${platform}: no published ${kind === "video" ? "video" : "picture post"} to repeat yet`,
      );
      continue;
    }
    const videoUrl = (tpl["card_spec"] as { videoUrl?: string } | null)?.videoUrl;
    if (!tpl["link_url"] || (kind === "video" ? !videoUrl : !tpl["image_url"])) {
      errors.push(
        `${platform}: the original post is missing its ${kind === "video" ? "video" : "picture"} or link`,
      );
      continue;
    }

    // A chart sends people to its listicle once that is live, even when the first outing predates it.
    const link =
      "chartId" in source
        ? await (
            await import("./market-listicle.server")
          ).marketChartLink(firestoreAdmin, source.chartId)
        : String(tpl["link_url"]);
    const relinked = link !== tpl["link_url"] && tpl["link_in_comment"] === true;
    const seq = await nextSeq(source, platform, kind);
    // A planned air time belongs to the first outing only.
    const { airAt: _airAt, ...spec } = (tpl["card_spec"] ?? {}) as Record<string, unknown>;
    const { data: inserted, error } = await firestoreAdmin
      .from("newsroom_social_queue")
      .insert({
        post_id: tpl["post_id"],
        lead_id: tpl["lead_id"] ?? null,
        slug: tpl["slug"],
        headline: tpl["headline"],
        platform,
        post_kind: kind,
        channel: tpl["channel"] ?? "publer",
        status: "pending",
        text: tpl["text"],
        image_url: tpl["image_url"] ?? null,
        image_aspect: tpl["image_aspect"] ?? null,
        image_text: tpl["image_text"] ?? null,
        link_url: link,
        link_in_comment: tpl["link_in_comment"] ?? false,
        comment_text: relinked
          ? (await import("./autopost.server")).composeLinkComment(platform, link, kind)
          : (tpl["comment_text"] ?? null),
        comment_status: tpl["link_in_comment"] ? "pending" : "none",
        // The finished card or saved video travels with the repost, so it is
        // sent exactly as it first went out.
        card_spec: tpl["card_spec"] ? spec : null,
        account_id: tpl["account_id"] ?? null,
        account_label: tpl["account_label"] ?? null,
        // The editor who set the schedule has already cleared this post.
        control_mode: "auto",
        approval_state: kind === "video" ? "approved" : "not_required",
        paused: false,
        scheduled_at: null,
        repost_seq: seq,
        repost_schedule_id: schedule.id,
      } as never)
      .select("id")
      .maybeSingle();
    if (error) errors.push(`${platform}: ${error.message}`);
    else if (inserted) ids.push(String((inserted as { id: string }).id));
  }

  return { queued: ids.length, ids, errors };
}

/** Hand freshly queued reposts to the normal delivery loop. */
export async function deliverReposts(cfg: NewsroomConfig, ids: string[]): Promise<unknown> {
  if (!ids.length) return null;
  const { processAutoPostQueue } = await import("./autopost.server");
  return processAutoPostQueue(cfg, { ids, limit: ids.length, force: true, manualVideo: true });
}

function advance(schedule: RepostSchedule, ranAt: Date) {
  const runs = Number(schedule.runs_count ?? 0) + 1;
  const next = nextRunAfter(cadenceOf(schedule), schedule.starts_at, ranAt.getTime());
  const hitMax = schedule.max_runs != null && runs >= schedule.max_runs;
  const pastEnd =
    next != null && schedule.ends_at != null && Date.parse(next) > Date.parse(schedule.ends_at);
  const done = !next || hitMax || pastEnd;
  return {
    runs_count: runs,
    last_run_at: ranAt.toISOString(),
    next_run_at: done ? null : next,
    status: done ? "completed" : "active",
  };
}

/**
 * Cron/tick entry point: queue every repost that is due and hand the rows to
 * the normal delivery loop.
 */
export async function processDueReposts(
  cfg: NewsroomConfig,
  opts: { limit?: number } = {},
): Promise<Record<string, unknown>> {
  // The emergency pause stops repeats too; schedules simply wait.
  if ((cfg as { autopost?: { emergency_pause?: boolean } } | null)?.autopost?.emergency_pause) {
    return { skipped: "paused" };
  }
  const now = new Date();
  const { data } = await firestoreAdmin
    .from("newsroom_repost_schedules")
    .select("*")
    .eq("status", "active")
    .lte("starts_at", now.toISOString())
    .lte("next_run_at", now.toISOString())
    .order("next_run_at", { ascending: true })
    .limit(opts.limit ?? 10);

  const due = (data ?? []) as unknown as RepostSchedule[];
  if (due.length === 0) return { due: 0, queued: 0 };

  const ids: string[] = [];
  const notes: string[] = [];
  for (const schedule of due) {
    // An expired window closes the schedule without posting.
    if (schedule.ends_at && Date.parse(schedule.ends_at) < now.getTime()) {
      await firestoreAdmin
        .from("newsroom_repost_schedules")
        .update({ status: "completed", next_run_at: null } as never)
        .eq("id", schedule.id);
      continue;
    }

    const res = await runRepostOnce(schedule);
    ids.push(...res.ids);
    if (res.errors.length) notes.push(`${schedule.headline}: ${res.errors.join("; ")}`);

    if (res.queued === 0) {
      // Nothing could be queued: try again shortly, don't burn a run.
      await firestoreAdmin
        .from("newsroom_repost_schedules")
        .update({
          next_run_at: new Date(now.getTime() + RETRY_MS).toISOString(),
          last_error: res.errors.join("; ").slice(0, 500) || null,
        } as never)
        .eq("id", schedule.id);
      continue;
    }

    await firestoreAdmin
      .from("newsroom_repost_schedules")
      .update({
        ...advance(schedule, now),
        last_error: res.errors.join("; ").slice(0, 500) || null,
      } as never)
      .eq("id", schedule.id);
  }

  const delivery = await deliverReposts(cfg, ids);
  return { due: due.length, queued: ids.length, delivery, notes };
}
