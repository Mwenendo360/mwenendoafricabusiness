// Human-control layer over the automated social distribution engine.
//
// Every queued social post can be switched between AUTO, HYBRID and MANUAL,
// edited field by field, paused, approved, rescheduled, retargeted, duplicated
// or cancelled. Fields an admin edits are marked "admin controlled" so the
// automation can never silently overwrite them, and the original AI version is
// kept so it can be deliberately restored.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { runCreditFree } from "./ai-intent.server";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb } from "@/lib/firebase/env.server";
import { assertAdmin } from "./admin.server";
import type { CardSpec } from "./card-canvas";
import { MAX_REEL_BEATS, MAX_REEL_SHOTS } from "./reel-limits";
import { dataCardCaption, type DataCardSpec } from "./data-card";
import { COUNTRIES, placeLabel, cardCountryLabel } from "@/lib/news-geography";
import {
  normaliseSocialCopy,
  hasCompleteSocialLead,
  isUsableSocialLead,
  leadBudget,
  stripLeadBoilerplate,
  tidySocialLead,
  wholeSentences,
  picturePostCaption,
  stripPictureMetadata,
} from "./social-lead";

export const CONTROL_MODES = ["auto", "hybrid", "manual"] as const;
export type ControlMode = (typeof CONTROL_MODES)[number];

/** Fields an admin can take ownership of. */
export const CONTROLLABLE_FIELDS = [
  "text",
  "image_url",
  "image_text",
  "link_url",
  "card_spec",
  "platform",
  "account_id",
  "scheduled_at",
] as const;

const specSchema = z.record(z.string(), z.unknown()).nullable().optional();

/** Serialisable row shape returned to the Social Publishing Queue. */
export type SocialQueueRow = {
  id: string;
  post_id: string | null;
  lead_id: string | null;
  slug: string | null;
  headline: string | null;
  platform: string;
  data_card_id: string | null;
  post_kind: "picture" | "link" | "data" | "video";
  status: string;
  text: string | null;
  image_url: string | null;
  image_text: string | null;
  image_aspect: string | null;
  link_url: string | null;
  permalink: string | null;
  account_id: string | null;
  account_label: string | null;
  channel: string | null;
  link_in_comment: boolean | null;
  comment_status: string | null;
  comment_permalink: string | null;
  attempts: number | null;
  last_error: string | null;
  scheduled_at: string | null;
  published_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  edited_at: string | null;
  control_mode: string | null;
  locked_fields: string[] | null;
  approval_state: string | null;
  paused: boolean | null;
  cancelled_at: string | null;
  card_spec: CardSpec | DataCardSpec | null;
  ai_snapshot: {
    text: string | null;
    image_url: string | null;
    image_text: string | null;
    link_url: string | null;
    card_spec: CardSpec | DataCardSpec | null;
    platform: string | null;
    account_id: string | null;
    scheduled_at: string | null;
  } | null;
  publer_job_id: string | null;
  repost_seq: number | null;
};

const inMemorySocialControlQueue: SocialQueueRow[] = [];

/** Full queue view: everything the Social Publishing Queue needs. */
export const listSocialQueue = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        status: z.string().optional(),
        platform: z.string().optional(),
        post_kind: z.enum(["picture", "link", "data", "video"]).optional(),
        /** Narrow to particular approval states server-side, so rows awaiting
         *  clearance are never pushed out of the window by newer finished rows. */
        approval_states: z.array(z.string()).min(1).optional(),
        limit: z.number().int().min(1).max(200).default(80),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const rows = inMemorySocialControlQueue
        .filter((row) => {
          if (data.status && data.status !== "all" && row.status !== data.status) return false;
          if (data.platform && data.platform !== "all" && row.platform !== data.platform)
            return false;
          if (data.post_kind && row.post_kind !== data.post_kind) return false;
          if (
            data.approval_states?.length &&
            !data.approval_states.includes(String(row.approval_state ?? ""))
          )
            return false;
          return true;
        })
        .slice(0, data.limit);
      return { rows: JSON.parse(JSON.stringify(rows)) as SocialQueueRow[] };
    }
    let q = db
      .from("newsroom_social_queue")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status && data.status !== "all") q = q.eq("status", data.status);
    if (data.platform && data.platform !== "all") q = q.eq("platform", data.platform);
    if (data.post_kind) q = q.eq("post_kind", data.post_kind);
    if (data.approval_states?.length) q = q.in("approval_state", data.approval_states);
    const { data: found, error } = await q;
    if (error) throw new Error(error.message);
    // Podcast episodes and market charts are cleared and published from their own studios, never here.
    const rows = (found ?? []).filter((row) => {
      const spec = row.card_spec as { podcast?: boolean; marketChart?: boolean } | null;
      return !spec?.podcast && !spec?.marketChart;
    });
    const picturePostIds = [
      ...new Set(
        (rows ?? [])
          .filter((row) => row.post_kind === "picture" && row.post_id)
          .map((row) => String(row.post_id)),
      ),
    ];
    const metadataByPost = new Map<string, { country: string; publishedDate: string }>();
    if (picturePostIds.length) {
      const { data: posts } = await db
        .from("news_posts")
        .select("id, title, excerpt, body, geographies, geo_scope, published_at, created_at")
        .in("id", picturePostIds);
      for (const post of posts ?? []) {
        const country = cardCountryLabel(post);
        const rawDate = post.published_at ?? post.created_at;
        const parsed = rawDate ? new Date(rawDate) : null;
        metadataByPost.set(post.id, {
          country,
          publishedDate:
            parsed && !Number.isNaN(parsed.getTime())
              ? new Intl.DateTimeFormat("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone: "Africa/Nairobi",
                }).format(parsed)
              : "",
        });
      }
    }
    const repaired = [];
    for (const row of rows ?? []) {
      const current = row as Record<string, unknown>;
      if (current.post_kind === "picture" && current.post_id && current.card_spec) {
        const metadata = metadataByPost.get(String(current.post_id));
        if (metadata)
          current.card_spec = { ...(current.card_spec as Record<string, unknown>), ...metadata };
      }
      const spec = current.card_spec as DataCardSpec | null;
      const text = String(current.text ?? "");
      const headline = String(current.headline ?? "");
      const primaryValue = spec?.kind === "data-card" ? spec.primaryValue : "";
      const copiedCardCopy =
        current.post_kind === "data" &&
        spec?.kind === "data-card" &&
        !["published", "sent"].includes(String(current.status ?? "")) &&
        text.trim().startsWith(headline) &&
        !!primaryValue &&
        text.includes(`\n\n${primaryValue}`);
      if (copiedCardCopy) {
        const socialLead = dataCardCaption(spec, String(current.platform ?? "facebook"));
        const { error: repairError } = await db
          .from("newsroom_social_queue")
          .update({ text: socialLead, updated_at: new Date().toISOString() } as never)
          .eq("id", String(current.id));
        if (!repairError) current.text = socialLead;
      }
      repaired.push(current);
    }
    return { rows: JSON.parse(JSON.stringify(repaired)) as SocialQueueRow[] };
  });

