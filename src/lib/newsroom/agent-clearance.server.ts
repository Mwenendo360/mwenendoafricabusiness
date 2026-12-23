import { PAID_IMAGE_EDITOR_ONLY } from "./agent-image-spec";
import { isCurrentComposedCard } from "./card-canvas";
// Agent clearance desk: the connected Mwenendo Media agent reviews Picture
// Posts and Data Cards waiting for clearance, polishes the copy, makes sure a
// relevant picture is attached and clears items that pass every house check.
//
// The agent only acts while social publishing is in AUTOMATIC mode. In hybrid
// or manual mode it stands down and the desk clears items by hand. A queued
// post an editor has switched to manual, or whose fields an editor has locked,
// is always left alone.

import type { FirestoreDbClient } from "@/lib/firebase/db.server";
import { mergeConfig } from "./config";
import { checkPicturePost, isDefaultPlaceholderImage } from "./picture-checklist";

type Db = FirestoreDbClient;

export const AGENT_STANDING_DOWN =
  "Social publishing is not in automatic mode, so the agent stands down: the desk clears Picture Posts and Data Cards by hand. Do not review or clear anything until the mode is automatic again.";

/** True only when the newsroom's social publishing mode is automatic. */
export async function agentClearanceActive(db: Db): Promise<{ active: boolean; mode: string }> {
  const { data } = await db
    .from("newsroom_settings")
    .select("config")
    .eq("id", "default")
    .maybeSingle();
  const cfg = mergeConfig((data as { config?: unknown } | null)?.config);
  const mode = cfg.autopost.control_mode;
  // Assisted mode: only a human editor may clear social posts.
  if (cfg.operating_mode === "assisted") return { active: false, mode: "assisted" };
  return { active: mode === "auto", mode };
}

const PICTURE_OPEN = ["pending", "scheduled", "failed"];

type QueueRow = {
  id: string;
  post_id: string | null;
  headline: string | null;
  platform: string;
  status: string;
  text: string | null;
  image_url: string | null;
  image_text: string | null;
  card_spec: Record<string, unknown> | null;
  control_mode: string | null;
  locked_fields: string[] | null;
  approval_state: string | null;
  slug: string | null;
};

function pictureChecklist(
  row: QueueRow,
  text?: string | null,
  strap?: string | null,
  photo?: string | null,
) {
  const photoUrl = photo ?? (row.card_spec?.photoUrl as string | null | undefined) ?? null;
  return checkPicturePost({
    imageUrl: photo ?? row.image_url,
    imageText: strap ?? row.image_text,
    headline: row.headline,
    text: text ?? row.text,
    photoUrl,
    hasPhoto: Boolean(photoUrl) && !isDefaultPlaceholderImage(photoUrl),
  });
}

