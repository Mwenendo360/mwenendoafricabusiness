// Newsroom Radar — server functions behind the discovery intelligence UI.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb } from "@/lib/firebase/env.server";
import { isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import { assertAdmin, assertAdministrator } from "./admin.server";
import { healthBand } from "./intelligence/ingest.server";
import {
  DEFAULT_RADAR_THRESHOLDS,
  DEFAULT_RADAR_WEIGHTS,
  mergeThresholds,
  mergeWeights,
} from "./intelligence/scoring";
import { writeVerifyDeadline } from "./workflow";

let fallbackRadarConfig = {
  weights: { ...DEFAULT_RADAR_WEIGHTS },
  thresholds: { ...DEFAULT_RADAR_THRESHOLDS },
};

const fallbackRadarEvents: Array<Record<string, unknown>> = [];
const fallbackRadarRuns: Array<{
  id: string;
  status: string;
  stats: Record<string, unknown>;
  started_at: string;
  finished_at: string;
}> = [];

export const getNewsroomRadar = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        coverage: null,
        events: fallbackRadarEvents.filter(
          (e) =>
            !["dismissed", "published", "promoted", "writing", "verifying", "publishing"].includes(
              String(e.status ?? ""),
            ),
        ),
        feeds: [],
        sources: [],
        runs: fallbackRadarRuns.slice(0, 8),
        weights: fallbackRadarConfig.weights,
        thresholds: fallbackRadarConfig.thresholds,
        defaults: { weights: DEFAULT_RADAR_WEIGHTS, thresholds: DEFAULT_RADAR_THRESHOLDS },
        health: {
          degraded: false,
          reason: null,
          feeds_total: 0,
          feeds_failing: 0,
          last_cycle_at: fallbackRadarRuns[0]?.finished_at ?? null,
        },
      };
    }
    const { discoveryHealth } = await import("./intelligence/engine.server");

    const [eventsRes, feedsRes, sourcesRes, runsRes, settingsRes, health] = await Promise.all([
      db
        .from("newsroom_story_events")
        .select(
          "id, title, summary, topic, event_type, region, countries, band, score, score_breakdown, confidence, velocity, source_count, official_source_count, signal_count, first_detected_at, last_signal_at, visual_potential, evergreen_potential, recommended_format, recommended_angle, recommended_visual, entities, key_numbers, status, lead_id, conflict_count, category, section, subsection, category_demand, opportunity_score, concentration_penalty",
        )
        // The board only shows fresh, unworked leads: anything dismissed, sent
        // to the desk, in progress or published is cleared, and leads older
        // than 12 hours drop off automatically.
        .not("status", "in", "(dismissed,published,promoted,writing,verifying,publishing)")
        .gte("last_signal_at", new Date(Date.now() - 12 * 3_600_000).toISOString())
        .order("score", { ascending: false })
        .limit(80),
      db
        .from("newsroom_source_feeds")
        .select(
          "id, source_id, label, url, kind, enabled, last_fetched_at, last_success_at, last_status, last_http_status, last_error, response_ms, items_last, items_total, duplicate_rate, parse_errors, auth_failures, consecutive_failures, update_frequency_minutes",
        )
        .order("label")
        .limit(1000),
      db
        .from("newsroom_sources")
        .select(
          "id, name, domain, country, category, reliability, priority, official, tier, enabled, error_rate, avg_response_ms, last_fetched_at",
        )
        .order("priority", { ascending: false })
        .limit(1000),
      db
        .from("newsroom_runs")
        .select("id, status, stats, started_at, finished_at")
        .eq("kind", "radar")
        .order("started_at", { ascending: false })
        .limit(8),
      db.from("newsroom_settings").select("config").eq("id", "default").maybeSingle(),
      discoveryHealth(),
    ] as const);

    const radar = (settingsRes.data?.config as any)?.radar ?? {};
    const feeds = (feedsRes.data ?? []).map((f: any) => ({ ...f, health: healthBand(f) }));

    // Coverage is advisory: it tells editors where the publication is thin, it
    // never removes or promotes a story on its own.
    const { getCoverageModel } = await import("./coverage-model.server");
    const coverage = await getCoverageModel().catch(() => null);

    const finiteNum = (v: unknown, fallback = 0) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const events = (eventsRes.data ?? []).map((e: any) => ({
      ...e,
      score: finiteNum(e?.score, 0),
      opportunity_score:
        e?.opportunity_score == null ? null : finiteNum(e.opportunity_score, finiteNum(e?.score, 0)),
      velocity: finiteNum(e?.velocity, 0),
      confidence: finiteNum(e?.confidence, 0),
    }));

    return {
      coverage,
      events,
      feeds,
      sources: sourcesRes.data ?? [],
      runs: runsRes.data ?? [],
      weights: mergeWeights(radar.weights),
      thresholds: mergeThresholds(radar.thresholds),
      defaults: { weights: DEFAULT_RADAR_WEIGHTS, thresholds: DEFAULT_RADAR_THRESHOLDS },
      health,
    };
  });