/** Switch one post between AUTO / HYBRID / MANUAL without touching global settings. */
export const setQueueControlMode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), mode: z.enum(CONTROL_MODES) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (row) {
        row.control_mode = data.mode;
        row.approval_state = "pending";
        row.updated_at = new Date().toISOString();
      }
      return { ok: true };
    }
    const { error } = await db
      .from("newsroom_social_queue")
      .update({
        control_mode: data.mode,
        // Manual posts wait for an explicit approval before they can go out.
        approval_state: "pending",
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Editing hold: while a picture post or Data Card is open in the editor, its
 * queued rows cannot be published. The editor renews the hold while open and
 * releases it on close; saving also releases it. Holds expire on their own so
 * a closed browser tab can never block a post for good.
 */
export const setQueueEditHold = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).max(20).optional(),
        data_card_id: z.string().uuid().optional(),
        hold: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) return { ok: true };
    const editing_until = data.hold ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
    let q = db
      .from("newsroom_social_queue")
      .update({ editing_until } as never)
      .not("status", "in", "(published,sent)");
    if (data.data_card_id) q = q.eq("data_card_id", data.data_card_id);
    else if (data.ids?.length) q = q.in("id", data.ids);
    else return { ok: true };
    const { error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Save admin edits on a queued or live post. Edited fields become admin
 * controlled. When the post is already live the change is pushed through the
 * live-correction engine so Facebook / X reflect it too.
 */
export const saveQueuePost = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        text: z.string().max(8000).optional(),
        image_url: z.string().url().nullable().optional(),
        image_text: z.string().max(240).nullable().optional(),
        link_url: z.string().url().nullable().optional(),
        card_spec: specSchema,
        platform: z.enum(["facebook", "twitter", "linkedin", "instagram", "threads"]).optional(),
        account_id: z.string().nullable().optional(),
        account_label: z.string().nullable().optional(),
        scheduled_at: z.string().datetime().nullable().optional(),
        link_in_comment: z.boolean().optional(),
        /** Push the change to the already-published post as a correction. */
        applyLive: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const current = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!current) throw new Error("Post not found");
      if (data.text !== undefined) current.text = normaliseSocialCopy(data.text);
      if (data.image_url !== undefined) current.image_url = data.image_url;
      if (data.image_text !== undefined) current.image_text = data.image_text;
      if (data.link_url !== undefined) current.link_url = data.link_url;
      if (data.scheduled_at !== undefined) current.scheduled_at = data.scheduled_at;
      current.updated_at = new Date().toISOString();
      return { ok: true, appliedLive: false, liveMessage: null };
    }
    const { data: row, error: readErr } = await db
      .from("newsroom_social_queue")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (readErr || !row) throw new Error(readErr?.message ?? "Post not found");
    const current = row as Record<string, unknown>;

    // Never persist inline image data inside the design record: it bloats every
    // queue read. Fall back to the stored image link instead.
    if (
      data.card_spec &&
      typeof (data.card_spec as Record<string, unknown>).photoUrl === "string"
    ) {
      const photo = String((data.card_spec as Record<string, unknown>).photoUrl);
      if (photo.startsWith("data:")) {
        (data.card_spec as Record<string, unknown>).photoUrl =
          data.image_url ?? (current.image_url as string | null) ?? null;
      }
    }

    // The editor's copy of a video post predates the saved video: keep the stored video with the post.
    if (current.post_kind === "video" && data.card_spec) {
      const { keepSavedVideo } = await import("./video-posts.server");
      data.card_spec = keepSavedVideo(
        current.card_spec as Record<string, unknown> | null,
        data.card_spec,
      );
    }

    if (data.text !== undefined) {
      data.text = normaliseSocialCopy(data.text);
      if ((current.post_kind ?? "picture") === "picture") {
        if (!hasCompleteSocialLead(data.text)) {
          throw new Error(
            "Write the social lead in complete sentences before saving. Keep the facts and attribution in the lead.",
          );
        }
        const picture = (data.card_spec ?? current.card_spec ?? {}) as Record<string, unknown>;
        data.text = picturePostCaption(String(current.platform ?? "facebook"), data.text, {
          ...(typeof picture.photoCredit === "string" ? { photoCredit: picture.photoCredit } : {}),
          ...(typeof picture.imageType === "string" ? { imageType: picture.imageType } : {}),
        });
      }
    }

    // Saving locks the corrections in and releases the editing hold.
    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      edited_by: context.userId,
      editing_until: null,
    };
    const locked = new Set<string>((current.locked_fields as string[] | null) ?? []);

    for (const field of CONTROLLABLE_FIELDS) {
      const value = (data as Record<string, unknown>)[field];
      if (value === undefined) continue;
      if (JSON.stringify(value) === JSON.stringify(current[field])) continue;
      patch[field] = value;
      locked.add(field);
    }
    if (data.account_label !== undefined) patch.account_label = data.account_label;
    if (data.link_in_comment !== undefined) patch.link_in_comment = data.link_in_comment;

    // The first manual edit lifts an AUTO post into HYBRID and preserves the
    // AI version so it can be restored later.
    if (!current.ai_snapshot) {
      patch.ai_snapshot = {
        text: current.text ?? null,
        image_url: current.image_url ?? null,
        image_text: current.image_text ?? null,
        link_url: current.link_url ?? null,
        card_spec: current.card_spec ?? null,
        platform: current.platform ?? null,
        account_id: current.account_id ?? null,
        scheduled_at: current.scheduled_at ?? null,
      };
    }
    if ((current.control_mode ?? "auto") === "auto" && locked.size > 0)
      patch.control_mode = "hybrid";
    patch.locked_fields = Array.from(locked);

    // A change to what the audience would actually see sends a cleared post
    // back to Social Review. Rescheduling and account changes do not.
    const MATERIAL_FIELDS = [
      "text",
      "image_url",
      "image_text",
      "link_url",
      "card_spec",
      "platform",
    ];
    const materiallyChanged = MATERIAL_FIELDS.some((f) => f in patch);
    if (materiallyChanged && String(current.approval_state) === "approved" && !data.applyLive) {
      patch.approval_state = "in_review";
    }

    const { error } = await db
      .from("newsroom_social_queue")
      .update(patch as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    const isLive =
      ["published", "sent", "scheduled"].includes(String(current.status)) && current.permalink;
    if (data.applyLive && isLive) {
      const { applyLiveCorrection } = await import("./live-edit.server");
      const result = await applyLiveCorrection({
        id: data.id,
        text: data.text,
        imageUrl: data.image_url,
        imageText: data.image_text,
        mode: "auto",
        actorId: context.userId,
      });
      const message =
        typeof (result as { message?: unknown })?.message === "string"
          ? String((result as { message?: unknown }).message)
          : null;
      return { ok: true, appliedLive: true, liveMessage: message };
    }
    return { ok: true, appliedLive: false, liveMessage: null };
  });

