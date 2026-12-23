// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CARD_SPEC } from "@/lib/newsroom/card-canvas";
const calls = vi.hoisted(() => ({
  clear: vi.fn(async () => ({ ok: true })),
  publish: vi.fn(async () => ({ rows: [{ platform: "facebook", status: "published" }] })),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => ({
  saveQueueCardVideo: vi.fn(),
  saveQueueCardImage: vi.fn(),
  saveQueueReelClip: vi.fn(),
  saveQueueReelPhotos: vi.fn(async () => ({ ok: true })),
  regenerateQueuePhoto: vi.fn(),
  draftQueueReelSlides: vi.fn(async () => ({ slides: [] })),
}));
vi.mock("@/lib/newsroom/video-posts.functions", () => ({
  listQueueVideos: vi.fn(async () => ({
    rows: [
      {
        id: "v1",
        platform: "facebook",
        status: "pending",
        approval_state: "pending",
        card_spec: { videoUrl: "https://media.example/saved.mp4" },
      },
    ],
  })),
  recoverQueueVideo: vi.fn(),
  clearQueueVideo: calls.clear,
  publishQueueVideo: calls.publish,
}));
vi.mock("@/lib/newsroom/video-script.functions", () => ({ rewriteQueueVideoScript: vi.fn() }));
vi.mock("@/lib/newsroom/reel-narration.functions", () => ({
  narrateReelSlides: vi.fn(async () => ({ clips: [], mime: "", error: null })),
}));
vi.mock("@/lib/newsroom/reel-clips.functions", () => ({
  searchReelStockClips: vi.fn(async () => ({
    clips: [{ id: 77, thumb: "https://media.example/port.jpg", seconds: 12, credit: "A. Camera" }],
    error: null,
    connected: true,
  })),
  importReelStockClip: vi.fn(async () => ({
    url: "https://media.example/port.mp4",
    credit: "A. Camera",
  })),
  startReelAiClip: vi.fn(),
  collectReelAiClip: vi.fn(),
}));
// jsdom cannot decode video, so a loaded clip is stood in for by an empty player.
vi.mock("@/lib/newsroom/card-motion", async (original) => ({
  ...(await original<typeof import("@/lib/newsroom/card-motion")>()),
  loadReelClip: vi.fn(async () => document.createElement("video")),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { MotionReelPanel } from "./MotionReelPanel";
import { ReelVideoPreview } from "./ReelVideoPreview";
import {
  draftQueueReelSlides,
  regenerateQueuePhoto,
  saveQueueReelPhotos,
  saveQueueReelClip,
} from "@/lib/newsroom/social-control.functions";
import { listQueueVideos } from "@/lib/newsroom/video-posts.functions";
import { autoReelSlides } from "@/lib/newsroom/reel-autofill";
import { narrateReelSlides } from "@/lib/newsroom/reel-narration.functions";
import { rewriteQueueVideoScript } from "@/lib/newsroom/video-script.functions";
import { planReel, loadReelClip } from "@/lib/newsroom/card-motion";
afterEach(cleanup);
describe("Editors decide which uploaded video clips have acceptable quality", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("An editor uploads a 320 by 240 video and it appears on the shot and is saved without quality rejection", async () => {
    URL.createObjectURL = vi.fn(() => "blob:low-resolution");
    URL.revokeObjectURL = vi.fn();
    const video = document.createElement("video");
    Object.defineProperties(video, { videoWidth: { value: 320 }, videoHeight: { value: 240 } });
    vi.mocked(loadReelClip).mockResolvedValueOnce(video);
    vi.mocked(saveQueueReelClip).mockResolvedValueOnce({
      url: "https://media.example/low-resolution.mp4",
    });
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use a clip for shot 2" }));
    fireEvent.change(screen.getByLabelText("Upload clip for shot 2"), {
      target: { files: [new File(["footage"], "camera.mp4", { type: "video/mp4" })] },
    });
    expect(await screen.findByLabelText("Shot 2 clip")).toBeTruthy();
    await waitFor(() =>
      expect(vi.mocked(saveQueueReelPhotos)).toHaveBeenLastCalledWith({
        data: {
          ids: ["p1"],
          photos: [null, null],
          clips: [null, "https://media.example/low-resolution.mp4", null],
        },
      }),
    );
  });
  it("An editor uploads playable footage with no reported file type and it appears on the shot", async () => {
    URL.createObjectURL = vi.fn(() => "blob:unknown-type");
    URL.revokeObjectURL = vi.fn();
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    fireEvent.click(screen.getByRole("button", { name: "Use a clip for shot 2" }));
    fireEvent.change(screen.getByLabelText("Upload clip for shot 2"), {
      target: { files: [new File(["footage"], "camera.mkv")] },
    });
    expect(await screen.findByLabelText("Shot 2 clip")).toBeTruthy();
  });
});
describe("Narration has natural tonal variation without abrupt changes of tone or pitch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("An editor listens to multi-sentence beats and each beat is read together instead of restarting the voice at every sentence", async () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        close = async () => {};
      },
    );
    const beats = [
      "The company opened a new factory. Local workers will begin production next month.",
      "The investment expands local supply. Customers will have shorter delivery times.",
      "The project is funded by retained earnings. The company plans to recruit more staff.",
    ];
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: beats.map((text, i) => `BEAT ${i + 1}\nSCRIPT: ${text}`).join("\n") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    await waitFor(() =>
      expect(vi.mocked(narrateReelSlides)).toHaveBeenLastCalledWith({
        data: { texts: beats, voice: "onyx" },
      }),
    );
  });
});
describe("The narrator reads the script only and nothing else", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("An editor pasting beat titles, subtitles and production notes hears only the script sentences in order", async () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        close = async () => {};
      },
    );
    const texts = [
      "Fuel prices rose on Monday.",
      "Drivers will pay more this month.",
      "The regulator will review prices next month.",
    ];
    const pasted = [
      "TITLE: Kenya Fuel Prices Rise",
      "BEAT 1",
      "TITLE: Prices Go Up",
      "SUBTITLE: Drivers face higher costs",
      "VISUAL: Show a petrol station.",
      "SCRIPT: " + texts[0],
      "CAPTIONS: Highlight the price change.",
      "Keep the words at the top of the screen.",
      "BEAT 2",
      "TITLE: Drivers Pay More",
      "SUBTITLE: Household budgets are squeezed",
      "SCRIPT: " + texts[1],
      "MUSIC: Quiet instrumental bed.",
      "BEAT 3",
      "TITLE: Next Review",
      "SUBTITLE: The regulator decides next month",
      "SCRIPT: " + texts[2],
      "SFX: Fade to silence.",
    ].join("\n");
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: pasted },
    });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    await waitFor(() =>
      expect(vi.mocked(narrateReelSlides)).toHaveBeenLastCalledWith({
        data: { texts, voice: "onyx" },
      }),
    );
  });
  it("An editor entering plain script sentences sends every sentence to the narrator without adding the video headline", async () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        close = async () => {};
      },
    );
    const texts = [
      "The company opened a new factory.",
      "The site will employ local workers.",
      "Production begins next month.",
    ];
    render(
      <MotionReelPanel
        spec={{
          ...DEFAULT_CARD_SPEC,
          headline: "A New Factory Opens",
          category: "African Business",
          country: "Kenya",
        }}
        photo={null}
        logo={null}
        previewW={340}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: texts.join("\n") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    await waitFor(() =>
      expect(vi.mocked(narrateReelSlides)).toHaveBeenLastCalledWith({
        data: { texts, voice: "onyx" },
      }),
    );
  });
});
describe("Video captions follow the narrator word for word", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("An editor makes a reading with a slow first beat and later captions wait for their own recorded beat", async () => {
    const beats = [
      "Fuel prices rose again on Monday.",
      "Drivers in Nairobi will pay the most.",
      "The regulator blamed a weaker shilling.",
    ];
    const rate = 8000;
    const buffers = [8, 2, 3].map((seconds) => {
      const data = new Float32Array(seconds * rate);
      for (let i = 800; i < data.length - 800; i++) data[i] = Math.sin(i / 3) * 0.5;
      return {
        duration: seconds,
        sampleRate: rate,
        length: data.length,
        getChannelData: () => data,
      };
    });
    const source: { buffer: import("@/lib/newsroom/card-motion").VoiceClip | null } = {
      buffer: null,
    };
    vi.stubGlobal(
      "AudioContext",
      class {
        currentTime = 0;
        destination = {};
        state = "running";
        decodeAudioData = vi.fn(async () => buffers.shift());
        createBuffer = (_channels: number, length: number, sampleRate: number) => {
          const data = new Float32Array(length);
          return { duration: length / sampleRate, sampleRate, length, getChannelData: () => data };
        };
        createBufferSource = () =>
          Object.assign(source, { connect: vi.fn(), start: vi.fn(), onended: null });
        resume = async () => {};
        close = async () => {};
      },
    );
    vi.mocked(narrateReelSlides).mockResolvedValueOnce({
      clips: ["AA==", "AA==", "AA=="],
      mime: "audio/mpeg",
      error: null,
    });
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: beats.join("\n") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    await waitFor(() => expect(source.buffer).not.toBeNull());
    expect(vi.mocked(narrateReelSlides)).toHaveBeenLastCalledWith({
      data: { texts: beats, voice: "onyx" },
    });
    const plan = planReel(beats, 3, source.buffer);
    expect(plan.words.map((words) => words[0]?.startMs)).toEqual([600, 8850, 11100]);
    expect(plan.words[0]?.at(-1)?.endMs).toBe(8400);
  });
});
describe("Reel slides fill in from the article and never overwrite the editor's own text", () => {
  it("An editor opens a script already written from the three article highlights and can reword the development by hand", async () => {
    const highlights = [
      "Kenya's share market is drawing new investors at speed.",
      "Official figures show individual Kenyans hold only a small slice of listed shares.",
      "Large institutions own most shares, limiting household participation in company returns.",
    ];
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(draftQueueReelSlides).mockImplementationOnce(async () => ({
      slides: autoReelSlides({
        headline: "Kenya Share Market Draws New Investors",
        excerpt: highlights.join("\n"),
      }),
      source: "article",
      message: null,
    }));
    render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, context: "A still-card caption is not a saved reel slide." }}
        photo={null}
        logo={null}
        previewW={340}
        rowId="p1"
      />,
    );
    const beat = (n: number) =>
      screen.getByRole("textbox", { name: `Script ${n}` }) as HTMLTextAreaElement;
    await waitFor(() => expect([1, 2, 3].map((n) => beat(n).value)).toEqual(highlights));
    fireEvent.change(beat(2), { target: { value: "An editor adds verified context." } });
    expect(beat(2).value).toBe("An editor adds verified context.");
    expect(beat(1).value).toBe(highlights[0]);
    expect(
      (screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement).value,
    ).toContain("SCRIPT: An editor adds verified context.");
    expect(vi.mocked(draftQueueReelSlides)).toHaveBeenCalledTimes(1);
  });
});
describe("A story video is made from one script, with a strap line that changes at each beat", () => {
  const lines = [
    "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
    "The regulator says a weaker shilling and costlier fuel pushed up what power producers are paid.",
    "A home using 100 units a month will pay about KSh 456 more from the December bill.",
  ];
  it("An editor typing a three-line script sees a subtitle box for each beat, already filled in", () => {
    render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, headline: "Power Bills Climb Again" }}
        photo={null}
        logo={null}
        previewW={340}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: lines.join("\n") },
    });
    for (const n of [1, 2, 3])
      expect(
        (screen.getByRole("textbox", { name: `Subtitle ${n}` }) as HTMLInputElement).value,
      ).not.toBe("");
    expect(screen.queryByRole("textbox", { name: "Subtitle 4" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("An editor entering a thirteen-word video headline is asked to shorten it before making the video", () => {
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Video headline" }), {
      target: { value: "THE NEW RULE CHANGES EVERY SINGLE POWER BILL IN KENYA FROM THIS DECEMBER" },
    });
    expect(screen.getByRole("alert").textContent).toMatch(/12 words or fewer/);
  });
  it("An editor pasting a script laid out as scenes sees each beat with its title, subtitle and script, and the top title as the video headline", () => {
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    const pasted = [
      "TITLE: State House Seeks Extra KSh8.4 Billion for 2027/28",
      "",
      "SCENE 1",
      "TITLE: State House Wants More Money",
      "SUBTITLE: Says its proposed budget is not enough",
      "SCRIPT: State House wants Parliament to add KSh8.427 billion to its proposed budget. It says the ceiling is not enough.",
      "",
      "SCENE 2",
      "TITLE: Where Would the Money Go?",
      "SUBTITLE: Most of the extra cash is for operations",
      "SCRIPT: Most of the additional money is intended for day-to-day operations.",
      "",
      "SCENE 3",
      "TITLE: Parliament Must Decide",
      "SUBTITLE: The request is not yet approved",
      "SCRIPT: But this is only a funding request, not money that State House has already been given.",
    ].join("\n");
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: pasted },
    });
    expect(
      (screen.getByRole("textbox", { name: "Video headline" }) as HTMLInputElement).value,
    ).toBe("State House Seeks Extra KSh8.4 Billion for 2027/28");
    expect((screen.getByRole("textbox", { name: "Title 2" }) as HTMLInputElement).value).toBe(
      "Where Would the Money Go?",
    );
    expect((screen.getByRole("textbox", { name: "Subtitle 3" }) as HTMLInputElement).value).toBe(
      "The request is not yet approved",
    );
    expect((screen.getByRole("textbox", { name: "Script 1" }) as HTMLTextAreaElement).value).toBe(
      "State House wants Parliament to add KSh8.427 billion to its proposed budget. It says the ceiling is not enough.",
    );
    expect(screen.queryByRole("textbox", { name: "Script 4" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
describe("Picture Post reels run at least 21 seconds with three different pictures", () => {
  it("An editor opening the video maker sees a 21-second video with three scenes", () => {
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    expect(screen.getByText(/21 seconds, 3 scenes/)).toBeTruthy();
  });
  it("An editor adding and removing scenes sees the video stay the same length", () => {
    render(<MotionReelPanel spec={DEFAULT_CARD_SPEC} photo={null} logo={null} previewW={340} />);
    for (const count of [4, 5, 6]) {
      fireEvent.click(screen.getByRole("button", { name: "Add scene" }));
      expect(screen.getByText(new RegExp(`21 seconds, ${count} scenes`))).toBeTruthy();
    }
    for (let count = 7; count <= 30; count++)
      fireEvent.click(screen.getByRole("button", { name: "Add scene" }));
    expect(screen.getByText(/21 seconds, 30 scenes/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add scene" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    for (let scene = 30; scene > 6; scene--)
      fireEvent.click(screen.getByRole("button", { name: `Remove scene ${scene}` }));
    fireEvent.click(screen.getByRole("button", { name: "Remove scene 6" }));
    expect(screen.getByText(/21 seconds, 5 scenes/)).toBeTruthy();
  });
});
describe("Saved videos reopen with playback and download", () => {
  it("An editor reopening a saved reel sees the saved video and its download link", async () => {
    const { container } = render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, videoUrl: "https://media.example/saved.mp4" } as never}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    await waitFor(() =>
      expect(container.querySelector("video")?.getAttribute("src")).toBe(
        "https://media.example/saved.mp4",
      ),
    );
    expect(screen.getByRole("link", { name: /download video/i }).getAttribute("href")).toBe(
      "https://media.example/saved.mp4",
    );
  });
});
describe("Viewers see the opening slide title before playing a video", () => {
  it("An editor reopening a saved reel sees its title-bearing cover without starting playback", async () => {
    const { container } = render(
      <MotionReelPanel
        spec={{
          ...DEFAULT_CARD_SPEC,
          videoUrl: "https://media.example/saved.mp4",
          videoPosterUrl: "https://media.example/title.jpg",
        }}
        photo={null}
        logo={null}
        previewW={340}
      />,
    );
    const player = container.querySelector("video");
    expect(player?.getAttribute("poster")).toBe("https://media.example/title.jpg");
    expect(player?.hasAttribute("autoplay")).toBe(false);
  });
  it("A viewer opening an older reel sees the title-bearing frame before pressing play", () => {
    const { container } = render(<ReelVideoPreview src="https://media.example/older.mp4" />);
    const player = container.querySelector("video");
    if (!player) throw new Error("The saved video player is missing.");
    Object.defineProperty(player, "duration", { value: 12 });
    fireEvent.loadedData(player);
    expect(player.currentTime).toBe(1.3);
    expect(player.paused).toBe(true);
  });
});
describe("Videos can be cleared manually before direct publishing", () => {
  it("An editor must clear a saved video before the direct publishing button is enabled", async () => {
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    const publish = await screen.findByRole("button", { name: "Publish video now" });
    expect((publish as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear video" }));
    await waitFor(() => expect((publish as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(publish);
    await waitFor(() => expect(calls.publish).toHaveBeenCalledWith({ data: { ids: ["v1"] } }));
  });
});

describe("Pictures added to a video stay until they are replaced", () => {
  const stubPictures = () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["picture"]) })),
    );
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        naturalWidth = 1200;
        naturalHeight = 1200;
        set src(_v: string) {
          setTimeout(() => this.onload?.(), 0);
        }
      },
    );
    URL.createObjectURL = vi.fn(() => "blob:picture");
    URL.revokeObjectURL = vi.fn();
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("An editor generating a picture for the second slide has it saved with the post straight away", async () => {
    stubPictures();
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(regenerateQueuePhoto).mockResolvedValueOnce({
      url: "https://media.example/second.png",
      reused: false,
      message: "",
    });
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Generate" })[0]!);
    await screen.findByAltText("Shot 2");
    expect(vi.mocked(saveQueueReelPhotos)).toHaveBeenCalledWith({
      data: { ids: ["p1"], photos: ["https://media.example/second.png", null] },
    });
  });
  it("An editor reopening a post finds the picture generated earlier still on its slide", async () => {
    stubPictures();
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, reelPhotos: [null, "https://media.example/third.png"] }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    expect(await screen.findByAltText("Shot 3")).toBeTruthy();
    expect(screen.queryByAltText("Shot 2")).toBeNull();
  });
  it("An editor adding a clip for the second slide finds no stock search and has an uploaded clip saved straight away", async () => {
    stubPictures();
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(saveQueueReelClip).mockResolvedValueOnce({
      url: "https://media.example/port.mp4",
    });
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use a clip for shot 2" }));
    expect(screen.queryByRole("textbox", { name: "Search free footage" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Upload clip for shot 2"), {
      target: { files: [new File(["footage"], "port.mp4", { type: "video/mp4" })] },
    });
    expect(await screen.findByLabelText("Shot 2 clip")).toBeTruthy();
    await waitFor(() =>
      expect(vi.mocked(saveQueueReelPhotos)).toHaveBeenLastCalledWith({
        data: {
          ids: ["p1"],
          photos: [null, null],
          clips: [null, "https://media.example/port.mp4", null],
        },
      }),
    );
  });
  it("An editor reopening a post finds the clip added earlier still on its slide", async () => {
    stubPictures();
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    render(
      <MotionReelPanel
        spec={{
          ...DEFAULT_CARD_SPEC,
          reelClips: [null, null, "https://media.example/saved-clip.mp4"],
        }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    expect(await screen.findByLabelText("Shot 3 clip")).toBeTruthy();
    expect(screen.queryByLabelText("Shot 2 clip")).toBeNull();
  });
});
describe("Video scripts are rewritten for video and never copied from the article", () => {
  const rewritten = {
    ok: true as const,
    label: "POWER BILLS JUMP",
    headline: "Power bills are about to jump",
    beats: [
      {
        title: "A bigger bill",
        headline: "EPRA adds KSh 4.56 a unit",
        explainer:
          "Your next power bill is about to get heavier, and it has nothing to do with how much you use.",
      },
      {
        title: "The reason",
        headline: "A weaker shilling, costlier fuel",
        explainer:
          "Here is what changed. The regulator says the shilling slipped and fuel got dearer.",
      },
      {
        title: "What to watch",
        headline: "The next review",
        explainer:
          "So the real question is how long the charge stays. That is the number to watch.",
      },
    ],
  };
  it("An editor opening an empty script and pressing Rewrite for video sees the rewritten hook, beats and headline in the script box", async () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(rewriteQueueVideoScript).mockResolvedValueOnce(rewritten);
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.change(screen.getByLabelText("Video length"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Rewrite for video" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement).value,
      ).toContain("Your next power bill is about to get heavier"),
    );
    expect(vi.mocked(rewriteQueueVideoScript)).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ id: "p1", length: "short" }),
    });
    expect((screen.getByLabelText("Video headline") as HTMLInputElement).value).toBe(
      "POWER BILLS ARE ABOUT TO JUMP",
    );
    expect((screen.getByLabelText("Subtitle 3") as HTMLInputElement).value).toBe("The next review");
  });
  it("An editor who has typed a script is asked before a rewrite replaces it, and keeps it by declining", async () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(rewriteQueueVideoScript).mockClear();
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    const mine = [
      "The company opened a new factory this week.",
      "Local workers begin production next month.",
      "Customers should see shorter delivery times.",
    ]
      .map((text, i) => `BEAT ${i + 1}\nSCRIPT: ${text}`)
      .join("\n");
    fireEvent.change(screen.getByRole("textbox", { name: "Story script" }), {
      target: { value: mine },
    });
    fireEvent.click(screen.getByRole("button", { name: "Rewrite for video" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep my script" }));
    expect(vi.mocked(rewriteQueueVideoScript)).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement).value,
    ).toContain("The company opened a new factory this week.");
  });
  it("An editor whose rewrite is refused keeps the script already in the box", async () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(rewriteQueueVideoScript).mockResolvedValueOnce({
      ok: false,
      message: "The rewrite did not meet the script rules.",
    });
    render(
      <MotionReelPanel
        spec={DEFAULT_CARD_SPEC}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rewrite for video" }));
    await waitFor(() => expect(vi.mocked(rewriteQueueVideoScript)).toHaveBeenCalled());
    expect(
      (screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement).value,
    ).toBe("");
  });
});

