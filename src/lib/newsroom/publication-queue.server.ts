// Paced publication queue.
//
// Stories finish writing and verification whenever they finish; they reach the
// website on a rhythm. This module is the admission gate in front of
// publication: a finished story is entered into the queue, given a release
// time from the configured gap, and only published when that time arrives.
//
// Breaking news jumps the queue when the desk allows it, and an editor can
// release anything immediately.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { hasFirestoreAdmin } from "@/lib/firebase/env.server";
import type { NewsroomConfig } from "./config";
import { resolveOperatingMode } from "./operating-mode";

export type QueueEntry = {
  id: string;
  lead_id: string;
  story_id: string | null;
  headline: string;
  format_slug: string | null;
  category: string | null;
  priority: number;
  breaking: boolean;
  confidence: number | null;
  status: "queued" | "released" | "published" | "held" | "failed";
  release_after: string;
  released_at: string | null;
  published_at: string | null;
  override_by: string | null;
  note: string | null;
  last_error: string | null;
  attempts: number;
  created_at: string;
};

function gapMs(cfg: NewsroomConfig): number {
  return Math.max(0, Math.round(cfg.publishing.publication_gap_minutes)) * 60_000;
}

/** When the last article actually reached the website. */
async function lastPublishedAt(): Promise<number> {
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select("published_at")
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const iso = (data as unknown as { published_at: string | null } | null)?.published_at;
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
}

async function publishedInLastHour(): Promise<number> {
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await firestoreAdmin
    .from("news_posts")
    .select("id", { count: "exact", head: true })
    .eq("status", "published")
    .gte("published_at", since);
  return count ?? 0;
}

export type QueueInput = {
  leadId: string;
  storyId?: string | null;
  headline: string;
  formatSlug?: string | null;
  category?: string | null;
  priority?: number | null;
  breaking?: boolean;
  confidence?: number | null;
  /** Authenticated editor ID explicitly authorizing immediate publication. */
  overrideBy?: string | null;
};

/** Put a finished story into the queue, or return the entry it already has. */
export async function enqueuePublication(
  input: QueueInput,
  cfg: NewsroomConfig,
  db = firestoreAdmin,
): Promise<QueueEntry> {
  const { data: existing } = await db
    .from("newsroom_publication_queue")
    .select("*")
    .eq("lead_id", input.leadId)
    .maybeSingle();
  if (existing) {
    const row = existing as unknown as QueueEntry;
    if (input.overrideBy && row.status === "queued" && !row.override_by) {
      const { data: updated } = await db
        .from("newsroom_publication_queue")
        .update({
          override_by: input.overrideBy,
          release_after: new Date().toISOString(),
          note: "Editor-commissioned story released immediately.",
        } as never)
        .eq("id", row.id)
        .select("*")
        .single();
      if (updated) return updated as unknown as QueueEntry;
    }
    return row;
  }

  const breaking = Boolean(input.breaking);
  const overrideBy = input.overrideBy?.trim() || null;
  const immediate = Boolean(overrideBy) || (breaking && cfg.publishing.breaking_override);
  const base = Math.max(Date.now(), (await lastPublishedAt()) + gapMs(cfg));

  // Everything already waiting is respected, so entries never collide.
  const { data: lastQueued } = await db
    .from("newsroom_publication_queue")
    .select("release_after")
    .eq("status", "queued")
    .order("release_after", { ascending: false })
    .limit(1)
    .maybeSingle();
  const tail = lastQueued
    ? Date.parse((lastQueued as unknown as { release_after: string }).release_after) + gapMs(cfg)
    : 0;

  const releaseAfter = immediate ? Date.now() : Math.max(base, Number.isFinite(tail) ? tail : 0);

  const { data, error } = await db
    .from("newsroom_publication_queue")
    .insert({
      lead_id: input.leadId,
      story_id: input.storyId ?? null,
      headline: input.headline,
      format_slug: input.formatSlug ?? null,
      category: input.category ?? null,
      priority: Math.max(1, Math.min(10, Math.round(input.priority ?? (breaking ? 9 : 5)))),
      breaking,
      confidence: input.confidence ?? null,
      status: "queued",
      override_by: overrideBy,
      release_after: new Date(releaseAfter).toISOString(),
      note: overrideBy
        ? "Editor-commissioned story released immediately."
        : immediate
          ? "Breaking news released immediately."
          : null,
    } as never)
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as unknown as QueueEntry;
}

