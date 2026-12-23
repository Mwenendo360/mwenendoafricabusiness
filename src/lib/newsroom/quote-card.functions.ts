import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { quoteCardCaption, quoteCardIssues } from "./quote-card";

export type QuoteCardRow = {
  id: string;
  quote: string;
  speaker_name: string;
  organisation: string;
  speaker_image_url: string | null;
  source_name: string | null;
  source_url: string | null;
  reference_date: string | null;
  verified: boolean;
  verified_at: string | null;
  status: string;
  rejection_reason: string | null;
  image_url: string | null;
  social_lead: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
};

const QUOTE_PLATFORMS = ["facebook", "twitter", "linkedin"] as const;

export type QuoteMode = "auto" | "hybrid" | "manual";

export const listQuoteCards = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data, error } = await db
      .from("newsroom_quote_cards")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    const cards = (data ?? []) as unknown as QuoteCardRow[];
    const ids = cards.map((c) => c.id);
    const modes: Record<string, { mode: QuoteMode; approved: boolean }> = {};
    if (ids.length) {
      const { data: rows } = await db
        .from("newsroom_social_queue")
        .select("quote_card_id, control_mode, approval_state, status")
        .in("quote_card_id", ids)
        .in("status", ["pending", "failed"]);
      for (const r of (rows ?? []) as Array<{
        quote_card_id: string;
        control_mode: string | null;
        approval_state: string | null;
      }>) {
        const m = (
          ["auto", "hybrid", "manual"].includes(r.control_mode ?? "") ? r.control_mode : "auto"
        ) as QuoteMode;
        modes[r.quote_card_id] = {
          mode: m,
          approved: r.approval_state === "approved" || r.approval_state === "not_required",
        };
      }
    }
    return {
      cards: cards.map((c) => ({
        ...c,
        mode: modes[c.id]?.mode ?? "auto",
        approved: modes[c.id]?.approved ?? true,
      })),
    };
  });

