// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const drawn = vi.hoisted(() => ({ race: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/market-race-canvas", () => ({
  drawMarketRace: drawn.race,
  loadMarketArt: vi.fn(async () => ({ flags: new Map(), logo: null })),
  marketPaint: () => ({}),
}));
vi.mock("@/lib/newsroom/market-race.functions", () => ({
  clearMarketChart: vi.fn(),
  fetchMarketTopic: vi.fn(),
  publishMarketChart: vi.fn(),
  saveMarketChart: vi.fn(),
  setMarketChartAirTime: vi.fn(),
  fetchMarketRecord: vi.fn(),
  searchMarketRecords: vi.fn(),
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
vi.mock("@/components/brand/MwenendoLogo", () => ({ MWENENDO_LOGO_URL: "/logo.png" }));
vi.mock("./MarketResearch", () => ({ MarketResearch: () => null }));
vi.mock("./AirTimeControl", () => ({ AirTimeControl: () => null }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { AFRICAN_GDP } from "@/lib/newsroom/market-race";
import { MarketRaceEditor } from "./MarketRaceStudio";

const project = {
  dataset: AFRICAN_GDP,
  shape: "wide" as const,
  seconds: 60,
  top: 10 as const,
  fps: 30 as const,
  start: 2000,
  end: 2025,
  sound: true,
};
/** Hands the editor a file, as picking it in the file window does. */
const pick = (box: HTMLElement, name: string, text: string) => {
  const file = new File([text], name, { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  const input = box.querySelector('input[type="file"]');
  if (!input) throw new Error("The studio has no file input.");
  fireEvent.change(input, { target: { files: [file] } });
};
const field = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const lastDrawn = () =>
  (drawn.race.mock.calls.at(-1)?.[1] ?? { rows: [] }) as {
    title: string;
    rows: { country: string; year: number; value: number }[];
  };

afterEach(cleanup);
describe("Imported figures fill the chart, the form and a visible table", () => {
  beforeEach(() => {
    drawn.race.mockClear();
  });

  it("An editor importing company figures for a listed idea sees them in the chart, the form and the figures table", async () => {
    const { container } = render(
      <MarketRaceEditor
        initial={{ id: null, project, stage: "draft", airAt: null, ideaId: "kenya-1" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Import figures for this idea/ }));
    pick(
      container,
      "nse.csv",
      "Year,Company,Value\n2024,Safaricom,600000000000\n2024,Equity Group,170000000000\n2025,Safaricom,750000000000\n2025,Equity Group,190000000000\n",
    );
    const table = await screen.findByRole("table", { name: "Figures loaded" });
    expect(within(table).getAllByText("Safaricom")).toHaveLength(2);
    expect(within(table).getAllByText("Equity Group")).toHaveLength(2);
    expect(field("Title")).toBe("Kenya's Largest Companies by Market Cap (NSE)");
    expect(field("Metric")).toBe("Market capitalisation, KSh");
    expect(screen.getByRole("combobox", { name: "Start year" }).textContent).toContain("2024");
    expect(screen.getByRole("combobox", { name: "End year" }).textContent).toContain("2025");
    await waitFor(() =>
      expect(lastDrawn().rows.map((r) => r.country)).toEqual([
        "Safaricom",
        "Equity Group",
        "Safaricom",
        "Equity Group",
      ]),
    );
  });

  it("An editor importing their own figures gets a title from the file, not the previous chart's title", async () => {
    const { container } = render(<MarketRaceEditor />);
    pick(
      container,
      "kenya-bank-profits.csv",
      "year,bank,net profit\n2023,KCB,37000000000\n2023,Equity,43000000000\n2024,KCB,61000000000\n2024,Equity,48000000000\n",
    );
    const table = await screen.findByRole("table", { name: "Figures loaded" });
    expect(within(table).getAllByText("KCB")).toHaveLength(2);
    expect(field("Title")).toBe("Kenya bank profits");
    expect(field("Metric")).toBe("Net profit");
    expect(field("Source name")).toBe("Editor supplied");
    await waitFor(() => expect(lastDrawn().title).toBe("Kenya bank profits"));
  });

  it("An editor importing a sheet with one column per year sees every reported figure and no blanks turned into zero", async () => {
    const { container } = render(<MarketRaceEditor />);
    pick(
      container,
      "counties.csv",
      'County,2022,2023\nNairobi,"3,400,000",3600000\nMombasa,,700000\n',
    );
    const table = await screen.findByRole("table", { name: "Figures loaded" });
    expect(within(table).getAllByText("Nairobi")).toHaveLength(2);
    expect(within(table).getAllByText("Mombasa")).toHaveLength(1);
    await waitFor(() => expect(lastDrawn().rows).toHaveLength(3));
    expect(lastDrawn().rows.find((r) => r.country === "Nairobi" && r.year === 2022)?.value).toBe(
      3_400_000,
    );
  });

  it("An editor importing a file the chart cannot read is told why and keeps the figures already loaded", async () => {
    const { container } = render(<MarketRaceEditor />);
    pick(container, "notes.csv", "Company,Sector\nSafaricom,Telecoms\n");
    expect((await screen.findByRole("alert")).textContent).toMatch(/year/i);
    expect(field("Title")).toBe(AFRICAN_GDP.title);
    expect(
      within(screen.getByRole("table", { name: "Figures loaded" })).getAllByText("Kenya").length,
    ).toBeGreaterThan(0);
  });
});
