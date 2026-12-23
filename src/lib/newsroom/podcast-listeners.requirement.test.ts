import { describe, expect, it } from "vitest";
import { drawPodcastFrame, type StudioSpeaker } from "./podcast-template";

type Picture = CanvasImageSource & { width: number; height: number };
const picture = (name: string) => ({ name, width: 800, height: 1000 }) as unknown as Picture;

/** A stand-in canvas that records which pictures are drawn. */
function recorder() {
  const drawn: unknown[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (held, key: string) => {
      if (key === "drawImage")
        return (image: unknown) => {
          drawn.push(image);
        };
      if (key === "measureText") return (text: string) => ({ width: text.length * 10 });
      if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
      return key in held ? held[key] : () => undefined;
    },
    set: (held, key: string, value) => {
      held[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

const cast = (extra: Partial<StudioSpeaker>[] = []): StudioSpeaker[] =>
  [
    { name: "Host One", title: "Anchor", seat: "host", portrait: picture("host-photo") },
    { name: "Guest Two", title: "Analyst", seat: "guest", portrait: picture("guest-photo") },
    {
      name: "Guest Three",
      title: "Economist",
      seat: "guest",
      portrait: picture("second-guest-photo"),
    },
  ].map((s, i) => ({ ...s, ...extra[i] }) as StudioSpeaker);

const frame = (speakers: StudioSpeaker[]) => ({
  title: "Episode",
  format: "Debate",
  speakers,
  active: 0,
  previous: 0,
  sinceMs: 5000,
  level: 0.5,
  ms: 5000,
  logo: null,
});

describe("Podcast speakers keep moving while they listen", () => {
  it("A guest who is listening is shown from their moving clip, not their still photo", () => {
    const clip = picture("guest-listening-clip");
    const speakers = cast([{}, { listening: clip }]);
    const { ctx, drawn } = recorder();
    drawPodcastFrame(ctx, 1280, 720, frame(speakers));
    expect(drawn).toContain(clip);
    expect(drawn).not.toContain(speakers[1]?.portrait);
  });

  it("A guest with no moving clip yet keeps their photo on screen", () => {
    const speakers = cast();
    const { ctx, drawn } = recorder();
    drawPodcastFrame(ctx, 1280, 720, frame(speakers));
    expect(drawn).toContain(speakers[2]?.portrait);
  });

  it("The speaker's lip-synced clip is shown in place of their listening clip while they talk", () => {
    const talking = picture("host-talking-clip");
    const listening = picture("host-listening-clip");
    const { ctx, drawn } = recorder();
    drawPodcastFrame(ctx, 1280, 720, frame(cast([{ talking, listening }])));
    expect(drawn).toContain(talking);
    expect(drawn).not.toContain(listening);
  });
});