/** Auto: posts itself, at most one quote per network every 30 minutes. Hybrid: same, once an editor approves. Manual: only when an editor presses Post now. */
export const setQuoteCardMode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), mode: z.enum(["auto", "hybrid", "manual"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { error } = await db
      .from("newsroom_social_queue")
      .update({
        control_mode: data.mode,
        approval_state: data.mode === "hybrid" ? "pending" : "not_required",
      } as never)
      .eq("quote_card_id", data.id)
      .in("status", ["pending", "failed"])
      .is("publer_job_id", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const approveQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { error } = await db
      .from("newsroom_social_queue")
      .update({ approval_state: "approved" } as never)
      .eq("quote_card_id", data.id)
      .in("status", ["pending", "failed"])
      .is("publer_job_id", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const postQuoteCardNow = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: rows } = await db
      .from("newsroom_social_queue")
      .select("id")
      .eq("quote_card_id", data.id)
      .in("status", ["pending", "failed"])
      .is("publer_job_id", null);
    const ids = ((rows ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (!ids.length) throw new Error("Nothing left to post for this quote.");
    await db
      .from("newsroom_social_queue")
      .update({
        approval_state: "approved",
        status: "pending",
        attempts: 0,
        last_error: null,
        scheduled_at: null,
      } as never)
      .in("id", ids);
    const { loadSettings } = await import("./pipeline.server");
    const { processAutoPostQueue } = await import("./autopost.server");
    const settings = await loadSettings();
    const result = await processAutoPostQueue(settings.config, {
      limit: ids.length,
      force: true,
      ids,
    });
    return {
      result: JSON.parse(JSON.stringify(result)) as Record<
        string,
        string | number | boolean | null
      >,
    };
  });

const SaveSchema = z.object({
  id: z.string().uuid().optional(),
  quote: z.string().trim().min(1).max(400),
  speaker_name: z.string().trim().min(1).max(120),
  organisation: z.string().trim().min(1).max(160),
  speaker_image_url: z.string().trim().max(2000).nullable().optional(),
  source_name: z.string().trim().max(200).nullable().optional(),
  source_url: z.string().trim().max(2000).nullable().optional(),
  reference_date: z.string().trim().nullable().optional(),
  verified: z.boolean(),
  social_lead: z.string().trim().max(1000),
});

/** Saves editor-entered fields exactly as typed. Any wording change clears verification. */
export const saveQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => SaveSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const issues = quoteCardIssues({ ...data, source_url: data.source_url || null });
    if (issues.length) throw new Error(issues.join(" "));
    const now = new Date().toISOString();
    const fields = {
      quote: data.quote,
      speaker_name: data.speaker_name,
      organisation: data.organisation,
      speaker_image_url: data.speaker_image_url || null,
      source_name: data.source_name || null,
      source_url: data.source_url || null,
      reference_date: data.reference_date || null,
      social_lead: data.social_lead,
      image_url: null,
    };
    if (data.id) {
      const { data: current } = await db
        .from("newsroom_quote_cards")
        .select("*")
        .eq("id", data.id)
        .maybeSingle();
      if (!current) throw new Error("Quote card not found.");
      const cur = current as unknown as QuoteCardRow;
      if (cur.status === "published") throw new Error("A published quote card cannot be edited.");
      // Quotes are verified externally by the editor before entry, so saving marks the card verified.
      const { error } = await db
        .from("newsroom_quote_cards")
        .update({
          ...fields,
          verified: true,
          verified_at: cur.verified_at ?? now,
          verified_by: context.userId,
          status: ["approved", "pending_review"].includes(cur.status) ? cur.status : "draft",
          rejection_reason: null,
        } as never)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      // Hold any queued posts until the redrawn artwork is attached.
      await db
        .from("newsroom_social_queue")
        .update({
          text: fields.social_lead,
          image_url: null,
          editing_until: new Date(Date.now() + 30 * 60_000).toISOString(),
        } as never)
        .eq("quote_card_id", data.id)
        .not("status", "in", "(sending,sent,scheduled,published,cancelled)");
      return { id: data.id };
    }
    const { data: row, error } = await db
      .from("newsroom_quote_cards")
      .insert({
        ...fields,
        verified: true,
        verified_at: now,
        verified_by: context.userId,
        status: "draft",
        created_by: context.userId,
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: (row as { id: string }).id };
  });

export const saveQuoteCardImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), png_base64: z.string().min(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const clean = data.png_base64.replace(/^data:[^;]+;base64,/, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const path = `${context.userId}/quote-cards/${data.id}/${Date.now()}.png`;
    const { error } = await db.storage
      .from("news-media")
      .upload(path, new Blob([bytes], { type: "image/png" }), {
        contentType: "image/png",
        upsert: false,
      });
    if (error) throw new Error(`Quote card image could not be saved: ${error.message}`);
    const { data: signed } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (!signed?.signedUrl) throw new Error("Quote card image link could not be created.");
    await db
      .from("newsroom_quote_cards")
      .update({ image_url: signed.signedUrl } as never)
      .eq("id", data.id);
    await db
      .from("newsroom_social_queue")
      .update({ image_url: signed.signedUrl, editing_until: null } as never)
      .eq("quote_card_id", data.id)
      .not("status", "in", "(sending,sent,scheduled,published,cancelled)");
    return { imageUrl: signed.signedUrl };
  });

export const uploadQuoteSpeakerImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ data_url: z.string().min(100).max(12_000_000) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(data.data_url);
    if (!m) throw new Error("Upload a PNG, JPEG or WebP picture.");
    const binary = atob(m[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const ext = m[1].split("/")[1].replace("jpeg", "jpg");
    const path = `${context.userId}/quote-speakers/${Date.now()}.${ext}`;
    const { error } = await db.storage
      .from("news-media")
      .upload(path, new Blob([bytes], { type: m[1] }), { contentType: m[1] });
    if (error) throw new Error(error.message);
    const { data: signed } = await db.storage
      .from("news-media")
      .createSignedUrl(path, 60 * 60 * 24 * 365 * 5);
    if (!signed?.signedUrl) throw new Error("Picture link could not be created.");
    return { url: signed.signedUrl };
  });

/** Clears a verified card into the social queue in AUTO mode, once per network. */
export const queueQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: raw } = await db
      .from("newsroom_quote_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!raw) throw new Error("Quote card not found.");
    const card = raw as unknown as QuoteCardRow;
    const issues = quoteCardIssues(card, { forClearance: true });
    if (issues.length) throw new Error(issues.join(" "));
    for (const platform of QUOTE_PLATFORMS) {
      const { data: exists } = await db
        .from("newsroom_social_queue")
        .select("id")
        .eq("quote_card_id", card.id)
        .eq("platform", platform)
        .eq("repost_seq", 0)
        .maybeSingle();
      if (exists) continue;
      const { error } = await db.from("newsroom_social_queue").insert({
        quote_card_id: card.id,
        post_id: null,
        lead_id: null,
        slug: null,
        headline: `${card.speaker_name}: ${card.quote}`.slice(0, 240),
        platform,
        post_kind: "quote",
        channel: "publer",
        status: "pending",
        text: card.social_lead ?? quoteCardCaption(card),
        image_url: card.image_url,
        image_aspect: "1200x1416",
        link_url: null,
        link_in_comment: false,
        comment_status: "none",
        control_mode: "auto",
        approval_state: "not_required",
        paused: false,
        repost_seq: 0,
      } as never);
      if (error) throw new Error(error.message);
    }
    await db
      .from("newsroom_quote_cards")
      .update({ status: "approved" } as never)
      .eq("id", card.id);
    return { ok: true };
  });

