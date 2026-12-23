// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("./PostEditorForm", () => ({ PostEditorForm: () => <div>Article editor</div> }));
vi.mock("./IntakePanel", () => ({ IntakePanel: () => <div>Source tools</div> }));
import { NewsroomRail } from "./NewsroomRail";
import { NewArticleDesk } from "./NewArticleDesk";
import type { NewsroomRole } from "@/lib/newsroom/roles";

afterEach(cleanup);
const openAs = (role: NewsroomRole, onSelect = vi.fn()) => {
  render(<NewsroomRail role={role} active="Board" onSelect={onSelect} />);
  return { rail: within(screen.getByTestId("newsroom-rail")), onSelect };
};

describe("People in the newsroom only see the tools for their role", () => {
  it("A writer's menu offers the workflow board, the articles list and New article, and nothing else", () => {
    const { rail } = openAs("writer");
    expect(rail.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Collapse the menu",
      "Workflow board",
      "Articles",
    ]);
    expect(rail.getAllByRole("link").map((l) => l.textContent)).toEqual(["New article"]);
  });

  it("An editor's menu adds the desks for intake, media and publishing but no Settings and no Team and roles", () => {
    const { rail } = openAs("editor");
    expect(rail.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Collapse the menu",
      "Workflow board",
      "Articles",
      "News desk",
      "Picture gallery",
      "Mwenendo TV",
      "Distribution",
      "Readership",
    ]);
    expect(rail.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(rail.queryByRole("button", { name: "Team and roles" })).toBeNull();
  });

  it("An editor-in-chief's menu has no Settings and no Team and roles", () => {
    const { rail } = openAs("editor_in_chief");
    expect(rail.getByRole("button", { name: "Distribution" })).toBeTruthy();
    expect(rail.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(rail.queryByRole("button", { name: "Team and roles" })).toBeNull();
  });

  it("The administrator's menu includes Settings and Team and roles", () => {
    const { rail } = openAs("admin");
    expect(rail.getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(rail.getByRole("button", { name: "Team and roles" })).toBeTruthy();
  });

  it("The administrator choosing Team and roles opens the list of people inside the newsroom", () => {
    const { rail, onSelect } = openAs("admin");
    fireEvent.click(rail.getByRole("button", { name: "Team and roles" }));
    expect(onSelect).toHaveBeenCalledWith("Team");
  });

  it("Choosing a section in the menu opens that section", () => {
    const { rail, onSelect } = openAs("editor");
    fireEvent.click(rail.getByRole("button", { name: "Articles" }));
    expect(onSelect).toHaveBeenCalledWith("Articles");
  });

  it("A writer starting a new article gets the editor only, even on the address of the source tools", () => {
    render(
      <NewArticleDesk
        role="writer"
        start="sources"
        onStart={vi.fn()}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Article editor")).toBeTruthy();
    expect(screen.queryByText("Source tools")).toBeNull();
    expect(screen.queryByRole("tab", { name: /Write from sources/ })).toBeNull();
  });

  it("An editor starting a new article can switch from the editor to the source tools", () => {
    const onStart = vi.fn();
    render(
      <NewArticleDesk
        role="editor"
        start="write"
        onStart={onStart}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Article editor")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Write from sources/ }));
    expect(onStart).toHaveBeenCalledWith("sources");
  });

  it("An editor who opens the source tools sees them in place of the blank editor", () => {
    render(
      <NewArticleDesk
        role="editor"
        start="sources"
        onStart={vi.fn()}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Source tools")).toBeTruthy();
    expect(screen.queryByText("Article editor")).toBeNull();
  });
});