/** Restore the automated version of a post, dropping every admin override. */
export const resetQueuePostToAi = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row?.ai_snapshot) throw new Error("No AI version stored for this post yet.");
      Object.assign(row, row.ai_snapshot);
      row.locked_fields = [];
      row.control_mode = "auto";
      row.approval_state = "not_required";
      row.updated_at = new Date().toISOString();
      return { ok: true };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("ai_snapshot")
      .eq("id", data.id)
      .maybeSingle();
    const snap = (row as { ai_snapshot?: Record<string, unknown> } | null)?.ai_snapshot;
    if (!snap) throw new Error("No AI version stored for this post yet.");
    const { error } = await db
      .from("newsroom_social_queue")
      .update({
        ...snap,
        locked_fields: [],
        control_mode: "auto",
        approval_state: "not_required",
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Pause / resume / approve / cancel / reschedule / repost a queued post. */
export const queuePostAction = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum([
          "pause",
          "resume",
          // Queue approval: prepares the post and hands it to Social Review.
          "send_to_review",
          // Social Review approval: the only action that authorises delivery.
          "approve",
          // Send a cleared post back to Social Review.
          "return_to_review",
          "cancel",
          // Take a post off the Social Review panel without deleting its
          // record: the row stays on file, it simply stops showing up there.
          "dismiss",
          "reschedule",
          "duplicate",
          "repost",
        ]),
        scheduled_at: z.string().datetime().nullable().optional(),
        platform: z.string().optional(),
      })
      .parse(d),
  )
  // Approving, scheduling, rescheduling, sending to Publer and cancelling are
  // ordinary newsroom actions: they run credit-free.
  .handler(async ({ context, data }) =>
    runCreditFree("approving a social post", async () => {
      const db = await assertAdmin(context.userId, context.claims, context.db);
      const now = new Date().toISOString();
      if (isFallbackDb(db)) {
        const src = inMemorySocialControlQueue.find((r) => r.id === data.id);
        if (!src) throw new Error("Post not found");
        if (data.action === "pause") src.paused = true;
        else if (data.action === "resume") {
          src.paused = false;
          src.status = "pending";
        } else if (data.action === "approve" || data.action === "send_to_review") {
          src.approval_state = "approved";
          src.paused = false;
          src.status = "pending";
        } else if (data.action === "cancel") {
          src.status = "cancelled";
          src.cancelled_at = now;
          src.paused = true;
        }
        src.updated_at = now;
        return { ok: true, id: data.id };
      }

      // A post that has already gone out is locked: approving it a second time
      // would publish a duplicate. The only way back to publishable is a
      // deliberate reschedule, which opens a fresh posting record and leaves the
      // original publication history untouched.
      const { data: existing } = await db
        .from("newsroom_social_queue")
        .select("*")
        .eq("id", data.id)
        .maybeSingle();
      if (!existing) throw new Error("Post not found");
      const src = existing as Record<string, unknown>;
      const alreadyPublished =
        ["published", "sent"].includes(String(src.status)) || !!src.published_at;

      // Approving an already published row is a no-op rather than an error: the
      // publication stands as it went out, and nothing is sent a second time.
      if (data.action === "approve" && alreadyPublished) {
        return { ok: true, id: data.id, alreadyPublished: true };
      }

      const reschedulePublished = data.action === "reschedule" && alreadyPublished;

      if (data.action === "duplicate" || data.action === "repost" || reschedulePublished) {
        // The next run number must come from every posting record for this
        // article on this platform, not just the row being cloned. Cloning a
        // row that has already been reposted would otherwise reuse a number
        // that already exists and trip the unique (post, platform, run) rule.
        const targetPlatform = String(data.platform ?? src.platform);
        const targetKind = String(src.post_kind ?? "picture");
        let nextSeq = Number(src.repost_seq ?? 0) + 1;
        if (src.post_id) {
          const { data: seqRows } = await db
            .from("newsroom_social_queue")
            .select("repost_seq")
            .eq("post_id", String(src.post_id))
            .eq("platform", targetPlatform)
            .eq("post_kind", targetKind)
            .order("repost_seq", { ascending: false })
            .limit(1);
          const maxSeq = Number(
            (seqRows?.[0] as { repost_seq?: number } | undefined)?.repost_seq ?? -1,
          );
          nextSeq = Math.max(nextSeq, maxSeq + 1);
        }

        const clone: Record<string, unknown> = {
          post_id: src.post_id,
          data_card_id: src.data_card_id,
          lead_id: src.lead_id,
          slug: src.slug,
          headline: src.headline,
          platform: data.platform ?? src.platform,
          status: "pending",
          text: src.text,
          image_url: src.image_url,
          image_text: src.image_text,
          image_aspect: src.image_aspect,
          link_url: src.link_url,
          channel: src.channel ?? "publer",
          link_in_comment: src.link_in_comment ?? false,
          card_spec: src.card_spec ?? null,
          control_mode: src.control_mode ?? "auto",
          account_id: data.platform && data.platform !== src.platform ? null : src.account_id,
          account_label: data.platform && data.platform !== src.platform ? null : src.account_label,
          post_kind: targetKind,
          scheduled_at: data.scheduled_at ?? null,
          // A new posting record, so it never collides with the published one
          // and the earlier publication stays on file exactly as it went out.
          // Every clone gets the next free run number: rescheduling or
          // republishing the same article on the same platform can then never
          // collide with a posting record that already exists.
          repost_seq: nextSeq,
          approval_state: "not_required",
        };
        const { data: inserted, error } = await db
          .from("newsroom_social_queue")
          .insert(clone as never)
          .select("id")
          .maybeSingle();
        if (error) throw new Error(error.message);
        return { ok: true, id: (inserted as { id: string } | null)?.id ?? null };
      }

      const patch: Record<string, unknown> = { updated_at: now };
      // A post already handed to the publisher must never be reset to pending:
      // that showed live posts as "Cleared" and stalled the queue.
      // A row merely holding a future slot ("scheduled", no publisher job) is
      // still ours to move; only a real hand-off locks it.
      const handedOff =
        Boolean(src.publer_job_id) ||
        ["sending", "sent", "published"].includes(String(src.status)) ||
        (String(src.status) === "scheduled" && data.action !== "reschedule");
      if (
        handedOff &&
        ["resume", "send_to_review", "approve", "reschedule"].includes(data.action)
      ) {
        return {
          ok: false as const,
          id: data.id,
          error: "This post has already been sent to the networks. Use Repost to send it again.",
        };
      }
      if (data.action === "pause") patch.paused = true;
      if (data.action === "resume") {
        patch.paused = false;
        patch.status = "pending";
        patch.cancelled_at = null;
        patch.last_error = null;
      }
      // Queue approval prepares the post: it moves to Social Review and still
      // cannot be delivered.
      if (data.action === "send_to_review") {
        // House checklist: picture posts must pass all four checks first.
        if ((src.post_kind ?? "picture") === "picture") {
          const { checkPicturePost } = await import("./picture-checklist");
          const str = (v: unknown) => (typeof v === "string" ? v : null);
          const result = checkPicturePost({
            imageUrl: str(src.image_url),
            imageText: str(src.image_text),
            headline: str(src.headline),
            text: str(src.text),
            // Placeholder Mwenendo card (no story photograph) never passes.
            photoUrl: (src.card_spec as { photoUrl?: string | null } | null)?.photoUrl ?? null,
            hasPhoto: Boolean((src.card_spec as { photoUrl?: string | null } | null)?.photoUrl),
          });
          if (!result.pass) {
            await db
              .from("newsroom_social_queue")
              .update({ last_error: result.summary, updated_at: now } as never)
              .eq("id", data.id);
            return { ok: false as const, id: data.id, error: result.summary };
          }
        }
        // Social Review was removed: passing the four checks clears the post.
        // Cleared posts run in AUTO: the sender releases them at the platform
        // spacing, with no extra schedule delay.
        patch.approval_state = "approved";
        patch.control_mode = "auto";
        patch.paused = false;
        patch.status = "pending";
        patch.cancelled_at = null;
        patch.scheduled_at = null;
        patch.attempts = 0;
        patch.last_error = null;
      }
      if (data.action === "return_to_review") {
        patch.approval_state = "pending";
      }
      if (data.action === "approve") {
        patch.approval_state = "approved";
        patch.control_mode = "auto";
        patch.paused = false;
        patch.status = "pending";
        patch.cancelled_at = null;
        patch.scheduled_at = null;
        patch.attempts = 0;
        patch.last_error = null;
      }
      if (data.action === "cancel") {
        // A cleared post is committed: it must go live at its slot.
        if (
          src.approval_state === "approved" &&
          !["cancelled", "failed"].includes(String(src.status))
        ) {
          return {
            ok: false as const,
            id: data.id,
            error: "Cleared posts cannot be cancelled; it will go live at the next open slot.",
          };
        }
        patch.status = "cancelled";
        patch.cancelled_at = now;
        patch.paused = true;
      }
      // Dismissal only clears the review panel. The posting record, its status
      // and its history are left untouched.
      if (data.action === "dismiss") {
        patch.approval_state = "dismissed";
      }
      if (data.action === "reschedule") {
        patch.scheduled_at = data.scheduled_at ?? null;
        patch.status = "pending";
        patch.paused = false;
        patch.attempts = 0;
      }

      const { error } = await db
        .from("newsroom_social_queue")
        .update(patch as never)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      if (src.data_card_id && ["send_to_review", "approve", "cancel"].includes(data.action)) {
        const cardStatus =
          data.action === "approve"
            ? "approved"
            : data.action === "cancel"
              ? "rejected"
              : "pending_review";
        await db
          .from("newsroom_data_cards")
          .update({
            status: cardStatus,
            ...(data.action === "approve" ? { approved_at: now } : {}),
          } as never)
          .eq("id", String(src.data_card_id));
      }
      if (["send_to_review", "approve"].includes(data.action)) {
        // Kick the sender now instead of waiting for the next tick. It still
        // honours the platform spacing, so nothing goes out simultaneously.
        try {
          const { processAutoPostQueue } = await import("./autopost.server");
          const { loadSettings } = await import("./pipeline.server");
          const { config } = await loadSettings();
          await processAutoPostQueue(config, { limit: 6 });
        } catch {
          /* the scheduled tick will pick it up */
        }
      }
      return { ok: true, id: data.id };
    }),
  );

