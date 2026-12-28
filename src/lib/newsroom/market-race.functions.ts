import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { cleanNewsMediaUrl } from "./media-url";
import { marketChartSchema, marketProjectSchema } from "./market-social";
import { listicleInputSchema } from "./market-listicle-input";
import { researchKeySchema, researchQuerySchema } from "./market-research";
import { airTimeIssue } from "@/lib/tv-air";
import { podcastDeliveries, type PodcastDelivery, type PodcastPostRow } from "./podcast-social";

const YEAR = 60 * 60 * 24 * 365;

/** Saves the chart video the editor has just made and clears it for the social pages. Nothing goes out until Publish now. */
export const clearMarketChart = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        chart: marketChartSchema,
        video_path: z
          .string()
          .max(300)
          .regex(/^[\w-]+\/market\/[\w-]+\/chart-\d+\.(mp4|webm)$/),
        poster_base64: z.string().min(100).max(4_000_000),
        /** The chart's figures and settings, kept so the chart can be reopened from the card. */
        project: marketProjectSchema.optional(),
        idea_id: z.string().max(40).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!data.video_path.startsWith(`${context.userId}/market/${data.chart.id}/`))
      throw new Error("That video file is not in your own folder. Make the chart again.");
    const store = db.storage.from("news-media");
    const { data: signed, error: signError } = await store.createSignedUrl(data.video_path, YEAR);
    if (signError || !signed?.signedUrl)
      throw new Error("The video could not be saved. Clear the chart again.");
    const posterPath = data.video_path.replace(/\.(mp4|webm)$/, "-cover.jpg");
    const posterBytes = Uint8Array.from(
      atob(data.poster_base64.replace(/^data:[^;]+;base64,/, "")),
      (c) => c.charCodeAt(0),
    );
    const { error: posterError } = await store.upload(
      posterPath,
      new Blob([posterBytes], { type: "image/jpeg" }),
      { contentType: "image/jpeg", upsert: true },
    );
    const { data: posterSigned } = posterError
      ? { data: null }
      : await store.createSignedUrl(posterPath, YEAR);
    const rawVideoUrl = cleanNewsMediaUrl(signed.signedUrl);
    const { newsMediaUrl } = await import("./media-url");
    const videoUrl = /^https:\/\//i.test(rawVideoUrl) ? rawVideoUrl : newsMediaUrl(data.video_path);
    const rawPosterUrl = posterSigned?.signedUrl ? cleanNewsMediaUrl(posterSigned.signedUrl) : null;
    const posterUrl =
      rawPosterUrl && /^https:\/\//i.test(rawPosterUrl)
        ? rawPosterUrl
        : posterSigned?.signedUrl
          ? newsMediaUrl(posterPath)
          : null;
    const { clearMarketChartForSocial } = await import("./market-social.server");
    const { loadSettings } = await import("./pipeline.server");
    const { config } = await loadSettings();
    const ids = await clearMarketChartForSocial(db, config, data.chart, { videoUrl, posterUrl });
    // Signed as the editor, so the queue records who cleared it; the database ignores this for anyone it does not let sign off.
    if (ids.length) {
      const { error: approveError } = await db
        .from("newsroom_social_queue")
        .update({ approval_state: "approved" } as never)
        .in("id", ids);
      if (approveError) throw new Error("The chart's social posts could not be marked cleared.");
    }
    const now = new Date().toISOString();
    const kept = {
      title: data.chart.title,
      status: "cleared",
      video_url: videoUrl,
      poster_url: posterUrl,
      cleared_at: now,
      updated_at: now,
      ...(data.project ? { project: data.project } : {}),
      ...(data.idea_id !== undefined ? { idea_id: data.idea_id } : {}),
    };
    const { data: saved } = await db
      .from("market_charts")
      .select("id")
      .eq("id", data.chart.id)
      .maybeSingle();
    if (saved) {
      const { error: saveError } = await db
        .from("market_charts")
        .update(kept as never)
        .eq("id", data.chart.id);
      if (saveError) throw new Error("The cleared chart could not be saved.");
    } else if (data.project) {
      const { error: saveError } = await db
        .from("market_charts")
        .insert([{ id: data.chart.id, created_by: context.userId, ...kept }] as never);
      if (saveError) throw new Error("The cleared chart could not be saved.");
    }
    // A live listicle of this chart plays the newly cleared video straight away.
    const { refreshChartArticle } = await import("./market-listicle.server");
    await refreshChartArticle(db, data.chart.id).catch(() => undefined);
    return { ok: true, pages: ids.length, videoUrl };
  });

/** Publish now: sends a cleared chart to every social page it has not reached. */
export const publishMarketChart = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { marketChartPosts, marketChartPostsToSend } = await import("./market-social.server");
    // A chart saved with changes after it was cleared no longer matches its video.
    const { data: saved } = await db
      .from("market_charts")
      .select("status")
      .eq("id", data.id)
      .maybeSingle();
    if ((saved as { status?: string } | null)?.status === "draft")
      throw new Error("This chart changed after it was cleared. Clear it again before publishing.");
    // A listicle published since the chart was cleared: the waiting posts take its link.
    const { relinkMarketChart } = await import("./market-listicle.server");
    await relinkMarketChart(db, data.id);
    const sendIds = marketChartPostsToSend(await marketChartPosts(db, data.id));
    if (!sendIds.length) return { pages: [] as PodcastDelivery[] };
    const { runCreditFree } = await import("./ai-intent.server");
    return runCreditFree("publishing a cleared market chart", async () => {
      const { processAutoPostQueue } = await import("./autopost.server");
      const { loadSettings } = await import("./pipeline.server");
      const { config } = await loadSettings();
      await processAutoPostQueue(config, {
        ids: sendIds,
        limit: sendIds.length,
        force: true,
        manualVideo: true,
      });
      const pages = podcastDeliveries((await marketChartPosts(db, data.id)) as PodcastPostRow[]);
      if (pages.some((p) => p.state === "live")) {
        const now = new Date().toISOString();
        await db
          .from("market_charts")
          .update({ status: "published", published_at: now, updated_at: now } as never)
          .eq("id", data.id);
      }
      return { pages };
    });
  });

