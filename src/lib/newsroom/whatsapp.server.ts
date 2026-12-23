// Autonomous Newsroom — WhatsApp Distribution Layer.
//
//   Article published → WhatsApp package (headline + social lead + image +
//     link) → destinations (channel / group / community / broadcast / number)
//       → Meta WhatsApp Business Cloud API → per-destination status tracking
//
// Deliberately independent of the Publer pipeline: WhatsApp can be connected,
// paused or broken without affecting Facebook / X distribution, and vice versa.
// Server-only. Never throws into the newsroom pipeline.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { whapiCredentials, whapiSend } from "./whapi.server";
import { absolutePublicUrl, tagSocialLink } from "@/lib/social-url";
import {
  autopostConfig,
  buildSocialPackage,
  composeSocialText,
  composeDeliveryBody,
} from "./autopost.server";
import { DEFAULT_WHATSAPP, type NewsroomConfig, type WhatsAppConfig } from "./config";

const GRAPH_VERSION = "v21.0";

export function whatsappConfig(cfg: NewsroomConfig): WhatsAppConfig {
  return { ...DEFAULT_WHATSAPP, ...(cfg.whatsapp ?? {}) };
}

export type WhatsAppCredentials = {
  token: string;
  phoneNumberId: string;
};

/** Reads Cloud API credentials at call time (never at module scope). */
export function whatsappCredentials(): WhatsAppCredentials | null {
  const token = process.env["WHATSAPP_ACCESS_TOKEN"];
  const phoneNumberId = process.env["WHATSAPP_PHONE_NUMBER_ID"];
  if (!token || !phoneNumberId) return null;
  return { token, phoneNumberId };
}

/** True when the configured provider has usable credentials. */
export function whatsappProviderReady(cfg: NewsroomConfig): boolean {
  return whatsappConfig(cfg).provider === "whapi"
    ? whapiCredentials() !== null
    : whatsappCredentials() !== null;
}

/**
 * Makes sure the Mwenendo channel exists as a destination when WHAPI_CHANNEL_ID
 * is configured, so distribution works without manual setup.
 */
async function ensureDefaultDestination(): Promise<void> {
  const creds = whapiCredentials();
  if (!creds?.channelId) return;
  const { data: existing } = await firestoreAdmin
    .from("newsroom_whatsapp_destinations")
    .select("id")
    .eq("target", creds.channelId)
    .maybeSingle();
  if (existing) return;
  await firestoreAdmin.from("newsroom_whatsapp_destinations").insert({
    name: "Mwenendo Channel",
    kind: "channel",
    target: creds.channelId,
    enabled: true,
  } as never);
}

export type WhatsAppPackage = {
  headline: string;
  text: string;
  imageUrl: string | null;
  linkUrl: string;
};

/** Builds the WhatsApp-optimised package for a published article. */
export async function buildWhatsAppPackage(args: {
  cfg: NewsroomConfig;
  slug: string;
  headline: string;
  standfirst: string;
  bodyMd: string;
  category: string;
  coverUrl?: string | null;
  postId?: string;
}): Promise<WhatsAppPackage> {
  const wa = whatsappConfig(args.cfg);
  const ap = autopostConfig(args.cfg);
  const url = absolutePublicUrl(`/news/${args.slug}`);

  const pkg = await buildSocialPackage({
    headline: args.headline,
    standfirst: args.standfirst,
    bodyMd: args.bodyMd,
    category: args.category,
    url,
    ap,
    platforms: ["whatsapp"],
  });

  const imageQuery = firestoreAdmin.from("news_posts").select("image_type, image_credit");
  const { data: imageMetadata } = await (
    args.postId ? imageQuery.eq("id", args.postId) : imageQuery.eq("slug", args.slug)
  ).maybeSingle();
  const text = composeSocialText(
    "whatsapp",
    pkg,
    { headline: args.headline, standfirst: args.standfirst },
    ap,
    wa.include_link ? url : null,
    false,
    imageMetadata?.image_credit ?? null,
    null,
    imageMetadata?.image_type ?? null,
    wa.include_image ? "picture" : "link",
  );

  return {
    headline: args.headline,
    text,
    imageUrl: wa.include_image ? (args.coverUrl ?? null) : null,
    linkUrl: url,
  };
}

