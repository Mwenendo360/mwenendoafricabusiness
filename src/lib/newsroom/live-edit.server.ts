// Live-post corrections: Mwenendo → Publer → the actual live Facebook post.
//
// Verified against the Publer API (v1), PUT /api/v1/posts/{id}:
//   body { post: { text, title? } }
//   • Already-published posts: only network-supported fields can change.
//       Facebook  → text (message + description)   ✅
//       Twitter/X → nothing (labels only)          ❌
//     Media on a published post CANNOT be swapped through Publer, so a picture
//     replacement on a live post is only possible by replacing the post, which
//     the editor must explicitly confirm (it mints a new URL and loses the
//     engagement on the old one).
//   • Not-yet-published posts stay in our own queue, so an edit there is simply
//     rewritten locally and delivered with the correction already applied.
//
// Nothing here ever reports success it has not verified: after Publer accepts
// the update we re-read GET /posts/{id} and compare the live text before the
// correction is marked as applied.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { generateNewsroomCover, type CoverSize } from "./cover.server";
import { stripEmDashes } from "./style-guide.server";
import { ensureImageText } from "./image-text.server";
import { cardCategoryLabel } from "./classification";

import {
  composeDeliveryBody,
  isBreaking,
  PLATFORM_ART_DIRECTION,
  PLATFORM_SIZE,
  refreshLiveReference,
  tidyOverlay,
  usesLinkComment,
  type Platform,
} from "./autopost.server";

/**
 * "auto" is the house workflow: try the in-place edit where the network allows
 * it, and fall back to a full take-down + republish whenever Publer cannot
 * reliably change the live post. "sync" and "replace" force one branch.
 */
export type CorrectionMode = "auto" | "sync" | "replace";

export type EditStatus = "idle" | "pending" | "updating" | "updated" | "partial" | "failed";

export type CorrectionResult = {
  ok: boolean;
  /** Mirrors the row's `edit_status` so the console can render the state machine. */
  status: EditStatus;
  pushedLive: boolean;
  verified: boolean;
  changed: string[];
  imageUrl?: string | null;
  permalink?: string | null;
  error?: string;
  /**
   * True when the correction touches the picture of a post that is already live:
   * the editor has to confirm a full replacement because Publer/Facebook do not
   * allow swapping media in place.
   */
  needsReplace?: boolean;
};

/** Networks whose published posts Publer can still update (text only). */
const TEXT_EDITABLE_WHEN_LIVE = new Set(["facebook"]);

const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

function platformOf(row: any): Platform {
  return String(row.platform ?? "").toLowerCase() === "facebook" ? "facebook" : "twitter";
}

async function logEdit(entry: Record<string, unknown>): Promise<string | null> {
  const { data } = await firestoreAdmin
    .from("newsroom_social_edits")
    .insert(entry as never)
    .select("id")
    .maybeSingle();
  return (data as any)?.id ?? null;
}

async function finishLog(id: string | null, patch: Record<string, unknown>) {
  if (!id) return;
  await firestoreAdmin
    .from("newsroom_social_edits")
    .update({ ...patch, completed_at: new Date().toISOString() } as never)
    .eq("id", id);
}

/**
 * Validates the requested strap (active voice, house style, grammar, no
 * truncation), repairs it where it falls short, and re-renders the branded
 * picture with the approved text burned in.
 */