describe("A video's label is punchy and about the story, never a generic section name", () => {
  it("An editor opening a video for a story filed under Analysis sees a label taken from the story, not the word Analysis", () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    render(
      <MotionReelPanel
        spec={{
          ...DEFAULT_CARD_SPEC,
          category: "Analysis",
          headline: "Cheaper Loans Ahead: CBK Cuts Interest Rates as Inflation Cools",
        }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    expect((screen.getByLabelText("Headline label") as HTMLInputElement).value).toBe(
      "CHEAPER LOANS AHEAD",
    );
    expect((screen.getByLabelText("Video headline") as HTMLInputElement).value).toBe(
      "CBK CUTS INTEREST RATES AS INFLATION COOLS",
    );
  });
  it("An editor opening a breaking story sees the Breaking News label", () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    render(
      <MotionReelPanel
        spec={{
          ...DEFAULT_CARD_SPEC,
          breaking: true,
          category: "Analysis",
          headline: "Cheaper Loans Ahead: CBK Cuts Interest Rates",
        }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    expect((screen.getByLabelText("Headline label") as HTMLInputElement).value).toBe(
      "BREAKING NEWS",
    );
  });
  it("An editor pressing Rewrite for video sees the label the writer gave the story", async () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(rewriteQueueVideoScript).mockResolvedValueOnce({
      ok: true as const,
      label: "POWER BILLS JUMP",
      headline: "Power bills are about to jump",
      beats: [
        {
          title: "A bigger bill",
          headline: "EPRA adds KSh 4.56 a unit",
          explainer:
            "Your next power bill is about to get heavier, and it has nothing to do with how much you use.",
        },
        {
          title: "The reason",
          headline: "A weaker shilling, costlier fuel",
          explainer:
            "Here is what changed. The regulator says the shilling slipped and fuel got dearer.",
        },
        {
          title: "What to watch",
          headline: "The next review",
          explainer:
            "So the real question is how long the charge stays. That is the number to watch.",
        },
      ],
    });
    render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, category: "Analysis" }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rewrite for video" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Headline label") as HTMLInputElement).value).toBe(
        "POWER BILLS JUMP",
      ),
    );
  });
});

