// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/newsroom/social-control.functions", () => {
  const names = [
    "saveQueueCardImage",
    "regenerateQueuePhoto",
    "resetQueuePostToAi",
    "rewriteQueueCaption",
    "rewriteQueueCardHeadline",
    "suggestQueueCardHeadlines",
    "saveQueuePost",
    "setQueueControlMode",
    "setQueueEditHold",
  ];
  return Object.fromEntries(names.map((n) => [n, vi.fn(async () => ({ ok: true }))]));
});
vi.mock("@/lib/inline-images.functions", () => ({
  listImageLibrary: vi.fn(),
  uploadInlineImage: vi.fn(),
  importExternalImage: vi.fn(),
}));
vi.mock("./MotionReelPanel", () => ({ MotionReelPanel: () => null }));
import { FacebookPostEditor } from "./FacebookPostEditor";
import type { SocialQueueRow } from "@/lib/newsroom/social-control.functions";
afterEach(cleanup);
function open() {
  const row = {
    id: "q1",
    platform: "facebook",
    post_kind: "picture",
    text: "Local businesses will benefit from a new finance programme next month.",
    control_mode: "hybrid",
    image_url: null,
    card_spec: null,
  } as unknown as SocialQueueRow;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FacebookPostEditor rows={[row]} open onOpenChange={() => {}} onSaved={() => {}} />
    </QueryClientProvider>,
  );
}
describe("Social leads use complete sentences and Mwenendo house style", () => {
  it("An editor leaving the social lead field sees British spelling and natural punctuation", () => {
    open();
    const lead = screen.getByDisplayValue(
      "Local businesses will benefit from a new finance programme next month.",
    );
    fireEvent.change(lead, {
      target: {
        value: "Local organizations will open a new center — businesses can apply next month.",
      },
    });
    fireEvent.blur(lead);
    expect((lead as HTMLTextAreaElement).value).toContain(
      "Local organisations will open a new centre, businesses can apply next month.",
    );
  });
  it("An editor with an unfinished social lead sees the reason and cannot save it", () => {
    open();
    fireEvent.change(
      screen.getByDisplayValue(
        "Local businesses will benefit from a new finance programme next month.",
      ),
      { target: { value: "Local businesses will benefit from financing with" } },
    );
    expect(screen.getByRole("alert").textContent).toMatch(/complete sentence/i);
    expect((screen.getByRole("button", { name: "Save post" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