/** Queues one row per enabled WhatsApp destination. */
export async function enqueueWhatsApp(args: {
  cfg: NewsroomConfig;
  postId: string;
  leadId?: string | null;
  slug: string;
  headline: string;
  standfirst: string;
  bodyMd: string;
  category: string;
  coverUrl?: string | null;
}): Promise<{ queued: number; skipped?: string }> {
  const wa = whatsappConfig(args.cfg);
  if (!wa.enabled) return { queued: 0, skipped: "disabled" };
  if (wa.emergency_pause) return { queued: 0, skipped: "paused" };

  await ensureDefaultDestination();

  const { data: destinations } = await firestoreAdmin
    .from("newsroom_whatsapp_destinations")
    .select("id, name, kind, target, enabled")
    .eq("enabled", true);
  if (!destinations || destinations.length === 0) return { queued: 0, skipped: "no_destinations" };

  // No daily cap: WhatsApp sends as many posts per day as there are stories.
  const pkg = await buildWhatsAppPackage(args);
  const ap = autopostConfig(args.cfg);
  const controlMode = ap.control_mode ?? "auto";
  const approvalState =
    controlMode === "auto"
      ? "not_required"
      : controlMode === "manual"
        ? "pending"
        : ap.require_social_review !== true && ap.require_approval !== true
          ? "not_required"
          : "in_review";

  const rows = (destinations as any[]).map((d) => ({
    post_id: args.postId,
    lead_id: args.leadId ?? null,
    slug: args.slug,
    headline: args.headline.slice(0, 300),
    platform: "whatsapp",
    channel: "whatsapp",
    status: "pending",
    text: pkg.text,
    image_url: pkg.imageUrl,
    image_aspect: pkg.imageUrl ? "cover" : null,
    link_url: pkg.linkUrl,
    link_in_comment: false,
    comment_status: "none",
    destination_id: d.id,
    destination_label: `${d.name} · ${d.kind}`,
    control_mode: controlMode,
    approval_state: approvalState,
    paused: false,
  }));

  const { error } = await firestoreAdmin.from("newsroom_social_queue").insert(rows as never);
  if (error) return { queued: 0, skipped: error.message };
  return { queued: rows.length };
}

async function graphSend(
  creds: WhatsAppCredentials,
  payload: Record<string, unknown>,
): Promise<{ messageId: string | null }> {
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${creds.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
    },
  );
  const json: any = await res.json().catch(() => null);
  if (!res.ok) {
    const message = json?.error?.message ?? `WhatsApp API ${res.status}`;
    throw new Error(String(message).slice(0, 400));
  }
  return { messageId: json?.messages?.[0]?.id ?? null };
}

/**
 * Sends queued WhatsApp packages. Status flows
 * pending → sent → published (delivery accepted) or failed (with retry).
 */
