import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  didMessage,
  readPresenterTalk,
  startPresenterListen,
  startPresenterTalk,
  uploadPresenterPhoto,
} from "./podcast-did.server";
import { talkSecondsAt } from "./podcast-render";

const PHOTO = "s3://d-id-images-prod/owner/img_abc123/presenter.jpg";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const calls: Array<{ url: string; init: RequestInit }> = [];
let answers: Response[] = [];

beforeEach(() => {
  calls.length = 0;
  process.env["DID_API_KEY"] = "user:secret";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answers.shift() ?? json(500, {});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("D-ID presenter clips", () => {
  it("uploads the photo with the saved key", async () => {
    answers = [json(201, { url: PHOTO })];
    expect(await uploadPresenterPhoto(new Uint8Array([1, 2]), "image/jpeg")).toEqual({
      ok: true,
      url: PHOTO,
    });
    expect(calls[0]?.url).toBe("https://api.d-id.com/images");
    expect((calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe(
      "Basic user:secret",
    );
  });

  it("starts a clip from the prepared photo and the turn's recording", async () => {
    answers = [
      json(201, { url: "s3://d-id-audios-prod/owner/a1/turn.wav" }),
      json(201, { id: "tlk_AbC123xyz", status: "created" }),
    ];
    expect(await startPresenterTalk(PHOTO, new Uint8Array([1]))).toEqual({
      ok: true,
      talkId: "tlk_AbC123xyz",
    });
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      source_url: PHOTO,
      script: { type: "audio", audio_url: "s3://d-id-audios-prod/owner/a1/turn.wav" },
      config: { stitch: true },
    });
  });

  it("refuses a picture address that is not D-ID's own, without calling D-ID", async () => {
    expect(
      (await startPresenterTalk("https://elsewhere.example/p.jpg", new Uint8Array([1]))).ok,
    ).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("tells the editor when the D-ID account has no credits", async () => {
    answers = [
      json(201, { url: "s3://d-id-audios-prod/owner/a1/turn.wav" }),
      json(402, { kind: "InsufficientCreditsError", description: "not enough credits" }),
    ];
    const r = await startPresenterTalk(PHOTO, new Uint8Array([1]));
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/no credits left/) });
  });

  it("reports a clip as pending, done or failed", async () => {
    answers = [
      json(200, { status: "started" }),
      json(200, { status: "done", result_url: "https://d-id-talks-prod.s3.amazonaws.com/x.mp4" }),
      json(200, {
        status: "error",
        error: { kind: "FaceError", description: "face not detected" },
      }),
    ];
    expect(await readPresenterTalk("tlk_AbC123xyz")).toEqual({ state: "pending" });
    expect(await readPresenterTalk("tlk_AbC123xyz")).toEqual({
      state: "done",
      resultUrl: "https://d-id-talks-prod.s3.amazonaws.com/x.mp4",
    });
    expect(await readPresenterTalk("tlk_AbC123xyz")).toEqual({
      state: "failed",
      message: expect.stringMatching(/find a face/),
    });
  });

  it("explains a refused key plainly", () => {
    expect(didMessage(401, { message: "Unauthorized" })).toMatch(/did not accept the saved key/);
  });
  it("asks for a listening clip from a quiet recording, with a brief smile", async () => {
    answers = [
      json(201, { url: "s3://d-id-audios-prod/owner/a1/listening.wav" }),
      json(201, { id: "tlk_Listen123", status: "created" }),
    ];
    expect(await startPresenterListen(PHOTO)).toEqual({ ok: true, talkId: "tlk_Listen123" });
    const sent = JSON.parse(String(calls[1]?.init.body));
    expect(sent.script).toEqual({
      type: "audio",
      audio_url: "s3://d-id-audios-prod/owner/a1/listening.wav",
    });
    expect(sent.config.stitch).toBe(true);
    expect(
      sent.config.driver_expressions.expressions.map((e: { expression: string }) => e.expression),
    ).toEqual(["neutral", "happy", "neutral"]);
  });

  it("asks once more for a plain listening clip when D-ID does not take the expressions", async () => {
    answers = [
      json(201, { url: "s3://d-id-audios-prod/owner/a1/listening.wav" }),
      json(400, { kind: "ValidationError" }),
      json(201, { id: "tlk_Plain12345" }),
    ];
    expect(await startPresenterListen(PHOTO)).toEqual({ ok: true, talkId: "tlk_Plain12345" });
    expect(JSON.parse(String(calls[2]?.init.body)).config).toEqual({ stitch: true });
  });

  it("does not ask again for a listening clip when the account has no credits", async () => {
    answers = [
      json(201, { url: "s3://d-id-audios-prod/owner/a1/listening.wav" }),
      json(402, { kind: "InsufficientCreditsError" }),
    ];
    expect(await startPresenterListen(PHOTO)).toEqual({
      ok: false,
      message: expect.stringMatching(/no credits left/),
    });
    expect(calls).toHaveLength(2);
  });
});

describe("A presenter clip is laid over its own turn", () => {
  it("shows the moment of the clip that matches the moment of the episode", () => {
    expect(talkSecondsAt(12_500, 10_000, 8)).toBe(2.5);
  });
  it("waits on its first picture before the turn and holds its last once it has run out", () => {
    expect(talkSecondsAt(9_000, 10_000, 8)).toBe(0);
    expect(talkSecondsAt(30_000, 10_000, 8)).toBeCloseTo(7.96);
  });
  it("is not used when the clip has no length", () => {
    expect(talkSecondsAt(1_000, 0, Number.NaN)).toBeNull();
  });
});