export type Admission = { admitted: boolean; reason: string; entry: QueueEntry | null };

/**
 * The gate. Publication proceeds only when this says so; otherwise the story
 * stays finished-and-waiting and the next cycle asks again.
 */
export async function admitForPublication(
  input: QueueInput,
  cfg: NewsroomConfig,
  db = firestoreAdmin,
): Promise<Admission> {
  const opMode = resolveOperatingMode(cfg);
  if (!hasFirestoreAdmin() && db === firestoreAdmin) {
    if (opMode === "manual") {
      return {
        admitted: false,
        reason: "Manual mode is active: release it manually from the queue to publish.",
        entry: null,
      };
    }
    if (opMode === "hybrid" || opMode === "assisted") {
      return {
        admitted: false,
        reason: "Hybrid mode is active: draft waits for editor approval before publishing.",
        entry: null,
      };
    }
    return {
      admitted: false,
      reason: "Publication queue requires a configured database.",
      entry: null,
    };
  }

  const entry = await enqueuePublication(input, cfg, db);

  if (entry.status === "published") return { admitted: false, reason: "Already published.", entry };
  if (entry.status === "held")
    return { admitted: false, reason: entry.note ?? "Held by an editor.", entry };

  const breakingNow = entry.breaking && cfg.publishing.breaking_override;

  if (opMode === "manual" && !entry.override_by) {
    return {
      admitted: false,
      reason: "Manual mode is active: release it manually from the queue to publish.",
      entry,
    };
  }
  if ((opMode === "hybrid" || opMode === "assisted") && !entry.override_by) {
    return {
      admitted: false,
      reason: "Hybrid mode is active: draft waits for editor approval before publishing.",
      entry,
    };
  }
  if (cfg.publishing.queue_paused && !breakingNow) {
    return { admitted: false, reason: "Publishing is paused by the desk.", entry };
  }
  if (!cfg.publishing.auto_publish && !entry.override_by && !breakingNow) {
    return {
      admitted: false,
      reason: "Automatic publishing is off: release it from the queue to publish.",
      entry,
    };
  }

  // Live spacing gate. Whatever the queue was scheduled for, no two articles
  // may reach the website inside the configured gap: this is what makes bulk
  // publishing impossible even when several entries fall due at once.
  if (!breakingNow && !entry.override_by) {
    const gap = gapMs(cfg);
    const last = await lastPublishedAt();
    const sinceLast = last ? Date.now() - last : Number.POSITIVE_INFINITY;
    if (gap > 0 && sinceLast < gap) {
      const waitMs = gap - sinceLast;
      const minutes = Math.max(1, Math.round(waitMs / 60_000));
      // Push the entry out so the rest of the queue stays correctly spaced.
      const nextAt = new Date(Date.now() + waitMs).toISOString();
      if (Date.parse(entry.release_after) < Date.now() + waitMs) {
        await firestoreAdmin
          .from("newsroom_publication_queue")
          .update({ release_after: nextAt } as never)
          .eq("id", entry.id);
      }
      return {
        admitted: false,
        reason: `Spacing the schedule: the next article publishes in about ${minutes} minutes.`,
        entry,
      };
    }
  }

  if (!breakingNow && !entry.override_by) {
    const due = Date.parse(entry.release_after);
    if (Number.isFinite(due) && due > Date.now()) {
      const minutes = Math.max(1, Math.round((due - Date.now()) / 60_000));
      return {
        admitted: false,
        reason: `Scheduled for release in about ${minutes} minutes.`,
        entry,
      };
    }
    const perHour = Math.max(0, Math.round(cfg.publishing.max_per_hour));
    if (perHour > 0 && (await publishedInLastHour()) >= perHour) {
      return { admitted: false, reason: `Hourly publishing limit of ${perHour} reached.`, entry };
    }
  }

  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({
      status: "released",
      released_at: new Date().toISOString(),
      attempts: entry.attempts + 1,
    } as never)
    .eq("id", entry.id);

  return {
    admitted: true,
    reason: breakingNow ? "Breaking news." : "Release time reached.",
    entry,
  };
}

export async function markQueuePublished(leadId: string): Promise<void> {
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "published", published_at: new Date().toISOString() } as never)
    .eq("lead_id", leadId);
}

