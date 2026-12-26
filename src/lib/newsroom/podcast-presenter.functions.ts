import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import {
  DID_IMAGE_URL,
  DID_TALK_ID,
  LISTEN_CLIP_SECONDS,
  readPresenterTalk,
  startPresenterListen,
  startPresenterTalk,
  uploadPresenterPhoto,
} from "./podcast-did.server";
import { NEWS_MEDIA_BUCKET, cleanNewsMediaUrl, decodeNewsMediaKey } from "./media-url";

const YEAR = 60 * 60 * 24 * 365;
const PROXY_PREFIX = "/api/public/news-image/";
/** Allocated cost per minute: the editor's US$5.90/month Lite plan includes 10 minutes. */
const DID_USD_PER_MINUTE = 0.59;

/** The stored file behind one of our own picture addresses, or null for anything else. */
function mediaPathOf(url: string): string | null {
  try {
    const path = new URL(url, "https://mwenendoafrica.business").pathname;
    return path.startsWith(PROXY_PREFIX)
      ? decodeNewsMediaKey(decodeURIComponent(path.slice(PROXY_PREFIX.length)))
      : null;
  } catch {
    return null;
  }
}

/** Hands one speaker's photo to D-ID, ready to be animated. Costs nothing by itself. */
export const preparePodcastPresenter = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ portrait_url: z.string().max(600) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const path = mediaPathOf(data.portrait_url);
    if (!path)
      return {
        ok: false as const,
        message: "Upload this speaker's photo again before animating them.",
      };
    const mime = /\.png$/i.test(path)
      ? ("image/png" as const)
      : /\.jpe?g$/i.test(path)
        ? ("image/jpeg" as const)
        : null;
    if (!mime)
      return {
        ok: false as const,
        message:
          "D-ID takes JPEG or PNG photos. Upload this speaker's photo again as a JPEG or PNG.",
      };
    const { data: file, error } = await db.storage.from(NEWS_MEDIA_BUCKET).download(path);
    if (error || !file)
      return {
        ok: false as const,
        message: "This speaker's photo could not be read. Upload it again.",
      };
    const made = await uploadPresenterPhoto(new Uint8Array(await file.arrayBuffer()), mime);
    return made.ok ? { ok: true as const, sourceUrl: made.url } : made;
  });

/** Starts one clip of a speaker saying one turn. Only on an editor's request; billed to the D-ID account. */
export const startPodcastPresenterClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        source_url: z.string().regex(DID_IMAGE_URL),
        audio_base64: z.string().min(100).max(8_000_000),
        seconds: z.number().min(0.2).max(330),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { meterAiCall, overBudget } = await import("./ai.server");
    if (await overBudget())
      return {
        ok: false as const,
        message:
          "Today's AI budget is used up, so the presenters cannot be animated. Try again tomorrow, or ask the administrator to raise the budget.",
      };
    const audio = Uint8Array.from(atob(data.audio_base64), (c) => c.charCodeAt(0));
    const started = await startPresenterTalk(data.source_url, audio);
    if (started.ok)
      await meterAiCall({
        name: "podcast_presenter",
        model: "d-id/talks",
        calls: 1,
        usd: (data.seconds / 60) * DID_USD_PER_MINUTE,
      });
    return started;
  });

/** Asks how a clip is coming on. A finished clip is copied into the editor's own folder, so the studio can draw it into the episode. */
export const checkPodcastPresenterClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ talk_id: z.string().regex(DID_TALK_ID) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const clip = await readPresenterTalk(data.talk_id);
    if (clip.state !== "done") return clip;
    const res = await fetch(clip.resultUrl);
    if (!res.ok)
      return {
        state: "failed" as const,
        message: "The presenter clip could not be fetched from D-ID. Animate the presenters again.",
      };
    const path = `${context.userId}/podcast/presenters/${data.talk_id}.mp4`;
    const store = db.storage.from(NEWS_MEDIA_BUCKET);
    const { error } = await store.upload(
      path,
      new Blob([await res.arrayBuffer()], { type: "video/mp4" }),
      { contentType: "video/mp4", upsert: true },
    );
    const { data: signed } = error ? { data: null } : await store.createSignedUrl(path, YEAR);
    if (!signed?.signedUrl)
      return {
        state: "failed" as const,
        message: "The presenter clip could not be saved. Animate the presenters again.",
      };
    return { state: "done" as const, videoUrl: cleanNewsMediaUrl(signed.signedUrl) };
  });

/**
 * Where a photo's listening clip is kept. The library is shared by the whole desk and keyed by the photo,
 * so a clip is made once and a changed photo simply has none yet.
 */
async function listenClipPath(portraitUrl: string): Promise<string | null> {
  const path = mediaPathOf(portraitUrl);
  if (!path) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  const name = Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `generated/podcast/listening/${name}.mp4`;
}

/** The listening clips already in the library for these photos. Costs nothing. */
export const listPodcastListenClips = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ portrait_urls: z.array(z.string().max(600)).max(8) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const clips = await Promise.all(
      data.portrait_urls.map(async (portraitUrl) => {
        const path = await listenClipPath(portraitUrl);
        if (!path) return null;
        // A photo with no clip yet has no file to sign, which is not a failure.
        const { data: signed } = await db.storage
          .from(NEWS_MEDIA_BUCKET)
          .createSignedUrl(path, YEAR);
        return signed?.signedUrl
          ? { portraitUrl, videoUrl: cleanNewsMediaUrl(signed.signedUrl) }
          : null;
      }),
    );
    return { clips: clips.flatMap((c) => (c ? [c] : [])) };
  });

/** Starts a speaker's listening clip. Only on an editor's request; billed to the D-ID account, once per photo. */
export const startPodcastListenClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ source_url: z.string().regex(DID_IMAGE_URL) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { meterAiCall, overBudget } = await import("./ai.server");
    if (await overBudget())
      return {
        ok: false as const,
        message:
          "Today's AI budget is used up, so the listening clips cannot be made. Try again tomorrow, or ask the administrator to raise the budget.",
      };
    const started = await startPresenterListen(data.source_url);
    if (started.ok)
      await meterAiCall({
        name: "podcast_listener",
        model: "d-id/talks",
        calls: 1,
        usd: (LISTEN_CLIP_SECONDS / 60) * DID_USD_PER_MINUTE,
      });
    return started;
  });

/** Asks how a listening clip is coming on. A finished one goes into the shared library under its photo. */
export const checkPodcastListenClip = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ talk_id: z.string().regex(DID_TALK_ID), portrait_url: z.string().max(600) })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const path = await listenClipPath(data.portrait_url);
    if (!path)
      return {
        state: "failed" as const,
        message: "Upload this speaker's photo again before making their listening clip.",
      };
    const clip = await readPresenterTalk(data.talk_id);
    if (clip.state !== "done") return clip;
    const res = await fetch(clip.resultUrl);
    if (!res.ok)
      return {
        state: "failed" as const,
        message: "The listening clip could not be fetched from D-ID. Try again.",
      };
    const store = db.storage.from(NEWS_MEDIA_BUCKET);
    const { error } = await store.upload(
      path,
      new Blob([await res.arrayBuffer()], { type: "video/mp4" }),
      { contentType: "video/mp4", upsert: true },
    );
    const { data: signed } = error ? { data: null } : await store.createSignedUrl(path, YEAR);
    if (!signed?.signedUrl)
      return {
        state: "failed" as const,
        message: "The listening clip could not be saved. Try again.",
      };
    return { state: "done" as const, videoUrl: cleanNewsMediaUrl(signed.signedUrl) };
  });