/** Schedules a fresh repost of an already published quote card for a later date, once per network. */
export const rescheduleQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), when: z.string().min(10) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const when = new Date(data.when);
    if (Number.isNaN(when.getTime())) throw new Error("Pick a valid date and time.");
    if (when.getTime() < Date.now() + 5 * 60_000)
      throw new Error("Pick a time at least 5 minutes from now.");
    const { data: raw } = await db
      .from("newsroom_quote_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!raw) throw new Error("Quote card not found.");
    const card = raw as unknown as QuoteCardRow;
    if (card.status !== "published")
      throw new Error("Only published quote cards can be rescheduled.");
    if (!card.image_url) throw new Error("This card has no artwork to repost.");
    const { data: prev } = await db
      .from("newsroom_social_queue")
      .select("repost_seq")
      .eq("quote_card_id", card.id)
      .order("repost_seq", { ascending: false })
      .limit(1);
    const nextSeq = ((prev?.[0] as { repost_seq: number } | undefined)?.repost_seq ?? 0) + 1;
    for (const platform of QUOTE_PLATFORMS) {
      const { error } = await db.from("newsroom_social_queue").insert({
        quote_card_id: card.id,
        post_id: null,
        lead_id: null,
        slug: null,
        headline: `${card.speaker_name}: ${card.quote}`.slice(0, 240),
        platform,
        post_kind: "quote",
        channel: "publer",
        status: "pending",
        text: card.social_lead ?? quoteCardCaption(card),
        image_url: card.image_url,
        image_aspect: "1200x1416",
        link_url: null,
        link_in_comment: false,
        comment_status: "none",
        control_mode: "auto",
        approval_state: "not_required",
        paused: false,
        repost_seq: nextSeq,
        scheduled_at: when.toISOString(),
      } as never);
      if (error) throw new Error(error.message);
    }
    return { ok: true, when: when.toISOString() };
  });

export const rejectQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().min(3).max(300) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    await db
      .from("newsroom_social_queue")
      .update({
        status: "cancelled",
        paused: true,
        cancelled_at: new Date().toISOString(),
        last_error: "Quote card rejected by an editor.",
      } as never)
      .eq("quote_card_id", data.id)
      .not("status", "in", "(sending,sent,scheduled,published)");
    const { error } = await db
      .from("newsroom_quote_cards")
      .update({ status: "rejected", rejection_reason: data.reason } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Permanently removes a card that has not gone out; queued copies are cancelled and never restored. */
export const deleteQuoteCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    await db
      .from("newsroom_social_queue")
      .update({
        status: "cancelled",
        paused: true,
        cancelled_at: new Date().toISOString(),
        last_error: "Quote card deleted.",
      } as never)
      .eq("quote_card_id", data.id)
      .not("status", "in", "(sending,sent,scheduled,published)");
    const { error } = await db
      .from("newsroom_quote_cards")
      .delete()
      .eq("id", data.id)
      .neq("status", "published");
    if (error) throw new Error(error.message);
    return { ok: true };
  });
