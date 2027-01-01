// Newsroom roles and what each may do. Browser-safe: the desk, the server
// functions and the tests all read this one table. The database repeats the
// publish rule in a trigger (newsroom_rank), so no path can skip it.

export const NEWSROOM_ROLES = ["writer", "editor", "editor_in_chief", "admin"] as const;
export type NewsroomRole = (typeof NEWSROOM_ROLES)[number];

export const ROLE_LABEL: Record<NewsroomRole, string> = {
  writer: "Writer",
  editor: "Editor",
  editor_in_chief: "Editor-in-Chief",
  admin: "Administrator",
};

export const ROLE_SUMMARY: Record<NewsroomRole, string> = {
  writer: "Writes and edits their own drafts and sends them to the editors.",
  editor: "Edits any article, approves, schedules and publishes, and runs distribution.",
  editor_in_chief: "Everything an editor does, plus final say on the desk and its placements.",
  admin: "Everything, plus settings, budgets, accounts and roles.",
};

const RANK: Record<NewsroomRole, number> = { writer: 1, editor: 2, editor_in_chief: 3, admin: 4 };

/** Stored role names that count as a newsroom role ("moderator" is the old name for editor). */
const STORED: Record<string, NewsroomRole> = {
  writer: "writer",
  editor: "editor",
  moderator: "editor",
  editor_in_chief: "editor_in_chief",
  admin: "admin",
};

/** Every stored name that grants at least the given role. */
export function storedRolesAtLeast(min: NewsroomRole): string[] {
  return Object.entries(STORED)
    .filter(([, r]) => RANK[r] >= RANK[min])
    .map(([name]) => name);
}

/** The highest newsroom role among a person's stored roles, or null. */
export function highestRole(stored: readonly string[]): NewsroomRole | null {
  let best: NewsroomRole | null = null;
  for (const name of stored) {
    const role = STORED[name];
    if (role && (!best || RANK[role] > RANK[best])) best = role;
  }
  return best;
}

export function atLeast(role: NewsroomRole | null | undefined, min: NewsroomRole): boolean {
  return !!role && RANK[role] >= RANK[min];
}

export const CAPABILITIES = {
  writeDrafts: "writer",
  submitForReview: "writer",
  editAnyArticle: "editor",
  approve: "editor",
  schedule: "editor",
  publish: "editor",
  distribution: "editor",
  mediaDesk: "editor",
  intelligence: "editor",
  breakingPlacement: "editor_in_chief",
  settings: "admin",
  manageRoles: "admin",
} as const satisfies Record<string, NewsroomRole>;
export type Capability = keyof typeof CAPABILITIES;

export function can(role: NewsroomRole | null | undefined, capability: Capability): boolean {
  return atLeast(role, CAPABILITIES[capability]);
}

/** The columns of the workflow board, in order. */
export const BOARD_COLUMNS = [
  { id: "draft", label: "Draft", blurb: "Ideas and unstarted drafts" },
  { id: "in_work", label: "In work", blurb: "Being written" },
  { id: "ready", label: "Ready", blurb: "With the editors for approval" },
  { id: "scheduled", label: "Scheduled", blurb: "Cleared, waiting for its time" },
  { id: "published", label: "Published", blurb: "Live on the site" },
] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number]["id"];

/** Which column an article sits in. */
export function boardColumn(
  status: string | null | undefined,
  deskStage: string | null | undefined,
): BoardColumn {
  if (status === "published") return "published";
  if (status === "scheduled") return "scheduled";
  if (status === "review") return "ready";
  return deskStage === "in_work" ? "in_work" : "draft";
}

/** The sections of the newsroom, in the order of the navigation rail, each with the least it asks of a person. */
export const NEWSROOM_SECTIONS = [
  { id: "Editorial", label: "Editorial", group: "Editorial", needs: "writeDrafts" },
  { id: "Agent", label: "Media Agent", group: "Editorial", needs: "intelligence" },
  { id: "Gallery", label: "Picture gallery", group: "Media", needs: "mediaDesk" },
  { id: "TV", label: "Mwenendo TV", group: "Media", needs: "mediaDesk" },
  { id: "Distribution", label: "Distribution", group: "Publishing", needs: "distribution" },
  { id: "Analytics", label: "Readership", group: "Publishing", needs: "intelligence" },
  { id: "Settings", label: "Settings", group: "Administration", needs: "settings" },
  { id: "Team", label: "Team and roles", group: "Administration", needs: "manageRoles" },
] as const satisfies ReadonlyArray<{ id: string; label: string; group: string; needs: Capability }>;
export type NewsroomSection = (typeof NEWSROOM_SECTIONS)[number];
export type NewsroomSectionId = NewsroomSection["id"];