export const runRadarSweep = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ force: z.boolean().optional() }).optional().parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const now = new Date().toISOString();
      const stats = {
        feeds_due: 0,
        feeds_fetched: 0,
        feeds_failed: 0,
        items_seen: 0,
        signals_new: 0,
        duplicates: 0,
        events_new: 0,
        events_updated: 0,
        degraded: false,
        top: [],
        ms: 1,
      };
      fallbackRadarRuns.unshift({
        id: crypto.randomUUID(),
        status: "ok",
        stats,
        started_at: now,
        finished_at: now,
      });
      if (fallbackRadarRuns.length > 20) fallbackRadarRuns.length = 20;
      return stats;
    }
    const { runIntelligenceCycle } = await import("./intelligence/engine.server");
    return runIntelligenceCycle({ force: data?.force ?? true });
  });

export const seedRadarRegistry = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { sources: 0, feeds: 0, socialAccounts: 0 };
    if (isFirestoreQuotaCooldownActive()) {
      throw new Error(
        "Firestore daily quota exceeded (429). Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
      );
    }
    const [{ ensureRegistrySeeded, REGISTRY_SEED_VERSION }, { ensureSocialAccountsSeeded }] =
      await Promise.all([import("./intelligence/ingest.server"), import("./social.server")]);
    const [srcRes, socRes] = await Promise.all([
      ensureRegistrySeeded(),
      ensureSocialAccountsSeeded(),
    ]);
    if (isFirestoreQuotaCooldownActive()) {
      throw new Error(
        "Firestore daily quota exceeded (429) while syncing sources. Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
      );
    }
    const { data: curSettings } = await db
      .from("newsroom_settings")
      .select("enabled, emergency_stop, config")
      .eq("id", "default")
      .maybeSingle();
    const curCfg = (curSettings?.config as Record<string, unknown> | undefined) ?? {};
    const patch: Record<string, unknown> = {
      id: "default",
      config: {
        ...curCfg,
        sources_registry_version: REGISTRY_SEED_VERSION,
        ...(curCfg.discovery_enabled_v1
          ? {}
          : {
              discovery_enabled_v1: true,
              autonomous_mode: "full_news",
              operating_mode:
                curCfg.operating_mode === "manual" || !curCfg.operating_mode
                  ? "autonomous"
                  : curCfg.operating_mode,
            }),
      },
    };
    if (!curCfg.discovery_enabled_v1) {
      patch.enabled = true;
      patch.emergency_stop = false;
    }
    const { error: settingsErr } = await db
      .from("newsroom_settings")
      .upsert(patch as never, { onConflict: "id" });
    if (settingsErr) {
      if (settingsErr.code === "429" || isFirestoreQuotaCooldownActive()) {
        throw new Error(
          "Firestore daily quota exceeded (429) while saving sync state. Quota resets at midnight Pacific — upgrade your Firebase plan to sync sources now.",
        );
      }
      console.warn("[radar] Failed to record sources_registry_version:", settingsErr.message);
    }
    const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }, { invalidateFeedsCache }] =
      await Promise.all([
        import("./source-policy.server"),
        import("./source-registry.server"),
        import("./intelligence/ingest.server"),
      ]);
    invalidateSourcePolicy();
    invalidateSourceRegistry();
    invalidateFeedsCache();
    return {
      sources: srcRes.sources,
      feeds: srcRes.feeds,
      socialAccounts: socRes.socialAccounts,
    };
  });

