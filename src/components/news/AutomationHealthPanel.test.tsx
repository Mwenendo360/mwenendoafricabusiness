// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AutomationHealthPanel, type AutomationHealthData } from "./AutomationHealthPanel";

const SAMPLE_AUTOMATION: AutomationHealthData = {
  enabled: true,
  emergency_stop: false,
  interval_minutes: 15,
  running: false,
  last_run: {
    finished_at: "2026-12-18T10:00:00.000Z",
    items_fetched: 24,
    leads: 6,
    published: 2,
    failures: 0,
  },
  next_cycle_at: "2026-12-18T10:15:00.000Z",
  last_error: null,
  stage: "idle",
  stage_health: [
    {
      stage: "feeds",
      status: "ok",
      duration_ms: 420,
      at: "2026-12-18T10:00:00.000Z",
    },
  ],
  buffer_configured: true,
  did_configured: false,
};

describe("AutomationHealthPanel", () => {
  it("starts collapsed by default and toggles open and closed", () => {
    render(<AutomationHealthPanel automation={SAMPLE_AUTOMATION} operatingMode="autonomous" />);

    const expandButton = screen.getByRole("button", { name: /expand/i });
    expect(expandButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Items fetched")).toBeNull();
    expect(screen.queryByText("Feed ingestion")).toBeNull();

    fireEvent.click(expandButton);

    const collapseButton = screen.getByRole("button", { name: /collapse/i });
    expect(collapseButton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Items fetched")).toBeTruthy();
    expect(screen.getByText("Feed ingestion")).toBeTruthy();

    fireEvent.click(collapseButton);

    expect(screen.getByRole("button", { name: /expand/i }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByText("Items fetched")).toBeNull();
  });
});