type ViewDef = { id: string; label: string; blurb?: string; needs?: Capability };
type TabDef = { id: string; label: string; needs?: Capability };

/** The views inside a section that holds several tools; the first allowed view is the default. */
export const SECTION_VIEWS = {
  Editorial: [
    {
      id: "discover",
      label: "Discover",
      needs: "intelligence",
      blurb: "News briefs, Radar (clusters & last-hour signals), follow-ups and trending topics.",
    },
    {
      id: "write",
      label: "Write",
      needs: "writeDrafts",
      blurb:
        "Start a blank draft, write from sources, or pick a story format without leaving the newsroom.",
    },
    {
      id: "progress",
      label: "In progress",
      needs: "writeDrafts",
      blurb: "Track every draft, active lead, blocked story and piece awaiting approval.",
    },
    {
      id: "articles",
      label: "Articles",
      needs: "writeDrafts",
      blurb:
        "Published and live scheduled articles. Recall sends a story back to Draft under In progress.",
    },
  ],
  Agent: [
    {
      id: "overview",
      label: "Overview",
      needs: "intelligence",
      blurb:
        "Connected external AI models, end-to-end pipeline flow, daily pace and newsroom handoffs.",
    },
    {
      id: "queues",
      label: "Shared queues",
      needs: "intelligence",
      blurb:
        "Live intelligence, triage, writing and visual queues exchanged between external AI models and the desk.",
    },
    {
      id: "connect",
      label: "Connect models",
      needs: "intelligence",
      blurb:
        "Connect Gemini, ChatGPT, Claude, Grok or any MCP-compatible model to the shared newsroom workflow.",
    },
  ],
  Distribution: [
    { id: "queue", label: "Queue" },
    { id: "repeats", label: "Repeat schedules" },
    { id: "published", label: "Published" },
    { id: "strategy", label: "Strategy" },
  ],
} as const satisfies Partial<Record<NewsroomSectionId, ReadonlyArray<ViewDef>>>;

/** The lists inside a view that holds several; the first allowed tab is the default. Each tool sits in exactly one. */
export const VIEW_TABS = {
  discover: [
    { id: "brief", label: "News brief" },
    { id: "radar", label: "Radar" },
    { id: "followups", label: "Follow-ups" },
    { id: "trends", label: "Trending now" },
  ],
  write: [
    { id: "blank", label: "Blank draft", needs: "writeDrafts" },
    { id: "sources", label: "From sources", needs: "intelligence" },
    { id: "format", label: "From format", needs: "intelligence" },
  ],
  progress: [
    { id: "board", label: "Board", needs: "writeDrafts" },
    { id: "leads", label: "Active & blocked leads", needs: "intelligence" },
  ],
  status: [{ id: "coverage", label: "Section coverage" }],
  sources: [
    { id: "list", label: "Source list" },
    { id: "channels", label: "Channels" },
    { id: "monitor", label: "Monitoring" },
    { id: "extraction", label: "Web extraction" },
    { id: "scoring", label: "Scoring" },
  ],
} as const satisfies Record<string, ReadonlyArray<TabDef>>;

/** The views inside a section that a given role may open. */
export function viewsFor(
  section: NewsroomSectionId,
  role?: NewsroomRole | null,
): ReadonlyArray<ViewDef> {
  const views: ReadonlyArray<ViewDef> =
    (SECTION_VIEWS as Record<string, ReadonlyArray<ViewDef>>)[section] ?? [];
  if (role === undefined) return views;
  return views.filter((v) => !v.needs || can(role, v.needs));
}

