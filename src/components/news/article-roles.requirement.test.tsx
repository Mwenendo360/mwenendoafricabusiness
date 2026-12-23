// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", async (orig) => ({
  ...(await orig<object>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
import { PostEditorForm, type EditablePost } from "./PostEditorForm";
import type { NewsroomRole } from "@/lib/newsroom/roles";

afterEach(cleanup);
const open = (role: NewsroomRole | null, post: EditablePost | null = null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PostEditorForm post={post} role={role} onSaved={() => {}} onCancel={() => {}} />
    </QueryClientProvider>,
  );

describe("Only editors, editors-in-chief and administrators can publish or schedule an article", () => {
  it("A writer opening the article editor is offered Send to editors and no way to publish or schedule", () => {
    open("writer");
    expect(screen.getByRole("button", { name: /Send to editors/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Publish now/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Schedule$/ })).toBeNull();
  });

  it("An editor opening the article editor can publish and schedule from it", () => {
    open("editor");
    expect(screen.getByRole("button", { name: /Publish now/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Schedule$/ })).toBeTruthy();
  });
});

describe("Publish now stays active once an article reaches review", () => {
  const article = (status: string): EditablePost => ({
    id: "00000000-0000-4000-8000-000000000001",
    slug: "",
    title: "A business report",
    excerpt: null,
    body: "A short report awaiting editorial checks.",
    cover_image_url: null,
    tags: [],
    author_name: "By Mwenendo",
    category: "african-business",
    status,
  });

  it("An editor can use Publish now on an article in review despite checklist concerns", () => {
    open("editor", article("review"));
    expect(
      (screen.getByRole("button", { name: /Publish now/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("An editor-in-chief can use Publish now on a scheduled article despite checklist concerns", () => {
    open("editor_in_chief", article("scheduled"));
    expect(
      (screen.getByRole("button", { name: /Publish now/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("An administrator can use Publish now on a published article despite checklist concerns", () => {
    open("admin", article("published"));
    expect(
      (screen.getByRole("button", { name: /Publish now/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("An editor still needs clear checklist checks to publish a draft", () => {
    open("editor", article("draft"));
    expect(
      (screen.getByRole("button", { name: /Publish now/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("A writer cannot publish an article that has reached review", () => {
    open("writer", article("review"));
    expect(screen.queryByRole("button", { name: /Publish now/ })).toBeNull();
  });
});
