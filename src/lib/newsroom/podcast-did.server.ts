// D-ID talking presenters for podcast episodes: a speaker's photo and the
// recording of one turn go in, a lip-synced clip of that speaker comes out.
// Runs only when an editor asks for it and is billed to the D-ID account.
const DID = "https://api.d-id.com";

/** D-ID's own addresses for an uploaded photo; nothing else is accepted as a presenter's picture. */
export const DID_IMAGE_URL = /^s3:\/\/d-id-images-prod\/[^\s]{6,400}$/;
export const DID_TALK_ID = /^tlk_[\w-]{6,80}$/;

export type PresenterResult<T> = ({ ok: true } & T) | { ok: false; message: string };
export type PresenterClipState =
  | { state: "pending" }
  | { state: "failed"; message: string }
  | { state: "done"; resultUrl: string };

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** What to tell the editor when D-ID refuses, in words they can act on. */
export function didMessage(status: number, body: Json | null): string {
  const kind = text(body?.["kind"]);
  const detail = `${kind} ${text(body?.["description"])}`.toLowerCase();
  if (status === 401 || status === 403)
    return "D-ID did not accept the saved key. Ask the administrator to check the D-ID key.";
  if (status === 402 || kind === "InsufficientCreditsError")
    return "The D-ID account has no credits left. Top it up at D-ID, then animate the presenters again.";
  if (status === 429) return "D-ID is busy right now. Try again in a moment.";
  if (/face/.test(detail))
    return "D-ID could not find a face in this speaker's photo. Use a clear, front-facing photo.";
  if (/moderation|celebrity|not allowed/.test(detail))
    return "D-ID refused this photo or recording under its content rules. Use a different photo.";
  return "D-ID could not animate this speaker. Try again.";
}

function authHeader(): Record<string, string> {
  const key = process.env["DID_API_KEY"];
  if (!key) throw new Error("The D-ID key is not set. Ask the administrator to add it.");
  return { Authorization: `Basic ${key}`, accept: "application/json" };
}

async function readJson(res: Response): Promise<Json | null> {
  try {
    return (await res.json()) as Json;
  } catch {
    return null;
  }
}

async function upload(
  kind: "images" | "audios",
  field: "image" | "audio",
  bytes: Uint8Array,
  mime: string,
  name: string,
): Promise<PresenterResult<{ url: string }>> {
  const form = new FormData();
  form.append(field, new Blob([bytes as BlobPart], { type: mime }), name);
  const res = await fetch(`${DID}/${kind}`, { method: "POST", headers: authHeader(), body: form });
  const body = await readJson(res);
  const url = text(body?.["url"]);
  if (!res.ok || !url) {
    console.error(
      "[podcast-did]",
      kind,
      res.status,
      text(body?.["kind"]),
      text(body?.["description"]),
    );
    return { ok: false, message: didMessage(res.status, body) };
  }
  return { ok: true, url };
}

/** Hands a speaker's photo to D-ID once; the address it returns is reused for every turn that speaker has. */
export function uploadPresenterPhoto(
  bytes: Uint8Array,
  mime: "image/jpeg" | "image/png",
): Promise<PresenterResult<{ url: string }>> {
  return upload(
    "images",
    "image",
    bytes,
    mime,
    mime === "image/png" ? "presenter.png" : "presenter.jpg",
  );
}

/** Starts one clip: the speaker in the photo saying the recording. D-ID makes it in the background. */
export async function startPresenterTalk(
  sourceUrl: string,
  audio: Uint8Array,
): Promise<PresenterResult<{ talkId: string }>> {
  if (!DID_IMAGE_URL.test(sourceUrl))
    return { ok: false, message: "This speaker's photo has to be prepared again." };
  const sound = await upload("audios", "audio", audio, "audio/mpeg", "turn.mp3");
  if (!sound.ok) return sound;
  const res = await fetch(`${DID}/talks`, {
    method: "POST",
    headers: { ...authHeader(), "content-type": "application/json" },
    // stitch keeps the whole photo, so the clip sits exactly where the still photo does.
    body: JSON.stringify({
      source_url: sourceUrl,
      script: { type: "audio", audio_url: sound.url },
      config: { stitch: true },
    }),
  });
  const body = await readJson(res);
  const talkId = text(body?.["id"]);
  if (!res.ok || !DID_TALK_ID.test(talkId)) {
    console.error(
      "[podcast-did] talks",
      res.status,
      text(body?.["kind"]),
      text(body?.["description"]),
    );
    return { ok: false, message: didMessage(res.status, body) };
  }
  return { ok: true, talkId };
}