/**
 * Store a picture rendered in the browser editor (exact WYSIWYG PNG) and
 * attach it to the post.
 */
export const saveQueueCardImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        data_base64: z.string().min(100).max(14_000_000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const declared = /^data:([^;]+);base64,/.exec(data.data_base64)?.[1]?.toLowerCase() ?? "";
    const clean = data.data_base64.replace(/^data:[^;]+;base64,/, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // Sniff the real format so PNG, JPEG, WebP and GIF pictures are all accepted.
    const sniff = (): { ct: string; ext: string } => {
      const b = bytes;
      if (b[0] === 0x89 && b[1] === 0x50) return { ct: "image/png", ext: "png" };
      if (b[0] === 0xff && b[1] === 0xd8) return { ct: "image/jpeg", ext: "jpg" };
      if (b[0] === 0x47 && b[1] === 0x49) return { ct: "image/gif", ext: "gif" };
      if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42)
        return { ct: "image/webp", ext: "webp" };
      if (declared.startsWith("image/")) {
        const ext = declared.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
        return { ct: declared, ext };
      }
      return { ct: "image/png", ext: "png" };
    };
    const { ct, ext } = sniff();
    if (!ct.startsWith("image/")) throw new Error("Expected an image file.");
    if (isFallbackDb(db) || !db.storage) {
      return { url: `data:${ct};base64,${clean}` };
    }
    const path = `${context.userId}/social/${data.id}/card-${Date.now()}.${ext}`;
    const { error } = await db.storage
      .from("news-media")
      .upload(path, new Blob([new Uint8Array(bytes)], { type: ct }), {
        contentType: ct,
        upsert: false,
      });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    const { data: signed, error: signErr } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signErr || !signed?.signedUrl) throw new Error("Could not create an image link.");
    return { url: signed.signedUrl as string };
  });

/** Stores a video clip an editor uploaded for one slide of a reel and returns its link. */
export const saveQueueReelClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        data_base64: z.string().min(100).max(20_000_000),
        mime: z.string().regex(/^(video\/[a-z0-9.+-]+|application\/octet-stream)$/),
        extension: z
          .string()
          .regex(/^[a-z0-9]{1,10}$/)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const clean = data.data_base64.replace(/^data:[^;]+;base64,/, "");
    if (isFallbackDb(db) || !db.storage) {
      return { url: `data:${data.mime};base64,${clean}` };
    }
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext =
      data.extension ??
      (data.mime === "video/webm"
        ? "webm"
        : data.mime === "video/quicktime"
          ? "mov"
          : data.mime === "video/mp4"
            ? "mp4"
            : "video");
    const path = `${context.userId}/social/${data.id}/clip-${Date.now()}.${ext}`;
    const { error } = await db.storage
      .from("news-media")
      .upload(path, new Blob([bytes], { type: data.mime }), {
        contentType: data.mime,
        upsert: false,
      });
    if (error) throw new Error(`Clip upload failed: ${error.message}`);
    const { data: signed, error: signErr } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signErr || !signed?.signedUrl) throw new Error("Could not create a clip link.");
    return { url: signed.signedUrl as string };
  });

/** Keeps the pictures chosen for a video's later slides with the post, without touching its clearance. */
export const saveQueueReelPhotos = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(10),
        photos: z
          .array(
            z
              .string()
              .regex(/^https?:\/\//i)
              .max(2000)
              .nullable(),
          )
          .max(MAX_REEL_SHOTS - 1),
        clips: z
          .array(
            z
              .string()
              .regex(/^https?:\/\//i)
              .max(2000)
              .nullable(),
          )
          .max(MAX_REEL_SHOTS)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      for (const row of inMemorySocialControlQueue) {
        if (!data.ids.includes(row.id)) continue;
        row.card_spec = {
          ...((row.card_spec as Record<string, unknown> | null) ?? {}),
          reelPhotos: data.photos,
          ...(data.clips ? { reelClips: data.clips } : {}),
        } as SocialQueueRow["card_spec"];
      }
      return { ok: true };
    }
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select("id, card_spec")
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    for (const row of rows ?? []) {
      const card_spec = {
        ...((row.card_spec as Record<string, unknown> | null) ?? {}),
        reelPhotos: data.photos,
        ...(data.clips ? { reelClips: data.clips } : {}),
      };
      const { error: saveError } = await db
        .from("newsroom_social_queue")
        .update({ card_spec } as never)
        .eq("id", row.id);
      if (saveError) throw new Error(saveError.message);
    }
    return { ok: true };
  });

/**
 * Store a motion video made in the editor and attach it to every platform
 * copy of the story. Buffer then posts the video instead of the picture,
 * with the same social lead and first comment.
 */
