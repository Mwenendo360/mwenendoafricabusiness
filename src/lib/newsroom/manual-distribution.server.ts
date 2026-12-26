// Manual newsroom publishing → same distribution channels as the autonomous
// engine, and the same visibility in the Unified Command Centre.
//
// A story published by hand from the Newsroom Studio (news_stories → news_posts)
// has no lead behind it, so it used to skip push, Publer and WhatsApp entirely
// and never appeared as "manual" in the Command Centre. This module closes both
// gaps: it records/updates a lead row with origin "manual" and fans the article
// out through the exact same distribution helpers the pipeline uses.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { clusterKeyFor } from "./ai.server";
import { fingerprint } from "./dedupe";
import { loadSettings, logEvent } from "./pipeline.server";

export type ManualPublication = {
  postId: string;
  slug: string;
  headline: string;
  standfirst: string;
  bodyMd: string;
  category: string;
  coverUrl?: string | null;
  ownerId?: string | null;
  /** Canonical source URL, when the story was built from one. */
  sourceUrl?: string | null;
  region?: string | null;
};

/**
 * Ensure a `newsroom_leads` row exists for a hand-published article so the
 * Unified Command Centre lists it under Manual alongside autonomous output.
 */
async function recordManualLead(pub: ManualPublication): Promise<string | null> {
  const { data: existing } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id")
    .eq("post_id", pub.postId)
    .maybeSingle();

  const now = new Date().toISOString();

  if (existing) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        origin: "manual",
        status: "published",
        title: pub.headline.slice(0, 220),
        topic: pub.category,
        published_at: now,
        needs_review: false,
        last_error: null,
      } as never)
      .eq("id", (existing as { id: string }).id);
    return (existing as { id: string }).id;
  }

  const { data: inserted } = await firestoreAdmin
    .from("newsroom_leads")
    .insert({
      cluster_key: clusterKeyFor(pub.headline),
      title: pub.headline.slice(0, 220),
      url: pub.sourceUrl ?? `https://mwenendoafrica.business/${pub.slug}`,
      domain: "mwenendoafrica.business",
      source_tier: 1,
      topic: pub.category,
      region: pub.region ?? null,
      content_type: "standard",
      summary: (pub.standfirst ?? "").slice(0, 1200),
      status: "published",
      priority: 9,
      confidence: 90,
      needs_review: false,
      review_hold_until: null,
      origin: "manual",
      title_fingerprint: fingerprint(pub.headline),
      post_id: pub.postId,
      published_at: now,
    } as never)
    .select("id")
    .maybeSingle();

  return (inserted as { id: string } | null)?.id ?? null;
}

/**
 * Push + Publer (Facebook / X) + WhatsApp for a manually published article.
 * Never throws: distribution problems must not fail the publish action.
 */
export async function distributeManualPublication(pub: ManualPublication): Promise<{
  lead_id: string | null;
  queued: number;
  whatsapp: number;
  pushed: number;
  skipped?: string;
}> {
  let leadId: string | null = null;
  let queued = 0;
  let whatsapp = 0;
  let pushed = 0;
  let skipped: string | undefined;

  try {
    leadId = await recordManualLead(pub);
  } catch (e) {
    console.error("[newsroom] manual lead record failed", e);
  }

  try {
    const { config: cfg } = await loadSettings();

    try {
      const { sendBreakingNewsPush } = await import("./push.server");
      const res = await sendBreakingNewsPush({
        title: pub.headline,
        body: (pub.standfirst ?? "").slice(0, 160),
        url: `https://mwenendoafrica.business/${pub.slug}`,
        image: pub.coverUrl ?? null,
        articleId: pub.postId,
      });
      pushed = res.sent ?? 0;
    } catch {
      /* push is best-effort */
    }

    const { enqueueAutoPost } = await import("./autopost.server");
    const ap = await enqueueAutoPost({
      cfg,
      postId: pub.postId,
      leadId,
      slug: pub.slug,
      headline: pub.headline,
      standfirst: pub.standfirst,
      bodyMd: pub.bodyMd,
      category: pub.category,
      coverUrl: pub.coverUrl,
      ownerId: pub.ownerId,
    });
    queued = ap.queued;
    skipped = ap.skipped;

    // Independent per-network check: the story is only "distributed" when
    // Facebook, X and LinkedIn each hold their own post.
    try {
      const { distributionStatus, describeDistribution } = await import("./autopost.server");
      const status = await distributionStatus(cfg, pub.postId);
      if (!status.complete && leadId) {
        await logEvent(
          leadId,
          "publish",
          `Distribution incomplete, ${describeDistribution(status.outstanding)}. Every network is retried until it confirms its own post.`,
          { post_id: pub.postId, platforms: status.platforms },
          "warn",
        );
      }
    } catch {
      /* verification is best-effort */
    }

    const { enqueueWhatsApp } = await import("./whatsapp.server");
    const wa = await enqueueWhatsApp({
      cfg,
      postId: pub.postId,
      leadId,
      slug: pub.slug,
      headline: pub.headline,
      standfirst: pub.standfirst,
      bodyMd: pub.bodyMd,
      category: pub.category,
      coverUrl: pub.coverUrl,
    });
    whatsapp = wa.queued;

    if (leadId) {
      await logEvent(
        leadId,
        "publish",
        `Manual publication distributed — ${queued} social package(s), ${whatsapp} WhatsApp destination(s), ${pushed} push alert(s)`,
        { slug: pub.slug, queued, whatsapp, pushed, skipped: skipped ?? null },
        queued === 0 && whatsapp === 0 ? "warn" : "info",
      );
    }
  } catch (e) {
    console.error("[newsroom] manual distribution failed", e);
    skipped = e instanceof Error ? e.message : String(e);
  }

  return { lead_id: leadId, queued, whatsapp, pushed, skipped };
}
