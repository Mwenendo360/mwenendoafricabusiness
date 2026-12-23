// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: ReactNode; params?: { slug?: string } }) => (
    <a href={`/${params?.slug ?? ""}`}>{children}</a>
  ),
}));

import { BreakingTicker } from "./BreakingTicker";
import { StoryTags } from "./StoryTags";

afterEach(cleanup);

const NOW = Date.parse("2026-12-03T12:00:00Z");
const story = (id: string, hoursAgo: number) => ({
  id,
  slug: id,
  title: `Headline ${id}`,
  published_at: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
});

describe("Stories leave Breaking 12 hours after publication", () => {
  it("A reader sees a story published two hours ago in the Breaking strip", () => {
    render(<BreakingTicker now={NOW} items={[story("fresh", 2)]} />);
    expect(screen.getByText("Headline fresh")).toBeTruthy();
  });

  it("A reader does not see a story published 13 hours ago in the Breaking strip, even though it is still placed there", () => {
    render(<BreakingTicker now={NOW} items={[story("fresh", 2), story("stale", 13)]} />);
    expect(screen.queryByText("Headline stale")).toBeNull();
  });

  it("A reader sees no Breaking strip at all when every placed story is older than 12 hours", () => {
    render(<BreakingTicker now={NOW} items={[story("old", 30), story("older", 24 * 9)]} />);
    expect(screen.queryByText("Breaking")).toBeNull();
  });

  it("A reader sees each of two breaking headlines once, not repeated", () => {
    render(<BreakingTicker now={NOW} items={[story("one", 1), story("two", 3)]} />);
    expect(screen.getAllByText("Headline one")).toHaveLength(1);
    expect(screen.getAllByText("Headline two")).toHaveLength(1);
  });
});

describe("Newsroom-only tags are never shown to readers", () => {
  it("A reader sees the story's topics but not the editor-placed marker", () => {
    render(<StoryTags tags={["Kenya", "Crude Oil", "editor-placed"]} />);
    expect(screen.getByText("#Kenya")).toBeTruthy();
    expect(screen.getByText("#Crude Oil")).toBeTruthy();
    expect(screen.queryByText(/editor-placed/i)).toBeNull();
  });

  it("A reader sees no topics block when the only tag is a newsroom marker", () => {
    render(<StoryTags tags={["Editor-Placed"]} />);
    expect(screen.queryByRole("list")).toBeNull();
  });
});