export const saveRadarConfig = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        weights: z.record(z.string(), z.number()).optional(),
        thresholds: z.record(z.string(), z.number()).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdministrator(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      fallbackRadarConfig = {
        weights: mergeWeights({ ...fallbackRadarConfig.weights, ...(data.weights ?? {}) }),
        thresholds: mergeThresholds({
          ...fallbackRadarConfig.thresholds,
          ...(data.thresholds ?? {}),
        }),
      };
      return fallbackRadarConfig;
    }
    const { data: row } = await db
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const config = { ...((row?.config as any) ?? {}) };
    config.radar = {
      weights: mergeWeights({ ...(config.radar?.weights ?? {}), ...(data.weights ?? {}) }),
      thresholds: mergeThresholds({
        ...(config.radar?.thresholds ?? {}),
        ...(data.thresholds ?? {}),
      }),
    };
    await db.from("newsroom_settings").update({ config }).eq("id", "default");
    return config.radar;
  });

export const setSourceControls = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        enabled: z.boolean().optional(),
        priority: z.number().min(1).max(5).optional(),
        reliability: z.number().min(1).max(5).optional(),
        official: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { ok: true };
    const { id, ...patch } = data;
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    if (Object.keys(clean).length) {
      await db
        .from("newsroom_sources")
        .update(clean as never)
        .eq("id", id);
      const [{ invalidateSourcePolicy }, { invalidateSourceRegistry }, { invalidateFeedsCache }] =
        await Promise.all([
          import("./source-policy.server"),
          import("./source-registry.server"),
          import("./intelligence/ingest.server"),
        ]);
      invalidateSourcePolicy();
      invalidateSourceRegistry();
      invalidateFeedsCache();
    }
    return { ok: true };
  });

export const setFeedEnabled = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), enabled: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { ok: true };
    await db
      .from("newsroom_source_feeds")
      .update({ enabled: data.enabled, consecutive_failures: 0 })
      .eq("id", data.id);
    (await import("./intelligence/ingest.server")).invalidateFeedsCache();
    return { ok: true };
  });

export const getEventDetail = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { signals: [], claims: [], conflicts: [] };
    const [signals, claims, conflicts] = await Promise.all([
      db
        .from("newsroom_story_signals")
        .select(
          "id, headline, url, source_name, source_domain, official, source_reliability, published_at, channel, key_numbers, event_type",
        )
        .eq("event_id", data.id)
        .order("published_at", { ascending: false })
        .limit(60),
      db
        .from("newsroom_event_claims")
        .select("id, claim, claim_type, status, confidence, notes")
        .eq("event_id", data.id)
        .limit(40),
      db
        .from("newsroom_event_conflicts")
        .select("id, field, detail, values, primary_source, material, resolved")
        .eq("event_id", data.id)
        .limit(20),
    ]);
    return {
      signals: signals.data ?? [],
      claims: claims.data ?? [],
      conflicts: conflicts.data ?? [],
    };
  });