export const saveQueueCardVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(10),
        // A video is uploaded from the browser as a file and named here by its place in storage;
        // only a small one may still arrive inside the request itself.
        video_path: z
          .string()
          .max(300)
          .regex(/^[\w-]+\/social\/[\w-]+\/reel-\d+\.(mp4|webm)$/)
          .optional(),
        data_base64: z.string().min(100).max(20_000_000).optional(),
        mime: z.enum(["video/mp4", "video/webm"]),
        poster_base64: z.string().min(100).max(4_000_000).optional(),
        slides: z
          .array(
            z.object({
              title: z.string().max(150).optional(),
              headline: z.string().max(150),
              explainer: z.string().max(800),
              visual: z.string().max(400).optional(),
            }),
          )
          .min(3)
          .max(MAX_REEL_BEATS),
        card_spec: z.record(z.string(), z.unknown()),
      })
      .refine((v) => Boolean(v.video_path) !== Boolean(v.data_base64), {
        message: "Send the video file once.",
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db) || !db.storage) {
      const clean = (data.data_base64 ?? "").replace(/^data:[^;]+;base64,/, "");
      const url = data.data_base64
        ? `data:${data.mime};base64,${clean}`
        : `https://local.mwenendoafrica.business/${data.video_path ?? "reel.mp4"}`;
      const posterClean = data.poster_base64?.replace(/^data:[^;]+;base64,/, "");
      const posterUrl = posterClean ? `data:image/jpeg;base64,${posterClean}` : null;
      return { url, ids: data.ids, posterUrl };
    }
    const { data: sources, error: sourceError } = await db
      .from("newsroom_social_queue")
      .select("*")
      .in("id", data.ids);
    if (sourceError || sources?.length !== data.ids.length)
      throw new Error("The source posts could not be found.");
    // The script is checked again here, so a video is never saved with a story the editor screen would refuse.
    const { scriptReadiness } = await import("./reel-script");
    const issue = scriptReadiness(String(data.card_spec["reelHeadline"] ?? ""), data.slides);
    if (issue) throw new Error(issue);
    const ext = data.mime === "video/mp4" ? "mp4" : "webm";
    let path = `${context.userId}/social/${data.ids[0]}/reel-${Date.now()}.${ext}`;
    if (data.video_path) {
      // Only a file the signed-in editor uploaded to their own folder is accepted.
      if (!data.video_path.startsWith(`${context.userId}/social/`))
        throw new Error("That video file is not in your own folder. Make the video again.");
      path = data.video_path;
    } else {
      const clean = (data.data_base64 ?? "").replace(/^data:[^;]+;base64,/, "");
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const { error } = await db.storage
        .from("news-media")
        .upload(path, new Blob([bytes], { type: data.mime }), {
          contentType: data.mime,
          upsert: false,
        });
      if (error) throw new Error(`Video upload failed: ${error.message}`);
    }
    const { data: signed, error: signErr } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signErr || !signed?.signedUrl) throw new Error("Could not create a video link.");
    const url = signed.signedUrl as string;
    let posterUrl: string | undefined;
    if (data.poster_base64) {
      const posterBin = atob(data.poster_base64.replace(/^data:[^;]+;base64,/, ""));
      const posterBytes = Uint8Array.from(posterBin, (c) => c.charCodeAt(0));
      const posterPath = path.replace(/\.(mp4|webm)$/, "-cover.jpg");
      const { error: posterError } = await db.storage
        .from("news-media")
        .upload(posterPath, new Blob([posterBytes], { type: "image/jpeg" }), {
          contentType: "image/jpeg",
          upsert: false,
        });
      if (posterError) throw new Error(`Video cover upload failed: ${posterError.message}`);
      const { data: posterSigned, error: posterSignError } = await db.storage
        .from("news-media")
        .createSignedUrl(posterPath, 60 * 60 * 24 * 365);
      if (posterSignError || !posterSigned?.signedUrl)
        throw new Error("Could not create a video cover link.");
      posterUrl = posterSigned.signedUrl;
    }
    const { createIndependentVideo } = await import("./video-posts.server");
    const videoSpec = { ...data.card_spec };
    // Never inherit another video's cover when saving a fresh reel.
    delete videoSpec["videoPosterUrl"];
    if (posterUrl) videoSpec["videoPosterUrl"] = posterUrl;
    const ids = await createIndependentVideo(
      db,
      sources as Record<string, unknown>[],
      url,
      videoSpec,
      data.slides,
    );
    return { url, ids, posterUrl: posterUrl ?? null };
  });

/**
 * Supply the photograph for a post's picture card.
 *
 * Reuse first: if the article this post belongs to already carries its own
 * preview picture, that same picture becomes the picture post. Only when the
 * article has no picture of its own (or carries the branded placeholder) is a
 * new one generated, so one story never pays for two different pictures.
 */
export const regenerateQueuePhoto = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        direction: z.string().max(1500).optional(),
        branded: z.boolean().optional(),
        /** Skip reuse and generate a fresh picture on purpose. */
        force: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      return {
        url: row.image_url ?? null,
        reused: true,
        message: "Using the existing card image in offline mode.",
      };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id, post_id, headline, image_text, card_spec")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const r = row as Record<string, unknown>;
    const currentPhoto = (r.card_spec as { photoUrl?: string | null } | null)?.photoUrl ?? null;

    // ── 1. The article's own preview picture, whenever it has one.
    if (!data.force && r.post_id) {
      const { isComposedPreviewUrl } = await import("./media-url");
      const { data: post } = await db
        .from("news_posts")
        .select("cover_image_url")
        .eq("id", String(r.post_id))
        .maybeSingle();
      const cover = (post as { cover_image_url?: string | null } | null)?.cover_image_url ?? null;
      let usable =
        !!cover &&
        !cover.includes("mwenendo-social-card") &&
        !cover.includes("mwenendo-logo") &&
        !isComposedPreviewUrl(cover);
      if (usable) {
        // Picture Posts never recycle: skip a cover another story already used.
        const { pictureAlreadyUsed } = await import("./agent-clearance.server");
        if (await pictureAlreadyUsed(db as never, cover as string, String(r.post_id)))
          usable = false;
      }
      if (usable && cover !== currentPhoto) {
        return {
          url: cover as string,
          reused: true,
          message: "Using the picture already on the article, so nothing was generated.",
        };
      }
      if (usable && cover === currentPhoto) {
        return {
          url: cover as string,
          reused: true,
          message: "This card already uses the article's own picture.",
        };
      }
    }

    // ── 2. No picture on the article: make one for the picture post.
    // This is an explicit editor click, so paid generation is allowed here
    // even though automated background generation stays switched off.
    const { generateNewsroomCover, lastCoverBlock, withManualImageGeneration } =
      await import("./cover.server");
    const { withAiAllowed } = await import("./ai-intent.server");
    const cover = await withManualImageGeneration(() =>
      withAiAllowed("manual picture-post generation", () =>
        generateNewsroomCover({
          ownerId: context.userId,
          storyId: String(r.post_id ?? data.id),
          headline: String(r.headline ?? ""),
          purpose: "picture-post",
          topic: (r.card_spec as { category?: string } | null)?.category ?? null,
          size: "1024x1024",
          artDirection: data.direction ?? null,
          // Photograph only: the editor burns the type in itself.
          overlayText: null,
          // The card renderer draws the official logo itself: never bake one in
          // for picture cards. Link posts have no template, so the mark is burned
          // into the photograph when the caller asks for a branded image.
          watermark: data.branded === true,
          variant: `manual-photo-${Date.now()}`,
          forceFresh: data.force === true,
        }),
      ),
    );
    if (!cover?.url) {
      // Report calmly instead of throwing, so the editor stays open, the
      // current picture is kept and the desk can upload one instead.
      const block = lastCoverBlock();
      return {
        url: null as string | null,
        reused: false,
        message:
          block?.status === 402
            ? "Out of AI image credits. Upload a different picture, or keep the current one."
            : (block?.message ??
              "A new picture could not be generated right now. Upload a different picture, or keep the current one."),
      };
    }
    return { url: cover.url as string | null, reused: false, message: "" };
  });

