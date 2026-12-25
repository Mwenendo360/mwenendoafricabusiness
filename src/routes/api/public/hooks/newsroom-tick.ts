import { createFileRoute } from "@tanstack/react-router";
import * as dbModule from "@/lib/firebase/db.server";
import { authenticateCronRequest } from "@/lib/firebase/cron-auth";
import { ADMIN_EMAIL } from "@/lib/firebase/env.server";
import {
  autoClearPassingPicturePosts,
  autoGenerateMissingPicturePhotos,
} from "@/lib/newsroom/agent-clearance.server";
import { processAutoPostQueue } from "@/lib/newsroom/autopost.server";
import { runIntelligenceSweep } from "@/lib/newsroom/intelligence-feed.server";
import {
  retireIntelligenceForPublishedPosts,
  retireLeadsForPublishedPosts,
} from "@/lib/newsroom/lead-retirement.server";
import { loadSettings, newsroomTick } from "@/lib/newsroom/pipeline.server";
import { channelPublishedStories } from "@/lib/newsroom/queue-channels.server";

export type StageTelemetry = {
  stage: string;
  status: "ok" | "skipped" | "error";
  duration_ms: number;
  error?: string | null;
  detail?: Record<string, unknown>;
  at: string;
};

async function retryOnce<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      /401|403|Unauthorized|manual_mode|emergency_stop|is not a function|Cannot read properties|The cycle was cut short/i.test(
        msg,
      )
    ) {
      throw err;
    }
    const delayMs = process.env["VITEST"] ? 0 : 800;
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    return await fn();
  }
}

function getOptionalFn<T extends (...args: never[]) => unknown>(
  mod: unknown,
  key: string,
): T | null {
  try {
    if (!mod || typeof mod !== "object") return null;
    if (!Object.prototype.hasOwnProperty.call(mod, key)) return null;
    const val = (mod as Record<string, unknown>)[key];
    return typeof val === "function" ? (val as T) : null;
  } catch {
    return null;
  }
}

async function resolveTickDb(request: Request): Promise<{
  denied: Response | null;
  db: dbModule.FirestoreDbClient;
}> {
  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token && token.split(".").length === 3) {
      try {
        const { verifyFirebaseIdToken } = await import("@/lib/firebase/id-token.server");
        const verified = await verifyFirebaseIdToken(token);
        const email = String(verified.email ?? "").toLowerCase();
        if (verified.email_verified) {
          const createClient = getOptionalFn<typeof dbModule.createFirestoreDbClient>(
            dbModule,
            "createFirestoreDbClient",
          );
          const candidateDb = createClient
            ? createClient({ idToken: token, userId: verified.sub, email })
            : dbModule.firestoreAdmin;
          if (email === ADMIN_EMAIL) {
            return { denied: null, db: candidateDb };
          }
          const { newsroomRoleOf } = await import("@/lib/newsroom/admin.server");
          const { atLeast } = await import("@/lib/newsroom/roles");
          const role = await newsroomRoleOf(verified.sub, { ...verified, email }, candidateDb);
          if (atLeast(role, "editor")) {
            return { denied: null, db: candidateDb };
          }
        }
      } catch {
        // Fall through to CRON_SECRET validation below if present.
      }
    }
  }

  if (process.env["CRON_SECRET"]?.trim()) {
    const denied = await authenticateCronRequest(request);
    if (denied) return { denied, db: dbModule.firestoreAdmin };
  }

  return { denied: null, db: dbModule.firestoreAdmin };
}