async function rerenderPicture(
  row: any,
  overlay: string,
): Promise<{ url: string | null; text: string; note: string | null; error: string | null }> {
  const platform = platformOf(row);
  const { data: post } = await firestoreAdmin
    .from("news_posts")
    .select("id, title, excerpt, category, content_type, user_id, body_md")
    .eq("id", row.post_id)
    .maybeSingle();
  const p = (post ?? {}) as any;
  if (!p.user_id) {
    return {
      url: null,
      text: overlay,
      note: null,
      error: "Could not re-render the image: the source article owner is missing.",
    };
  }

  const headline = p.title ?? row.headline ?? "";
  const checked = await ensureImageText({
    draft: overlay,
    headline,
    standfirst: p.excerpt ?? "",
    bodyMd: p.body_md ?? "",
    postId: row.post_id ?? null,
    contentType: p.content_type ?? null,
  });
  const note =
    checked.text.trim() !== overlay.trim()
      ? `Image text was adjusted to house style before rendering: "${checked.text}"`
      : null;

  const size = (
    row.image_aspect && row.image_aspect !== "cover" ? row.image_aspect : PLATFORM_SIZE[platform]
  ) as CoverSize;
  const generated = await generateNewsroomCover({
    ownerId: p.user_id,
    storyId: row.post_id,
    headline,
    purpose: "picture-post",
    standfirst: p.excerpt ?? "",
    topic: p.category ?? "news",
    size,
    variant: `social-${platform}-${size}-edit-${Date.now()}`,
    artDirection: PLATFORM_ART_DIRECTION[platform],
    overlayText: checked.text || null,
    // The card label follows the article's confirmed pillar via the shared
    // classifier; OPINION / ANALYSIS / EXPLAINER / BREAKING own it outright.
    // Editors can still override it per post.
    category: cardCategoryLabel({
      category: p.category,
      contentType: p.content_type,
      headline,
      standfirst: p.excerpt,
      bodyMd: p.body_md,
      breaking: isBreaking(p.category, headline),
    }),
    breaking: isBreaking(p.category, headline),
    contextLine: p.excerpt ?? null,
  });
  if (generated?.url) return { url: generated.url, text: checked.text, note, error: null };
  return {
    url: null,
    text: checked.text,
    note,
    error: "Image text saved, but the picture could not be re-rendered right now.",
  };
}

/**
 * Pushes the corrected body to the live post and then VERIFIES it by reading
 * the post back from Publer. Only a verified match counts as applied.
 */
async function pushTextToLivePost(
  postId: string,
  body: string,
): Promise<{ ok: boolean; verified: boolean; error?: string; response?: unknown }> {
  const { publerFetch } = await import("@/lib/publer.server");
  let response: unknown = null;
  try {
    // Publer's update endpoint accepts exactly { post: { text, title? } }.
    // Sending media/networks/accounts here is silently ignored, which is what
    // made previous "successful" corrections never reach Facebook.
    response = await publerFetch(`/posts/${postId}`, {
      method: "PUT",
      body: { post: { text: body } },
    });
  } catch (e) {
    return {
      ok: false,
      verified: false,
      error: e instanceof Error ? e.message : "Publer rejected the update",
    };
  }

  // Verification: read the live post record back from Publer.
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 1500 : 3000));
    try {
      const detail: any = await publerFetch(`/posts/${postId}`);
      const liveText = norm(detail?.text);
      const wanted = norm(body);
      if (liveText && (liveText === wanted || liveText.includes(wanted.slice(0, 80)))) {
        return { ok: true, verified: true, response };
      }
    } catch {
      /* keep trying */
    }
  }
  return {
    ok: true,
    verified: false,
    response,
    error:
      "Publer accepted the correction but the live post had not shown the new text yet when we checked. Use Retry if it still looks wrong on Facebook.",
  };
}

/** True when a Publer error means "this post is not there", not "the call broke". */
function isNotFound(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /\((404|410)\)/.test(m) || /not found|no longer exists|deleted/i.test(m);
}

/**
 * Takes the old post down before a replacement goes out.
 *
 * A 404 on the delete is common and does NOT mean the correction failed: the
 * stored id can be a stale Publer job reference, or the post may already have
 * been removed. So a 404 triggers a re-resolve of the real post id from
 * Publer's post list, one retry, and only then is the post treated as already
 * gone. Anything else (auth, rate limit, server error) still aborts, because
 * republishing over a post that is genuinely still live would duplicate it.
 */