/**
 * Rewrite the card headline (the strap burned onto the picture) so it complies
 * with the Mwenendo picture-post style: active voice, plain English, one
 * complete thought, fitted to the safe area, no clickbait.
 */
export const rewriteQueueCardHeadline = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), draft: z.string().max(400).optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      const draft = (data.draft ?? "").trim() || String(row.headline ?? "");
      return { text: draft, ok: true, issues: [], source: "fallback" };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id, post_id, headline, image_text")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const r = row as Record<string, unknown>;

    let bodyMd = "";
    if (r.post_id) {
      const { data: post } = await db
        .from("news_posts")
        .select("body")
        .eq("id", String(r.post_id))
        .maybeSingle();
      bodyMd = String((post as { body?: string } | null)?.body ?? "");
    }

    const headline = String(r.headline ?? "");
    // An editor's draft wins; otherwise start from the article headline, never
    // a stored strap that may be a sentence carried over from the lead.
    const draft = (data.draft ?? "").trim() || headline;

    const { ensureImageText } = await import("./image-text.server");
    const result = await ensureImageText({
      draft,
      headline,
      bodyMd,
      postId: r.post_id ? String(r.post_id) : null,
    });
    return { text: result.text, ok: result.ok, issues: result.issues, source: result.source };
  });

/**
 * Rewrite the social lead (caption) for a queued post. Data Focus cards are
 * re-explained from their filed evidence, articles get a freshly written
 * house-style lead. Nothing is saved until the editor saves the post.
 */