export async function listClearanceQueue(db: Db, limit: number) {
  const gate = await agentClearanceActive(db);
  if (!gate.active)
    return { ...gate, message: AGENT_STANDING_DOWN, picture_posts: [], data_cards: [] };

  const { data: rows } = await db
    .from("newsroom_social_queue")
    .select(
      "id, post_id, headline, platform, status, text, image_url, image_text, card_spec, control_mode, locked_fields, approval_state, slug",
    )
    .eq("post_kind", "picture")
    .eq("approval_state", "pending")
    .in("status", PICTURE_OPEN)
    .order("created_at", { ascending: true })
    .limit(200);

  const groups = new Map<string, QueueRow[]>();
  for (const r of (rows ?? []) as QueueRow[]) {
    if (r.control_mode === "manual") continue;
    const key = r.post_id ?? r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const picture_posts = [...groups.values()].slice(0, limit).map((g) => {
    const lead = g[0]!;
    const check = pictureChecklist(lead);
    return {
      queue_id: lead.id,
      article_id: lead.post_id,
      slug: lead.slug,
      headline: lead.headline,
      strap: lead.image_text,
      photo_url: (lead.card_spec?.photoUrl as string | null | undefined) ?? null,
      captions: g.map((r) => ({ platform: r.platform, text: r.text })),
      checks_passing: check.pass,
      failing: check.checks.filter((c) => !c.pass).map((c) => c.reason ?? c.label),
      editor_locked: [...new Set(g.flatMap((r) => r.locked_fields ?? []))],
    };
  });

  const { data: cards } = await db
    .from("newsroom_data_cards")
    .select(
      "id, headline, primary_value, primary_unit, period_label, comparison_value, comparison_label, explanation, geography, source_name, source_url, social_lead, photo_url, status",
    )
    .in("status", ["draft", "ready", "revision", "generated"])
    .order("created_at", { ascending: true })
    .limit(limit);

  return {
    ...gate,
    message:
      "Social publishing is automatic: review every item, polish the strap and social lead, make sure a relevant, good-quality picture is attached, then clear it.",
    picture_posts,
    data_cards: cards ?? [],
  };
}

export const NO_RECYCLE_MESSAGE =
  "Picture posts never recycle images: this picture is already used by another story. Ask an editor to attach a fresh picture for this story; paid generation is editor-only.";

/** True when the picture already belongs to another story or picture post. */
export async function pictureAlreadyUsed(
  db: Db,
  url: string,
  postId: string | null,
): Promise<boolean> {
  const { data: posts } = await db
    .from("news_posts")
    .select("id")
    .eq("cover_image_url", url)
    .limit(5);
  if ((posts ?? []).some((p: { id: string }) => p.id !== postId)) return true;
  const { data: rows } = await db
    .from("newsroom_social_queue")
    .select("post_id")
    .eq("post_kind", "picture")
    .contains("card_spec", { photoUrl: url })
    .limit(5);
  return (rows ?? []).some((r: { post_id: string | null }) => r.post_id !== postId);
}

async function imageLoads(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
    const type = res.headers.get("content-type") ?? "";
    return res.ok && type.startsWith("image/");
  } catch {
    return false;
  }
}

/** Archives supplied pictures without spending on generation. */
async function resolvePhoto(args: {
  suppliedUrl?: string | null;
}): Promise<{ url: string | null; note: string }> {
  if (args.suppliedUrl) {
    if (isDefaultPlaceholderImage(args.suppliedUrl))
      return { url: null, note: "The Mwenendo placeholder card is not a story photograph." };
    const { checkImage } = await import("./image-check.server");
    const chk = await checkImage(args.suppliedUrl);
    if (!chk.ok)
      return { url: null, note: `The picture you supplied could not be used (${chk.reason}).` };
    if (chk.own)
      return {
        url: args.suppliedUrl,
        note: "Supplied picture already stored in Mwenendo storage.",
      };
    const { archiveExternalImage } = await import("./visual-assets.server");
    const kept = await archiveExternalImage({
      url: args.suppliedUrl,
      ref: {},
      purpose: "picture-post",
      source: "agent",
    });
    return { url: kept, note: "Supplied picture stored permanently." };
  }
  return { url: null, note: PAID_IMAGE_EDITOR_ONLY };
}