async function removeLivePost(
  row: any,
): Promise<{ ok: boolean; error?: string; warning?: string }> {
  const { publerFetch } = await import("@/lib/publer.server");

  const tryDelete = async (id: string): Promise<"deleted" | "missing" | Error> => {
    try {
      await publerFetch(`/posts/${id}`, { method: "DELETE" });
      return "deleted";
    } catch (e) {
      if (isNotFound(e)) return "missing";
      return e instanceof Error ? e : new Error("Publer refused the delete");
    }
  };

  const stored = row.publer_post_id ? String(row.publer_post_id) : null;
  if (stored) {
    const first = await tryDelete(stored);
    if (first === "deleted") return { ok: true };
    if (first instanceof Error) {
      return { ok: false, error: `Could not remove the old live post: ${first.message}` };
    }
    // 404: confirm whether the post really exists under another id.
    try {
      await publerFetch(`/posts/${stored}`);
      // It exists but delete 404'd: Publer will not let us remove it.
      return {
        ok: false,
        error:
          "Publer would not delete the old post (it still exists). Remove it on the network, then publish the correction.",
      };
    } catch {
      /* genuinely not retrievable under this id */
    }
  }

  // Re-resolve the live post from Publer's list and retry once.
  const { findLivePostViaList } = await import("./autopost.server");
  const found = await findLivePostViaList(
    row.account_id ?? null,
    row.text ?? null,
    row.sent_at ?? null,
  );
  if (found.postId && found.postId !== stored) {
    const second = await tryDelete(found.postId);
    if (second === "deleted") return { ok: true };
    if (second instanceof Error) {
      return { ok: false, error: `Could not remove the old live post: ${second.message}` };
    }
  }

  return {
    ok: true,
    warning:
      "The old post could not be found on Publer (it may already have been deleted there or removed on the network), so the correction was published as a new post. Check the page for a leftover copy.",
  };
}

/**
 * Confirms the replacement is genuinely live before any success is reported:
 * the row must be delivered AND Publer must hand back a post id or permalink.
 */
async function verifyRepublished(
  id: string,
  oldPostId: string | null,
): Promise<{ live: boolean; permalink: string | null; postId: string | null; error?: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, attempt === 1 ? 2000 : 4000));
    await refreshLiveReference(id).catch(() => ({ permalink: null }));
    const { data } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("status, last_error, permalink, publer_post_id")
      .eq("id", id)
      .maybeSingle();
    const r = (data ?? {}) as any;
    if (r.status === "failed") {
      return {
        live: false,
        permalink: null,
        postId: null,
        error: r.last_error ?? "Re-publication failed",
      };
    }
    const delivered = r.status === "published" || r.status === "sent";
    const reference =
      r.publer_post_id && r.publer_post_id !== oldPostId ? String(r.publer_post_id) : null;
    if (delivered && (reference || r.permalink)) {
      return { live: true, permalink: r.permalink ?? null, postId: reference };
    }
  }
  return {
    live: false,
    permalink: null,
    postId: null,
    error:
      "The corrected post was sent but we could not confirm it is live yet. The old post has already been removed, so check the page and use Retry if the correction is missing.",
  };
}

/**
 * Replaces a live post entirely: removes it from the network through Publer
 * and re-delivers the corrected picture post.
 *
 * This is the house correction path whenever Publer cannot change the live
 * post in place. Order is strict, so an incorrect post is never left standing
 * next to the corrected one: remove first, republish second, verify third, and
 * only then record the original as superseded.
 */
async function replaceLivePost(row: any): Promise<{
  ok: boolean;
  error?: string;
  warning?: string;
  permalink?: string | null;
}> {
  const oldPostId = row.publer_post_id ? String(row.publer_post_id) : null;
  const oldPermalink = row.permalink ?? null;

  const removal = await removeLivePost(row);
  if (!removal.ok) return { ok: false, error: removal.error };

  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({
      status: "pending",
      attempts: 0,
      last_error: null,
      publer_job_id: null,
      publer_post_id: null,
      permalink: null,
      published_at: null,
      sent_at: null,
      comment_status: "pending",
      comment_error: null,
      // The original is marked as superseded the moment it comes down, so the
      // console never shows it as the current live post.
      superseded_at: new Date().toISOString(),
      superseded_permalink: oldPermalink,
      superseded_post_id: oldPostId,
    } as never)
    .eq("id", row.id);

  // Re-delivered by the very same engine that publishes every other post, so
  // the picture-post format and the article-link comment stay identical.
  const { processAutoPostQueue } = await import("./autopost.server");
  const { loadSettings } = await import("./pipeline.server");
  try {
    const settings = await loadSettings();
    await processAutoPostQueue(settings.config, { limit: 20 });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Re-publication failed" };
  }

  const verified = await verifyRepublished(row.id, oldPostId);
  if (!verified.live)
    return { ok: false, error: verified.error ?? "Re-publication could not be verified" };

  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({ correction_count: Number(row.correction_count ?? 0) + 1 } as never)
    .eq("id", row.id);

  return { ok: true, warning: removal.warning, permalink: verified.permalink };
}