export async function markQueueFailed(leadId: string, error: string): Promise<void> {
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "queued", last_error: error.slice(0, 400) } as never)
    .eq("lead_id", leadId)
    .lt("attempts", MAX_PUBLISH_ATTEMPTS);
  // After repeated failures stop retrying so a blocked story cannot loop forever.
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "failed", last_error: error.slice(0, 400) } as never)
    .eq("lead_id", leadId)
    .gte("attempts", MAX_PUBLISH_ATTEMPTS);
}

export const MAX_PUBLISH_ATTEMPTS = 5;

/** Editor control: publish this one next. */
export async function releaseNow(entryId: string, by: string): Promise<void> {
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({
      status: "queued",
      override_by: by,
      release_after: new Date().toISOString(),
      note: "Released early by an editor.",
    } as never)
    .eq("id", entryId);
}

export async function holdEntry(entryId: string, note: string): Promise<void> {
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "held", note: note.slice(0, 300) } as never)
    .eq("id", entryId);
}

export async function resumeEntry(entryId: string): Promise<void> {
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "queued", note: null } as never)
    .eq("id", entryId);
}

export type QueueBoard = {
  entries: QueueEntry[];
  waiting: number;
  nextRelease: string | null;
  publishedToday: number;
};

/**
 * Stories queued or failed for more than 12 hours are stale: remove them from
 * the queue entirely. Held entries are editor decisions and are left alone.
 * Runs automatically whenever the board is read, and on demand from the desk.
 */
export async function clearStaleQueueEntries(hours = 12): Promise<number> {
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const { data, error } = await firestoreAdmin
    .from("newsroom_publication_queue")
    .delete()
    .in("status", ["queued", "failed", "released"])
    .lt("release_after", cutoff)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}

/**
 * Waiting entries whose lead already went live (by any path, including direct
 * agent publication) are marked published so the board never shows ghosts.
 */
export async function reconcileQueueWithLeads(): Promise<number> {
  const { data: open } = await firestoreAdmin
    .from("newsroom_publication_queue")
    .select("id, lead_id")
    .in("status", ["queued", "released", "failed"])
    .limit(100);
  const ids = ((open ?? []) as Array<{ id: string; lead_id: string }>)
    .map((r) => r.lead_id)
    .filter(Boolean);
  if (!ids.length) return 0;
  const { data: live } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id")
    .in("id", ids)
    .in("status", ["published", "monitoring", "correction"]);
  const liveIds = ((live ?? []) as Array<{ id: string }>).map((l) => l.id);
  if (!liveIds.length) return 0;
  await firestoreAdmin
    .from("newsroom_publication_queue")
    .update({ status: "published", published_at: new Date().toISOString() } as never)
    .in("lead_id", liveIds);
  return liveIds.length;
}

/** Record a story that went live outside the queue (e.g. agent direct publish). */
export async function recordDirectPublication(input: QueueInput): Promise<void> {
  const now = new Date().toISOString();
  const { data: existing } = await firestoreAdmin
    .from("newsroom_publication_queue")
    .select("id")
    .eq("lead_id", input.leadId)
    .maybeSingle();
  if (existing) {
    await firestoreAdmin
      .from("newsroom_publication_queue")
      .update({ status: "published", published_at: now } as never)
      .eq("id", (existing as { id: string }).id);
    return;
  }
  await firestoreAdmin.from("newsroom_publication_queue").insert({
    lead_id: input.leadId,
    story_id: input.storyId ?? null,
    headline: input.headline,
    format_slug: input.formatSlug ?? null,
    category: input.category ?? null,
    priority: 5,
    breaking: false,
    confidence: input.confidence ?? null,
    status: "published",
    release_after: now,
    published_at: now,
    note: "Published directly by the connected agent.",
  } as never);
}

export async function publicationBoard(): Promise<QueueBoard> {
  await reconcileQueueWithLeads().catch(() => 0);
  await clearStaleQueueEntries().catch(() => 0);
  const { data } = await firestoreAdmin
    .from("newsroom_publication_queue")
    .select("*")
    .in("status", ["queued", "released", "held", "failed"])
    .order("release_after", { ascending: true })
    .limit(40);

  const entries = (data ?? []) as unknown as QueueEntry[];
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const { count } = await firestoreAdmin
    .from("news_posts")
    .select("id", { count: "exact", head: true })
    .eq("status", "published")
    .gte("published_at", midnight.toISOString());

  const next = entries.find((e) => e.status === "queued");
  return {
    entries,
    waiting: entries.filter((e) => e.status === "queued").length,
    nextRelease: next?.release_after ?? null,
    publishedToday: count ?? 0,
  };
}