export async function reviewPicturePost(
  db: Db,
  ownerId: string,
  input: {
    queue_id: string;
    strap?: string | null;
    captions?: Record<string, string> | null;
    image_url?: string | null;
    generate_image?: boolean;
    image_direction?: string | null;
    image_relevant: boolean;
    image_quality_ok: boolean;
    review_note: string;
  },
) {
  if (input.generate_image) return { ok: false, cleared: false, message: PAID_IMAGE_EDITOR_ONLY };
  const gate = await agentClearanceActive(db);
  if (!gate.active) return { ok: false, cleared: false, message: AGENT_STANDING_DOWN };

  const { data: first } = await db
    .from("newsroom_social_queue")
    .select("id, post_id")
    .eq("id", input.queue_id)
    .maybeSingle();
  if (!first) return { ok: false, cleared: false, message: "No picture post with that queue_id." };
  const postId = (first as { post_id: string | null }).post_id;
  const { data: rowsRaw } = await (postId
    ? db
        .from("newsroom_social_queue")
        .select("*")
        .eq("post_id", postId)
        .eq("post_kind", "picture")
        .eq("approval_state", "pending")
        .in("status", PICTURE_OPEN)
    : db
        .from("newsroom_social_queue")
        .select("*")
        .eq("id", input.queue_id)
        .eq("approval_state", "pending"));
  const rows = ((rowsRaw ?? []) as QueueRow[]).filter((r) => r.control_mode !== "manual");
  if (!rows.length)
    return {
      ok: false,
      cleared: false,
      message:
        "Nothing on this post is waiting for clearance, or an editor has taken it into manual control.",
    };

  const locked = new Set(rows.flatMap((r) => r.locked_fields ?? []));
  const strap = input.strap?.trim() || null;
  if (strap && locked.has("image_text"))
    return {
      ok: false,
      cleared: false,
      message: "An editor has locked the strap on this post. Leave it to the desk.",
    };
  if (input.captions && locked.has("text"))
    return {
      ok: false,
      cleared: false,
      message: "An editor has locked the social lead on this post. Leave it to the desk.",
    };

  const lead = rows[0]!;
  const currentPhoto = (lead.card_spec?.photoUrl as string | null | undefined) ?? null;
  let photo = currentPhoto;
  let photoNote = "";
  if (input.image_url) {
    if (locked.has("image_url") || locked.has("card_spec"))
      return {
        ok: false,
        cleared: false,
        message: "An editor has locked the picture on this post. Leave it to the desk.",
      };
    if (input.image_url && (await pictureAlreadyUsed(db, input.image_url, postId))) {
      return { ok: false, cleared: false, message: `Not cleared. ${NO_RECYCLE_MESSAGE}` };
    }
    const resolved = await resolvePhoto({
      suppliedUrl: input.image_url,
    });
    photoNote = resolved.note;
    if (!resolved.url)
      return {
        ok: false,
        cleared: false,
        message: `Not cleared. ${resolved.note} Search the image library or supply a working picture, then review again.`,
      };
    photo = resolved.url;
  }

  if (!photo || (await pictureAlreadyUsed(db, photo, postId))) {
    return { ok: false, cleared: false, message: `Not cleared. ${NO_RECYCLE_MESSAGE}` };
  }

  const photoChanged = photo !== currentPhoto;
  const strapChanged = Boolean(strap && strap !== lead.image_text);
  const now = new Date().toISOString();

  // Check every platform's caption before touching anything.
  for (const r of rows) {
    const caption = input.captions?.[r.platform] ?? r.text;
    const check = pictureChecklist(r, caption, strap, photo);
    if (!check.pass) {
      return {
        ok: false,
        cleared: false,
        message: `Not cleared (${r.platform}): ${check.summary}`,
        failing: check.checks.filter((c) => !c.pass).map((c) => c.reason ?? c.label),
      };
    }
  }
  // A picture made or supplied in this call has not been seen by the agent yet:
  // save it, never clear, and hand it back so the agent can judge it first.
  const needsLook = photoChanged;
  const passesJudgement =
    !needsLook &&
    input.image_relevant &&
    input.image_quality_ok &&
    Boolean(photo) &&
    !isDefaultPlaceholderImage(photo);

  for (const r of rows) {
    const patch: Record<string, unknown> = { updated_at: now, last_error: null };
    if (input.captions?.[r.platform])
      patch.text = input.captions[r.platform]!.replace(/[—–]/g, ",").trim();
    if (strapChanged || photoChanged) {
      patch.image_text = strap ?? r.image_text;
      // The newsroom redraws the card from the template; hold the post until then.
      patch.card_spec = {
        ...(r.card_spec ?? {}),
        ...(strap ? { headline: strap, headlineLines: [] } : {}),
        photoUrl: photo,
        composed: false,
      };
      patch.image_url = null;
      // Short fallback hold; released the moment the card is redrawn.
      patch.editing_until = new Date(Date.now() + 5 * 60_000).toISOString();
    }
    if (passesJudgement) {
      patch.approval_state = "approved";
      patch.control_mode = "auto";
      patch.paused = false;
      patch.status = "pending";
      patch.cancelled_at = null;
      patch.scheduled_at = null;
      patch.attempts = 0;
    }
    const { error } = await db
      .from("newsroom_social_queue")
      .update(patch as never)
      .eq("id", r.id);
    if (error)
      return { ok: false, cleared: false, message: `Could not update the post: ${error.message}` };
  }

  if (needsLook) {
    return {
      ok: true,
      cleared: false,
      awaiting_image_review: true,
      photo_url: photo,
      message:
        `${photoNote} New picture saved but NOT cleared. Look at the picture attached below, then call review_picture_post again (without generate_image or image_url) with image_relevant and image_quality_ok set to your honest judgement.`
          .replace(/\s+/g, " ")
          .trim(),
    };
  }
  if (!passesJudgement) {
    return {
      ok: true,
      cleared: false,
      photo_url: photo,
      message:
        `Copy saved but not cleared: the picture is not confirmed relevant and of good quality. ${input.review_note}`.trim(),
    };
  }
  return {
    ok: true,
    cleared: true,
    platforms: rows.map((r) => r.platform),
    message:
      `Cleared for publication. ${photoNote} ${strapChanged || photoChanged ? "The card artwork is redrawn in the newsroom before it goes out." : ""} It goes live at the set spacing.`
        .replace(/\s+/g, " ")
        .trim(),
  };
}