/** A radar event is only a LEAD. Promotion hands it to the research desk. */
export const promoteEventToLead = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const ev = fallbackRadarEvents.find((e) => e.id === data.id);
      if (!ev) throw new Error("Story event not found");
      ev.status = "promoted";
      const leadId = String(ev.lead_id ?? crypto.randomUUID());
      ev.lead_id = leadId;
      return { leadId, already: false };
    }
    const { data: ev } = await db
      .from("newsroom_story_events")
      .select(
        "id, title, summary, topic, region, band, score, score_breakdown, confidence, source_count, official_source_count, recommended_format, recommended_angle, lead_id, event_key",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (!ev) throw new Error("Story event not found");
    if (ev.lead_id) {
      // A Radar hand-off is an editor commission. Move any lead still waiting
      // in preparation directly into Write & Verify, but never regress work
      // that has already advanced beyond writing.
      await db
        .from("newsroom_leads")
        .update({
          status: "writing",
          priority: 5,
          needs_review: false,
          review_hold_until: null,
          write_deadline_at: writeVerifyDeadline(),
        } as never)
        .eq("id", ev.lead_id)
        .in("status", [
          "discovered",
          "shortlisted",
          "researching",
          "processing_deferred",
          "failed",
        ]);
      return { leadId: ev.lead_id as string, already: true };
    }

    const { data: sigs } = await db
      .from("newsroom_story_signals")
      .select(
        "headline, url, source_name, source_domain, published_at, source_tier, summary, official",
      )
      .eq("event_id", data.id)
      .order("official", { ascending: false })
      .limit(10);
    const primary = (sigs ?? [])[0] as any;

    // A lead may already exist for this cluster (earlier promotion or pipeline sweep).
    const adoptExisting = async (key: string) => {
      const { data: rows } = await db
        .from("newsroom_leads")
        .select("id, status")
        .eq("cluster_key", key)
        .limit(1);
      return ((rows ?? [])[0] as { id: string } | undefined) ?? null;
    };

    if (ev.event_key) {
      const existing = await adoptExisting(ev.event_key);
      if (existing?.id) {
        await db
          .from("newsroom_leads")
          .update({
            status: "writing",
            priority: 5,
            needs_review: false,
            review_hold_until: null,
            write_deadline_at: writeVerifyDeadline(),
          } as never)
          .eq("id", existing.id)
          .in("status", [
            "discovered",
            "shortlisted",
            "researching",
            "processing_deferred",
            "failed",
          ]);
        await db
          .from("newsroom_story_events")
          .update({
            status: "promoted",
            lead_id: existing.id,
            promoted_at: new Date().toISOString(),
          })
          .eq("id", data.id);
        return { leadId: existing.id as string, already: true };
      }
    }

    const { data: lead, error } = await db
      .from("newsroom_leads")
      .insert({
        cluster_key: ev.event_key,

        title: String(ev.title).slice(0, 300),
        url: primary?.url ?? null,
        domain: primary?.source_domain ?? null,
        source_tier: Math.round(Number(primary?.source_tier ?? 2)),
        topic: ev.topic,
        region: ev.region,
        format_slug: ev.recommended_format ?? "news-story",
        content_type: ev.band === "breaking" ? "breaking" : "standard",
        summary: ev.summary,
        angle: ev.recommended_angle,
        // An editor pressed "Send to desk", so this enters Write & Verify now,
        // exactly like commissioned work. Radar's coverage is the evidence set;
        // the normal research queue is never used.
        priority: 5,
        status: "writing",
        write_deadline_at: writeVerifyDeadline(),
        needs_review: false,
        origin: "radar",
        // newsroom_leads.confidence is a 0-100 smallint; events store a 0-1 ratio.
        confidence: Math.max(
          0,
          Math.min(
            100,
            Math.round(
              Number(ev.confidence ?? 0) <= 1
                ? Number(ev.confidence ?? 0) * 100
                : Number(ev.confidence),
            ),
          ),
        ),
        score_breakdown: ev.score_breakdown as never,
        // Radar already retrieved and clustered this coverage, so it is handed
        // over as the evidence set (kind: cluster_source). The desk writes from
        // it directly instead of re-running research; verification still runs.
        signals: (sigs ?? []).map((s: any) => ({
          kind: "cluster_source",
          title: s.headline,
          url: s.url,
          source: s.source_name ?? s.source_domain,
          domain: s.source_domain ?? null,
          snippet: s.summary ?? "",
          tier: Number(s.source_tier ?? 2),
          primary_source: Boolean(s.official),
          published_at: s.published_at,
        })) as never,
      } as never)
      .select("id")
      .maybeSingle();
    if (error) {
      // Another cycle inserted the same cluster between the check and this
      // insert: adopt that lead instead of failing the editor's action.
      if ((error as { code?: string }).code === "23505" && ev.event_key) {
        const existing = await adoptExisting(ev.event_key);
        if (existing?.id) {
          await db
            .from("newsroom_leads")
            .update({
              status: "writing",
              priority: 5,
              needs_review: false,
              review_hold_until: null,
              write_deadline_at: writeVerifyDeadline(),
            } as never)
            .eq("id", existing.id)
            .in("status", [
              "discovered",
              "shortlisted",
              "researching",
              "processing_deferred",
              "failed",
            ]);
          await db
            .from("newsroom_story_events")
            .update({
              status: "promoted",
              lead_id: existing.id,
              promoted_at: new Date().toISOString(),
            })
            .eq("id", data.id);
          return { leadId: existing.id, already: true };
        }
      }
      throw new Error(error.message);
    }

    await db
      .from("newsroom_story_events")
      .update({
        status: "promoted",
        lead_id: lead?.id ?? null,
        promoted_at: new Date().toISOString(),
      })
      .eq("id", data.id);
    return { leadId: lead?.id as string, already: false };
  });

export const dismissEvent = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().max(300).optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const ev = fallbackRadarEvents.find((e) => e.id === data.id);
      if (ev) {
        ev.status = "dismissed";
        ev.dismissed_reason = data.reason ?? "Not for us";
      }
      return { ok: true };
    }
    await db
      .from("newsroom_story_events")
      .update({ status: "dismissed", dismissed_reason: data.reason ?? "Not for us" })
      .eq("id", data.id);
    return { ok: true };
  });
