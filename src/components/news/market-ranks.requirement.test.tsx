// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AFRICAN_GDP, marketYears, type MarketDataset } from "@/lib/newsroom/market-race";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/market-race.functions", () => ({
  clearMarketChart: vi.fn(),
  fetchMarketTopic: vi.fn(),
  publishMarketChart: vi.fn(),
  saveMarketChart: vi.fn(),
  setMarketChartAirTime: vi.fn(),
}));
vi.mock("@/lib/newsroom/market-sound", () => ({
  DEFAULT_MARKET_SOUND_STYLE: "broadcast",
  DEFAULT_MARKET_SOUND_VOLUME: 0.85,
  MARKET_SOUND_STYLES: [
    { id: "broadcast", label: "Newsroom Broadcast", description: "" },
    { id: "editorial", label: "Clean Editorial", description: "" },
    { id: "pulse", label: "Market Momentum", description: "" },
    { id: "minimal", label: "Minimal Ticks", description: "" },
  ],
  marketCues: () => [],
  marketEntrantCues: () => [],
  marketSoundSummary: () => ({ years: 0, overtakes: 0, leads: 0, entrants: 0 }),
  playMarketUiSound: vi.fn(),
  renderMarketSound: vi.fn(),
}));
vi.mock("@/lib/newsroom/reel-template", () => ({ loadTvFonts: vi.fn(async () => undefined) }));
vi.mock("./MarketResearch", () => ({ MarketResearch: () => null }));
vi.mock("./AirTimeControl", () => ({ AirTimeControl: () => null }));
import { MarketRaceEditor } from "./MarketRaceStudio";

type Label = { text: string; x: number; y: number };
let labels: Label[] = [];
// jsdom has no canvas rasteriser. Record the real renderer's painted text,
// not a mocked frame helper, so removing it from the editor breaks this rule.
beforeEach(() => {
  labels = [];
  const context = {
    fillRect: () => {
      labels = [];
    },
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    measureText: () => ({ width: 0 }),
    fillText: (text: string, x: number, y: number) => {
      labels.push({ text, x, y });
    },
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    drawImage: vi.fn(),
  };
  // Only the first fillRect clears a frame; other rectangles paint within it.
  context.fillRect = (_x?: number, _y?: number, w?: number, h?: number) => {
    if (w === 1280 && h === 720) labels = [];
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const open = (dataset: MarketDataset, top: 5 | 10 = 10) => {
  const years = marketYears(dataset);
  return render(
    <MarketRaceEditor
      initial={{
        id: null,
        stage: "draft",
        airAt: null,
        ideaId: null,
        project: {
          dataset,
          shape: "wide",
          seconds: 60,
          top,
          fps: 30,
          start: years[0] ?? 2011,
          end: years.at(-1) ?? 2012,
          sound: false,
        },
      }}
    />,
  );
};
const ranks = () => labels.filter((label) => label.x === 70).map((label) => label.text);
const sparse = {
  ...AFRICAN_GDP,
  rows: AFRICAN_GDP.rows.filter(
    (row) => row.country === "Kenya" && (row.year === 2011 || row.year === 2012),
  ),
};

describe("Chart numbering is never blank, with 1 to 10 in every year and frame", () => {
  it("An editor with fewer than ten reported names still sees numbers 1 through 10 throughout playback", async () => {
    open(sparse);
    await waitFor(() =>
      expect(ranks()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]),
    );
    for (const value of ["1", "500", "999", "1000"]) {
      fireEvent.change(screen.getByRole("slider", { name: "Animation timeline" }), {
        target: { value },
      });
      expect(ranks()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    }
  });

  it("An editor sees one ranked name in each of ten slots when countries enter and leave the top ten between years", async () => {
    open(AFRICAN_GDP);
    await waitFor(() => expect(ranks()).toHaveLength(10));
    const names = new Set(AFRICAN_GDP.rows.map((row) => row.country));
    for (let value = 0; value <= 1000; value += 20) {
      fireEvent.change(screen.getByRole("slider", { name: "Animation timeline" }), {
        target: { value: String(value) },
      });
      const rankLabels = labels.filter((label) => label.x === 70);
      const nameLabels = labels.filter((label) => names.has(label.text));
      expect(nameLabels).toHaveLength(10);
      for (const rank of rankLabels)
        expect(nameLabels.filter((label) => label.y === rank.y)).toHaveLength(1);
    }
  }, 30_000);

  it("An editor choosing a top-five chart sees numbers 1 through 5 even with fewer reported names", async () => {
    open(sparse, 5);
    await waitFor(() => expect(ranks()).toEqual(["1", "2", "3", "4", "5"]));
    fireEvent.change(screen.getByRole("slider", { name: "Animation timeline" }), {
      target: { value: "700" },
    });
    expect(ranks()).toEqual(["1", "2", "3", "4", "5"]);
  });
});