export async function reviewDataCard(
  db: Db,
  input: {
    card_id: string;
    social_lead?: string | null;
    image_url?: string | null;
    image_relevant: boolean;
    image_quality_ok: boolean;
    platforms: string[];
    review_note: string;
  },
) {
  const gate = await agentClearanceActive(db);
  if (!gate.active) return { ok: false, cleared: false, message: AGENT_STANDING_DOWN };

  const { data: card } = await db
    .from("newsroom_data_cards")
    .select("id, status, photo_url, social_lead")
    .eq("id", input.card_id)
    .maybeSingle();
  if (!card) return { ok: false, cleared: false, message: "No Data Card with that id." };
  const c = card as { status: string; photo_url: string | null };
  if (["pending_review", "approved", "scheduled", "published", "rejected"].includes(c.status)) {
    return {
      ok: false,
      cleared: false,
      message: `This card is already ${c.status.replace("_", " ")}; nothing to clear.`,
    };
  }

  const patch: Record<string, unknown> = {};
  if (input.social_lead?.trim())
    patch.social_lead = input.social_lead
      .replace(/[—–]/g, ",")
      .replace(/[ \t]+/g, " ")
      .trim();
  let photo = c.photo_url;
  if (input.image_url) {
    const resolved = await resolvePhoto({ suppliedUrl: input.image_url });
    if (!resolved.url)
      return { ok: false, cleared: false, message: `Not cleared. ${resolved.note}` };
    photo = resolved.url;
    patch.photo_url = photo;
    // Redraw the card with the new background in the newsroom.
    patch.image_url = null;
    patch.generated_at = null;
  }
  if (Object.keys(patch).length) {
    const { error } = await db
      .from("newsroom_data_cards")
      .update(patch as never)
      .eq("id", input.card_id);
    if (error)
      return { ok: false, cleared: false, message: `Could not update the card: ${error.message}` };
  }
  if (
    !photo ||
    isDefaultPlaceholderImage(photo) ||
    !input.image_relevant ||
    !input.image_quality_ok
  ) {
    return {
      ok: true,
      cleared: false,
      message:
        "Saved but not cleared: the background picture is missing or not confirmed relevant and of good quality.",
    };
  }
  const { queueDataCardRows } = await import("./data-card-queue.server");
  try {
    await queueDataCardRows(db, { id: input.card_id, platforms: input.platforms });
  } catch (e) {
    return { ok: false, cleared: false, message: `Not cleared: ${(e as Error).message}` };
  }
  return {
    ok: true,
    cleared: true,
    message: "Data Card cleared for publication; it goes live at the set spacing.",
  };
}

