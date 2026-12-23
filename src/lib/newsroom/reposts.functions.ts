import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import {
  CUSTOM_UNITS,
  MAX_RUN_DATES,
  REPOST_FREQUENCIES,
  cadenceProblem,
  nextRunAfter,
  sortedRunDates,
  type CustomUnit,
  type RepostCadence,
  type RepostFrequency,
} from "./repost-cadence";

const PLATFORM = z.enum(["facebook", "twitter", "linkedin", "youtube"]);

export type RepostScheduleRow = {
  id: string;
  post_id: string | null;
  market_chart_id?: string | null;
  podcast_episode_id?: string | null;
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

export type RepostRunRow = {
  id: string;
  post_id: string | null;
  platform: string;
  headline: string | null;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  post_url: string | null;
  repost_seq: number;
  repost_schedule_id: string | null;
  created_at: string;
};

export type RepostArticleRow = {
  id: string;
  title: string;
  slug: string;
  content_type: string | null;
  published_at: string | null;
};

/** Calendar + queue view: every schedule and the reposts it has produced. */
export const listRepostSchedules = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);

    const [schedRes, queueRes, postRes] = await Promise.all([
      db
        .from("newsroom_repost_schedules")
        .select("*")
        .order("next_run_at", { ascending: true, nullsFirst: false })
        .limit(100),
      db
        .from("newsroom_social_queue")
        .select(
          "id, post_id, platform, headline, status, scheduled_at, published_at, permalink, repost_seq, repost_schedule_id, created_at",
        )
        .gt("repost_seq", 0)
        .order("created_at", { ascending: false })
        .limit(120),
      db
        .from("news_posts")
        .select("id, title, slug, content_type, published_at")
        .eq("status", "published")
        .order("published_at", { ascending: false })
        .limit(40),
    ]);

    return {
      schedules: (schedRes.data ?? []) as unknown as RepostScheduleRow[],
      runs: ((queueRes.data ?? []) as any[]).map((r) => ({
        ...r,
        post_url: r.permalink ?? null,
      })) as unknown as RepostRunRow[],
      articles: (postRes.data ?? []) as unknown as RepostArticleRow[],
      error: schedRes.error?.message ?? null,
    };
  });

export const createRepostSchedule = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        postId: z.string().uuid().optional(),
        /** An animated market chart to repeat instead of an article's post. */
        chartId: z.string().uuid().optional(),
        /** A podcast episode to repeat instead of an article's post. */
        episodeId: z.string().uuid().optional(),
        platforms: z.array(PLATFORM).min(1),
        postKind: z.enum(["picture", "video"]).default("picture"),
        startsAt: z.string().datetime(),
        endsAt: z.string().datetime().nullable().optional(),
        frequency: z.enum(REPOST_FREQUENCIES),
        customEvery: z.number().int().min(1).max(365).nullable().optional(),
        customUnit: z.enum(CUSTOM_UNITS).nullable().optional(),
        runDates: z.array(z.string().datetime()).max(MAX_RUN_DATES).nullable().optional(),
        maxRuns: z.number().int().min(1).max(365).nullable().optional(),
      })
      .superRefine((v, ctx) => {
        const problem = cadenceProblem({
          frequency: v.frequency,
          customEvery: v.customEvery ?? null,
          customUnit: v.customUnit ?? null,
          runDates: v.runDates ?? null,
        });
        if (problem) ctx.addIssue({ code: "custom", message: problem });
        if (!v.postId && !v.chartId && !v.episodeId)
          ctx.addIssue({ code: "custom", message: "Choose what to repeat." });
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const kind = data.chartId || data.episodeId || data.postKind === "video" ? "video" : "picture";
    // YouTube only carries videos.
    const platforms = data.platforms.filter((p) => kind === "video" || p !== "youtube");
    if (!platforms.length) throw new Error("Choose at least one page for this post.");
    const cadence: RepostCadence = {
      frequency: data.frequency as RepostFrequency,
      customEvery: data.customEvery ?? null,
      customUnit: (data.customUnit ?? null) as CustomUnit | null,
      runDates: data.runDates ?? null,
    };
    const dates = sortedRunDates(cadence);
    // Chosen dates decide the first repost themselves.
    const firstDate = dates[0];
    const startsAt = new Date(firstDate ?? data.startsAt).toISOString();

    let what: {
      post_id: string | null;
      market_chart_id: string | null;
      podcast_episode_id: string | null;
      slug: string | null;
      title: string;
    };
    if (data.chartId) {
      // A chart is repeated from the video that went out, so it must have been published first.
      const { data: sent } = await db
        .from("newsroom_social_queue")
        .select("headline")
        .eq("post_kind", "video")
        .contains("card_spec", { marketChart: true, marketChartId: data.chartId })
        .in("status", ["published", "sent", "live"])
        .limit(1)
        .maybeSingle();
      if (!sent) throw new Error("Publish the chart before setting it to repeat.");
      what = {
        post_id: null,
        market_chart_id: data.chartId,
        podcast_episode_id: null,
        slug: null,
        title: String((sent as { headline?: string }).headline ?? "Market chart"),
      };
    } else if (data.episodeId) {
      // An episode is repeated from the video that went out to a social page, so it must have been published first.
      const { data: sent } = await db
        .from("newsroom_social_queue")
        .select("headline")
        .eq("post_kind", "video")
        .contains("card_spec", { podcast: true, podcastEpisodeId: data.episodeId })
        .in("status", ["published", "sent", "live"])
        .limit(1)
        .maybeSingle();
      if (!sent) throw new Error("Publish the episode before setting it to repeat.");
      what = {
        post_id: null,
        market_chart_id: null,
        podcast_episode_id: data.episodeId,
        slug: null,
        title: String((sent as { headline?: string }).headline ?? "Podcast episode"),
      };
    } else {
      const { data: post } = await db
        .from("news_posts")
        .select("id, title, slug")
        .eq("id", data.postId ?? "")
        .maybeSingle();
      if (!post) throw new Error("Article not found");
      const p = post as { title: string; slug: string };
      what = {
        post_id: data.postId ?? null,
        market_chart_id: null,
        podcast_episode_id: null,
        slug: p.slug,
        title: p.title,
      };
    }

    // One live schedule per article and post type, per chart or per episode, keeps the calendar unambiguous.
    const older = db
      .from("newsroom_repost_schedules")
      .update({ status: "cancelled", next_run_at: null } as never);
    const { error: replaceError } = await (
      what.market_chart_id
        ? older.eq("market_chart_id", what.market_chart_id)
        : what.podcast_episode_id
          ? older.eq("podcast_episode_id", what.podcast_episode_id)
          : older.eq("post_id", what.post_id ?? "").eq("post_kind", kind)
    ).in("status", ["active", "paused"]);
    if (replaceError)
      throw new Error("The earlier schedule could not be replaced. Please try again.");

    const { data: row, error } = await db
      .from("newsroom_repost_schedules")
      .insert({
        post_id: what.post_id,
        ...(what.market_chart_id ? { market_chart_id: what.market_chart_id } : {}),
        ...(what.podcast_episode_id ? { podcast_episode_id: what.podcast_episode_id } : {}),
        slug: what.slug,
        headline: what.title.slice(0, 300),
        platforms,
        post_kind: kind,
        starts_at: startsAt,
        ends_at: data.endsAt ?? null,
        frequency: cadence.frequency,
        custom_every: dates.length ? null : cadence.customEvery,
        custom_unit: dates.length ? null : cadence.customUnit,
        run_dates: dates.length ? dates.map((t) => new Date(t).toISOString()) : null,
        max_runs: data.maxRuns ?? null,
        next_run_at: startsAt,
        status: "active",
        created_by: context.userId,
      } as never)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { ok: true, id: (row as { id: string } | null)?.id ?? null };
  });