/** How long a listening clip runs. It is played forwards then backwards in the episode, so a short one is enough. */
export const LISTEN_CLIP_SECONDS = 8;
const LISTEN_RATE = 16_000;
const LISTEN_FPS = 25;

/** A recording with nothing said in it: D-ID then keeps the face alive (blinks, small head movement) with the mouth closed. */
export function quietRecording(seconds: number): Uint8Array {
  const samples = Math.round(seconds * LISTEN_RATE);
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at: number, word: string) => {
    for (let i = 0; i < word.length; i += 1) view.setUint8(at + i, word.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, LISTEN_RATE, true);
  view.setUint32(28, LISTEN_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples * 2, true);
  // Room tone far below hearing, so the file is not rejected as empty.
  for (let i = 0; i < samples; i += 1) view.setInt16(44 + i * 2, ((i * 7919) % 5) - 2, true);
  return bytes;
}

/** A listener's face over the clip: attentive, a brief smile a third of the way in, attentive again. */
const LISTEN_EXPRESSIONS = {
  transition_frames: 20,
  expressions: [
    { start_frame: 0, expression: "neutral", intensity: 1 },
    { start_frame: Math.round(LISTEN_FPS * 2.6), expression: "happy", intensity: 0.55 },
    { start_frame: Math.round(LISTEN_FPS * 4.8), expression: "neutral", intensity: 1 },
  ],
};

/**
 * Starts one listening clip: the speaker in the photo paying attention, with nothing said. Made once per photo and kept.
 * If D-ID does not take the expressions it is asked once more for the plain listening clip.
 */
export async function startPresenterListen(
  sourceUrl: string,
): Promise<PresenterResult<{ talkId: string }>> {
  if (!DID_IMAGE_URL.test(sourceUrl))
    return { ok: false, message: "This speaker's photo has to be prepared again." };
  const sound = await upload(
    "audios",
    "audio",
    quietRecording(LISTEN_CLIP_SECONDS),
    "audio/wav",
    "listening.wav",
  );
  if (!sound.ok) return sound;
  let refused: { status: number; body: Json | null } = { status: 500, body: null };
  for (const config of [
    { stitch: true, driver_expressions: LISTEN_EXPRESSIONS },
    { stitch: true },
  ]) {
    const res = await fetch(`${DID}/talks`, {
      method: "POST",
      headers: { ...authHeader(), "content-type": "application/json" },
      body: JSON.stringify({
        source_url: sourceUrl,
        script: { type: "audio", audio_url: sound.url },
        config,
      }),
    });
    const body = await readJson(res);
    const talkId = text(body?.["id"]);
    if (res.ok && DID_TALK_ID.test(talkId)) return { ok: true, talkId };
    console.error(
      "[podcast-did] listen",
      res.status,
      text(body?.["kind"]),
      text(body?.["description"]),
    );
    refused = { status: res.status, body };
    // Only a request D-ID calls malformed is worth trying again without the expressions.
    if (res.status !== 400) break;
  }
  return { ok: false, message: didMessage(refused.status, refused.body) };
}

/** Where a clip stands. */
export async function readPresenterTalk(talkId: string): Promise<PresenterClipState> {
  if (!DID_TALK_ID.test(talkId))
    return { state: "failed", message: "That presenter clip is not known." };
  const res = await fetch(`${DID}/talks/${talkId}`, { headers: authHeader() });
  const body = await readJson(res);
  if (!res.ok) return { state: "failed", message: didMessage(res.status, body) };
  const status = text(body?.["status"]);
  const resultUrl = text(body?.["result_url"]);
  if (status === "done" && /^https:\/\//i.test(resultUrl)) return { state: "done", resultUrl };
  if (status === "error" || status === "rejected") {
    console.error(
      "[podcast-did] talk",
      talkId,
      status,
      JSON.stringify(body?.["error"] ?? null).slice(0, 300),
    );
    return { state: "failed", message: didMessage(200, (body?.["error"] as Json | null) ?? null) };
  }
  return { state: "pending" };
}
