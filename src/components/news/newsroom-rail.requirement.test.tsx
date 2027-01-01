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
import {
  sectionFor,
  tabFor,
  tabsFor,
  viewFor,
  viewsFor,
  type NewsroomRole,
} from "@/lib/newsroom/roles";

afterEach(cleanup);
const openAs = (role: NewsroomRole, onSelect = vi.fn()) => {
  render(<NewsroomRail role={role} active="Editorial" onSelect={onSelect} />);
  return { rail: within(screen.getByTestId("newsroom-rail")), onSelect };
};

describe("People in the newsroom only see the tools for their role", () => {
  it("A writer's menu offers the unified Editorial section and nothing else", () => {
    const { rail } = openAs("writer");
    expect(rail.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Collapse the menu",
      "Editorial",
    ]);
    expect(rail.queryAllByRole("link")).toEqual([]);
  });

  it("An editor's menu adds Media Agent below Editorial plus media and publishing, without Settings or Team", () => {
    const { rail } = openAs("editor");
    expect(rail.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Collapse the menu",
      "Editorial",
      "Media Agent",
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

  it("Choosing Editorial in the menu opens the merged workspace", () => {
    const { rail, onSelect } = openAs("editor");
    fireEvent.click(rail.getByRole("button", { name: "Editorial" }));
    expect(onSelect).toHaveBeenCalledWith("Editorial");
  });

  it("Choosing Media Agent in the menu opens the integrated external AI service hub", () => {
    const { rail, onSelect } = openAs("editor");
    fireEvent.click(rail.getByRole("button", { name: "Media Agent" }));
    expect(onSelect).toHaveBeenCalledWith("Agent");
  });

  it("Role-filters Editorial views and tabs for writers vs editors", () => {
    expect(viewsFor("Editorial", "writer").map((v) => v.id)).toEqual([
      "write",
      "progress",
      "articles",
    ]);
    expect(tabsFor("write", "writer").map((t) => t.id)).toEqual(["blank"]);
    expect(tabsFor("progress", "writer").map((t) => t.id)).toEqual(["board"]);

    expect(viewsFor("Editorial", "editor").map((v) => v.id)).toEqual([
      "discover",
      "write",
      "progress",
      "articles",
    ]);
    expect(tabsFor("write", "editor").map((t) => t.id)).toEqual(["blank", "sources", "format"]);
    expect(tabsFor("progress", "editor").map((t) => t.id)).toEqual(["board", "leads"]);

    expect(viewsFor("Agent", "editor").map((v) => v.id)).toEqual(["overview", "queues", "connect"]);
    expect(viewsFor("Agent", "writer")).toEqual([]);
  });

  it("Maps legacy Board, Articles, and Desk links to their new merged homes", () => {
    expect(sectionFor("editor", "Board")).toBe("Editorial");
    expect(viewFor("Editorial", "Board", undefined, "editor")).toBe("progress");
    expect(tabFor("progress", undefined, "Board", undefined, "editor")).toBe("board");

    expect(viewFor("Editorial", "Articles", undefined, "writer")).toBe("articles");

    expect(viewFor("Editorial", "Desk", "trends", "editor")).toBe("discover");
    expect(tabFor("discover", undefined, "Desk", "trends", "editor")).toBe("trends");
    expect(tabsFor("discover", "editor").map((t) => t.id)).toEqual([
      "brief",
      "radar",
      "followups",
      "trends",
    ]);
    expect(tabFor("discover", "signals", undefined, undefined, "editor")).toBe("radar");

    expect(viewFor("Editorial", "Desk", "stories", "editor")).toBe("write");
    expect(tabFor("write", undefined, "Desk", "stories", "editor")).toBe("format");

    expect(viewFor("Editorial", "Desk", "leads", "editor")).toBe("progress");
    expect(tabFor("progress", undefined, "Desk", "leads", "editor")).toBe("leads");

    expect(sectionFor("admin", "Desk", "sources")).toBe("Settings");
    expect(viewFor("Settings", "Desk", "sources", "admin")).toBe("sources");
    expect(sectionFor("editor", "Desk", "sources")).toBe("Editorial");

    expect(sectionFor("admin", "Desk", "status")).toBe("Agent");
    expect(viewFor("Agent", "Desk", "status", "admin")).toBe("overview");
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