describe("Generated scene pictures show what the narrator is saying in that scene", () => {
  const beats = [
    {
      headline: "A new charge",
      explainer: "Your next power bill is about to get heavier and here is the reason.",
      visual: "A woman reading an electricity bill at her kitchen table",
    },
    {
      headline: "Costlier fuel",
      explainer: "The shilling slipped and fuel got dearer so power plants passed it on.",
      visual: "A fuel tanker unloading at a thermal power plant",
    },
    {
      headline: "What to watch",
      explainer: "The question now is how long the extra charge will stay on bills.",
      visual: "A shopkeeper switching off a fridge in a small kiosk at dusk",
    },
  ];
  const open = () => {
    vi.mocked(listQueueVideos).mockResolvedValueOnce({ rows: [] });
    vi.mocked(regenerateQueuePhoto).mockClear();
    vi.mocked(regenerateQueuePhoto).mockResolvedValue({
      url: null,
      reused: false,
      message: "No picture.",
    });
    render(
      <MotionReelPanel
        spec={{ ...DEFAULT_CARD_SPEC, reelSlides: beats }}
        photo={null}
        logo={null}
        previewW={340}
        rowIds={["p1"]}
        rowId="p1"
      />,
    );
  };
  const direction = () =>
    String(
      (vi.mocked(regenerateQueuePhoto).mock.lastCall?.[0] as { data: { direction?: string } }).data
        .direction,
    );

  it("An editor generating the second scene of a three-beat script asks for a picture of what the second beat says", async () => {
    open();
    fireEvent.click(screen.getAllByRole("button", { name: "Generate" })[0]!);
    await waitFor(() => expect(vi.mocked(regenerateQueuePhoto)).toHaveBeenCalled());
    expect(direction()).toContain("The shilling slipped and fuel got dearer");
    expect(direction()).toContain("A fuel tanker unloading at a thermal power plant");
    expect(direction()).not.toContain("A woman reading an electricity bill");
  });
  it("An editor generating the third scene asks for a picture of what the closing beat says", async () => {
    open();
    fireEvent.click(screen.getAllByRole("button", { name: "Generate" })[1]!);
    await waitFor(() => expect(vi.mocked(regenerateQueuePhoto)).toHaveBeenCalled());
    expect(direction()).toContain("how long the extra charge will stay");
    expect(direction()).toContain("A shopkeeper switching off a fridge");
  });
  it("An editor sees each beat's picture brief in the script and keeps it after rewording the beat", () => {
    open();
    const box = screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement;
    expect(box.value).toContain("VISUAL: A fuel tanker unloading at a thermal power plant");
    fireEvent.change(box, {
      target: { value: box.value.replace("The shilling slipped", "The shilling fell") },
    });
    expect(
      (screen.getByRole("textbox", { name: "Story script" }) as HTMLTextAreaElement).value,
    ).toContain("VISUAL: A fuel tanker unloading at a thermal power plant");
  });
});