/**
 * Zero-delay safeguard for AUTOMATIC mode. Runs on the every-minute newsroom
 * tick: a Picture Post whose every platform already passes all house checks,
 * carries a real story photograph and a drawn card, and has no editor locks,
 * is cleared once it has waited a short grace period for the agent. Anything
 * failing a check stays in Waiting Clearance for the agent or the desk.
 */
export async function autoClearPassingPicturePosts(db: Db, graceMinutes = 2) {
  const gate = await agentClearanceActive(db);
  if (!gate.active) return { active: false, cleared: 0 };
  const before = new Date(Date.now() - graceMinutes * 60_000).toISOString();
  const { data } = await db
    .from("newsroom_social_queue")
    .select(
      "id, post_id, headline, platform, status, text, image_url, image_text, card_spec, control_mode, locked_fields, approval_state, slug, paused",
    )
    .eq("post_kind", "picture")
    .eq("approval_state", "pending")
    .in("status", ["pending", "scheduled"])
    .lt("created_at", before)
    .order("created_at", { ascending: true })
    .limit(150);
  const groups = new Map<string, Array<QueueRow & { paused: boolean | null }>>();
  for (const r of (data ?? []) as Array<QueueRow & { paused: boolean | null }>) {
    const key = r.post_id ?? r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let cleared = 0;
  const now = new Date().toISOString();
  for (const rows of groups.values()) {
    const ok = rows.every((r) => {
      if (r.control_mode === "manual" || r.paused) return false;
      if ((r.locked_fields ?? []).length) return false;
      if (!r.image_url || !isCurrentComposedCard(r.card_spec)) return false;
      return pictureChecklist(r).pass;
    });
    if (!ok) continue;
    const photo = (rows[0]!.card_spec?.photoUrl as string | null | undefined) ?? null;
    if (!photo || (await pictureAlreadyUsed(db, photo, rows[0]!.post_id ?? null))) continue;
    const { error } = await db
      .from("newsroom_social_queue")
      .update({
        approval_state: "approved",
        status: "pending",
        scheduled_at: null,
        attempts: 0,
        last_error: null,
        updated_at: now,
      } as never)
      .in(
        "id",
        rows.map((r) => r.id),
      )
      .eq("approval_state", "pending");
    if (!error) cleared += rows.length;
  }
  return { active: true, cleared };
}

const PHOTO_SEARCH_STOPWORDS = new Set(
  "the a an and or of in on at to for from with by as is are was were be has have had its it this that after before over under into amid new says said will could may plans plan kenya kenyan africa african billion million".split(
    " ",
  ),
);

function headlineTopicTerms(text: string): Set<string> {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !PHOTO_SEARCH_STOPWORDS.has(w)),
  );
}

function isRelevantLibraryMatch(headline: string, candidateHeadline: string): boolean {
  const a = headlineTopicTerms(headline);
  const b = headlineTopicTerms(candidateHeadline);
  let shared = 0;
  for (const term of a) {
    if (!b.has(term)) continue;
    shared += 1;
    if (term.length >= 7 || shared >= 2) return true;
  }
  return false;
}

function isUsableRasterUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  if (isDefaultPlaceholderImage(url)) return false;
  if (/\.svg(?:$|\?)/i.test(url)) return false;
  return true;
}

