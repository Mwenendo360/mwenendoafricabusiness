// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  save: vi.fn(async () => ({ id: "e1", status: "ready" })),
  clear: vi.fn(async () => ({ ok: true, pages: 4 })),
  publish: vi.fn(async () => ({ status: "published", pages: [] })),
  character: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/podcast.functions", () => ({
  savePodcastEpisode: calls.save,
  clearPodcastEpisode: calls.clear,
  publishPodcastEpisode: calls.publish,
  deletePodcastCharacter: vi.fn(),
  draftPodcastScript: vi.fn(),
  rewritePodcastTitle: vi.fn(),
  savePodcastCharacter: calls.character,
  savePodcastVideo: vi.fn(),
  searchPodcastStories: vi.fn(async () => ({ stories: [] })),
  setPodcastPortrait: vi.fn(),
  voicePodcastTurns: vi.fn(),
}));
vi.mock("@/lib/newsroom/podcast-presenter.functions", () => ({
  preparePodcastPresenter: vi.fn(),
  startPodcastPresenterClip: vi.fn(),
  checkPodcastPresenterClip: vi.fn(),
  listPodcastListenClips: vi.fn(async () => ({ clips: [] })),
  startPodcastListenClip: vi.fn(),
  checkPodcastListenClip: vi.fn(),
}));
vi.mock("@/lib/newsroom/podcast-render", () => ({
  seekPodcastTalk: vi.fn(async () => undefined),
  drawPodcastAt: vi.fn(),
  drawPodcastCoverFor: vi.fn(),
  podcastPlan: () => ({ durationMs: 1000 }),
  renderPodcast: vi.fn(),
  renderPodcastPoster: vi.fn(),
}));
vi.mock("@/lib/newsroom/reel-template", () => ({ loadTvFonts: async () => undefined }));
vi.mock("./ReelVideoPreview", () => ({ ReelVideoPreview: () => null }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { PodcastStudio } from "./PodcastStudio";
import type { PodcastCharacter, PodcastEpisode } from "@/lib/newsroom/podcast.functions";

const episode = (extra: Partial<PodcastEpisode>): PodcastEpisode => ({
  id: "e1",
  repeat: null,
  postId: null,
  storyTitle: null,
  title: "Shilling Under Pressure",
  topicNotes: "Notes",
  format: "interview",
  shape: "wide",
  length: "standard",
  speakers: [],
  script: "Amina Host: Welcome.",
  status: "ready",
  videoUrl: "https://media.example/episode.mp4",
  posterUrl: null,
  seconds: 120,
  airAt: null,
  publishedAt: null,
  updatedAt: "2026-12-04T10:00:00Z",
  cleared: false,
  social: [],
  ...extra,
});
const open = (extra: Partial<PodcastEpisode> = {}) =>
  render(
    <PodcastStudio
      episode={episode(extra)}
      characters={[]}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );

afterEach(cleanup);
describe("Once a speaker has been assigned a voice, keep it for future episodes", () => {
  const character: PodcastCharacter = {
    id: "c1",
    name: "Amina Host",
    title: "Host",
    seat: "host",
    voice: "coral",
    portraitUrl: null,
  };
  const show = (characters: PodcastCharacter[] = [character]) =>
    render(
      <PodcastStudio
        episode={episode({ speakers: [character] })}
        characters={characters}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
  const chooseVoice = () => {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Voice of Amina Host" }), {
      key: "ArrowDown",
    });
    fireEvent.click(screen.getByRole("option", { name: /Onyx/ }));
  };
  beforeEach(() => {
    calls.character.mockReset();
    calls.character.mockResolvedValue({ character: { ...character, voice: "onyx" } });
    HTMLElement.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.hasPointerCapture = () => false;
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  });
  it("An editor selecting a speaker voice saves that voice to the character without saving the episode", async () => {
    show();
    chooseVoice();
    await waitFor(() =>
      expect(calls.character).toHaveBeenCalledWith({
        data: { id: "c1", name: "Amina Host", title: "Host", seat: "host", voice: "onyx" },
      }),
    );
  });
  it("An editor removing and readding a speaker keeps the newly assigned voice before the character list refreshes", async () => {
    show();
    chooseVoice();
    await waitFor(() => expect(calls.character).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Take Amina Host out of the episode" }));
    fireEvent.click(screen.getByRole("button", { name: /Amina Host.*Host/ }));
    expect(screen.getByRole("combobox", { name: "Voice of Amina Host" }).textContent).toMatch(
      /Onyx/,
    );
  });
  it("An editor reopening the studio uses the voice read from the saved character", () => {
    render(
      <PodcastStudio
        episode={null}
        characters={[{ ...character, voice: "onyx" }]}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Amina Host.*Host/ }));
    expect(screen.getByRole("combobox", { name: "Voice of Amina Host" }).textContent).toMatch(
      /Onyx/,
    );
  });
  it("An editor sees a failed voice save and the speaker keeps the previous voice", async () => {
    calls.character.mockRejectedValue(new Error("The character could not be saved."));
    show();
    chooseVoice();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The character could not be saved.",
    );
    expect(screen.getByRole("combobox", { name: "Voice of Amina Host" }).textContent).toMatch(
      /Coral/,
    );
  });
});
describe("Podcast episodes are cleared by an editor before they are published to the social pages", () => {
  beforeEach(() => {
    calls.save.mockClear();
    calls.clear.mockClear();
    calls.publish.mockClear();
    calls.save.mockResolvedValue({ id: "e1", status: "ready" });
  });

  it("An editor who has just made an episode in the studio is offered Clear there, and Publish now only once it is cleared", async () => {
    open();
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(calls.clear).toHaveBeenCalledWith({ data: { id: "e1" } }));
    expect(calls.publish).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(calls.publish).toHaveBeenCalledWith({ data: { id: "e1" } }));
  });

  it("An editor opening a cleared episode in the studio can publish it from there without clearing it again", async () => {
    open({ cleared: true });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(calls.publish).toHaveBeenCalledWith({ data: { id: "e1" } }));
  });

  it("An editor who changed the episode after its video was made cannot clear the old video from the studio", async () => {
    calls.save.mockResolvedValue({ id: "e1", status: "draft" });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Make the episode again/);
    expect(calls.clear).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
  });
});