/** The tabs inside a view that a given role may open. */
export function tabsFor(view: string, role?: NewsroomRole | null): ReadonlyArray<TabDef> {
  const tabs: ReadonlyArray<TabDef> =
    (VIEW_TABS as Record<string, ReadonlyArray<TabDef>>)[view] ?? [];
  if (role === undefined) return tabs;
  return tabs.filter((t) => !t.needs || can(role, t.needs));
}

type MovedTarget = { section: NewsroomSectionId; view?: string; tab?: string };

/** Sections that were merged into another: an old address opens the new home, on the right view/tab. */
const MOVED: Record<string, MovedTarget> = {
  Board: { section: "Editorial", view: "progress", tab: "board" },
  Articles: { section: "Editorial", view: "articles" },
  Desk: { section: "Editorial", view: "discover" },
  Approvals: { section: "Editorial", view: "progress", tab: "board" },
  Pipeline: { section: "Editorial", view: "progress", tab: "leads" },
  Radar: { section: "Editorial", view: "discover", tab: "radar" },
  Intelligence: { section: "Analytics" },
  Published: { section: "Distribution", view: "published" },
};

/** Legacy Desk sub-views mapped to their new home (section, view, tab). */
const MOVED_DESK_VIEW: Record<string, MovedTarget> = {
  incoming: { section: "Editorial", view: "discover" },
  trends: { section: "Editorial", view: "discover", tab: "trends" },
  leads: { section: "Editorial", view: "progress", tab: "leads" },
  stories: { section: "Editorial", view: "write", tab: "format" },
  status: { section: "Agent", view: "overview" },
  sources: { section: "Settings", view: "sources" },
};

function movedTarget(
  askedSection: string | null | undefined,
  askedView?: string | null | undefined,
): MovedTarget | undefined {
  if (askedSection === "Desk" && askedView && MOVED_DESK_VIEW[askedView]) {
    return MOVED_DESK_VIEW[askedView];
  }
  return askedSection ? MOVED[askedSection] : undefined;
}

/** The sections a role may open. */
export function sectionsFor(role: NewsroomRole | null | undefined): NewsroomSection[] {
  return NEWSROOM_SECTIONS.filter((s) => can(role, s.needs));
}

/** The section to show: the one asked for when the role may open it, else the role's starting section. */
export function sectionFor(
  role: NewsroomRole | null | undefined,
  asked: string | null | undefined,
  askedView?: string | null | undefined,
): NewsroomSectionId {
  const allowed = sectionsFor(role);
  const moved = movedTarget(asked, askedView);
  const wanted = moved?.section || asked;
  const hit = allowed.find((s) => s.id === wanted);
  if (hit) return hit.id;
  return allowed.some((s) => s.id === "Editorial") ? "Editorial" : (allowed[0]?.id ?? "Editorial");
}

/** The view to show inside a section: the one asked for, the one an old address maps to, else the section's first allowed view. */
export function viewFor(
  section: NewsroomSectionId,
  askedSection: string | null | undefined,
  askedView: string | null | undefined,
  role?: NewsroomRole | null,
): string {
  const moved = movedTarget(askedSection, askedView);
  if (section === "Settings") {
    if (moved?.section === "Settings" && moved.view) return moved.view;
    return askedView ?? "operating";
  }
  const views = viewsFor(section, role);
  const wanted =
    moved?.section === section && moved.view
      ? moved.view
      : (askedView ?? (moved?.section === section ? moved.view : undefined));
  return views.find((v) => v.id === wanted)?.id ?? views[0]?.id ?? "";
}

/** The list/tab to show inside a view: the one asked for (if allowed), the one an old address maps to, else the view's first allowed tab. */
export function tabFor(
  view: string,
  asked: string | null | undefined,
  askedSection?: string | null | undefined,
  askedView?: string | null | undefined,
  role?: NewsroomRole | null,
): string {
  const tabs = tabsFor(view, role);
  const moved = movedTarget(askedSection, askedView);
  const rawWanted =
    asked || (moved && (!moved.view || moved.view === view) ? moved.tab : undefined);
  const wanted = view === "discover" && rawWanted === "signals" ? "radar" : rawWanted;
  return tabs.find((t) => t.id === wanted)?.id ?? tabs[0]?.id ?? "";
}