/** Resolve missing photo via: (1) gallery / article asset -> (2) Gemini generation -> (3) manual fallback note. */
async function resolveAutonomousPhoto(
  db: Db,
  lead: {
    id: string;
    post_id: string | null;
    user_id: string | null;
    headline: string | null;
    image_text: string | null;
  },
): Promise<{ url: string | null; note: string }> {
  const headline = (lead.headline || lead.image_text || "").trim();
  let standfirst: string | null = null;
  let topic: string | null = null;

  // 1a. Check existing non-SVG article source photo or clean cover attached to this post.
  if (lead.post_id) {
    const { data: postRow } = await db
      .from("news_posts")
      .select("cover_image_url, excerpt, category")
      .eq("id", lead.post_id)
      .maybeSingle();
    const post = postRow as {
      cover_image_url?: string | null;
      excerpt?: string | null;
      category?: string | null;
    } | null;
    standfirst = post?.excerpt ?? null;
    topic = post?.category ?? null;
    if (
      isUsableRasterUrl(post?.cover_image_url) &&
      !(await pictureAlreadyUsed(db, post.cover_image_url, lead.post_id))
    ) {
      return {
        url: post.cover_image_url,
        note: "Attached clean article photograph from story record.",
      };
    }
    const { data: assetRows } = await db
      .from("newsroom_visual_assets")
      .select("asset_url, retired")
      .eq("article_id", lead.post_id)
      .eq("purpose", "source-photo")
      .order("created_at", { ascending: false })
      .limit(5);
    for (const a of (assetRows ?? []) as Array<{
      asset_url?: string | null;
      retired?: boolean | null;
    }>) {
      if (a.retired) continue;
      if (
        isUsableRasterUrl(a.asset_url) &&
        !(await pictureAlreadyUsed(db, a.asset_url, lead.post_id))
      ) {
        return {
          url: a.asset_url,
          note: "Reused existing clean source photograph for this article.",
        };
      }
    }
  }

  // 1b. Search Mwenendo gallery (retired assets are excluded inside searchImageLibrary).
  if (headline) {
    const { searchImageLibrary, noteReuse } = await import("./visual-assets.server");
    const words = headline
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .split(/\s+/)
      .filter(Boolean);
    const proper = words.filter(
      (w, i) =>
        i > 0 && /^\p{Lu}/u.test(w) && w.length > 3 && !PHOTO_SEARCH_STOPWORDS.has(w.toLowerCase()),
    );
    const others = words.filter(
      (w) => w.length > 4 && !PHOTO_SEARCH_STOPWORDS.has(w.toLowerCase()),
    );
    const terms = [...new Set([...proper, ...others])].slice(0, 5);
    for (const term of terms) {
      const matches = await searchImageLibrary(term, 6);
      for (const m of matches) {
        if (!m.reusable || m.story_id === lead.post_id) continue;
        if (!isUsableRasterUrl(m.asset_url)) continue;
        if (!isRelevantLibraryMatch(headline, m.headline)) continue;
        if (await pictureAlreadyUsed(db, m.asset_url, lead.post_id ?? null)) continue;
        const { data: assetData } = await db
          .from("newsroom_visual_assets")
          .select("id")
          .eq("asset_url", m.asset_url)
          .limit(1);
        const assetId = (assetData?.[0] as { id?: string } | undefined)?.id;
        if (assetId) await noteReuse(assetId);
        return { url: m.asset_url, note: "Selected relevant image from Mwenendo gallery." };
      }
    }
  }

  // 2. In-app Gemini generation fallback.
  try {
    const { hasGeminiApiKey } = await import("@/lib/gemini/server");
    if (!hasGeminiApiKey()) {
      return {
        url: null,
        note: "Gemini API key is not configured — manual picture upload required as last resort.",
      };
    }
    const { generateNewsroomCover, withAutonomousImageGeneration, lastCoverBlock } =
      await import("./cover.server");
    const cover = await withAutonomousImageGeneration(() =>
      generateNewsroomCover({
        ownerId: lead.user_id ?? "00000000-0000-0000-0000-000000000000",
        storyId: lead.post_id ?? lead.id,
        articleId: lead.post_id ?? null,
        headline: headline || "Mwenendo business report",
        standfirst,
        topic,
        purpose: "picture-post",
        watermark: false,
        size: "1200x1416",
      }),
    );
    if (cover?.url && isUsableRasterUrl(cover.url)) {
      return { url: cover.url, note: "Generated relevant editorial photograph via Gemini." };
    }
    const block = lastCoverBlock();
    return {
      url: null,
      note:
        block?.message ??
        "Gemini image generation returned no image or credits are exhausted — manual upload required as last resort.",
    };
  } catch (e) {
    return {
      url: null,
      note: `Gemini generation unavailable (${(e as Error).message}) — manual upload required.`,
    };
  }
}

