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
  { id: "Board", label: "Workflow board", group: "Editorial", needs: "writeDrafts" },
  { id: "Articles", label: "Articles", group: "Editorial", needs: "writeDrafts" },
  { id: "Desk", label: "News desk", group: "Intake", needs: "intelligence" },
  { id: "Gallery", label: "Picture gallery", group: "Media", needs: "mediaDesk" },
  { id: "TV", label: "Mwenendo TV", group: "Media", needs: "mediaDesk" },
  { id: "Distribution", label: "Distribution", group: "Publishing", needs: "distribution" },
  { id: "Analytics", label: "Readership", group: "Publishing", needs: "intelligence" },
  { id: "Settings", label: "Settings", group: "Administration", needs: "settings" },
  { id: "Team", label: "Team and roles", group: "Administration", needs: "manageRoles" },
] as const satisfies ReadonlyArray<{ id: string; label: string; group: string; needs: Capability }>;
export type NewsroomSection = (typeof NEWSROOM_SECTIONS)[number];
export type NewsroomSectionId = NewsroomSection["id"];

/** The views inside a section that holds several tools; the first is the one it opens on. */
export const SECTION_VIEWS = {
  Desk: [
    {
      id: "incoming",
      label: "Incoming stories",
      blurb: "Everything the desk has found, one list at a time. Pick what Mwenendo should cover.",
    },
    {
      id: "trends",
      label: "Trending now",
      blurb: "What other headlines and social accounts are talking about.",
    },
    {
      id: "leads",
      label: "Leads in progress",
      blurb: "Stories being written and checked, and the ones that stopped for an editor.",
    },
    {
      id: "stories",
      label: "Story formats",
      blurb: "Start a story in a chosen format and return to your own drafts.",
    },
    {
      id: "status",
      label: "Desk status",
      blurb: "Whether the feed and the assistants are keeping up, and which sections are thin.",
    },
    {
      id: "sources",
      label: "Sources",
      blurb:
        "Where the desk looks for news, how healthy each channel is and how stories are scored.",
    },
  ],
  Distribution: [
    { id: "queue", label: "Queue" },
    { id: "repeats", label: "Repeat schedules" },
    { id: "published", label: "Published" },
    { id: "strategy", label: "Strategy" },
  ],
} as const satisfies Partial<
  Record<NewsroomSectionId, ReadonlyArray<{ id: string; label: string; blurb?: string }>>
>;

/** The lists inside a view that holds several; the first is the one it opens on. Each tool sits in exactly one. */
export const VIEW_TABS = {
  incoming: [
    { id: "brief", label: "News brief" },
    { id: "radar", label: "Radar" },
    { id: "signals", label: "Developing now" },
    { id: "followups", label: "Follow-ups" },
  ],
  status: [
    { id: "feed", label: "Feed and assistants" },
    { id: "coverage", label: "Section coverage" },
  ],
  sources: [
    { id: "list", label: "Source list" },
    { id: "channels", label: "Channels" },
    { id: "monitor", label: "Monitoring" },
    { id: "extraction", label: "Web extraction" },
    { id: "scoring", label: "Scoring" },
  ],
} as const satisfies Record<string, ReadonlyArray<{ id: string; label: string }>>;

/** The list to show inside a view: the one asked for, else the view's first. */
export function tabFor(view: string, asked: string | null | undefined): string {
  const tabs: ReadonlyArray<{ id: string }> =
    (VIEW_TABS as Record<string, ReadonlyArray<{ id: string }>>)[view] ?? [];
  return tabs.find((t) => t.id === asked)?.id ?? tabs[0]?.id ?? "";
}

/** Sections that were merged into another: an old address opens the new home, on the right view. */
const MOVED: Record<string, { section: NewsroomSectionId; view?: string }> = {
  Approvals: { section: "Board" },
  Pipeline: { section: "Desk", view: "leads" },
  Radar: { section: "Desk", view: "incoming" },
  Intelligence: { section: "Analytics" },
  Published: { section: "Distribution", view: "published" },
};

/** The sections a role may open. */
export function sectionsFor(role: NewsroomRole | null | undefined): NewsroomSection[] {
  return NEWSROOM_SECTIONS.filter((s) => can(role, s.needs));
}

/** The section to show: the one asked for when the role may open it, else the role's starting section. */
export function sectionFor(
  role: NewsroomRole | null | undefined,
  asked: string | null | undefined,
): NewsroomSectionId {
  const allowed = sectionsFor(role);
  const wanted = (asked && MOVED[asked]?.section) || asked;
  const hit = allowed.find((s) => s.id === wanted);
  if (hit) return hit.id;
  return allowed.some((s) => s.id === "Desk") ? "Desk" : "Board";
}

/** The view to show inside a section: the one asked for, the one an old address maps to, else the section's first. */
export function viewFor(
  section: NewsroomSectionId,
  askedSection: string | null | undefined,
  askedView: string | null | undefined,
): string {
  const views: ReadonlyArray<{ id: string }> =
    (SECTION_VIEWS as Record<string, ReadonlyArray<{ id: string }>>)[section] ?? [];
  const moved = askedSection ? MOVED[askedSection] : undefined;
  const wanted = askedView ?? (moved?.section === section ? moved.view : undefined);
  return views.find((v) => v.id === wanted)?.id ?? views[0]?.id ?? "";
}
