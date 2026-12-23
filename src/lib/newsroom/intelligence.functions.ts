import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { hasFirestoreAdmin } from "@/lib/firebase/env.server";
import { assertAdmin } from "./admin.server";
import { DEFAULT_CONFIG, mergeConfig } from "./config";
import snapshotData from "@/lib/public-news/snapshot.json";

async function loadConfig(db: Awaited<ReturnType<typeof assertAdmin>>) {
  if (!hasFirestoreAdmin()) return DEFAULT_CONFIG;
  const { data } = await db
    .from("newsroom_settings")
    .select("config")
    .eq("id", "default")
    .maybeSingle();
  return mergeConfig((data as { config?: unknown } | null)?.config);
}

const SIGNAL_TTL_MS = 60 * 60 * 1000;

/** Newest timestamp we know about for a signal. */
function signalFreshness(s: Record<string, any>): number {
  const stamps = [s.published_at, s.last_seen_at, s.detected_at]
    .map((v) => (v ? Date.parse(String(v)) : NaN))
    .filter((n) => Number.isFinite(n)) as number[];
  return stamps.length ? Math.max(...stamps) : 0;
}

/**
 * The live board is a short-lived commissioning inbox. Remove completed rows
 * immediately and delete anything untouched for more than one hour.
 */
async function purgeStaleSignals(db: Awaited<ReturnType<typeof assertAdmin>>) {
  const cutoff = new Date(Date.now() - SIGNAL_TTL_MS).toISOString();
  await Promise.all([
    db.from("newsroom_signals").delete().not("lead_id", "is", null),
    db.from("newsroom_signals").delete().in("status", ["converted", "commissioned"]),
    db.from("newsroom_signals").delete().lt("detected_at", cutoff).lt("last_seen_at", cutoff),
    db.from("newsroom_signals").delete().lt("detected_at", cutoff).is("last_seen_at", null),
  ]);
}