/**
 * AUTOMATIC mode only: a Picture Post waiting for clearance with no photo, the
 * placeholder card, or a photo another story already used searches the gallery
 * first, then generates a fresh picture in-app via Gemini, and falls back to
 * manual upload notice if credits are exhausted. Bounded per tick (30 min cooldown).
 */
export async function autoGenerateMissingPicturePhotos(db: Db, maxPerTick = 2) {
  const gate = await agentClearanceActive(db);
  if (!gate.active) return { active: false, generated: 0 };
  const { data } = await db
    .from("newsroom_social_queue")
    .select(
      "id, post_id, user_id, headline, image_text, card_spec, control_mode, locked_fields, paused",
    )
    .eq("post_kind", "picture")
    .eq("approval_state", "pending")
    .in("status", ["pending", "scheduled"])
    .order("created_at", { ascending: false })
    .limit(150);
  type Row = QueueRow & { user_id: string | null; paused: boolean | null };
  const groups = new Map<string, Row[]>();
  for (const r of (data ?? []) as Row[]) {
    const key = r.post_id ?? r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let generated = 0;
  let attempts = 0;
  const cutoff = Date.now() - 30 * 60_000;
  for (const rows of groups.values()) {
    if (attempts >= maxPerTick) break;
    if (rows.some((r) => r.control_mode === "manual" || r.paused)) continue;
    const locks = new Set(rows.flatMap((r) => r.locked_fields ?? []));
    if (locks.has("image_url") || locks.has("card_spec")) continue;
    const lead = rows[0]!;
    const spec = (lead.card_spec ?? {}) as Record<string, unknown>;
    const lastTry = Date.parse(String(spec.autoPhotoAttemptAt ?? "")) || 0;
    if (lastTry > cutoff) continue;
    const photo = (spec.photoUrl as string | null | undefined) ?? null;
    const needs =
      !photo ||
      isDefaultPlaceholderImage(photo) ||
      (await pictureAlreadyUsed(db, photo, lead.post_id ?? null));
    if (!needs) continue;
    attempts++;
    const stamp = new Date().toISOString();
    // Stamp the attempt first so a crash or timeout cannot cause a retry loop.
    for (const r of rows) {
      await db
        .from("newsroom_social_queue")
        .update({ card_spec: { ...(r.card_spec ?? {}), autoPhotoAttemptAt: stamp } } as never)
        .eq("id", r.id);
    }
    let resolved: { url: string | null; note: string };
    try {
      resolved = await resolveAutonomousPhoto(db, lead);
    } catch (e) {
      resolved = { url: null, note: (e as Error).message };
    }
    const now = new Date().toISOString();
    for (const r of rows) {
      const patch: Record<string, unknown> = resolved.url
        ? {
            card_spec: {
              ...(r.card_spec ?? {}),
              photoUrl: resolved.url,
              composed: false,
              autoPhotoAttemptAt: stamp,
            },
            image_url: null,
            last_error: null,
            updated_at: now,
          }
        : {
            last_error: `Manual upload needed: ${resolved.note}`.slice(0, 400),
            updated_at: now,
          };
      await db
        .from("newsroom_social_queue")
        .update(patch as never)
        .eq("id", r.id);
    }
    if (resolved.url) generated++;
  }
  return { active: true, generated, attempts };
}