async function executeNewsroomTick(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const only = url.searchParams.get("only");
  const force = url.searchParams.get("force") === "1";

  const settings = await loadSettings();
  const cfg = settings.config;
  const stages: StageTelemetry[] = [];

  const runStage = async <T>(
    stage: string,
    fn: () => Promise<T>,
  ): Promise<{ value: T | null; telemetry: StageTelemetry }> => {
    const t0 = Date.now();
    try {
      const value = await retryOnce(fn);
      const telemetry: StageTelemetry = {
        stage,
        status: "ok",
        duration_ms: Date.now() - t0,
        error: null,
        at: new Date().toISOString(),
      };
      stages.push(telemetry);
      return { value, telemetry };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const telemetry: StageTelemetry = {
        stage,
        status: "error",
        duration_ms: Date.now() - t0,
        error: msg,
        at: new Date().toISOString(),
      };
      stages.push(telemetry);
      return { value: null, telemetry };
    }
  };

  try {
    await retireLeadsForPublishedPosts();
    await retireIntelligenceForPublishedPosts();
  } catch {
    // Best-effort retirement before commissioning.
  }

  // Stage 1: Fetch RSS / GDELT intelligence feeds into story events.
  let feeds: unknown = { skipped: "unavailable" };
  if (only !== "intelligence") {
    const feedRes = await runStage("feeds", async () => {
      const { runIntelligenceCycle } = await import("@/lib/newsroom/intelligence/engine.server");
      return runIntelligenceCycle({ force, budgetMs: force ? 10_000 : 7_000 });
    });
    feeds = feedRes.value ?? { error: feedRes.telemetry.error };
  }

  // Stage 2: Radar & triage sweep + commissioning.
  const intelRes = await runStage("radar_triage", () => runIntelligenceSweep(cfg, { force }));
  const intelligence = intelRes.value ?? { error: intelRes.telemetry.error };
  if (only === "intelligence") {
    return Response.json({ ok: true, intelligence, stages }, { status: 200 });
  }

  // Stage 2b: Automated Data Desk (5-year changes, 2-year trend forecasts, current affairs stats & NSE moves).
  const dataDeskRes = await runStage("data_desk", async () => {
    const { runAutonomousDataDesk } = await import("@/lib/newsroom/data-desk.server");
    return runAutonomousDataDesk(cfg);
  });
  const data_desk = dataDeskRes.value ?? {
    cards_created: 0,
    stock_moves_detected: 0,
    macro_card_created: false,
    error: dataDeskRes.telemetry.error,
  };

  // Stage 3: Channel routing for published stories.
  const chanRes = await runStage("channels", () => channelPublishedStories(cfg));
  const channels = chanRes.value ?? { error: chanRes.telemetry.error };

  // Stage 4: Writing, fact-check, scoring & publishing pipeline.
  const pipeRes = await runStage("writing_publishing", () => newsroomTick({ force }));
  const pipeline = pipeRes.value ?? { error: pipeRes.telemetry.error };

  // Stage 5: Autonomous visual asset generation (gallery -> Gemini -> manual fallback).
  const photoRes = await runStage("image_fill", () =>
    autoGenerateMissingPicturePhotos(dbModule.firestoreAdmin),
  );
  const photo_fill = photoRes.value ?? { error: photoRes.telemetry.error, generated: 0 };

  // Stage 6: Automated QA clearance of cards & social assets.
  const clearRes = await runStage("clearance", () =>
    autoClearPassingPicturePosts(dbModule.firestoreAdmin),
  );
  const clearance = clearRes.value ?? { error: clearRes.telemetry.error };

  // Stage 7: Buffer social delivery + optional WhatsApp delivery.
  const delivRes = await runStage("social_delivery", () => processAutoPostQueue(cfg, { limit: 6 }));
  const delivery = delivRes.value ?? { error: delivRes.telemetry.error };

  const finishedAt = new Date().toISOString();
  const feedsObj = (feeds ?? {}) as Record<string, unknown>;
  const intelObj = (intelligence ?? {}) as Record<string, unknown>;
  const pipeObj = (pipeline ?? {}) as Record<string, unknown>;
  const pipeStats = ((pipeObj.stats as Record<string, unknown> | undefined) ?? {}) as Record<
    string,
    unknown
  >;
  const pipeProcessed = Array.isArray(pipeStats.processed) ? pipeStats.processed : [];
  const pipeDiscovery = ((pipeStats.discovery as Record<string, unknown> | undefined) ??
    {}) as Record<string, unknown>;
  const dataDeskObj = (data_desk ?? {}) as Record<string, unknown>;
  const photoObj = (photo_fill ?? {}) as Record<string, unknown>;
  const clearObj = (clearance ?? {}) as Record<string, unknown>;
  const delivObj = (delivery ?? {}) as Record<string, unknown>;

  const summary = {
    last_run_at: finishedAt,
    items_fetched: Number(feedsObj.items_seen ?? feedsObj.items ?? pipeDiscovery.items ?? 0),
    leads_created: Number(intelObj.commissioned ?? pipeDiscovery.shortlisted ?? 0),
    articles_published:
      pipeProcessed.filter((x) => x === "published").length +
      Number(pipeStats.publish_resumed ?? 0),
    data_cards_created: Number(dataDeskObj.cards_created ?? 0),
    photos_generated: Number(photoObj.generated ?? 0),
    social_cleared: Number(clearObj.cleared ?? clearObj.approved ?? 0),
    social_sent: Number(delivObj.sent ?? 0) + Number(delivObj.scheduled ?? 0),
    social_failed: Number(delivObj.failed ?? 0),
    stage_failures: stages.filter((s) => s.status === "error").length,
  };

  try {
    const failedStages = stages.filter((s) => s.status === "error");
    await dbModule.firestoreAdmin.from("newsroom_runs").insert({
      id: `tick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: "scheduled",
      status: failedStages.length === stages.length ? "failed" : "done",
      error: failedStages.length
        ? failedStages.map((s) => `${s.stage}: ${s.error ?? "failed"}`).join("; ")
        : null,
      stats: {
        discovery: {
          items: summary.items_fetched,
          shortlisted: summary.leads_created,
          error: (feedsObj.error as string | null) ?? null,
        },
        feeds: feedsObj,
        intelligence: intelObj,
        data_desk: dataDeskObj,
        channels,
        processed: pipeProcessed,
        publish_resumed: Number(pipeStats.publish_resumed ?? 0),
        photo_fill: photoObj,
        clearance: clearObj,
        autopost: delivObj,
        stages,
        summary,
      } as never,
      started_at: stages[0]?.at ?? finishedAt,
      finished_at: finishedAt,
    } as never);
  } catch {
    // Non-fatal: tick telemetry persistence failure must not break tick response.
  }

  return Response.json(
    {
      ok: true,
      feeds,
      intelligence,
      data_desk,
      channels,
      pipeline,
      photo_fill,
      clearance,
      delivery,
      stages,
      summary,
    },
    { status: 200 },
  );
}

async function handleNewsroomTick(request: Request): Promise<Response> {
  const { denied, db } = await resolveTickDb(request);
  if (denied) return denied;

  const runWithDb = getOptionalFn<typeof dbModule.runWithFirestoreDb>(
    dbModule,
    "runWithFirestoreDb",
  );
  if (runWithDb) {
    return runWithDb(db, () => executeNewsroomTick(request));
  }
  return executeNewsroomTick(request);
}

export const Route = createFileRoute("/api/public/hooks/newsroom-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => handleNewsroomTick(request),
      GET: async ({ request }) => handleNewsroomTick(request),
    },
  },
});