export async function processWhatsAppQueue(
  cfg: NewsroomConfig,
  opts: { limit?: number } = {},
): Promise<Record<string, unknown>> {
  const wa = whatsappConfig(cfg);
  if (!wa.enabled) return { skipped: "disabled" };
  if (wa.emergency_pause) return { skipped: "paused" };

  const useWhapi = wa.provider === "whapi";
  const whapi = useWhapi ? whapiCredentials() : null;
  const metaCreds = useWhapi ? null : whatsappCredentials();
  if (useWhapi ? !whapi : !metaCreds) return { skipped: "not_configured" };

  const limit = opts.limit ?? 10;
  const { data: pending } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("*")
    .eq("channel", "whatsapp")
    .in("approval_state", ["approved", "not_required"])
    .eq("paused", false)
    .in("status", ["pending", "failed"])
    .lt("attempts", Math.max(1, wa.max_retries))
    .order("created_at", { ascending: true })
    .limit(limit);

  if (!pending || pending.length === 0) return { sent: 0, failed: 0 };
  {
    const { assistedReleaseAllowed } = await import("./operating-mode");
    const { data: st } = await firestoreAdmin
      .from("newsroom_settings")
      .select("config")
      .eq("id", "default")
      .maybeSingle();
    const { mergeConfig } = await import("./config");
    const cfg = mergeConfig((st as { config?: unknown } | null)?.config);
    const kept = (pending as any[]).filter((r) => assistedReleaseAllowed(cfg, r));
    if (!kept.length) return { sent: 0, failed: 0, held: pending.length };
    pending.splice(0, pending.length, ...(kept as never[]));
  }

  const { data: destinations } = await firestoreAdmin
    .from("newsroom_whatsapp_destinations")
    .select("id, name, kind, target, enabled");
  const byId = new Map((destinations ?? []).map((d: any) => [d.id, d]));

  let sent = 0;
  let failed = 0;

  for (const row of pending as any[]) {
    if (
      row.attempts > 0 &&
      row.updated_at &&
      Date.now() - Date.parse(row.updated_at) < Math.max(1, wa.retry_backoff_minutes) * 60_000
    ) {
      continue;
    }

    const dest = row.destination_id ? byId.get(row.destination_id) : null;
    if (!dest || !dest.enabled) {
      failed++;
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({
          status: "failed",
          attempts: row.attempts + 1,
          last_error: "WhatsApp destination is missing or disabled",
        } as never)
        .eq("id", row.id);
      continue;
    }

    // Data Cards: resolve the article short link when a matching published
    // article exists (the article may have been published after queueing).
    if (row.post_kind === "data" && !row.link_url && row.data_card_id) {
      try {
        const { resolveDataCardArticleLink } = await import("./data-card.server");
        const link = await resolveDataCardArticleLink(firestoreAdmin, row.data_card_id);
        if (link) {
          row.link_url = link.url;
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({ link_url: link.url, slug: link.slug, post_id: link.postId } as never)
            .eq("id", row.id);
        }
      } catch {
        // Best-effort: a standalone card still goes out.
      }
    }
    // Data Cards carry the article short link in the body when a matching
    // published article exists (WhatsApp has no first comment).
    const text =
      !row.post_kind || row.post_kind === "picture"
        ? composeDeliveryBody("whatsapp", String(row.text ?? ""), row.link_url, false, "picture")
        : (row.link_url && !String(row.text ?? "").includes(String(row.link_url))
            ? `${String(row.text ?? "").trim()}\n\nFull story: ${String(row.link_url)}`
            : String(row.text ?? "")
          ).replace(/https?:\/\/(?:www\.)?mwenendo\.(?:news|today)\/[^\s)]*/gi, (m) =>
            tagSocialLink(m, "whatsapp"),
          );
    try {
      const { messageId } = whapi
        ? await whapiSend(whapi, {
            target: String(dest.target),
            text,
            imageUrl: row.image_url ?? null,
          })
        : await graphSend(
            metaCreds!,
            row.image_url
              ? {
                  to: dest.target,
                  type: "image",
                  image: { link: row.image_url, caption: text.slice(0, 1024) },
                }
              : {
                  to: dest.target,
                  type: "text",
                  text: { preview_url: true, body: text.slice(0, 4096) },
                },
          );
      sent++;
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({
          status: "published",
          attempts: row.attempts + 1,
          last_error: null,
          sent_at: new Date().toISOString(),
          published_at: new Date().toISOString(),
          external_message_id: messageId,
        } as never)
        .eq("id", row.id);
      await firestoreAdmin
        .from("newsroom_whatsapp_destinations")
        .update({ last_sent_at: new Date().toISOString(), last_error: null } as never)
        .eq("id", dest.id);
    } catch (e) {
      failed++;
      const msg = e instanceof Error ? e.message : "WhatsApp send failed";
      const exhausted = row.attempts + 1 >= Math.max(1, wa.max_retries);
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({
          status: "failed",
          attempts: row.attempts + 1,
          last_error: exhausted ? `Gave up after ${row.attempts + 1} attempts: ${msg}` : msg,
        } as never)
        .eq("id", row.id);
      await firestoreAdmin
        .from("newsroom_whatsapp_destinations")
        .update({ last_error: msg.slice(0, 500) } as never)
        .eq("id", dest.id);
    }
  }

  return { sent, failed };
}