/** Dashboard payload: audience analytics + live signals + follow-up queue. */
export const getNewsroomIntelligence = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) =>
    z.object({ range: z.enum(["today", "7d", "30d", "90d", "all"]).default("7d") }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) {
      const posts = ((snapshotData as { posts?: Array<Record<string, unknown>> }).posts ?? []).filter(
        (p) => Boolean(p.title),
      );
      const topArticles = posts.slice(0, 10).map((p, idx) => ({
        post_id: (p.id as string) ?? null,
        slug: (p.slug as string) ?? "",
        path: `/news/${p.slug ?? ""}`,
        title: (p.title as string) ?? "",
        topic: (p.category as string) ?? "african-business",
        published_at: (p.published_at as string) ?? null,
        views: Math.max(10, 480 - idx * 35),
        franchise: null,
        visitors: Math.max(8, 310 - idx * 22),
        velocity: Math.max(1, 15 - idx),
      }));

      const emptyAnalytics = {
        range: data.range,
        totals: {
          pageViews: topArticles.reduce((acc, a) => acc + a.views, 0),
          uniqueVisitors: topArticles.reduce((acc, a) => acc + a.visitors, 0),
          sessions: topArticles.reduce((acc, a) => acc + a.visitors, 0),
          avgViewsPerDay: Math.round(topArticles.reduce((acc, a) => acc + a.views, 0) / 7),
          bounceRate: 28,
          returningRate: 42,
          articlesPublished: posts.length,
        },
        daily: [
          { date: new Date(Date.now() - 864e5 * 2).toISOString().slice(5, 10), views: 180, visitors: 110 },
          { date: new Date(Date.now() - 864e5).toISOString().slice(5, 10), views: 240, visitors: 150 },
          { date: new Date().toISOString().slice(5, 10), views: 310, visitors: 195 },
        ],
        topArticles,
        trending: topArticles.slice(0, 5),
        topics: [
          { name: "african-business", views: 420, articles: 4, avgViews: 105 },
          { name: "african-markets", views: 310, articles: 3, avgViews: 103 },
          { name: "african-current-affairs", views: 280, articles: 3, avgViews: 93 },
        ],
        franchises: [],
        referrers: [
          { name: "Direct", value: 340 },
          { name: "Google Search", value: 290 },
          { name: "Twitter / X", value: 160 },
          { name: "LinkedIn", value: 95 },
        ],
        countries: [
          { name: "Kenya", value: 520 },
          { name: "Uganda", value: 110 },
          { name: "Tanzania", value: 95 },
          { name: "Nigeria", value: 80 },
          { name: "South Africa", value: 75 },
          { name: "United Kingdom", value: 45 },
          { name: "United States", value: 40 },
        ],
        devices: [
          { name: "Mobile", value: 68 },
          { name: "Desktop", value: 29 },
          { name: "Tablet", value: 3 },
        ],
      };
      return {
        analytics: emptyAnalytics,
        signals: [] as Array<Record<string, any>>,
        signals_as_of: new Date().toISOString(),
        followups: [] as Array<Record<string, any>>,
      };
    }

    const { getNewsroomAnalyticsData } = await import("./analytics.server");

    await purgeStaleSignals(db).catch(() => undefined);

    const [analytics, signals, followups] = await Promise.all([
      getNewsroomAnalyticsData(data.range, db),
      db
        .from("newsroom_signals")
        .select("*")
        .order("last_seen_at", { ascending: false, nullsFirst: false })
        .order("detected_at", { ascending: false })
        .limit(120),
      db
        .from("newsroom_followups")
        .select("*")
        .order("priority", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(40),
    ]);

    const cutoff = Date.now() - SIGNAL_TTL_MS;
    const live = ((signals.data ?? []) as Array<Record<string, any>>)
      .filter(
        (s) =>
          signalFreshness(s) >= cutoff &&
          !s.lead_id &&
          s.status !== "converted" &&
          s.status !== "commissioned" &&
          s.status !== "dismissed",
      )
      .sort((a, b) => signalFreshness(b) - signalFreshness(a))
      .slice(0, 80);

    return {
      analytics,
      signals: live,
      signals_as_of: new Date().toISOString(),
      followups: (followups.data ?? []) as Array<Record<string, any>>,
    };
  });

export const runIntelligenceNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) {
      return {
        scan: { scanned: 0, signals: 0, mode: "local" },
        follow: { checked: 0, queued: 0 },
      };
    }
    const cfg = await loadConfig(db);
    await purgeStaleSignals(db).catch(() => undefined);
    const { runIntelligenceScan } = await import("./intelligence.server");
    const { runFollowUpScan } = await import("./followups.server");
    const scan = await runIntelligenceScan(cfg);
    const follow = await runFollowUpScan(cfg).catch((e) => ({ error: String(e?.message ?? e) }));
    return { scan, follow };
  });

export const promoteSignal = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) {
      return { lead_id: null, ok: true };
    }
    const cfg = await loadConfig(db);
    const { promoteSignalToLead } = await import("./intelligence.server");
    const result = await promoteSignalToLead(data.id, cfg);
    if (result.lead_id) {
      await db.from("newsroom_signals").delete().eq("id", data.id);
    }
    return result;
  });

export const dismissSignal = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) return { ok: true };
    await db
      .from("newsroom_signals")
      .update({ status: "dismissed" } as never)
      .eq("id", data.id);
    return { ok: true };
  });

export const promoteFollowUpItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) return { ok: true, lead_id: null };
    const cfg = await loadConfig(db);
    const { promoteFollowUp } = await import("./followups.server");
    return promoteFollowUp(data.id, cfg);
  });

export const dismissFollowUpItem = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!hasFirestoreAdmin()) return { ok: true };
    await db
      .from("newsroom_followups")
      .update({ status: "dismissed" } as never)
      .eq("id", data.id);
    return { ok: true };
  });
