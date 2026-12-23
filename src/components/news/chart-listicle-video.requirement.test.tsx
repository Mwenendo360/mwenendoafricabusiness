// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: ReactNode; params?: { slug?: string } }) => (
    <a href={`/${params?.slug ?? ""}`}>{children}</a>
  ),
}));

import { StoryBody } from "./StoryBody";

afterEach(cleanup);

const video = {
  url: "https://media.example/chart.mp4",
  poster: "https://media.example/chart.jpg",
  shape: "wide" as const,
  title: "Africa's largest economies",
};
const listicle = [
  "Paragraph one leads the ranking.",
  "Paragraph two names the runners-up.",
  "Paragraph three gives the combined total.",
  "## 1. South Africa: $400B",
  "Paragraph four describes first place.",
  "## 2. Egypt: $350B",
  "Paragraph five describes second place.",
].join("\n\n");

/** True when `first` comes before `second` on the page. */
const before = (first: Element, second: Element) =>
  Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("A published chart listicle shows its chart video after the third paragraph", () => {
  it("A reader finds the chart video between the third paragraph and the first ranked entry", () => {
    render(<StoryBody slug="top-economies" body={listicle} chartVideo={video} />);
    const player = screen.getByLabelText("Animated chart: Africa's largest economies");
    expect(player.getAttribute("src")).toBe(video.url);
    expect(before(screen.getByText("Paragraph three gives the combined total."), player)).toBe(
      true,
    );
    expect(before(player, screen.getByText("1. South Africa: $400B"))).toBe(true);
    expect(before(player, screen.getByText("Paragraph four describes first place."))).toBe(true);
  });

  it("A reader sees the chart video once, however many sections the listicle has", () => {
    render(
      <StoryBody
        slug="top-economies"
        body={listicle}
        chartVideo={video}
        related={[{ slug: "other", title: "Another story" }]}
      />,
    );
    expect(screen.getAllByTestId("chart-video")).toHaveLength(1);
  });

  it("A reader of a two-paragraph listicle finds the chart video after its last paragraph", () => {
    render(
      <StoryBody
        slug="short"
        body={"Only the lead.\n\nAnd one more paragraph."}
        chartVideo={video}
      />,
    );
    expect(
      before(screen.getByText("And one more paragraph."), screen.getByTestId("chart-video")),
    ).toBe(true);
  });

  it("A reader of an ordinary story, with no chart behind it, sees no chart video", () => {
    render(<StoryBody slug="plain" body={listicle} />);
    expect(screen.queryByTestId("chart-video")).toBeNull();
  });
});

describe("Website chart and podcast videos use landscape, while other videos keep their shape", () => {
  for (const shape of ["vertical", "square", "wide"] as const) {
    it(`A reader sees a ${shape} chart in a 16:9 listicle player without changing the video file`, () => {
      render(<StoryBody slug="top-economies" body={listicle} chartVideo={{ ...video, shape }} />);
      const player = screen.getByLabelText("Animated chart: Africa's largest economies");
      expect((player as HTMLVideoElement).style.aspectRatio).toBe("16 / 9");
      expect(player.getAttribute("src")).toBe(video.url);
    });
  }
});