/** Sets or removes a cleared chart's planned air time, shown on the Mwenendo TV ticker. Nothing is posted when the time arrives. */
export const setMarketChartAirTime = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => {
    const data = z
      .object({ id: z.string().trim().min(1), air_at: z.string().datetime().nullable() })
      .parse(d);
    const issue = data.air_at ? airTimeIssue(data.air_at, Date.now()) : null;
    if (issue) throw new Error(issue);
    return data;
  })
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { marketChartPosts } = await import("./market-social.server");
    const { stampAirTime } = await import("./air-time.server");
    await stampAirTime(db, await marketChartPosts(db, data.id), data.air_at);
    return { airAt: data.air_at };
  });

/** Fetches the figures for a listed chart topic from the World Bank's public data. Free: no AI and no key. */
export const fetchMarketTopic = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ topic: z.string().min(1).max(40) }).parse(d))
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { fetchMarketTopicData } = await import("./market-topics.server");
    return { dataset: await fetchMarketTopicData(data.topic) };
  });

/** Research: public records matching the editor's words. No AI and no cost. */
export const searchMarketRecords = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ query: researchQuerySchema }).parse(d))
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { searchMarketResearch } = await import("./market-research.server");
    return searchMarketResearch(data.query);
  });

/** Research: the figures of a record the editor chose, as a chart dataset. */
export const fetchMarketRecord = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ key: researchKeySchema, scope: z.enum(["africa", "world"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { fetchMarketResearch } = await import("./market-research.server");
    return fetchMarketResearch(data.key, data.scope);
  });

/** The Animated Market Data card: every chart, with where it stands on the social pages. */
export const listMarketDesk = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { readMarketDesk } = await import("./market-desk.server");
    return { charts: await readMarketDesk(db) };
  });

/** A saved chart's figures and settings, to reopen it in the studio. */
export const loadMarketChart = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: row } = await db
      .from("market_charts")
      .select("project, idea_id")
      .eq("id", data.id)
      .maybeSingle();
    const found = row as { project?: unknown; idea_id?: string | null } | null;
    if (!found) throw new Error("That chart is no longer saved.");
    return { project: marketProjectSchema.parse(found.project), ideaId: found.idea_id ?? null };
  });

/** Opens a chart's listicle: the chart's figures to draft from, and the article already written from them, if any. */
export const openMarketListicle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: row } = await db
      .from("market_charts")
      .select("project")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("That chart is no longer saved.");
    const { chartArticle } = await import("./market-listicle.server");
    return {
      project: marketProjectSchema.parse((row as { project?: unknown }).project),
      article: await chartArticle(db, data.id),
    };
  });

/** Saves a chart's listicle as a draft story. Publishing it is a separate step the editor takes. */
export const rewriteMarketListicle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: chart, error } = await db
      .from("market_charts")
      .select("project")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !chart) throw new Error("That chart is no longer available.");
    const { chartArticle } = await import("./market-listicle.server");
    if ((await chartArticle(db, data.id))?.live)
      throw new Error("This listicle is already live. Correct it in the article editor.");
    const { loadSettings } = await import("./pipeline.server");
    await loadSettings();
    const { withAiAllowed } = await import("./ai-intent.server");
    const { rewriteChartListicle } = await import("./market-listicle-rewrite.server");
    return withAiAllowed("editor-requested chart listicle rewrite", () =>
      rewriteChartListicle(marketProjectSchema.parse(chart.project)),
    );
  });

/** Saves a chart's listicle as a draft story. Publishing it is a separate step the editor takes. */
export const saveMarketListicle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => listicleInputSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { saveChartListicle } = await import("./market-listicle.server");
    return saveChartListicle(db, db, context.userId, data);
  });

/** After the listicle goes live: the chart's posts that have not gone out take the article's link. */
export const linkMarketListicle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { relinkMarketChart } = await import("./market-listicle.server");
    return { relinked: await relinkMarketChart(db, data.id) };
  });

/** Saves a chart to Waiting clearance. A chart saved after it was cleared has to be cleared again. */
export const saveMarketChart = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1),
        project: marketProjectSchema,
        idea_id: z.string().max(40).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: row } = await db
      .from("market_charts")
      .select("status")
      .eq("id", data.id)
      .maybeSingle();
    if ((row as { status?: string } | null)?.status === "published")
      throw new Error("A published chart cannot be changed. Start a new version from it.");
    const fields = {
      title: data.project.dataset.title,
      project: data.project,
      idea_id: data.idea_id,
      status: "draft",
      updated_at: new Date().toISOString(),
    };
    const { error } = row
      ? await db
          .from("market_charts")
          .update(fields as never)
          .eq("id", data.id)
      : await db
          .from("market_charts")
          .insert([{ id: data.id, created_by: context.userId, ...fields }] as never);
    if (error) throw new Error("The chart could not be saved.");
    return { id: data.id };
  });

/** Removes a chart that has not gone out, with its waiting posts. */
export const deleteMarketChart = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { marketChartPosts } = await import("./market-social.server");
    const { removeMarketChart } = await import("./market-desk.server");
    await removeMarketChart(db, data.id, await marketChartPosts(db, data.id));
    return { ok: true };
  });