export const updateRepostSchedule = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["active", "paused", "cancelled"]).optional(),
        platforms: z.array(PLATFORM).min(1).optional(),
        endsAt: z.string().min(1).nullable().optional(),
        maxRuns: z.number().int().min(1).max(365).nullable().optional(),
        nextRunAt: z.string().min(1).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const patch: Record<string, unknown> = {};
    if (data.status) {
      patch["status"] = data.status;
      if (data.status !== "active") patch["next_run_at"] = null;
      else if (data.nextRunAt) patch["next_run_at"] = data.nextRunAt;
      else {
        // Resuming picks up at the next date the schedule itself gives, so a
        // yearly repeat does not fire the moment it is switched back on.
        const { data: row } = await db
          .from("newsroom_repost_schedules")
          .select("starts_at, frequency, custom_every, custom_unit, run_dates")
          .eq("id", data.id)
          .maybeSingle();
        if (!row) throw new Error("Schedule not found");
        const { cadenceOf } = await import("./reposts.server");
        const next = nextRunAfter(
          cadenceOf(row as never),
          String((row as { starts_at: string }).starts_at),
          Date.now(),
        );
        if (!next) throw new Error("This schedule has no dates left. Set up a new one.");
        patch["next_run_at"] = next;
      }
    }
    if (data.platforms) patch["platforms"] = data.platforms;
    if (data.endsAt !== undefined) patch["ends_at"] = data.endsAt;
    if (data.maxRuns !== undefined) patch["max_runs"] = data.maxRuns;
    if (data.nextRunAt !== undefined && !data.status) patch["next_run_at"] = data.nextRunAt;

    const { error } = await db
      .from("newsroom_repost_schedules")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteRepostSchedule = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { error } = await db.from("newsroom_repost_schedules").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Fire one repost run immediately, without touching the schedule's cadence. */
export const runRepostScheduleNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: row } = await db
      .from("newsroom_repost_schedules")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Schedule not found");

    const { runRepostOnce, deliverReposts } = await import("./reposts.server");
    const { loadSettings } = await import("./pipeline.server");
    const res = await runRepostOnce(row as never);

    if (res.queued > 0) {
      const settings = await loadSettings();
      await deliverReposts(settings.config, res.ids);
      await db
        .from("newsroom_repost_schedules")
        .update({
          runs_count: Number((row as { runs_count: number }).runs_count ?? 0) + 1,
          last_run_at: new Date().toISOString(),
          last_error: res.errors.join("; ").slice(0, 500) || null,
        } as never)
        .eq("id", data.id);
    }

    return { ok: res.queued > 0, queued: res.queued, errors: res.errors };
  });