export const rewriteQueueCaption = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), guidance: z.string().max(300).optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      return { text: String(row.text ?? row.headline ?? "") };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select(
        "id, post_id, platform, post_kind, headline, text, card_spec, link_in_comment, data_card_id",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const r = row as Record<string, unknown>;
    const platform = String(r.platform ?? "facebook");

    // Data Focus cards never depend on an article: the lead explains the figure
    // in three short plain paragraphs, written for a reader with no background
    // in the subject. The deterministic explainer is the floor; AI only polishes.
    if (String(r.post_kind ?? "") === "data" && r.card_spec) {
      const spec = r.card_spec as DataCardSpec;
      if (!spec.narrative && r.data_card_id) {
        if (typeof r.data_card_id === "string") {
          const { data: dataCard } = await db
            .from("newsroom_data_cards")
            .select("intelligence_id")
            .eq("id", r.data_card_id)
            .maybeSingle();
          if (dataCard?.intelligence_id) {
            const { data: intelligence } = await db
              .from("newsroom_intelligence")
              .select("summary, what_happened, why_it_matters")
              .eq("id", dataCard.intelligence_id)
              .maybeSingle();
            if (intelligence) {
              spec.narrative = {
                summary: intelligence.summary ? String(intelligence.summary) : null,
                whatHappened: intelligence.what_happened
                  ? String(intelligence.what_happened)
                  : null,
                whyItMatters: intelligence.why_it_matters
                  ? String(intelligence.why_it_matters)
                  : null,
              };
            }
          }
        }
      }
      const { dataCardExplainerLead } = await import("./data-card");
      const baseline = dataCardExplainerLead(spec, platform);
      const { aiJsonOptional } = await import("./ai.server");
      const polished = await aiJsonOptional<{ paragraphs: string[] }>({
        name: "data-focus-social-lead",
        routine: true,
        temperature: 0.4,
        dedupeKey: `data-lead:${String(r.id)}:${Date.now()}`,
        schema: {
          type: "object",
          properties: { paragraphs: { type: "array", items: { type: "string" } } },
          required: ["paragraphs"],
          additionalProperties: false,
        },
        system:
          "You write Data Focus social explainers for Mwenendo, a Kenyan business news publication. British English. Match the natural reporting style and depth of the supplied Safaricom reference, but never copy its facts or phrases into another story. Use plain everyday words. No em dash, jargon, hype, hashtags, emojis, invented context, invented numbers or figures not supplied. Never call it an article. Never use generic filler such as 'In simple terms' or 'that is the shift worth watching'. Never add a source-only sentence or source credit to social copy.",
        user: [
          "Write exactly three natural paragraphs explaining this development to an ordinary reader.",
          "Use this as the style reference only: paragraph one establishes the verified transaction and necessary context; paragraph two explains the consequential ruling, dispute, response or change; paragraph three gives the current position and practical significance. Adapt that narrative shape to the facts actually supplied. Do not force a stage when the evidence does not support it.",
          "Lead with what happened, not a label or a bare number. Connect the figure to named people, companies or institutions when supplied. Explain competing positions clearly when supplied. Do not merely restate the card, repeat a fact in different words or end with a generic observation.",
          platform === "twitter"
            ? "Keep the whole text under 270 characters while retaining three brief paragraphs."
            : "Use the example's level of useful detail. Keep each paragraph concise enough for social reading, usually two sentences or fewer.",
          "",
          `Figure: ${spec.primaryValue} ${spec.unit ?? ""}`.trim(),
          `Period: ${spec.period}`,
          `Place: ${spec.geography ?? "Not stated"}`,
          `Qualifier: ${spec.qualifier ?? "None"}`,
          `Comparison: ${spec.comparisonValue ?? "None"} ${spec.comparisonLabel ?? ""}`.trim(),
          `Verified context: ${spec.explanation}`,
          `Verified summary: ${spec.narrative?.summary ?? "Not supplied"}`,
          `What happened: ${spec.narrative?.whatHappened ?? "Not supplied"}`,
          `Why it matters: ${spec.narrative?.whyItMatters ?? "Not supplied"}`,
          `Verification source (do not name it in the social lead): ${spec.sourceName}`,
          data.guidance ? `Editor guidance: ${data.guidance}` : "",
          String(r.text ?? "") ? `Do not repeat this wording: ${String(r.text)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      });
      const paragraphs = (polished?.paragraphs ?? [])
        .map((p) => String(p).replace(/[—–]/g, ",").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 3);
      if (paragraphs.length === 3) {
        const drafted =
          platform === "whatsapp"
            ? `DATA FOCUS\n\n${paragraphs.join("\n\n")}`
            : paragraphs.join("\n\n");
        const text = /^(twitter|x)$/i.test(platform)
          ? drafted
          : drafted.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1").trim();
        if (platform !== "twitter" || text.length <= 275) return { text };
      }
      return { text: baseline || dataCardCaption(spec, platform) };
    }

    if (!r.post_id) throw new Error("This post has no article to write from");
    const { data: post } = await db
      .from("news_posts")
      .select("title, excerpt, body, category, image_type, image_credit, content_type")
      .eq("id", String(r.post_id))
      .maybeSingle();
    const p = (post ?? {}) as Record<string, unknown>;

    const { loadSettings } = await import("./pipeline.server");
    const { autopostConfig, buildSocialPackage, LINK_COMMENT_CTA, usesLinkComment } =
      await import("./autopost.server");
    const settings = await loadSettings();
    const ap = autopostConfig(settings.config);

    const headline = String(p.title ?? r.headline ?? "");
    const standfirst = String(p.excerpt ?? "");
    const keepCommentCta = usesLinkComment(platform, r.link_in_comment !== false);
    const withCommentCta = (lead: string) =>
      String(r.post_kind ?? "picture") === "picture"
        ? picturePostCaption(platform, lead, {
            photoCredit:
              typeof (r.card_spec as Record<string, unknown> | null)?.photoCredit === "string"
                ? String((r.card_spec as Record<string, unknown>).photoCredit)
                : typeof p.image_credit === "string"
                  ? p.image_credit
                  : null,
            imageType:
              typeof (r.card_spec as Record<string, unknown> | null)?.imageType === "string"
                ? String((r.card_spec as Record<string, unknown>).imageType)
                : typeof p.image_type === "string"
                  ? p.image_type
                  : null,
          })
        : keepCommentCta
          ? `${lead.trim()}\n\n${LINK_COMMENT_CTA}`
          : lead.trim();
    const pkg = await buildSocialPackage({
      headline,
      standfirst,
      bodyMd: String(p.body ?? ""),
      category: String(p.category ?? "general"),
      url: "",
      ap,
      platforms: [platform],
      linkInComment: r.link_in_comment !== false,
      postId: String(r.post_id),
      // Never hand back the same wording the editor is trying to replace.
      avoidPhrases: [String(r.text ?? "")].filter(Boolean),
      unified: false,
      variantKey: `${Date.now()}:${data.guidance ?? ""}`,
    });
    const generated = pkg?.[platform]?.text ?? "";
    const cleanGenerated = tidySocialLead(
      platform,
      stripLeadBoilerplate(stripPictureMetadata(generated))
        .replace(/\bFull\s+story\s+in\s+comments\.?/gi, "")
        .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
        .trim(),
    );
    if (isUsableSocialLead(cleanGenerated)) return { text: withCommentCta(cleanGenerated) };

    // A weak model response must never replace the editor's copy. Rebuild from
    // complete sentences in this article, without hashtags or links. Restore
    // the first-comment CTA after validation so it is never mistaken for copy.
    const articleSentences = String(p.body ?? "")
      .replace(/^#.*$/gm, " ")
      .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/[*_>`#]/g, " ")
      .split(/\n+/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const budget = leadBudget(platform);
    const fallback = tidySocialLead(
      platform,
      wholeSentences([standfirst, ...articleSentences, headline], budget.max, budget.sentences),
    );
    if (!isUsableSocialLead(fallback))
      throw new Error(
        "The article does not contain enough complete detail for a new lead. Add a fuller standfirst or body, then try again.",
      );
    return { text: withCommentCta(fallback) };
  });

/**
 * Propose several alternative card headlines for the editor to choose from.
 * Nothing is changed until the editor picks one, and free-form guidance is
 * honoured so the tool bends to the story rather than imposing one answer.
 */
export const suggestQueueCardHeadlines = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        draft: z.string().max(400).optional(),
        guidance: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      const draft = (data.draft ?? String(row.image_text ?? row.headline ?? "")).trim();
      return { options: draft ? [draft] : [] };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id, post_id, headline, image_text")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const r = row as Record<string, unknown>;

    let bodyMd = "";
    if (r.post_id) {
      const { data: post } = await db
        .from("news_posts")
        .select("body")
        .eq("id", String(r.post_id))
        .maybeSingle();
      bodyMd = String((post as { body?: string } | null)?.body ?? "");
    }

    const headline = String(r.headline ?? "");
    const draft = (data.draft ?? String(r.image_text ?? "")).trim() || headline;

    const { suggestImageTextOptions } = await import("./image-text.server");
    const options = await suggestImageTextOptions({
      draft,
      headline,
      bodyMd,
      guidance: data.guidance,
      postId: r.post_id ? String(r.post_id) : null,
    });
    return { options };
  });

// ---------------------------------------------------------------------------
// Picture Post artwork. The published runtime cannot draw the house card on the
// server, so rows arrive carrying the clean photograph plus the card design and
// the newsroom browser draws and attaches the finished card. Deterministic
// template, no AI, no credits.
// ---------------------------------------------------------------------------

/** Queued picture posts whose house card has not been drawn yet. */
export const listPendingCardImages = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return { rows: [] as Array<{ id: string; headline: string; cardSpecJson: string }> };
    }
    const { data, error } = await db
      .from("newsroom_social_queue")
      .select("id,headline,image_text,image_url,card_spec,post_kind,status")
      .eq("post_kind", "picture")
      .in("status", ["pending", "scheduled"])
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) throw new Error(error.message);
    // Any card that is not already finished needs drawing, including one with
    // no photograph yet: the headline card still has to be visible.
    // Cards drawn with an older template version are redrawn too.
    const { isCurrentComposedCard } = await import("./card-canvas");
    const rows = (data ?? []).filter((row) => {
      const spec = (row as { card_spec?: Record<string, unknown> | null }).card_spec ?? null;
      return (
        Boolean(spec) &&
        !isCurrentComposedCard(spec) &&
        String(spec!.headline ?? "").trim().length > 0
      );
    });
    return {
      rows: (JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        headline: String(row.headline ?? ""),
        cardSpecJson: JSON.stringify(row.card_spec ?? {}),
      })),
    };
  });

/** Attaches a card drawn in the newsroom browser. Review state is untouched. */
export const attachComposedCardImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        data_base64: z.string().min(100).max(14_000_000),
        template_version: z.number().int().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      if (["published", "sent"].includes(String(row.status ?? ""))) {
        return { ok: true, skipped: true, url: null as string | null };
      }
      const clean = data.data_base64.replace(/^data:[^;]+;base64,/, "");
      const url = `data:image/png;base64,${clean}`;
      row.image_url = url;
      return { ok: true, skipped: false, url };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id,card_spec,status")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    if (["published", "sent"].includes(String((row as { status?: string }).status ?? ""))) {
      return { ok: true, skipped: true, url: null as string | null };
    }
    const clean = data.data_base64.replace(/^data:[^;]+;base64,/, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const path = `${context.userId}/social/${data.id}/card-${Date.now()}.png`;
    const { error: upErr } = await db.storage
      .from("news-media")
      .upload(path, new Blob([new Uint8Array(bytes)], { type: "image/png" }), {
        contentType: "image/png",
        upsert: false,
      });
    if (upErr) throw new Error(`Upload failed: ${upErr.message}`);
    const { data: signed, error: signErr } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signErr || !signed?.signedUrl) throw new Error("Could not create an image link.");
    // A stale newsroom tab sends no (or an old) version, so its card stays
    // flagged as outdated and is redrawn by an up-to-date tab before publishing.
    const spec = {
      ...(((row as { card_spec?: Record<string, unknown> | null }).card_spec ?? {}) as Record<
        string,
        unknown
      >),
      composed: true,
      templateVersion: data.template_version ?? null,
    };
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ image_url: signed.signedUrl, card_spec: spec, editing_until: null } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true, skipped: false, url: signed.signedUrl as string };
  });

