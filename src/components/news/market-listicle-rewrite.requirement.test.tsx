// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AFRICAN_GDP } from "@/lib/newsroom/market-race";
import { marketProjectSchema } from "@/lib/newsroom/market-social";
const calls = vi.hoisted(() => ({
  open: vi.fn(),
  rewrite: vi.fn(),
  save: vi.fn(),
  publish: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/market-race.functions", () => ({
  openMarketListicle: calls.open,
  rewriteMarketListicle: calls.rewrite,
  saveMarketListicle: calls.save,
  linkMarketListicle: vi.fn(),
}));
vi.mock("@/lib/news-posts.functions", () => ({ setPostStatus: calls.publish }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
import { MarketListicle } from "./MarketListicle";
const project = marketProjectSchema.parse({
  dataset: AFRICAN_GDP,
  shape: "wide",
  seconds: 60,
  top: 10,
  fps: 30,
  start: 2000,
  end: 2025,
  sound: true,
});
const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MarketListicle chartId="55555555-5555-4555-8555-555555555555" onDone={() => {}} />
    </QueryClientProvider>,
  );
afterEach(cleanup);
describe("Listicles use AI only when an editor requests a rewrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    calls.open.mockResolvedValue({ project, article: null });
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  it("An editor opening a listicle sees an AI rewrite option without spending AI credit", async () => {
    show();
    await screen.findByRole("button", { name: "AI rewrite" });
    expect(calls.rewrite).not.toHaveBeenCalled();
  });
  it("An editor requesting a rewrite can undo it without saving or publishing", async () => {
    calls.rewrite.mockResolvedValue({ body: "Rewritten article for review." });
    show();
    const button = await screen.findByRole("button", { name: "AI rewrite" });
    const original = (screen.getByLabelText("Article") as HTMLTextAreaElement).value;
    fireEvent.click(button);
    await waitFor(() =>
      expect((screen.getByLabelText("Article") as HTMLTextAreaElement).value).toBe(
        "Rewritten article for review.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo AI rewrite" }));
    expect((screen.getByLabelText("Article") as HTMLTextAreaElement).value).toBe(original);
    expect(calls.save).not.toHaveBeenCalled();
    expect(calls.publish).not.toHaveBeenCalled();
  });
  it("An editor keeps their draft when the rewrite cannot be completed", async () => {
    calls.rewrite.mockRejectedValue(
      new Error("AI credits are exhausted. Your draft is unchanged."),
    );
    show();
    const button = await screen.findByRole("button", { name: "AI rewrite" });
    const original = (screen.getByLabelText("Article") as HTMLTextAreaElement).value;
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toContain("Your draft is unchanged");
    expect((screen.getByLabelText("Article") as HTMLTextAreaElement).value).toBe(original);
  });
});
