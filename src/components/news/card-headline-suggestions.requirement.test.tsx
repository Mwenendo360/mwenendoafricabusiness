// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BETTER = "Kenya Courts German Backing to Unlock Loans for Small Firms Without Land";
const mocks = vi.hoisted(() => ({ suggest: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => {
  const names = [
    "saveQueueCardImage",
    "regenerateQueuePhoto",
    "resetQueuePostToAi",
    "rewriteQueueCaption",
    "rewriteQueueCardHeadline",
    "saveQueuePost",
    "setQueueControlMode",
    "setQueueEditHold",
  ];
  return {
    ...Object.fromEntries(names.map((n) => [n, vi.fn(async () => ({ ok: true }))])),
    suggestQueueCardHeadlines: mocks.suggest,
  };
});
vi.mock("@/lib/inline-images.functions", () => ({
  listImageLibrary: vi.fn(),
  uploadInlineImage: vi.fn(),
  importExternalImage: vi.fn(),
}));
vi.mock("./MotionReelPanel", () => ({ MotionReelPanel: () => null }));
import { FacebookPostEditor } from "./FacebookPostEditor";
import type { SocialQueueRow } from "@/lib/newsroom/social-control.functions";

beforeEach(() => {
  mocks.suggest.mockReset();
  mocks.suggest.mockResolvedValue({
    options: [
      {
        text: "Kenya and Germany in Talks",
        ok: false,
        issues: ["too_short"],
        problems: ["the strap is 5 words, the house rule is 10 to 15"],
      },
      { text: BETTER, ok: true, issues: [] },
    ],
  });
});
afterEach(cleanup);

function open(headline: string) {
  const row = {
    id: "q1",
    platform: "facebook",
    post_kind: "picture",
    text: "Kenya is discussing new ways to help small firms borrow.",
    control_mode: "hybrid",
    image_url: null,
    card_spec: null,
    image_text: headline,
  } as unknown as SocialQueueRow;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FacebookPostEditor rows={[row]} open onOpenChange={() => {}} onSaved={() => {}} />
    </QueryClientProvider>,
  );
}

describe("A card headline that fails the house checks is offered better alternatives automatically", () => {
  it("An editor opening a post whose card headline is too short is shown a better headline without pressing a button", async () => {
    open("Small Firms Loans");
    await waitFor(() => expect(screen.getByText(BETTER)).toBeTruthy(), { timeout: 4000 });
    expect(mocks.suggest).toHaveBeenCalledTimes(1);
    expect(mocks.suggest.mock.calls[0]?.[0]).toMatchObject({
      data: { id: "q1", draft: "Small Firms Loans" },
    });
  });

  it("An editor is told which check the card headline fails", () => {
    open("Small Firms Loans");
    expect(screen.getByRole("status").textContent).toMatch(/3 words, the house rule is 10 to 15/);
  });

  it("An alternative offered automatically never includes one that fails the checks when a passing one exists", async () => {
    open("Small Firms Loans");
    await waitFor(() => expect(screen.getByText(BETTER)).toBeTruthy(), { timeout: 4000 });
    expect(screen.queryByText("Kenya and Germany in Talks")).toBeNull();
  });

  it("An editor is told when no headline that passes every check came back", async () => {
    mocks.suggest.mockResolvedValue({ options: [] });
    open("Small Firms Loans");
    await waitFor(
      () =>
        expect(screen.getByRole("status").textContent).toMatch(
          /No headline that passes every check came back/,
        ),
      { timeout: 4000 },
    );
  });

  it("An editor opening a post whose card headline passes every check is not sent alternatives", async () => {
    open("Safaricom Cuts M-Pesa Fees for Small Traders After Record Profit Jump");
    await new Promise((r) => setTimeout(r, 1800));
    expect(mocks.suggest).not.toHaveBeenCalled();
    expect(screen.queryByText(/Fails the house checks/)).toBeNull();
  });
});