/**
 * Draft the reel slides (hook, development, impact and any added slides) for a
 * queued Picture Post. Without `ai` the slides are lifted from the article with
 * no AI at all; with `ai` the editor has asked for the AI tool, which writes
 * the slides and falls back to the article's own sentences slot by slot.
 * Nothing is saved here: the editor merges the drafts into the empty boxes.
 */
export const draftQueueReelSlides = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        count: z.number().int().min(3).max(MAX_REEL_BEATS),
        ai: z.boolean().optional(),
        slides: z
          .array(
            z.object({
              headline: z.string().max(200),
              explainer: z.string().max(800),
              visual: z.string().max(400).optional(),
            }),
          )
          .max(MAX_REEL_BEATS)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const row = inMemorySocialControlQueue.find((r) => r.id === data.id);
      if (!row) throw new Error("Post not found");
      const { autoReelSlides } = await import("./reel-autofill");
      const strap = String(row.image_text ?? row.headline ?? "").trim();
      const slides = autoReelSlides({
        headline: strap,
        excerpt: String(row.text ?? ""),
        body: "",
        count: data.count,
      });
      return { slides, source: "article" as const, message: null as string | null };
    }
    const { data: row } = await db
      .from("newsroom_social_queue")
      .select("id, post_id, headline, image_text, card_spec")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Post not found");
    const r = row as Record<string, unknown>;

    let title = String(r.headline ?? "");
    let excerpt = "";
    let body = "";
    if (r.post_id) {
      const { data: post } = await db
        .from("news_posts")
        .select("title, excerpt, body")
        .eq("id", String(r.post_id))
        .maybeSingle();
      const p = (post ?? {}) as Record<string, unknown>;
      title = String(p.title ?? title);
      excerpt = String(p.excerpt ?? "");
      body = String(p.body ?? "");
    }
    const strap =
      String(
        (r.card_spec as { headline?: string } | null)?.headline ?? r.image_text ?? "",
      ).trim() || title;

    const { acceptableSlide, autoReelSlides } = await import("./reel-autofill");
    const fromArticle = autoReelSlides({ headline: strap, excerpt, body, count: data.count });
    if (!data.ai)
      return { slides: fromArticle, source: "article" as const, message: null as string | null };
    if (!excerpt && !body) {
      return {
        slides: fromArticle,
        source: "article" as const,
        message: "This post has no article for the AI tool to write from.",
      };
    }

    const roles = [
      "the hook: the single most striking fact",
      "the development: what changed, who decided it or the figure behind it",
      "the impact: what it means for people or what happens next",
    ];
    const existing = (data.slides ?? []).slice(0, data.count);
    const { aiJsonOptional } = await import("./ai.server");
    const out = await aiJsonOptional<{ slides: Array<{ headline: string; explainer: string }> }>({
      name: "reel_slides",
      tier: "lite",
      temperature: 0.5,
      maxTokens: 700,
      system: [
        "You write the on-screen text for a short news video made of picture slides, for Mwenendo, an African business publication.",
        `Write exactly ${data.count} slides, in story order. Each slide makes ONE key point and no slide repeats another.`,
        "Each slide has: headline, a punchy story-specific hook of 3 to 5 words (6 maximum) in capitals that fits at most TWO lines, truthful, no clickbait, never starting with a question word; and explainer, ONE short plain sentence that fits at most two lines.",
        "Map Key Highlight 1 to slide 1, Key Highlight 2 to slide 2, and Key Highlight 3 to slide 3. Keep this story order: news, development, impact. Additional slides use further highlights then distinct supporting facts. Never skip or reorder a highlight because it overlaps the Picture Post headline: write a different slide title instead.",
        "The headline and the explainer do different jobs. The headline raises the point; the explainer pays it off with something the headline does not give: the figure, the name, the cause, the date or the consequence for people.",
        "Never repeat or paraphrase the headline in the explainer, and never build the headline from the opening words of the explainer. Apart from one necessary name, the two share no words.",
        "Use each assigned highlight as its slide explainer. If shortening is necessary, keep its complete key point, names, figures and meaning. Write a fresh title that adds a hook instead of copying the highlight. Never replace a highlight with an unrelated body point.",
        'Good: headline "KENYA\'S POWER BILL SHOCKER", explainer "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers."',
        'Bad: headline "EPRA ADDS KSH 4.56 PER UNIT", explainer "EPRA has added KSh 4.56 per unit to electricity bills." The explainer only says the headline again.',
        "Where the editor has already written a headline, the explainer must add to that headline, not restate it; where the editor has written an explainer, the headline must not reuse its words.",
        "Use only facts, names and figures found in the article. Keep every figure and currency exactly as the article gives it. Never invent, round up or speculate.",
        "British English. Simple words a reader understands at a glance. Active voice. No hype, no jargon, no em dash, no hashtags, no emojis.",
        "Where a slide already has text from the editor, keep the same key point for that slide and write only what is missing around it.",
      ].join("\n"),
      user: [
        `Article headline: ${title}`,
        `Picture Post headline: ${strap}`,
        excerpt ? `Key Highlights:\n${excerpt}` : "",
        body ? `Article:\n${body.slice(0, 5000)}` : "",
        "",
        ...Array.from({ length: data.count }, (_, i) => {
          const mine = existing[i];
          const kept = [
            mine?.headline?.trim() ? `editor's headline "${mine.headline.trim()}"` : "",
            mine?.explainer?.trim() ? `editor's explainer "${mine.explainer.trim()}"` : "",
          ]
            .filter(Boolean)
            .join(", ");
          return `Slide ${i + 1} is ${roles[i] ?? "another key point: a further fact, reaction or next step"}; assigned explainer: ${fromArticle[i]?.explainer || "use the corresponding highlight, or a distinct article fact if none exists"}${kept ? ` (${kept})` : ""}.`;
        }),
      ]
        .filter((line, i, all) => line !== "" || all[i - 1] !== "")
        .join("\n"),
      schema: {
        type: "object",
        properties: {
          slides: {
            type: "array",
            items: {
              type: "object",
              properties: { headline: { type: "string" }, explainer: { type: "string" } },
              required: ["headline", "explainer"],
              additionalProperties: false,
            },
          },
        },
        required: ["slides"],
        additionalProperties: false,
      },
    });
    if (!out?.slides?.length) {
      return {
        slides: fromArticle,
        source: "article" as const,
        message:
          "The AI tool is unavailable right now, so the script was written from the article instead.",
      };
    }
    // An AI line that breaks the rules is dropped for the article's own sentence.
    const slides = fromArticle.map((fallback, i) => acceptableSlide(out.slides[i]) ?? fallback);
    return { slides, source: "ai" as const, message: null as string | null };
  });