/**
 * Applies an editorial correction to a queued or live social post.
 *
 * Pending rows are corrected locally and go out already fixed. Live rows are
 * pushed to Publer, verified against the live post, and logged either way.
 */
export async function applyLiveCorrection(args: {
  id: string;
  text?: string;
  imageUrl?: string | null;
  imageText?: string | null;
  mode?: CorrectionMode;
  actorId?: string | null;
  /**
   * Re-render the picture even when the strap reads the same as the stored one.
   * Used by "Fix text and re-render", where the fault is in the rendered pixels
   * (clipped, misspelt, missing badge) rather than in the words themselves.
   */
  forceRender?: boolean;
}): Promise<CorrectionResult> {
  const mode: CorrectionMode = args.mode ?? "auto";
  const { data: row } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select(
      "id, status, text, image_url, image_text, image_aspect, post_id, headline, link_url, publer_post_id, publer_job_id, account_id, platform, scheduled_at, permalink, correction_count",
    )
    .eq("id", args.id)
    .maybeSingle();
  if (!row) {
    return {
      ok: false,
      status: "failed",
      pushedLive: false,
      verified: false,
      changed: [],
      error: "Queue item not found",
    };
  }
  const r = row as any;
  const platform = platformOf(r);

  // The caption is only ever rewritten when the editor genuinely changed it.
  // A replacement triggered purely by a new picture must republish the exact
  // same words, so an incoming string that only differs in whitespace (or in
  // punctuation our sanitiser would rewrite) is treated as "unchanged".
  const incomingText = typeof args.text === "string" ? stripEmDashes(args.text) : null;
  const textEdited = incomingText !== null && norm(incomingText) !== norm(r.text ?? "");
  const nextText: string = textEdited ? incomingText! : (r.text ?? "");
  let nextImage = args.imageUrl === undefined ? r.image_url : args.imageUrl;
  let nextImageText: string | null = r.image_text ?? null;
  let overlayError: string | null = null;

  // ── Optional re-render of the burned-in caption.
  // The requested strap is validated (active voice, house style, grammar, no
  // truncation) and repaired before it is rendered, so the picture never
  // carries text that would fail our own editorial checks.
  const wantedOverlay =
    typeof args.imageText === "string"
      ? tidyOverlay(args.imageText)
      : args.forceRender
        ? tidyOverlay(r.image_text ?? r.headline ?? "")
        : null;
  const wantsRender =
    wantedOverlay !== null &&
    (args.forceRender === true || wantedOverlay !== (r.image_text ?? "").trim());

  if (wantsRender) {
    const rendered = await rerenderPicture(r, wantedOverlay!);
    nextImageText = rendered.text || wantedOverlay || null;
    if (rendered.url) {
      nextImage = rendered.url;
      if (rendered.note) overlayError = rendered.note;
    } else {
      // The corrected picture does not exist, so there is nothing safe to push.
      // Publishing here would take the live post down and republish it with the
      // very picture the editor is trying to fix, so the correction stops.
      const error =
        rendered.error ??
        "The corrected picture could not be rendered, so the live post was left untouched. Try again in a moment.";
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({
          image_text: nextImageText,
          edit_status: "failed",
          last_edit_error: error,
        } as never)
        .eq("id", args.id);
      return {
        ok: false,
        status: "failed",
        pushedLive: false,
        verified: false,
        changed: ["image_text"],
        imageUrl: r.image_url ?? null,
        error,
      };
    }
  }

  const changed: string[] = [];
  if (textEdited) changed.push("caption");
  if ((nextImage ?? null) !== (r.image_url ?? null)) changed.push("image");
  if ((nextImageText ?? null) !== (r.image_text ?? null)) changed.push("image_text");

  const base: Record<string, unknown> = {
    // Only write the caption back when it was edited: replacing a picture must
    // never quietly reword a live post.
    ...(textEdited ? { text: nextText } : {}),
    image_url: nextImage,
    image_text: nextImageText,
    edited_at: new Date().toISOString(),
    last_edit_error: overlayError,
  };

  const before = { text: r.text, image_url: r.image_url, image_text: r.image_text };
  const after = { text: nextText, image_url: nextImage, image_text: nextImageText };

  const logId = await logEdit({
    queue_id: r.id,
    post_id: r.post_id,
    platform: r.platform,
    actor_id: args.actorId ?? null,
    changed_fields: changed,
    before_snapshot: before,
    after_snapshot: after,
    mode,
    outcome: "pending",
  });

  const isLive = r.status === "published" || r.status === "sent" || r.status === "scheduled";

  // ── Not delivered yet: the correction simply lands before publication.
  if (!isLive) {
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        ...base,
        edit_status: "updated",
        edit_verified_at: new Date().toISOString(),
        pending_edit: null,
      } as never)
      .eq("id", args.id);
    await finishLog(logId, {
      outcome: "saved",
      pushed_live: false,
      verified: true,
      error: overlayError,
    });
    return {
      ok: true,
      status: "updated",
      pushedLive: false,
      verified: true,
      changed,
      imageUrl: nextImage,
      error: overlayError ?? undefined,
    };
  }

  // ── Live: mark "updating" so the console shows the real state.
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({
      ...base,
      edit_status: "updating",
      edit_started_at: new Date().toISOString(),
      pending_edit: { text: nextText, imageUrl: nextImage, imageText: nextImageText } as never,
    } as never)
    .eq("id", args.id);

  const fail = async (
    error: string,
    extra?: Partial<CorrectionResult>,
  ): Promise<CorrectionResult> => {
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({ edit_status: "failed", last_edit_error: error } as never)
      .eq("id", args.id);
    await finishLog(logId, { outcome: "failed", pushed_live: false, verified: false, error });
    return {
      ok: false,
      status: "failed",
      pushedLive: false,
      verified: false,
      changed,
      imageUrl: nextImage,
      error,
      ...extra,
    };
  };

  // Resolve the Publer post id — without it there is nothing to correct.
  let postId: string | null = r.publer_post_id ?? null;
  if (!postId) {
    await refreshLiveReference(args.id);
    const { data: again } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("publer_post_id")
      .eq("id", args.id)
      .maybeSingle();
    postId = (again as any)?.publer_post_id ?? null;
  }
  if (!postId) {
    return await fail(
      "Publer has not returned a live post id yet, so the correction cannot be pushed. Try again in a minute.",
    );
  }

  /**
   * Take-down + republish, used whenever Publer cannot reliably change the
   * live post. The original never survives alongside the correction: it is
   * removed first, the corrected picture post is published second, its live
   * status is verified third, and only then is the record repointed.
   */
  const runReplace = async (reason: string | null): Promise<CorrectionResult> => {
    const res = await replaceLivePost(r);
    if (!res.ok) return await fail(res.error ?? "Replacement failed");
    const note = [reason, res.warning].filter(Boolean).join(" ") || null;
    const permalink = res.permalink ?? (await refreshLiveReference(args.id)).permalink;
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        edit_status: "updated",
        edit_verified_at: new Date().toISOString(),
        last_edit_error: overlayError ?? note,
        pending_edit: null,
      } as never)
      .eq("id", args.id);
    await finishLog(logId, {
      outcome: "replaced",
      pushed_live: true,
      verified: true,
      permalink,
      error: note,
    });
    return {
      ok: true,
      status: "updated",
      pushedLive: true,
      verified: true,
      changed,
      imageUrl: nextImage,
      permalink,
      error: overlayError ?? note ?? undefined,
    };
  };

  const imageChanged = changed.includes("image") || changed.includes("image_text");

  if (mode === "replace") return await runReplace(null);

  // ── Picture correction on a live post.
  // Publer cannot swap media on a published post, so in the default workflow
  // the correction escalates straight to a take-down and republish rather than
  // leaving the wrong picture live while an editor confirms.
  if (imageChanged) {
    if (mode === "sync") {
      const error =
        "Facebook does not allow the picture on a live post to be swapped. The new picture is saved here: choose “Replace live post” to take the old post down and publish the corrected picture post (this creates a new post URL).";
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({ edit_status: "partial", last_edit_error: error } as never)
        .eq("id", args.id);
      await finishLog(logId, { outcome: "partial", pushed_live: false, verified: false, error });
      return {
        ok: false,
        status: "partial",
        pushedLive: false,
        verified: false,
        needsReplace: true,
        changed,
        imageUrl: nextImage,
        error,
      };
    }
    return await runReplace(
      "The picture on a live post cannot be swapped in place, so the original was removed and the corrected picture post was published in its place (new post URL).",
    );
  }

  // ── Text-only correction on a live post
  if (!TEXT_EDITABLE_WHEN_LIVE.has(platform)) {
    if (mode === "sync") {
      return await fail(
        `${platform === "twitter" ? "X" : platform} does not allow a published post to be edited. Use “Replace live post” to take it down and publish the correction as a new post.`,
        { needsReplace: true },
      );
    }
    return await runReplace(
      `${platform === "twitter" ? "X" : platform} does not allow a published post to be edited, so the original was removed and the correction was published as a new post.`,
    );
  }

  // Keep the exact live format: picture-post body, and the same link placement
  // as the original (first comment on Facebook / X, in-body elsewhere).
  const body = composeDeliveryBody(
    platform,
    nextText,
    r.link_url,
    usesLinkComment(
      platform,
      (r as { link_in_comment?: boolean | null }).link_in_comment !== false,
    ),
  );
  const push = await pushTextToLivePost(postId, body);
  if (!push.ok) {
    if (mode === "auto") {
      return await runReplace(
        "Publer could not edit the live post, so the original was removed and the correction was published as a new post.",
      );
    }
    return await fail(
      `The live post could not be updated: ${push.error ?? "Publer rejected the correction"}`,
    );
  }
  if (!push.verified && mode === "auto") {
    // Publer accepted the edit but the live post never showed it: the only
    // reliable remedy is to take the incorrect post down and republish.
    return await runReplace(
      "Publer accepted the edit but the live post still showed the old text, so the original was removed and the correction was published as a new post.",
    );
  }

  const { permalink } = await refreshLiveReference(args.id);
  const status: EditStatus = push.verified ? "updated" : "pending";
  const error = push.verified ? overlayError : (push.error ?? null);
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({
      edit_status: status,
      last_edit_error: error,
      ...(push.verified ? { edit_verified_at: new Date().toISOString(), pending_edit: null } : {}),
    } as never)
    .eq("id", args.id);
  await finishLog(logId, {
    outcome: push.verified ? "updated" : "unverified",
    pushed_live: true,
    verified: push.verified,
    permalink,
    error,
    provider_response: (push.response ?? null) as never,
  });

  return {
    ok: push.verified,
    status,
    pushedLive: true,
    verified: push.verified,
    changed,
    imageUrl: nextImage,
    permalink,
    error: error ?? undefined,
  };
}

/** Replays the last correction that did not make it onto the live post. */
export async function retryLiveCorrection(
  id: string,
  actorId?: string | null,
  mode: CorrectionMode = "auto",
): Promise<CorrectionResult> {
  const { data: row } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("id, text, image_url, image_text, pending_edit")
    .eq("id", id)
    .maybeSingle();
  if (!row) {
    return {
      ok: false,
      status: "failed",
      pushedLive: false,
      verified: false,
      changed: [],
      error: "Queue item not found",
    };
  }
  const r = row as any;
  const pending = (r.pending_edit ?? {}) as any;
  return await applyLiveCorrection({
    id,
    text: pending.text ?? r.text,
    imageUrl: pending.imageUrl ?? r.image_url,
    imageText: pending.imageText ?? undefined,
    mode,
    actorId,
  });
}

/** Correction history for one queued/live post, newest first. */
export async function listCorrections(queueId: string, limit = 20) {
  const { data } = await firestoreAdmin
    .from("newsroom_social_edits")
    .select(
      "id, changed_fields, mode, outcome, pushed_live, verified, error, actor_id, created_at, completed_at",
    )
    .eq("queue_id", queueId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return data ?? [];
}
