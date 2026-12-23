import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
  signed: [] as string[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (d: unknown) => d;
    const b = {
      middleware: () => b,
      inputValidator: (v: (d: unknown) => unknown) => {
        validate = v;
        return b;
      },
      handler: (h: (v: unknown) => unknown) => async (data: unknown) =>
        h({ data: validate(data), context: { userId: "editor", db } }),
    };
    return b;
  },
}));
const db = {
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      in: () => q,
      order: () => q,
      insert: (added: Record<string, unknown>[]) => {
        state.inserted.push(...added);
        return q;
      },
      update: () => q,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: state.rows, error: null }),
    };
    return q;
  },
  storage: {
    from: () => ({
      upload: async () => ({ error: null }),
      createSignedUrl: async (path: string) => {
        state.signed.push(path);
        return { data: { signedUrl: `https://media.example/${path}` }, error: null };
      },
    }),
  },
};
vi.mock("./admin.server", () => ({ assertAdmin: async () => db }));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));

import {
  MAX_REEL_MS,
  NARRATION_LEAD_MS,
  NARRATION_TAIL_MS,
  planReel,
  reelBitrate,
  reelLengthIssue,
} from "./card-motion";
import { narrationParts } from "./reel-narration";
import { scriptReadiness } from "./reel-script";
import { saveQueueCardVideo } from "./social-control.functions";

const HEADLINE = "Kenya power bills climb again";
/** A made-up script: so many beats of so many words each. */
const beats = (count: number, wordsEach: number) =>
  Array.from({ length: count }, (_, i) => ({
    headline: `Point ${i + 1}`,
    explainer: `${Array.from({ length: wordsEach }, (_, w) => `word${i}x${w}`).join(" ")}.`,
  }));

const RATE = 8000;
/** A made-up narrator reading of unbroken speech. */
function reading(seconds: number) {
  const samples = new Float32Array(seconds * RATE);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 3) * 0.5;
  return { duration: seconds, sampleRate: RATE, getChannelData: () => samples };
}
const ROW = "11111111-1111-4111-8111-111111111111";
const save = (path: string) =>
  saveQueueCardVideo({
    ids: [ROW],
    video_path: path,
    mime: "video/mp4",
    slides: beats(20, 30),
    card_spec: { reelHeadline: HEADLINE },
  } as never);

describe("A story video can run up to five minutes", () => {
  beforeEach(() => {
    state.inserted = [];
    state.signed = [];
    state.rows = [
      {
        id: ROW,
        post_id: "story",
        platform: "facebook",
        headline: "Story",
        text: "Social lead",
        status: "published",
        link_url: "https://mwenendo.news/story",
        post_kind: "picture",
        card_spec: {},
      },
    ];
  });

  it("An editor whose script has 600 words in 20 beats can make the video", () => {
    expect(scriptReadiness(HEADLINE, beats(20, 30))).toBeNull();
  });
  it("An editor whose script has more than 700 words cannot make the video", () => {
    expect(scriptReadiness(HEADLINE, beats(24, 30))).toMatch(/700 words or fewer/);
  });
  it("A narrator reading of four and a half minutes gives a video that runs for the whole reading plus the pause", () => {
    const plan = planReel(
      beats(3, 30).map((b) => b.explainer),
      3,
      reading(270),
    );
    expect(plan.durationMs).toBe(NARRATION_LEAD_MS + 270_000 + NARRATION_TAIL_MS);
    expect(reelLengthIssue(plan.durationMs)).toBeNull();
  });
  it("A narrator reading longer than five minutes cannot be made into a video", () => {
    const plan = planReel(
      beats(3, 30).map((b) => b.explainer),
      3,
      reading(302),
    );
    expect(plan.durationMs).toBeGreaterThan(MAX_REEL_MS);
    expect(reelLengthIssue(plan.durationMs)).toMatch(/five minutes/);
  });
  it("The narrator is given every word of a 600-word script, in order, in parts short enough to read aloud", () => {
    const script = beats(20, 30).map((b) => b.explainer);
    const parts = narrationParts(script);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 1600)).toBe(true);
    expect(parts.join(" ")).toBe(script.join(" "));
  });
  it("A five-minute video is recorded sharply enough to watch and stays small enough to store", () => {
    const megabytes = (reelBitrate(MAX_REEL_MS) * (MAX_REEL_MS / 1000)) / 8 / 1_000_000;
    expect(reelBitrate(MAX_REEL_MS)).toBeGreaterThanOrEqual(1_000_000);
    expect(megabytes).toBeLessThanOrEqual(40);
  });
  it("An editor saving a 20-beat video that was uploaded as a file gets it saved for clearance", async () => {
    const saved = await save(`editor/social/${ROW}/reel-1.mp4`);
    expect(saved.url).toBe(`https://media.example/editor/social/${ROW}/reel-1.mp4`);
    expect(state.inserted[0]).toMatchObject({ post_kind: "video", approval_state: "pending" });
    expect((state.inserted[0]?.["card_spec"] as { reelSlides: unknown[] }).reelSlides).toHaveLength(
      20,
    );
  });
  it("An editor cannot save a video file that sits in another editor's folder", async () => {
    await expect(save(`someone-else/social/${ROW}/reel-1.mp4`)).rejects.toThrow();
    expect(state.inserted).toHaveLength(0);
  });
});
